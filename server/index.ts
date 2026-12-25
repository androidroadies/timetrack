import http from 'node:http';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index.ts';
import { createRetentionCleanupHandler } from '../supabase/functions/retention-cleanup/index.ts';
import { getMariaConfigFromEnv, loadEnvFile } from './env.ts';
import { createMariaDbClient } from './mariadbClient.ts';
import { getS3ConfigFromEnv, S3StorageAdapter } from './s3StorageAdapter.ts';
import { guessMimeType, LocalDiskStorageAdapter } from './storageAdapter.ts';

loadEnvFile();

function resolveDefaultStaticDir(): string {
  if (process.env.ADMIN_STATIC_DIR) return path.resolve(process.env.ADMIN_STATIC_DIR);
  const localDir = path.join(process.cwd(), 'web-admin-dist');
  if (fsSync.existsSync(localDir)) return localDir;
  const parentDir = path.resolve(process.cwd(), '..', 'web-admin-dist');
  if (fsSync.existsSync(parentDir)) return parentDir;
  return localDir;
}

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const STORAGE_ROOT = path.resolve(process.env.STORAGE_ROOT || path.join(process.cwd(), 'storage'));
const STORAGE_SIGNING_SECRET = (process.env.STORAGE_SIGNING_SECRET || '').trim();
const STATIC_DIR = resolveDefaultStaticDir();
const MAX_REQUEST_BYTES = 35 * 1024 * 1024; // 35 MB cap (chat files max 25 MB + multipart/json overhead)

const s3Config = getS3ConfigFromEnv();
const localStorage = s3Config
  ? null
  : (() => {
      if (!STORAGE_SIGNING_SECRET || STORAGE_SIGNING_SECRET.length < 16) {
        console.error(
          `FATAL: Set STORAGE_SIGNING_SECRET (at least 16 random characters) in environment variables (cwd=${process.cwd()}, received length=${STORAGE_SIGNING_SECRET.length}).`,
        );
        process.exit(1);
      }
      return new LocalDiskStorageAdapter({
        rootDir: STORAGE_ROOT,
        publicBaseUrl: PUBLIC_BASE_URL,
        signingSecret: STORAGE_SIGNING_SECRET,
      });
    })();

const s3Storage = s3Config ? new S3StorageAdapter(s3Config) : null;
const storage = s3Storage ?? localStorage!;
const storageMode: 's3' | 'local' = s3Storage ? 's3' : 'local';

const db = createMariaDbClient(getMariaConfigFromEnv(), storage);

const adminApiHandler = createAdminApiHandler({
  db,
  env: (key: string) => process.env[key],
});

const retentionHandler = createRetentionCleanupHandler({
  db,
});

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy(new Error('PAYLOAD_TOO_LARGE'));
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function nodeToFetchRequest(req: http.IncomingMessage, url: URL): Promise<Request> {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await readRawBody(req, MAX_REQUEST_BYTES) : undefined;
  return new Request(url.toString(), {
    method: req.method || 'GET',
    headers,
    body: body && body.length > 0 ? new Uint8Array(body) : undefined,
  });
}

async function sendFetchResponse(res: http.ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  const buf = Buffer.from(await response.arrayBuffer());
  res.end(buf);
}

async function serveStaticFile(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): Promise<boolean> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return true;
  }
  if (decoded.includes('\0')) {
    res.statusCode = 400;
    res.end('Bad request');
    return true;
  }

  const normalized = path.posix.normalize(decoded);
  const rel = normalized.replace(/^\/+/, '');
  let target = path.resolve(STATIC_DIR, rel || 'index.html');
  if (target !== STATIC_DIR && !target.startsWith(STATIC_DIR + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }

  try {
    const stat = await fs.stat(target);
    if (stat.isDirectory()) {
      target = path.join(target, 'index.html');
    }
    const data = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', STATIC_MIME[ext] ?? 'application/octet-stream');
    if (target.includes(`${path.sep}assets${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  } catch {
    // SPA fallback for client routes (e.g. /, /admin, /admin/...)
    if (path.extname(rel) === '') {
      const indexFile = path.join(STATIC_DIR, 'index.html');
      try {
        const html = await fs.readFile(indexFile);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(req.method === 'HEAD' ? undefined : html);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', PUBLIC_BASE_URL);
    const pathname = url.pathname;

    if (pathname === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        await db.ping();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, db: 'mariadb', storage: storageMode }));
      } catch {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, db: 'unreachable', storage: storageMode }));
      }
      return;
    }

    if (pathname === '/functions/v1/admin-api' || pathname === '/api/admin-api') {
      const fetchReq = await nodeToFetchRequest(req, url);
      const fetchRes = await adminApiHandler(fetchReq);
      await sendFetchResponse(res, fetchRes);
      return;
    }

    if (pathname === '/functions/v1/retention-cleanup' || pathname === '/api/retention-cleanup') {
      const fetchReq = await nodeToFetchRequest(req, url);
      const fetchRes = await retentionHandler(fetchReq);
      await sendFetchResponse(res, fetchRes);
      return;
    }

    if (pathname === '/storage/download' && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!localStorage) {
        res.statusCode = 404;
        res.end('Local storage disabled (using S3)');
        return;
      }
      const token = url.searchParams.get('token') || '';
      const payload = localStorage.verifyToken(token, 'download');
      if (!payload) {
        res.statusCode = 403;
        res.end('Invalid or expired storage URL');
        return;
      }
      const result = await localStorage.readObjectRange(payload.bucket, payload.objectPath, req.headers.range);
      if (!result) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      res.statusCode = result.status;
      res.setHeader('Content-Type', guessMimeType(payload.objectPath));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=60');
      if (result.status === 206) {
        res.setHeader('Content-Range', `bytes ${result.start}-${result.end}/${result.totalSize}`);
      }
      res.setHeader('Content-Length', String(result.bytes.length));
      res.end(req.method === 'HEAD' ? undefined : result.bytes);
      return;
    }

    if (pathname === '/storage/upload' && (req.method === 'PUT' || req.method === 'POST')) {
      if (!localStorage) {
        res.statusCode = 404;
        res.end('Local storage disabled (using S3)');
        return;
      }
      const token = url.searchParams.get('token') || '';
      const payload = localStorage.verifyToken(token, 'upload');
      if (!payload) {
        res.statusCode = 403;
        res.end('Invalid or expired upload URL');
        return;
      }
      const body = await readRawBody(req, MAX_REQUEST_BYTES);
      await localStorage.writeObject(payload.bucket, payload.objectPath, body);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, path: payload.objectPath }));
      return;
    }

    const served = await serveStaticFile(req, res, pathname);
    if (!served) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      res.statusCode = 413;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Payload too large' }));
      return;
    }
    console.error('Server request error:', err instanceof Error ? err.message : 'unknown');
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Internal server error' }));
    } else {
      res.end();
    }
  }
});

// Replaces pg_cron minute maintenance jobs (live screen expiry & stale call signals)
const maintenanceTimer = setInterval(() => {
  void db.runMaintenanceTick().catch((err) => {
    console.error('Maintenance tick failed:', err instanceof Error ? err.message : 'unknown');
  });
}, 60_000);
maintenanceTimer.unref();

server.listen(PORT, () => {
  console.log(`Sky Track Plesk server listening on port ${PORT} (base URL: ${PUBLIC_BASE_URL})`);
});

process.on('SIGTERM', () => {
  clearInterval(maintenanceTimer);
  server.close(() => {
    void db.close().finally(() => process.exit(0));
  });
});
