import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LocalDiskStorageAdapter, guessMimeType } from '../server/storageAdapter';
import { SCHEMA_META } from '../server/schemaMeta';

describe('Plesk server schemaMeta', () => {
  it('contains all 54 MariaDB tables and key foreign keys', () => {
    const names = Object.keys(SCHEMA_META);
    expect(names.length).toBe(54);
    expect(SCHEMA_META.organizations.pk).toEqual(['id']);
    expect(SCHEMA_META.approved_users.booleans).toContain('is_hr');
    expect(SCHEMA_META.workspace_settings.jsons).toContain('blocked_urls');
    expect(SCHEMA_META.user_sessions.fks.some((f) => f.refTable === 'approved_users')).toBe(true);
    expect(SCHEMA_META.live_screen_sessions.fks.some((f) => f.col === 'admin_session')).toBe(true);
    expect(SCHEMA_META.break_sessions.virtuals).toContain('active_break_key');
  });
});

describe('LocalDiskStorageAdapter', () => {
  let tmpDir: string;
  let storage: LocalDiskStorageAdapter;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'skytrack-storage-'));
    storage = new LocalDiskStorageAdapter({
      rootDir: tmpDir,
      publicBaseUrl: 'https://skytrack.vmsaccounts.com',
      signingSecret: 'test-secret-value-at-least-32-chars-long',
    });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('uploads, reads ranges, copies, and removes files safely', async () => {
    const bucket = storage.from('screenshots');
    const data = Buffer.from('0123456789abcdef');
    const up = await bucket.upload('org_001/user_1/shot.jpg', data, { upsert: true });
    expect(up.error).toBeNull();

    const full = await storage.readObjectRange('screenshots', 'org_001/user_1/shot.jpg');
    expect(full?.status).toBe(200);
    expect(full?.bytes.toString()).toBe('0123456789abcdef');

    const partial = await storage.readObjectRange('screenshots', 'org_001/user_1/shot.jpg', 'bytes=4-7');
    expect(partial?.status).toBe(206);
    expect(partial?.bytes.toString()).toBe('4567');
    expect(partial?.totalSize).toBe(16);

    const cp = await bucket.copy('org_001/user_1/shot.jpg', 'org_001/user_1/shot-copy.jpg');
    expect(cp.error).toBeNull();

    const rm = await bucket.remove(['org_001/user_1/shot.jpg', 'org_001/user_1/shot-copy.jpg']);
    expect(rm.error).toBeNull();

    const missing = await storage.readObjectRange('screenshots', 'org_001/user_1/shot.jpg');
    expect(missing).toBeNull();
  });

  it('blocks path traversal and unsupported buckets', async () => {
    const res = await storage.from('screenshots').upload('../escape.txt', Buffer.from('bad'));
    expect(res.error).not.toBeNull();
    const badBucket = await storage.from('other').upload('a.txt', Buffer.from('bad'));
    expect(badBucket.error).not.toBeNull();
  });

  it('signs and verifies download and upload tokens strictly', async () => {
    const signed = await storage.from('chat-attachments').createSignedUrl('org_001/c1/doc.pdf', 60);
    expect(signed.error).toBeNull();
    const token = new URL(signed.data!.signedUrl).searchParams.get('token')!;
    expect(storage.verifyToken(token, 'download')?.objectPath).toBe('org_001/c1/doc.pdf');
    expect(storage.verifyToken(token, 'upload')).toBeNull();
    expect(storage.verifyToken(token + 'x', 'download')).toBeNull();

    const expired = storage.signToken({
      op: 'download',
      bucket: 'chat-attachments',
      objectPath: 'org_001/c1/doc.pdf',
      exp: Date.now() - 1000,
    });
    expect(storage.verifyToken(expired, 'download')).toBeNull();
  });

  it('guesses common MIME types', () => {
    expect(guessMimeType('a/b.jpg')).toBe('image/jpeg');
    expect(guessMimeType('a/b.pdf')).toBe('application/pdf');
    expect(guessMimeType('a/b.unknownext')).toBe('application/octet-stream');
  });
});
