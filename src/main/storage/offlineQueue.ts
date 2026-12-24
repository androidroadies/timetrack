import fs from 'node:fs';
import path from 'node:path';
import { getLocalDateParts } from '@shared/time';
import type { OfflineQueueItem, ScreenshotRecord } from '@shared/types';
import { AuthRevokedError, NetworkUnavailableError } from '../auth/oauthService';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import type { WorkspaceProvisioner } from '../google-drive/workspaceProvisioner';
import { CryptoService } from '../security/cryptoService';
import { atomicWriteFile, atomicWriteJson, ensureDir, readJsonFile } from './atomicFs';

const MAX_BACKOFF_SECONDS = 900;

export class OfflineQueueService {
  private readonly queueDir: string;
  private readonly blobsDir: string;
  private readonly manifestPath: string;
  private readonly uploadedLedgerPath: string;
  private readonly crypto: CryptoService;

  private items: OfflineQueueItem[] = [];
  private uploadedIds = new Set<string>();
  private flushPromise: Promise<{ uploaded: number; failed: number }> | null = null;
  private mutateChain: Promise<void> = Promise.resolve();

  constructor(userDataDir: string, crypto: CryptoService) {
    this.queueDir = path.join(userDataDir, 'offline_queue');
    this.blobsDir = path.join(this.queueDir, 'blobs');
    this.manifestPath = path.join(this.queueDir, 'queue.json');
    this.uploadedLedgerPath = path.join(this.queueDir, 'uploaded_ids.json');
    this.crypto = crypto;
  }

  async init(): Promise<void> {
    await ensureDir(this.blobsDir);
    const savedQueue = await readJsonFile<OfflineQueueItem[]>(this.manifestPath);
    if (Array.isArray(savedQueue)) {
      this.items = savedQueue;
    }
    const savedLedger = await readJsonFile<string[]>(this.uploadedLedgerPath);
    if (Array.isArray(savedLedger)) {
      this.uploadedIds = new Set(savedLedger);
    }
  }

  getPendingStats(): { count: number; totalBytes: number } {
    let totalBytes = 0;
    for (const item of this.items) {
      totalBytes += item.size_bytes;
    }
    return { count: this.items.length, totalBytes };
  }

  getItemsSnapshot(): OfflineQueueItem[] {
    return this.items.map((item) => ({ ...item }));
  }

  hasUploadedOrQueued(id: string): boolean {
    return this.uploadedIds.has(id) || this.items.some((i) => i.id === id);
  }

  async enqueue(params: {
    item: Omit<OfflineQueueItem, 'blob_file' | 'attempts' | 'next_retry_at' | 'created_at'>;
    jpegBuffer: Buffer;
    maxStorageMb: number;
    retentionDays: number;
  }): Promise<OfflineQueueItem | null> {
    if (this.hasUploadedOrQueued(params.item.id)) {
      return null;
    }

    let inserted: OfflineQueueItem | null = null;
    await this.runSerialized(async () => {
      if (this.hasUploadedOrQueued(params.item.id)) {
        return;
      }
      const encrypted = await this.crypto.encryptBuffer(params.jpegBuffer);
      const blobFile = `${params.item.id}.bin`;
      const blobPath = path.join(this.blobsDir, blobFile);
      await atomicWriteFile(blobPath, encrypted);

      const queueEntry: OfflineQueueItem = {
        ...params.item,
        blob_file: blobFile,
        attempts: 0,
        next_retry_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      };
      this.items.push(queueEntry);
      await this.enforceRetentionAndQuotaInternal(params.maxStorageMb, params.retentionDays);
      await this.persistManifestInternal();
      inserted = queueEntry;
    });

    return inserted;
  }

  async enforceRetentionAndQuota(maxStorageMb: number, retentionDays: number): Promise<void> {
    await this.runSerialized(async () => {
      await this.enforceRetentionAndQuotaInternal(maxStorageMb, retentionDays);
      await this.persistManifestInternal();
    });
  }

