import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi.fn(async (_client: unknown, cmd: { input: { Bucket: string; Key: string } }, opts: { expiresIn: number }) =>
    `https://${cmd.input.Bucket}.s3.ap-south-1.amazonaws.com/${encodeURIComponent(cmd.input.Key)}?exp=${opts.expiresIn}`,
  ),
}));

import { getS3ConfigFromEnv, normalizeS3Key, S3StorageAdapter } from '../server/s3StorageAdapter';

describe('S3StorageAdapter', () => {
  let sendMock: ReturnType<typeof vi.fn>;
  let fakeClient: S3Client;

  beforeEach(() => {
    sendMock = vi.fn(async () => ({}));
    fakeClient = { send: sendMock } as unknown as S3Client;
  });

  it('normalizes keys and blocks path traversal', () => {
    expect(normalizeS3Key('/org_001\\user_1/shot.jpg')).toBe('org_001/user_1/shot.jpg');
    expect(() => normalizeS3Key('../secret')).toThrow();
    expect(() => normalizeS3Key('a/b/../c')).toThrow();
    expect(() => normalizeS3Key('')).toThrow();
  });

  it('prefixes keys when using a single shared bucket', async () => {
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      bucket: 'skytrack-private',
      client: fakeClient,
    });

    const up = await adapter.from('screenshots').upload('org_001/u1/a.jpg', Buffer.from('jpg'), { upsert: false });
    expect(up.error).toBeNull();
    expect(up.data?.path).toBe('org_001/u1/a.jpg');

    const sent = sendMock.mock.calls[0][0] as PutObjectCommand;
    expect(sent).toBeInstanceOf(PutObjectCommand);
    expect(sent.input.Bucket).toBe('skytrack-private');
    expect(sent.input.Key).toBe('screenshots/org_001/u1/a.jpg');
    expect(sent.input.IfNoneMatch).toBe('*');

    const signed = await adapter.from('chat-attachments').createSignedUrl('org_001/c1/doc.pdf', 3600);
    expect(signed.error).toBeNull();
    expect(signed.data?.signedUrl).toContain('chat-attachments%2Forg_001%2Fc1%2Fdoc.pdf');
    expect(signed.data?.signedUrl).toContain('exp=3600');
  });

  it('uses separate buckets without prefixes when configured', async () => {
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      screenshotsBucket: 'skytrack-shots',
      chatBucket: 'skytrack-chat',
      client: fakeClient,
    });

    expect(adapter.getBuckets()).toEqual(['skytrack-shots', 'skytrack-chat']);
    await adapter.from('chat-attachments').copy('org_1/a b.pdf', 'org_1/c.pdf');
    const cp = sendMock.mock.calls[0][0] as CopyObjectCommand;
    expect(cp).toBeInstanceOf(CopyObjectCommand);
    expect(cp.input.Bucket).toBe('skytrack-chat');
    expect(cp.input.Key).toBe('org_1/c.pdf');
    expect(cp.input.CopySource).toBe('skytrack-chat/org_1/a%20b.pdf');
  });

  it('deletes objects in batches and reports partial S3 errors', async () => {
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      bucket: 'skytrack-private',
      client: fakeClient,
    });

    const ok = await adapter.from('screenshots').remove(['org_1/a.jpg', 'org_1/b.jpg']);
    expect(ok.error).toBeNull();
    const del = sendMock.mock.calls[0][0] as DeleteObjectsCommand;
    expect(del).toBeInstanceOf(DeleteObjectsCommand);
    expect(del.input.Delete?.Objects).toEqual([
      { Key: 'screenshots/org_1/a.jpg' },
      { Key: 'screenshots/org_1/b.jpg' },
    ]);

    sendMock.mockResolvedValueOnce({ Errors: [{ Key: 'screenshots/org_1/a.jpg', Code: 'AccessDenied' }] });
    const fail = await adapter.from('screenshots').remove(['org_1/a.jpg']);
    expect(fail.error?.message).toContain('1 object');
  });

  it('returns 409-style error when upsert=false hits existing object', async () => {
    sendMock.mockRejectedValueOnce({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      bucket: 'skytrack-private',
      client: fakeClient,
    });
    const res = await adapter.from('screenshots').upload('org_1/a.jpg', Buffer.from('x'), { upsert: false });
    expect(res.error?.statusCode).toBe('409');
  });

  it('runs HeadBucket for checkHealth and validates env config', async () => {
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      bucket: 'skytrack-private',
      client: fakeClient,
    });
    const health = await adapter.checkHealth();
    expect(health).toEqual({ ok: true, buckets: ['skytrack-private'] });
    expect(sendMock.mock.calls[0][0]).toBeInstanceOf(HeadBucketCommand);

    expect(getS3ConfigFromEnv({})).toBeNull();
    expect(() => getS3ConfigFromEnv({ AWS_S3_BUCKET: 'b' })).toThrow(/AWS_REGION/);
    expect(getS3ConfigFromEnv({ AWS_REGION: 'ap-south-1', AWS_S3_BUCKET: 'b' })).toEqual({
      region: 'ap-south-1',
      bucket: 'b',
      screenshotsBucket: undefined,
      chatBucket: undefined,
      endpoint: undefined,
      forcePathStyle: false,
    });
    expect(
      getS3ConfigFromEnv({
        AWS_DEFAULT_REGION: 'eu-north-1',
        AWS_BUCKET: 'skytimetrack',
        AWS_USE_PATH_STYLE_ENDPOINT: 'false',
      }),
    ).toEqual({
      region: 'eu-north-1',
      bucket: 'skytimetrack',
      screenshotsBucket: undefined,
      chatBucket: undefined,
      endpoint: undefined,
      forcePathStyle: false,
    });
  });

  it('rejects unsupported logical buckets', async () => {
    const adapter = new S3StorageAdapter({
      region: 'ap-south-1',
      bucket: 'skytrack-private',
      client: fakeClient,
    });
    const res = await adapter.from('public').upload('a.jpg', Buffer.from('x'));
    expect(res.error).not.toBeNull();
  });
});
