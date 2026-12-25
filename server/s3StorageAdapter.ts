import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { guessMimeType } from './storageAdapter.ts';

export interface S3StorageConfig {
  region: string;
  /** Single shared bucket (keys are prefixed with `<logicalBucket>/`). */
  bucket?: string;
  /** Optional dedicated bucket for `screenshots`. */
  screenshotsBucket?: string;
  /** Optional dedicated bucket for `chat-attachments`. */
  chatBucket?: string;
  /** Optional custom S3-compatible endpoint (leave empty for AWS S3). */
  endpoint?: string;
  forcePathStyle?: boolean;
  /** Optional explicit client injection for unit tests. */
  client?: S3Client;
}

const ALLOWED_LOGICAL_BUCKETS = new Set(['screenshots', 'chat-attachments']);

export function normalizeS3Key(raw: string): string {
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

function encodeCopySourceKey(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class S3StorageAdapter {
  private readonly client: S3Client;
  private readonly screenshotsBucket: string;
  private readonly chatBucket: string;
  private readonly sharedBucket: boolean;
  readonly region: string;

  constructor(config: S3StorageConfig) {
    this.region = config.region.trim();
    if (!this.region) {
      throw new Error('AWS_REGION is required for S3 storage');
    }

    const screenshotsBucket = (config.screenshotsBucket || config.bucket || '').trim();
    const chatBucket = (config.chatBucket || config.bucket || '').trim();
    if (!screenshotsBucket || !chatBucket) {
      throw new Error(
        'Set AWS_S3_BUCKET (or both AWS_S3_BUCKET_SCREENSHOTS and AWS_S3_BUCKET_CHAT) for S3 storage',
      );
    }

    this.screenshotsBucket = screenshotsBucket;
    this.chatBucket = chatBucket;
    // Use logical bucket prefix when both logical buckets share the same physical S3 bucket
    this.sharedBucket = screenshotsBucket === chatBucket;

    this.client =
      config.client ??
      new S3Client({
        region: this.region,
        ...(config.endpoint ? { endpoint: config.endpoint.trim() } : {}),
        ...(config.forcePathStyle ? { forcePathStyle: true } : {}),
      });
  }

  resolveTarget(logicalBucket: string, objectPath: string): { bucket: string; key: string; normalizedPath: string } {
    if (!ALLOWED_LOGICAL_BUCKETS.has(logicalBucket)) {
      throw new Error(`Unsupported storage bucket: ${logicalBucket}`);
    }
    const normalizedPath = normalizeS3Key(objectPath);
    const bucket = logicalBucket === 'screenshots' ? this.screenshotsBucket : this.chatBucket;
    const key = this.sharedBucket ? `${logicalBucket}/${normalizedPath}` : normalizedPath;
    return { bucket, key, normalizedPath };
  }

  getBuckets(): string[] {
    return this.sharedBucket ? [this.screenshotsBucket] : [this.screenshotsBucket, this.chatBucket];
  }

  async checkHealth(): Promise<{ ok: true; buckets: string[] }> {
    const buckets = this.getBuckets();
    for (const Bucket of buckets) {
      await this.client.send(new HeadBucketCommand({ Bucket }));
    }
    return { ok: true, buckets };
  }

  from(logicalBucket: string) {
    const self = this;
    return {
      async upload(
        objectPath: string,
        body: Uint8Array | Buffer | ArrayBuffer,
        options?: { contentType?: string; upsert?: boolean },
      ) {
        try {
          const { bucket, key, normalizedPath } = self.resolveTarget(logicalBucket, objectPath);
          const payload = body instanceof ArrayBuffer ? new Uint8Array(body) : body;
          await self.client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: payload,
              ContentType: options?.contentType || guessMimeType(normalizedPath),
              ...(options?.upsert === false ? { IfNoneMatch: '*' } : {}),
            }),
          );
          return { data: { path: normalizedPath }, error: null };
        } catch (err) {
          const e = err as { name?: string; $metadata?: { httpStatusCode?: number }; message?: string };
          if (e?.name === 'PreconditionFailed' || e?.$metadata?.httpStatusCode === 412) {
            return { data: null, error: { message: 'The resource already exists', statusCode: '409' } };
          }
          return { data: null, error: { message: err instanceof Error ? err.message : 'S3 upload failed' } };
        }
      },

      async remove(paths: string[]) {
        try {
          const valid = paths.filter(Boolean);
          if (!valid.length) return { data: [], error: null };

          const targets = valid.map((p) => self.resolveTarget(logicalBucket, p));
          const bucket = targets[0].bucket;
          for (let i = 0; i < targets.length; i += 1000) {
            const batch = targets.slice(i, i + 1000);
            const res = await self.client.send(
              new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: {
                  Objects: batch.map((t) => ({ Key: t.key })),
                  Quiet: true,
                },
              }),
            );
            if (res.Errors && res.Errors.length > 0) {
              return {
                data: null,
                error: { message: `S3 delete failed for ${res.Errors.length} object(s)` },
              };
            }
          }
          return { data: valid.map((p) => ({ name: p })), error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'S3 delete failed' } };
        }
      },

      async copy(fromPath: string, toPath: string) {
        try {
          const src = self.resolveTarget(logicalBucket, fromPath);
          const dst = self.resolveTarget(logicalBucket, toPath);
          await self.client.send(
            new CopyObjectCommand({
              Bucket: dst.bucket,
              Key: dst.key,
              CopySource: `${src.bucket}/${encodeCopySourceKey(src.key)}`,
            }),
          );
          return { data: { path: dst.normalizedPath }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'S3 copy failed' } };
        }
      },

      async createSignedUrl(objectPath: string, expiresInSeconds: number) {
        try {
          const { bucket, key } = self.resolveTarget(logicalBucket, objectPath);
          const expiresIn = Math.max(10, Math.min(604800, Math.floor(expiresInSeconds)));
          const signedUrl = await getSignedUrl(
            self.client,
            new GetObjectCommand({ Bucket: bucket, Key: key }),
            { expiresIn },
          );
          return { data: { signedUrl }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'S3 sign failed' } };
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
          const { bucket, key, normalizedPath } = self.resolveTarget(logicalBucket, objectPath);
          const signedUrl = await getSignedUrl(
            self.client,
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              ContentType: guessMimeType(normalizedPath),
              ...(options?.upsert === false ? { IfNoneMatch: '*' } : {}),
            }),
            { expiresIn: 2 * 60 * 60 },
          );
          return { data: { signedUrl, path: normalizedPath, token: '' }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : 'S3 upload sign failed' } };
        }
      },
    };
  }
}

export function getS3ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3StorageConfig | null {
  const bucket = env.AWS_S3_BUCKET?.trim() || env.AWS_BUCKET?.trim() || '';
  const screenshotsBucket = env.AWS_S3_BUCKET_SCREENSHOTS?.trim() || '';
  const chatBucket = env.AWS_S3_BUCKET_CHAT?.trim() || '';
  const hasAnyBucket = Boolean(bucket || (screenshotsBucket && chatBucket));
  if (!hasAnyBucket) return null;

  const region = env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim() || '';
  if (!region) {
    throw new Error('AWS_REGION must be set when S3 bucket env vars are configured');
  }

  return {
    region,
    bucket: bucket || undefined,
    screenshotsBucket: screenshotsBucket || undefined,
    chatBucket: chatBucket || undefined,
    endpoint: env.AWS_S3_ENDPOINT?.trim() || undefined,
    forcePathStyle:
      String(env.AWS_S3_FORCE_PATH_STYLE || env.AWS_USE_PATH_STYLE_ENDPOINT || '').toLowerCase() === 'true',
  };
}
