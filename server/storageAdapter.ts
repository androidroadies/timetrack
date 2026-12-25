import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface SignedUrlTokenPayload {
  op: 'download' | 'upload';
  bucket: string;
  objectPath: string;
  exp: number;
}

export interface StorageAdapterOptions {
  rootDir: string;
  publicBaseUrl: string;
  signingSecret: string;
}

const ALLOWED_BUCKETS = new Set(['screenshots', 'chat-attachments']);

function normalizeObjectPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Invalid storage path');
  }
  const parts = cleaned.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error('Invalid storage path segment');
    }
  }
  return parts.join('/');
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

export class LocalDiskStorageAdapter {
  private readonly rootDir: string;
  private readonly publicBaseUrl: string;
  private readonly signingSecret: string;

  constructor(options: StorageAdapterOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, '');
    this.signingSecret = options.signingSecret;
    if (!this.signingSecret || this.signingSecret.length < 16) {
      throw new Error('STORAGE_SIGNING_SECRET must be at least 16 characters');
    }
  }

  private resolveSafeFilePath(bucket: string, objectPath: string): string {
    if (!ALLOWED_BUCKETS.has(bucket)) {
      throw new Error(`Unsupported storage bucket: ${bucket}`);
    }
    const safeRel = normalizeObjectPath(objectPath);
    const bucketDir = path.resolve(this.rootDir, bucket);
    const full = path.resolve(bucketDir, safeRel);
    if (!full.startsWith(bucketDir + path.sep)) {
      throw new Error('Storage path traversal blocked');
    }
    return full;
  }

  signToken(payload: SignedUrlTokenPayload): string {
    const body = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  verifyToken(token: string, expectedOp: 'download' | 'upload'): SignedUrlTokenPayload | null {
    if (!token || typeof token !== 'string') return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(body)
      .digest('base64url');
    const left = Buffer.from(sig);
    const right = Buffer.from(expectedSig);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
      return null;
    }
    try {
      const payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as SignedUrlTokenPayload;
      if (payload.op !== expectedOp) return null;
      if (!ALLOWED_BUCKETS.has(payload.bucket)) return null;
      if (!payload.objectPath || typeof payload.exp !== 'number') return null;
      if (Date.now() > payload.exp) return null;
      normalizeObjectPath(payload.objectPath);
      return payload;
    } catch {
      return null;
    }
  }

  async writeObject(bucket: string, objectPath: string, data: Uint8Array | Buffer): Promise<void> {
    const filePath = this.resolveSafeFilePath(bucket, objectPath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, filePath);
  }

  async readObjectRange(
    bucket: string,
    objectPath: string,
    rangeHeader?: string | null,
  ): Promise<{ bytes: Buffer; totalSize: number; start: number; end: number; status: 200 | 206 } | null> {
    const filePath = this.resolveSafeFilePath(bucket, objectPath);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
    if (!stat.isFile()) return null;
    const totalSize = stat.size;
    if (!rangeHeader) {
      const bytes = await fs.readFile(filePath);
      return { bytes, totalSize, start: 0, end: Math.max(0, totalSize - 1), status: 200 };
    }
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) {
      const bytes = await fs.readFile(filePath);
      return { bytes, totalSize, start: 0, end: Math.max(0, totalSize - 1), status: 200 };
    }
    const start = match[1] ? Number(match[1]) : 0;
    const rawEnd = match[2] ? Number(match[2]) : totalSize - 1;
    const end = Math.min(rawEnd, Math.max(0, totalSize - 1));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
      return { bytes: Buffer.alloc(0), totalSize, start: 0, end: 0, status: 206 };
    }
    const length = end - start + 1;
    const handle = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(length);
      await handle.read(buf, 0, length, start);
      return { bytes: buf, totalSize, start, end, status: 206 };
    } finally {
      await handle.close();
    }
  }

  from(bucket: string) {
    const self = this;
    return {
      async upload(
        objectPath: string,
        body: Uint8Array | Buffer | ArrayBuffer,
        options?: { contentType?: string; upsert?: boolean },
      ) {
        try {
          const filePath = self.resolveSafeFilePath(bucket, objectPath);
          if (options?.upsert === false) {
            try {
              await fs.access(filePath);
              return { data: null, error: { message: 'The resource already exists', statusCode: '409' } };
            } catch { /* proceed */ }
          }
          const buf = body instanceof ArrayBuffer ? Buffer.from(body) : Buffer.from(body);
          await self.writeObject(bucket, objectPath, buf);
          return { data: { path: normalizeObjectPath(objectPath) }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'Upload failed' } };
        }
      },

      async remove(paths: string[]) {
        try {
          for (const raw of paths) {
            if (!raw) continue;
            try {
              const filePath = self.resolveSafeFilePath(bucket, raw);
              await fs.unlink(filePath);
            } catch (err) {
              if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
            }
          }
          return { data: paths.map((p) => ({ name: p })), error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'Delete failed' } };
        }
      },

      async copy(fromPath: string, toPath: string) {
        try {
          const src = self.resolveSafeFilePath(bucket, fromPath);
          const dst = self.resolveSafeFilePath(bucket, toPath);
          await fs.mkdir(path.dirname(dst), { recursive: true });
          await fs.copyFile(src, dst);
          return { data: { path: normalizeObjectPath(toPath) }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'Copy failed' } };
        }
      },

      async createSignedUrl(objectPath: string, expiresInSeconds: number) {
        try {
          const safe = normalizeObjectPath(objectPath);
          const token = self.signToken({
            op: 'download',
            bucket,
            objectPath: safe,
            exp: Date.now() + Math.max(10, expiresInSeconds) * 1000,
          });
          const signedUrl = `${self.publicBaseUrl}/storage/download?token=${encodeURIComponent(token)}`;
          return { data: { signedUrl }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'Sign failed' } };
        }
      },

      async createSignedUrls(paths: string[], expiresInSeconds: number) {
        const results: Array<{ path: string; signedUrl: string | null; error: string | null }> = [];
        for (const raw of paths) {
          const res = await this.createSignedUrl(raw, expiresInSeconds);
          results.push({
            path: raw,
            signedUrl: res.data?.signedUrl ?? null,
            error: res.error?.message ?? null,
          });
        }
        return { data: results, error: null };
      },

      async createSignedUploadUrl(objectPath: string, options?: { upsert?: boolean }) {
        try {
          const safe = normalizeObjectPath(objectPath);
          const token = self.signToken({
            op: 'upload',
            bucket,
            objectPath: safe,
            exp: Date.now() + 2 * 60 * 60 * 1000,
          });
          const signedUrl = `${self.publicBaseUrl}/storage/upload?token=${encodeURIComponent(token)}${options?.upsert ? '&upsert=1' : ''}`;
          return { data: { signedUrl, path: safe, token }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'Upload URL sign failed' } };
        }
      },
    };
  }
}

export function guessMimeType(objectPath: string): string {
  const ext = path.extname(objectPath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
  };
  return map[ext] ?? 'application/octet-stream';
}
