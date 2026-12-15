import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CryptoService, type SafeStorageAdapter } from '../src/main/security/cryptoService';
import { OfflineQueueService } from '../src/main/storage/offlineQueue';
import type { GoogleDriveClient } from '../src/main/google-drive/driveClient';
import type { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';

function createMockSafeStorage(available = true): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`MOCK_DPAPI:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8'),
    decryptString: (enc) => {
      const str = enc.toString('utf8');
      if (!str.startsWith('MOCK_DPAPI:')) throw new Error('Invalid mock blob');
      return Buffer.from(str.slice('MOCK_DPAPI:'.length), 'base64').toString('utf8');
    },
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

describe('CryptoService & OfflineQueueService', () => {
  it('retains failed uploads and deletes encrypted blobs after a transport succeeds', async () => {
    const dir = await makeTempDir();
    const queue = new OfflineQueueService(dir, new CryptoService(dir, createMockSafeStorage()));
    await queue.init();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    await queue.enqueue({ item: {
      id: 'transport-test', user_id: 'EMP001', device_id: 'DEV1', device_name: 'PC1',
      file_name: 'shot.jpg', local_date: '2026-12-15', captured_at: new Date().toISOString(),
      monitor: 1, width: 100, height: 100, size_bytes: jpeg.length, sha256: CryptoService.sha256Hex(jpeg),
    }, jpegBuffer: jpeg, maxStorageMb: 100, retentionDays: 7 });
    await expect(queue.flushTo(async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(queue.getPendingStats().count).toBe(1);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 1000000);
    try {
      await queue.flushTo(async (item, bytes) => {
        expect(item.user_id).toBe('EMP001');
        expect(bytes.equals(jpeg)).toBe(true);
      });
    } finally { clock.mockRestore(); }
    expect(queue.getPendingStats().count).toBe(0);
    await expect(fs.promises.access(path.join(dir, 'offline_queue', 'blobs', 'transport-test.bin'))).rejects.toThrow();
  });
  it('refuses plain-text storage if OS safeStorage is unavailable', async () => {
    const dir = await makeTempDir();
    const cryptoSvc = new CryptoService(dir, createMockSafeStorage(false));
    await expect(cryptoSvc.encryptSecretJson('secret.enc', { token: 'abc' })).rejects.toThrow(
      /unavailable/i,
    );
  });

  it('encrypts secrets and detects AES-256-GCM buffer tampering', async () => {
    const dir = await makeTempDir();
    const cryptoSvc = new CryptoService(dir, createMockSafeStorage(true));

    await cryptoSvc.encryptSecretJson('session.enc', { refresh_token: 'rt-123' });
    const rawOnDisk = await fs.promises.readFile(path.join(dir, 'security', 'session.enc'), 'utf8');
    expect(rawOnDisk).not.toContain('rt-123');

    const loaded = await cryptoSvc.decryptSecretJson<{ refresh_token: string }>('session.enc');
    expect(loaded?.refresh_token).toBe('rt-123');

    const plaintext = Buffer.from('JPEG_BINARY_DATA_EXAMPLE');
    const encrypted = await cryptoSvc.encryptBuffer(plaintext);
    const decrypted = await cryptoSvc.decryptBuffer(encrypted);
    expect(decrypted.equals(plaintext)).toBe(true);

    // Tamper with ciphertext byte
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    await expect(cryptoSvc.decryptBuffer(tampered)).rejects.toThrow();
  });

  it('stores offline screenshots encrypted, deduplicates, deletes after upload, and enforces storage quota', async () => {
    const dir = await makeTempDir();
    const cryptoSvc = new CryptoService(dir, createMockSafeStorage(true));
    const queue = new OfflineQueueService(dir, cryptoSvc);
    await queue.init();

    // Fake JPEG bytes starting with FF D8 FF E0
    const jpegHeader = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1024, 0x41)]);

    const enqueued = await queue.enqueue({
      item: {
        id: 'shot-1',
        user_id: 'EMP001',
        device_id: 'DEV1',
        device_name: 'PC1',
        file_name: '09-00-00_PC1_Display1.jpg',
        local_date: '2026-12-15',
        captured_at: '2026-12-15T03:30:00.000Z',
        monitor: 1,
        width: 1920,
        height: 1080,
        size_bytes: jpegHeader.length,
        sha256: CryptoService.sha256Hex(jpegHeader),
      },
      jpegBuffer: jpegHeader,
      maxStorageMb: 100,
      retentionDays: 7,
    });

    expect(enqueued).not.toBeNull();
    // Duplicate ID must be ignored
    const duplicate = await queue.enqueue({
      item: {
        id: 'shot-1',
        user_id: 'EMP001',
        device_id: 'DEV1',
        device_name: 'PC1',
        file_name: '09-00-00_PC1_Display1.jpg',
        local_date: '2026-12-15',
        captured_at: '2026-12-15T03:30:00.000Z',
        monitor: 1,
        width: 1920,
        height: 1080,
        size_bytes: jpegHeader.length,
        sha256: CryptoService.sha256Hex(jpegHeader),
      },
      jpegBuffer: jpegHeader,
      maxStorageMb: 100,
      retentionDays: 7,
    });
    expect(duplicate).toBeNull();

    const blobPath = path.join(dir, 'offline_queue', 'blobs', 'shot-1.bin');
    const diskBlob = await fs.promises.readFile(blobPath);
    // Verify JPEG magic header is NOT plain-text on disk
    expect(diskBlob.subarray(0, 4).equals(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);

    // Flush via mock Drive & provisioner
    let uploadCalls = 0;
    const uploadedRecords: string[] = [];

    const mockDrive = {
      findChildByAppProperty: async () => null,
      uploadBinaryFile: async (params: { buffer: Buffer }) => {
        uploadCalls += 1;
        expect(params.buffer.equals(jpegHeader)).toBe(true);
        return { id: 'drive-file-1', name: '09-00-00_PC1_Display1.jpg' };
      },
    } as unknown as GoogleDriveClient;

    const mockProvisioner = {
      ensureDateFolderPath: async () => 'day-folder-id',
    } as unknown as WorkspaceProvisioner;

    const result = await queue.flush({
      drive: mockDrive,
      provisioner: mockProvisioner,
      employeeFolderId: 'emp-folder-1',
      timeZone: 'Asia/Kolkata',
      onUploaded: async (rec) => {
        uploadedRecords.push(rec.google_drive_file_id);
      },
    });

    expect(result).toEqual({ uploaded: 1, failed: 0 });
    expect(uploadCalls).toBe(1);
    expect(uploadedRecords).toEqual(['drive-file-1']);
    expect(queue.getPendingStats().count).toBe(0);
    await expect(fs.promises.access(blobPath)).rejects.toThrow();

    // Test quota eviction: 10MB cap, enqueue two 6MB items -> oldest evicted
    const bigBuf = Buffer.alloc(6 * 1024 * 1024, 0x22);
    await queue.enqueue({
      item: {
        id: 'big-1',
        user_id: 'EMP001',
        device_id: 'DEV1',
        device_name: 'PC1',
        file_name: 'big1.jpg',
        local_date: '2026-12-15',
        captured_at: '2026-12-15T04:00:00.000Z',
        monitor: 1,
        width: 1920,
        height: 1080,
        size_bytes: bigBuf.length,
        sha256: 'hash1',
      },
      jpegBuffer: bigBuf,
      maxStorageMb: 10,
      retentionDays: 7,
    });
    await queue.enqueue({
      item: {
        id: 'big-2',
        user_id: 'EMP001',
        device_id: 'DEV1',
        device_name: 'PC1',
        file_name: 'big2.jpg',
        local_date: '2026-12-15',
        captured_at: '2026-12-15T04:05:00.000Z',
        monitor: 1,
        width: 1920,
        height: 1080,
        size_bytes: bigBuf.length,
        sha256: 'hash2',
      },
      jpegBuffer: bigBuf,
      maxStorageMb: 10,
      retentionDays: 7,
    });

    expect(queue.getPendingStats().count).toBe(1);
    expect(queue.getItemsSnapshot()[0]?.id).toBe('big-2');
  });
});
