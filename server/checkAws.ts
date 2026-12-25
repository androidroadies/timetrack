import crypto from 'node:crypto';
import { loadEnvFile } from './env.ts';
import { getS3ConfigFromEnv, S3StorageAdapter } from './s3StorageAdapter.ts';

loadEnvFile();

async function main() {
  const cfg = getS3ConfigFromEnv();
  if (!cfg) {
    const detected = [
      `AWS_REGION=${Boolean(process.env.AWS_REGION?.trim())}`,
      `AWS_DEFAULT_REGION=${Boolean(process.env.AWS_DEFAULT_REGION?.trim())}`,
      `AWS_S3_BUCKET=${Boolean(process.env.AWS_S3_BUCKET?.trim())}`,
      `AWS_BUCKET=${Boolean(process.env.AWS_BUCKET?.trim())}`,
      `AWS_ACCESS_KEY_ID=${Boolean(process.env.AWS_ACCESS_KEY_ID?.trim())}`,
      `AWS_SECRET_ACCESS_KEY=${Boolean(process.env.AWS_SECRET_ACCESS_KEY?.trim())}`,
    ].join(', ');
    console.error(
      `S3 is not configured. Set AWS_REGION and AWS_S3_BUCKET (or AWS_BUCKET). Detected: ${detected}`,
    );
    process.exit(1);
  }

  const hasAccessKey = Boolean(process.env.AWS_ACCESS_KEY_ID?.trim());
  const hasSecretKey = Boolean(process.env.AWS_SECRET_ACCESS_KEY?.trim());
  console.log(`Checking AWS S3 access (region=${cfg.region}, explicitKeyPair=${hasAccessKey && hasSecretKey})`);
  if (hasAccessKey !== hasSecretKey) {
    throw new Error('Both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set together.');
  }

  const adapter = new S3StorageAdapter(cfg);
  const health = await adapter.checkHealth();
  console.log(`HeadBucket OK for bucket(s): ${health.buckets.join(', ')}`);

  if (process.argv.includes('--probe')) {
    const testPath = `_healthcheck/${crypto.randomUUID()}.txt`;
    const bucket = adapter.from('screenshots');
    const up = await bucket.upload(testPath, Buffer.from('skytrack-s3-ok'), {
      contentType: 'text/plain',
      upsert: true,
    });
    if (up.error) throw new Error(`Probe upload failed: ${up.error.message}`);

    const signed = await bucket.createSignedUrl(testPath, 60);
    if (signed.error || !signed.data?.signedUrl) {
      throw new Error(`Probe presign failed: ${signed.error?.message ?? 'missing URL'}`);
    }
    const res = await fetch(signed.data.signedUrl);
    if (!res.ok) throw new Error(`Probe download failed with HTTP ${res.status}`);
    const text = await res.text();
    if (text !== 'skytrack-s3-ok') throw new Error('Probe content mismatch');

    const rm = await bucket.remove([testPath]);
    if (rm.error) throw new Error(`Probe cleanup failed: ${rm.error.message}`);
    console.log('Full S3 probe passed: upload, presigned GET, download, and delete all succeeded.');
  }
}

main().catch((err) => {
  console.error('AWS S3 check failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