  /** Flush to a non-Drive transport using the same encrypted queue and retry ledger. */
  async flushTo(upload: (item: OfflineQueueItem, jpeg: Buffer) => Promise<void>): Promise<void> {
    if (this.flushPromise) {
      await this.flushPromise;
      return;
    }
    let firstError: unknown;
    const run = (async () => {
      let uploaded = 0;
      let failed = 0;
      for (const item of [...this.items]) {
        if (Date.parse(item.next_retry_at) > Date.now()) continue;
        if (this.uploadedIds.has(item.id)) {
          await this.removeItemAndBlob(item.id, item.blob_file);
          continue;
        }
        let encrypted: Buffer;
        try {
          encrypted = await fs.promises.readFile(path.join(this.blobsDir, item.blob_file));
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
            await this.removeItemAndBlob(item.id, item.blob_file);
            continue;
          }
          failed += 1;
          firstError ??= err;
          await this.markFailedAttempt(item.id, err instanceof Error ? err.message : 'Blob read failed');
          continue;
        }
        let jpeg: Buffer;
        try {
          jpeg = await this.crypto.decryptBuffer(encrypted);
        } catch (err) {
          failed += 1;
          await this.markFailedAttempt(item.id, err instanceof Error ? err.message : 'Decrypt failed');
          continue;
        }
        try {
          await upload(item, jpeg);
          await this.markUploadedAndDeleteBlob(item.id, item.blob_file);
          uploaded += 1;
        } catch (err) {
          failed += 1;
          await this.markFailedAttempt(item.id, err instanceof Error ? err.message : 'Upload failed');
          firstError = err;
          break;
        }
      }
      return { uploaded, failed };
    })();
    this.flushPromise = run.finally(() => {
      this.flushPromise = null;
    });
    await this.flushPromise;
    if (firstError) throw firstError;
  }

  private async enforceRetentionAndQuotaInternal(
    maxStorageMb: number,
    retentionDays: number,
  ): Promise<void> {
    const cutoffMs = Date.now() - retentionDays * 86_400_000;
    const retained: OfflineQueueItem[] = [];

    for (const item of this.items) {
      const createdMs = Date.parse(item.created_at);
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) {
        await this.deleteBlob(item.blob_file);
      } else {
        retained.push(item);
      }
    }

    const maxBytes = Math.max(10, maxStorageMb) * 1024 * 1024;
    let totalBytes = retained.reduce((sum, i) => sum + i.size_bytes, 0);
    while (totalBytes > maxBytes && retained.length > 0) {
      const evicted = retained.shift();
      if (evicted) {
        totalBytes -= evicted.size_bytes;
        await this.deleteBlob(evicted.blob_file);
      }
    }

    this.items = retained;
  }

  async flush(params: {
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    employeeFolderId: string;
    timeZone: string;
    forceRetryAll?: boolean;
    onUploaded: (record: ScreenshotRecord, localDate: string) => Promise<void>;
  }): Promise<{ uploaded: number; failed: number }> {
    if (this.flushPromise) {
      return this.flushPromise;
    }
    this.flushPromise = this.performFlush(params).finally(() => {
      this.flushPromise = null;
    });
    return this.flushPromise;
  }

  private async performFlush(params: {
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    employeeFolderId: string;
    timeZone: string;
    forceRetryAll?: boolean;
    onUploaded: (record: ScreenshotRecord, localDate: string) => Promise<void>;
  }): Promise<{ uploaded: number; failed: number }> {
    let uploaded = 0;
    let failed = 0;
    const snapshot = [...this.items];

    for (const item of snapshot) {
      if (!params.forceRetryAll && Date.parse(item.next_retry_at) > Date.now()) {
        continue;
      }

      // Skip already recorded IDs (deduplication)
      if (this.uploadedIds.has(item.id)) {
        await this.removeItemAndBlob(item.id, item.blob_file);
        continue;
      }

      const blobPath = path.join(this.blobsDir, item.blob_file);
      let encryptedBlob: Buffer;
      try {
        encryptedBlob = await fs.promises.readFile(blobPath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          await this.removeItemAndBlob(item.id, item.blob_file);
          continue;
        }
        throw err;
      }

      let jpegBuffer: Buffer;
      try {
        jpegBuffer = await this.crypto.decryptBuffer(encryptedBlob);
      } catch (err) {
        failed += 1;
        await this.markFailedAttempt(
          item.id,
          err instanceof Error ? err.message : 'Failed to decrypt offline screenshot',
        );
        continue;
      }

      try {
        const [year = '2026', month = '01', day = '01'] = item.local_date.split('-');
        const parts = {
          ...getLocalDateParts(new Date(item.captured_at), params.timeZone),
          year,
          month,
          day,
          dateKey: item.local_date,
        };
        const dayFolderId = await params.provisioner.ensureDateFolderPath(
          params.employeeFolderId,
          parts,
        );

        // Remote deduplication check: prevent uploading twice if prior request succeeded before ack
        const existingRemote = await params.drive.findChildByAppProperty(
          dayFolderId,
          'screenshotId',
          item.id,
        );

        const driveFile =
          existingRemote ??
          (await params.drive.uploadBinaryFile({
            parentId: dayFolderId,
            name: item.file_name,
            mimeType: 'image/jpeg',
            buffer: jpegBuffer,
            appProperties: {
              screenshotId: item.id,
              deviceId: item.device_id,
              userId: item.user_id,
              sha256: item.sha256,
            },
          }));

        const record: ScreenshotRecord = {
          id: item.id,
          user_id: item.user_id,
          device_id: item.device_id,
          device_name: item.device_name,
          file_name: item.file_name,
          google_drive_file_id: driveFile.id,
          captured_at: item.captured_at,
          uploaded_at: new Date().toISOString(),
          monitor: item.monitor,
          status: 'uploaded',
          width: item.width,
          height: item.height,
          size_bytes: item.size_bytes,
          sha256: item.sha256,
        };

        await params.onUploaded(record, item.local_date);
        await this.markUploadedAndDeleteBlob(item.id, item.blob_file);
        uploaded += 1;
      } catch (err) {
        if (err instanceof AuthRevokedError || err instanceof NetworkUnavailableError) {
          await this.markFailedAttempt(item.id, err.message);
          throw err;
        }
        failed += 1;
        await this.markFailedAttempt(
          item.id,
          err instanceof Error ? err.message : 'Screenshot upload failed',
        );
      }
    }

    return { uploaded, failed };
  }

  private async markUploadedAndDeleteBlob(itemId: string, blobFile: string): Promise<void> {
    await this.runSerialized(async () => {
      this.uploadedIds.add(itemId);
      // Keep ledger bounded to last 5000 IDs
      if (this.uploadedIds.size > 5000) {
        const trimmed = Array.from(this.uploadedIds).slice(-4000);
        this.uploadedIds = new Set(trimmed);
      }
      this.items = this.items.filter((i) => i.id !== itemId);
      await this.deleteBlob(blobFile);
      await this.persistManifestInternal();
      await atomicWriteJson(this.uploadedLedgerPath, Array.from(this.uploadedIds));
    });
  }

  private async removeItemAndBlob(itemId: string, blobFile: string): Promise<void> {
    await this.runSerialized(async () => {
      this.items = this.items.filter((i) => i.id !== itemId);
      await this.deleteBlob(blobFile);
      await this.persistManifestInternal();
    });
  }

  private async markFailedAttempt(itemId: string, errorMessage: string): Promise<void> {
    await this.runSerialized(async () => {
      const target = this.items.find((i) => i.id === itemId);
      if (!target) return;
      target.attempts += 1;
      target.last_error = errorMessage;
      const delaySec = Math.min(MAX_BACKOFF_SECONDS, 15 * 2 ** Math.min(6, target.attempts - 1));
      target.next_retry_at = new Date(Date.now() + delaySec * 1000).toISOString();
      await this.persistManifestInternal();
    });
  }

  private async deleteBlob(blobFile: string): Promise<void> {
    const blobPath = path.join(this.blobsDir, blobFile);
    await fs.promises.unlink(blobPath).catch(() => undefined);
  }

  private async persistManifestInternal(): Promise<void> {
    await atomicWriteJson(this.manifestPath, this.items);
  }

  private async runSerialized(fn: () => Promise<void>): Promise<void> {
    this.mutateChain = this.mutateChain.then(fn, fn);
    await this.mutateChain;
  }
}
