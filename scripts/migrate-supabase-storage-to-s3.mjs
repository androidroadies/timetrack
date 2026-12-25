#!/usr/bin/env node
/**
 * Read-only copy of all files from Supabase Storage (`screenshots`, `chat-attachments`)
 * into Amazon S3 (used by the Plesk MariaDB deployment).
 *
 * Safe to re-run: checks HeadObject in S3 and skips objects that already exist.
 * Never modifies or deletes anything in Supabase.
 * Never logs any secret keys.
 *
 * Required env vars:
 *   SUPABASE_URL                e.g. https://kiwiwaulrwquokzukdsn.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY   Supabase project secret / service_role key
 *   AWS_REGION                  (or AWS_DEFAULT_REGION) e.g. eu-north-1
 *   AWS_S3_BUCKET               (or AWS_BUCKET) e.g. skytimetrack
 *   AWS_ACCESS_KEY_ID           IAM access key
 *   AWS_SECRET_ACCESS_KEY       IAM secret key
 *
 * Optional flags:
 *   --dry-run                   List & count files without uploading to S3
 *   --bucket=screenshots        Copy only one bucket (screenshots | chat-attachments)
 *   --concurrency=5             Parallel file transfers (1-16, default 5)
 *   --overwrite                 Upload even if key already exists in S3
 */

import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import fs from 'node:fs';
import path from 'node:path';

function loadLocalEnv() {
  for (const candidate of [path.resolve('.env'), path.resolve('.env.local')]) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (process.env[key] !== undefined && process.env[key].trim() !== '') continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val !== '') process.env[key] = val;
    }
  }
}

loadLocalEnv();

const DEFAULT_BUCKETS = ['screenshots', 'chat-attachments'];
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const overwrite = args.includes('--overwrite');
const bucketFlag = args.find((a) => a.startsWith('--bucket='))?.split('=')[1]?.trim();
const concurrencyFlag = Number(args.find((a) => a.startsWith('--concurrency='))?.split('=')[1] ?? 5);
const concurrency = Math.max(1, Math.min(16, Number.isFinite(concurrencyFlag) ? Math.floor(concurrencyFlag) : 5));

const supabaseUrl = (process.env.SUPABASE_URL || 'https://kiwiwaulrwquokzukdsn.supabase.co').replace(/\/+$/, '');
const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const region = (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '').trim();
const s3Bucket = (process.env.AWS_S3_BUCKET || process.env.AWS_BUCKET || '').trim();
const screenshotsBucket = (process.env.AWS_S3_BUCKET_SCREENSHOTS || s3Bucket).trim();
const chatBucket = (process.env.AWS_S3_BUCKET_CHAT || s3Bucket).trim();
const sharedBucket = Boolean(screenshotsBucket && screenshotsBucket === chatBucket);

const targetBuckets = bucketFlag ? [bucketFlag] : DEFAULT_BUCKETS;
for (const b of targetBuckets) {
  if (!DEFAULT_BUCKETS.includes(b)) {
    console.error(`Unsupported bucket "${b}". Use "screenshots" or "chat-attachments".`);
    process.exit(1);
  }
}

if (!supabaseKey) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable.');
  process.exit(1);
}
if (!dryRun) {
  if (!region) {
    console.error('Missing AWS_REGION (or AWS_DEFAULT_REGION) environment variable.');
    process.exit(1);
  }
  if (!screenshotsBucket || !chatBucket) {
    console.error('Missing AWS_S3_BUCKET (or AWS_BUCKET, or both AWS_S3_BUCKET_SCREENSHOTS and AWS_S3_BUCKET_CHAT).');
    process.exit(1);
  }
}

const s3 = dryRun ? null : new S3Client({ region });

