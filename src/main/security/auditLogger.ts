import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AdminAccessLogEntry } from '@shared/types';
import { ensureDir } from '../storage/atomicFs';
import type { GoogleDriveClient } from '../google-drive/driveClient';

export class AdminAuditLogger {
  private readonly logFilePath: string;
  private adminLogsFolderId: string | null = null;
  private driveClient: GoogleDriveClient | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(userDataDir: string) {
    this.logFilePath = path.join(userDataDir, 'logs', 'admin_access.jsonl');
  }

  configureDriveTarget(driveClient: GoogleDriveClient, adminLogsFolderId: string | null): void {
    this.driveClient = driveClient;
    this.adminLogsFolderId = adminLogsFolderId;
  }

  async log(entry: Omit<AdminAccessLogEntry, 'id' | 'timestamp'>): Promise<AdminAccessLogEntry> {
    const fullEntry: AdminAccessLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...entry,
    };

    this.writeChain = this.writeChain
      .then(async () => {
        await ensureDir(path.dirname(this.logFilePath));
        await fs.promises.appendFile(this.logFilePath, `${JSON.stringify(fullEntry)}\n`, 'utf8');
        await this.syncEntryToDrive(fullEntry).catch(() => undefined);
      })
      .catch(() => undefined);

    await this.writeChain;
    return fullEntry;
  }

  private async syncEntryToDrive(entry: AdminAccessLogEntry): Promise<void> {
    if (!this.driveClient || !this.adminLogsFolderId) return;
    const monthFileName = `admin_access_${entry.timestamp.slice(0, 7)}.json`;
    const existing = await this.driveClient.findChildFileByName(
      this.adminLogsFolderId,
      monthFileName,
    );
    let currentEntries: AdminAccessLogEntry[] = [];
    if (existing) {
      try {
        const downloaded = await this.driveClient.downloadJson<AdminAccessLogEntry[]>(existing.id);
        if (Array.isArray(downloaded)) currentEntries = downloaded;
      } catch {
        currentEntries = [];
      }
    }
    const merged = [...currentEntries.slice(-999), entry];
    await this.driveClient.uploadJsonFile({
      parentId: this.adminLogsFolderId,
      name: monthFileName,
      data: merged,
      existingFileId: existing?.id,
    });
  }

  async getRecentLogs(limit = 200): Promise<AdminAccessLogEntry[]> {
    // Prefer Drive logs if available, merge with local jsonl
    const byId = new Map<string, AdminAccessLogEntry>();

    try {
      const raw = await fs.promises.readFile(this.logFilePath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as AdminAccessLogEntry;
          if (parsed.id) byId.set(parsed.id, parsed);
        } catch {
          // ignore malformed line
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }

    if (this.driveClient && this.adminLogsFolderId) {
      try {
        const files = await this.driveClient.listAllFiles({
          q: `'${this.adminLogsFolderId}' in parents and trashed = false`,
          orderBy: 'modifiedTime desc',
        });
        for (const file of files.slice(0, 3)) {
          const entries = await this.driveClient.downloadJson<AdminAccessLogEntry[]>(file.id);
          if (Array.isArray(entries)) {
            for (const item of entries) {
              if (item?.id) byId.set(item.id, item);
            }
          }
        }
      } catch {
        // fallback to local logs when offline
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit);
  }
}