function guessMime(objectPath) {
  const ext = path.extname(objectPath).toLowerCase();
  const map = {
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

function encodeStoragePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

async function listBucketFiles(bucket, prefix = '') {
  const files = [];
  let offset = 0;
  const limit = 1000;

  while (true) {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prefix,
        limit,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase list failed for "${bucket}" (${res.status}): ${text.slice(0, 200)}`);
    }

    const entries = await res.json();
    if (!Array.isArray(entries) || entries.length === 0) break;

    for (const entry of entries) {
      const name = String(entry?.name || '');
      if (!name || name === '.emptyFolderPlaceholder') continue;
      const fullPath = prefix ? `${prefix}/${name}` : name;
      // Folders returned by Supabase Storage API have id === null
      if (entry.id === null) {
        const nested = await listBucketFiles(bucket, fullPath);
        files.push(...nested);
      } else {
        files.push({
          bucket,
          path: fullPath,
          size: Number(entry?.metadata?.size ?? 0),
          mimeType: entry?.metadata?.mimetype || guessMime(fullPath),
        });
      }
    }

    if (entries.length < limit) break;
    offset += entries.length;
  }

  return files;
}

function resolveS3Target(logicalBucket, objectPath) {
  const destBucket = logicalBucket === 'screenshots' ? screenshotsBucket : chatBucket;
  const key = sharedBucket ? `${logicalBucket}/${objectPath}` : objectPath;
  return { destBucket, key };
}

async function existsInS3(destBucket, key) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: destBucket, Key: key }));
    return true;
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || err?.name === 'NotFound') return false;
    throw err;
  }
}

async function downloadFromSupabase(bucket, objectPath) {
  const res = await fetch(
    `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`,
    {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
    },
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') || '';
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes, contentType };
}

async function runPool(items, limit, worker) {
  let index = 0;
  async function next() {
    while (index < items.length) {
      const current = index++;
      await worker(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
}

async function main() {
  console.log(`Source Supabase: ${supabaseUrl}`);
  console.log(`Buckets: ${targetBuckets.join(', ')} | mode=${dryRun ? 'dry-run' : 'copy'} | concurrency=${concurrency}`);
  if (!dryRun) {
    console.log(`Target S3: ${sharedBucket ? s3Bucket : `${screenshotsBucket}, ${chatBucket}`} (${region})`);
  }

  const allFiles = [];
  for (const bucket of targetBuckets) {
    const listed = await listBucketFiles(bucket);
    const mb = (listed.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024)).toFixed(2);
    console.log(`Found ${listed.length} file(s) (${mb} MB) in "${bucket}"`);
    allFiles.push(...listed);
  }

  if (dryRun || allFiles.length === 0) {
    console.log(`Done. Total files found: ${allFiles.length}`);
    return;
  }

  let copied = 0;
  let skipped = 0;
  let failed = 0;
  let copiedBytes = 0;

  await runPool(allFiles, concurrency, async (file, i) => {
    const { destBucket, key } = resolveS3Target(file.bucket, file.path);
    const label = `[${i + 1}/${allFiles.length}] ${file.bucket}/${file.path}`;
    try {
      if (!overwrite && await existsInS3(destBucket, key)) {
        skipped++;
        if (skipped <= 10 || skipped % 100 === 0) console.log(`SKIP (exists) ${label}`);
        return;
      }
      const { bytes, contentType } = await downloadFromSupabase(file.bucket, file.path);
      await s3.send(
        new PutObjectCommand({
          Bucket: destBucket,
          Key: key,
          Body: bytes,
          ContentType: contentType || file.mimeType || guessMime(file.path),
        }),
      );
      copied++;
      copiedBytes += bytes.length;
      if (copied <= 20 || copied % 50 === 0 || i + 1 === allFiles.length) {
        console.log(`COPIED ${label} (${(bytes.length / 1024).toFixed(1)} KB)`);
      }
    } catch (err) {
      failed++;
      console.error(`FAILED ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  console.log('--- Summary ---');
  console.log(`Copied : ${copied} (${(copiedBytes / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`Skipped: ${skipped} (already in S3)`);
  console.log(`Failed : ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
