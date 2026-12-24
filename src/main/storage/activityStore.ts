import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DRIVE_FILE_NAMES } from '@shared/constants';
import { dailyActivityRecordSchema } from '@shared/schemas';
import { getLocalDateParts } from '@shared/time';
import type {
  DailyActivityRecord,
  EmployeeStatusRecord,
  MonitoringStatus,
  ScreenshotRecord,
  TimeSegment,
} from '@shared/types';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import type { WorkspaceProvisioner } from '../google-drive/workspaceProvisioner';
import { atomicWriteJson, readJsonFile } from './atomicFs';
import type { DeviceIdentity } from './deviceIdentity';

export function recalculateActivityTotals(
  record: DailyActivityRecord,
  nowMs: number = Date.now(),
): {
  monitored_seconds: number;
  idle_seconds: number;
  manual_pause_seconds: number;
  system_pause_seconds: number;
} {
  let monitored = 0;
  let idle = 0;
  let manualPause = 0;
  let systemPause = 0;

  for (const seg of record.segments) {
    const dur = seg.end_at
      ? seg.duration_seconds
      : Math.max(0, Math.floor((nowMs - Date.parse(seg.start_at)) / 1000));

    if (seg.type === 'monitoring') monitored += dur;
    else if (seg.type === 'idle') idle += dur;
    else if (seg.type === 'paused_manual') manualPause += dur;
    else if (seg.type === 'paused_system') systemPause += dur;
  }

  return {
    monitored_seconds: monitored,
    idle_seconds: idle,
    manual_pause_seconds: manualPause,
    system_pause_seconds: systemPause,
  };
}

export function mergeDailyActivities(records: DailyActivityRecord[]): DailyActivityRecord | null {
  if (records.length === 0) return null;
  const base = records[0]!;
  const screenshotMap = new Map<string, ScreenshotRecord>();
  const segmentMap = new Map<string, TimeSegment>();

  let monitoredTotal = 0;
  let idleTotal = 0;
  let manualPauseTotal = 0;
  let systemPauseTotal = 0;

  for (const rec of records) {
    monitoredTotal += rec.monitored_seconds;
    idleTotal += rec.idle_seconds ?? 0;
    manualPauseTotal += rec.manual_pause_seconds;
    systemPauseTotal += rec.system_pause_seconds;
    for (const seg of rec.segments) {
      segmentMap.set(seg.id, seg);
    }
    for (const shot of rec.screenshots) {
      const existing = screenshotMap.get(shot.id);
      if (!existing || shot.status === 'uploaded') {
        screenshotMap.set(shot.id, shot);
      }
    }
  }

  const screenshots = Array.from(screenshotMap.values()).sort((a, b) =>
    a.captured_at.localeCompare(b.captured_at),
  );
  const segments = Array.from(segmentMap.values()).sort((a, b) =>
    a.start_at.localeCompare(b.start_at),
  );

  return {
    date: base.date,
    timezone: base.timezone,
    user_id: base.user_id,
    device_id: records.length === 1 ? base.device_id : 'MULTIPLE',
    device_name: records.length === 1 ? base.device_name : `${records.length} Devices`,
    os: base.os,
    monitored_seconds: monitoredTotal,
    idle_seconds: idleTotal,
    active_input_seconds: records.reduce((sum, rec) => sum + (rec.active_input_seconds ?? 0), 0),
    manual_pause_seconds: manualPauseTotal,
    system_pause_seconds: systemPauseTotal,
    screenshots_count: screenshots.length,
    segments,
    screenshots,
    updated_at: new Date().toISOString(),
  };
}

export class ActivityStore {
  private readonly baseDir: string;
  private readonly device: DeviceIdentity;
  private currentRecord: DailyActivityRecord | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(userDataDir: string, device: DeviceIdentity) {
    this.baseDir = path.join(userDataDir, 'activity');
    this.device = device;
  }

  private getLocalFilePath(userId: string, dateKey: string): string {
    return path.join(this.baseDir, userId, `${dateKey}_${this.device.device_id}.json`);
  }

  /** Completed days are kept locally until the server acknowledges their contents. */
  async pendingHistory(userId: string, today: string, earliestDay: string): Promise<Array<{
    record: DailyActivityRecord; fingerprint: string;
  }>> {
    const dir = path.join(this.baseDir, userId);
    const files = await fs.promises.readdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    const suffix = `_${this.device.device_id}.json`;
    const days = files.filter(name => name.endsWith(suffix))
      .map(name => name.slice(0, -suffix.length))
      .filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= earliestDay && day < today)
      .sort();
    const pending: Array<{ record: DailyActivityRecord; fingerprint: string }> = [];
    for (const day of days) {
      const file = this.getLocalFilePath(userId, day);
      const readRecoverable = async <T>(target: string): Promise<T | null> => {
        try {
          return await readJsonFile<T>(target);
        } catch (err) {
          if (err instanceof SyntaxError) return null;
          throw err;
        }
      };
      const raw = await readRecoverable<unknown>(file);
      const parsed = dailyActivityRecordSchema.safeParse(raw);
      if (!parsed.success || parsed.data.user_id !== userId ||
          parsed.data.device_id !== this.device.device_id || parsed.data.date !== day) continue;
      const fingerprint = crypto.createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
      const marker = await readRecoverable<string>(file + '.synced');
      if (marker === fingerprint) continue;
      const record = parsed.data;
      // Recover an open segment left by a crash using the last persisted timestamp.
      record.segments = record.segments.map(seg => {
        if (seg.end_at !== null) return seg;
        const start = Date.parse(seg.start_at);
        const end = Math.max(start, Date.parse(record.updated_at) || start);
        return { ...seg, end_at: new Date(end).toISOString(), duration_seconds: Math.floor((end - start) / 1000) };
      });
      Object.assign(record, recalculateActivityTotals(record));
      pending.push({ record, fingerprint });
    }
    return pending;
  }

  async acknowledgeHistory(userId: string, day: string, fingerprint: string): Promise<void> {
    await atomicWriteJson(this.getLocalFilePath(userId, day) + '.synced', fingerprint);
  }

  async loadOrCreateToday(userId: string, timeZone: string, now = new Date()): Promise<DailyActivityRecord> {
    const parts = getLocalDateParts(now, timeZone);
    if (
      this.currentRecord &&
      this.currentRecord.user_id === userId &&
      this.currentRecord.date === parts.dateKey
    ) {
      return this.currentRecord;
    }

    const filePath = this.getLocalFilePath(userId, parts.dateKey);
    const existing = await readJsonFile<unknown>(filePath);
    if (existing) {
      const parsed = dailyActivityRecordSchema.safeParse(existing);
      if (parsed.success) {
        // Close any leftover open segment from an unexpected crash/shutdown cleanly
        const fixedSegments = parsed.data.segments.map((seg) => {
          if (seg.end_at !== null) return seg;
          const fallbackEnd = parsed.data.updated_at || new Date().toISOString();
          const dur = Math.max(
            0,
            Math.floor((Date.parse(fallbackEnd) - Date.parse(seg.start_at)) / 1000),
          );
          return { ...seg, end_at: fallbackEnd, duration_seconds: dur };
        });
        this.currentRecord = {
          ...parsed.data,
          segments: fixedSegments,
        };
        const totals = recalculateActivityTotals(this.currentRecord, now.getTime());
        this.currentRecord = { ...this.currentRecord, ...totals };
        await this.persistCurrent();
        return this.currentRecord;
      }
    }

    this.currentRecord = {
      date: parts.dateKey,
      timezone: timeZone,
      user_id: userId,
      device_id: this.device.device_id,
      device_name: this.device.device_name,
      os: this.device.os,
      monitored_seconds: 0,
      idle_seconds: 0,
      active_input_seconds: 0,
      last_input_at: null,
      manual_pause_seconds: 0,
      system_pause_seconds: 0,
      screenshots_count: 0,
      segments: [],
      screenshots: [],
      updated_at: now.toISOString(),
    };
    await this.persistCurrent();
    return this.currentRecord;
  }

  getSnapshot(nowMs = Date.now()): DailyActivityRecord | null {
    if (!this.currentRecord) return null;
    const totals = recalculateActivityTotals(this.currentRecord, nowMs);
    return {
      ...this.currentRecord,
      ...totals,
      screenshots_count: this.currentRecord.screenshots.length,
    };
  }

  async openSegment(
    userId: string,
    timeZone: string,
    type: TimeSegment['type'],
    reason?: string,
    now = new Date(),
    pauseReason?: string,
    breakTypeId?: string,
  ): Promise<DailyActivityRecord> {
    const rec = await this.loadOrCreateToday(userId, timeZone, now);
    this.closeOpenSegmentSync(rec, now);
    rec.segments.push({
      id: `${this.device.device_id}_${crypto.randomUUID()}`,
      type,
      start_at: now.toISOString(),
      end_at: null,
      duration_seconds: 0,
      ...(reason ? { reason } : {}),
      ...(pauseReason ? { pause_reason: pauseReason } : {}),
      ...(breakTypeId ? { break_type_id: breakTypeId } : {}),
    });
    const totals = recalculateActivityTotals(rec, now.getTime());
    Object.assign(rec, totals, { updated_at: now.toISOString() });
    await this.persistCurrent();
    return rec;
  }

  async splitOpenSegmentToIdle(
    userId: string,
    timeZone: string,
    idleStartedAt: Date,
    now = new Date(),
  ): Promise<DailyActivityRecord> {
    const rec = await this.loadOrCreateToday(userId, timeZone, now);
    const open = [...rec.segments].reverse().find((seg) => seg.end_at === null);
    if (open?.type === 'idle') return rec;

    let splitMs = now.getTime();
    if (open && open.type === 'monitoring') {
      const startMs = Date.parse(open.start_at);
      splitMs = Math.max(startMs, Math.min(now.getTime(), idleStartedAt.getTime()));
      open.end_at = new Date(splitMs).toISOString();
      open.duration_seconds = Math.max(0, Math.floor((splitMs - startMs) / 1000));
    } else if (open) {
      this.closeOpenSegmentSync(rec, now);
    }

    rec.segments.push({
      id: `${this.device.device_id}_${crypto.randomUUID()}`,
      type: 'idle',
      start_at: new Date(splitMs).toISOString(),
      end_at: null,
      duration_seconds: 0,
      reason: 'inactivity',
    });
    const totals = recalculateActivityTotals(rec, now.getTime());
    Object.assign(rec, totals, { updated_at: now.toISOString() });
    await this.persistCurrent();
    return rec;
  }

  /**
   * Accumulates privacy-safe OS input activity seconds without recording keystrokes or coordinates.
   */
  recordInputActivity(seconds: number, lastInputAt: string): void {
    if (!this.currentRecord || seconds <= 0) return;
    this.currentRecord.active_input_seconds =
      (this.currentRecord.active_input_seconds ?? 0) + Math.floor(seconds);
    this.currentRecord.last_input_at = lastInputAt;
  }

  async closeActiveSegment(userId: string, timeZone: string, now = new Date()): Promise<DailyActivityRecord> {
    const rec = await this.loadOrCreateToday(userId, timeZone, now);
    this.closeOpenSegmentSync(rec, now);
    const totals = recalculateActivityTotals(rec, now.getTime());
    Object.assign(rec, totals, { updated_at: now.toISOString() });
    await this.persistCurrent();
    return rec;
  }

  async recordCheckout(userId: string, timeZone: string, now: Date, reason?: string): Promise<void> {
    const current = await this.loadOrCreateToday(userId, timeZone, now);
    const record = { ...current, segments: current.segments.map(segment => ({ ...segment })) };
    this.closeOpenSegmentSync(record, now);
    record.segments.push({
      id: `${this.device.device_id}_${crypto.randomUUID()}`,
      type: 'idle',
      start_at: now.toISOString(),
      end_at: now.toISOString(),
      duration_seconds: 0,
      reason: 'user_checked_out',
      ...(reason ? { checkout_reason: reason } : {}),
    });
    Object.assign(record, recalculateActivityTotals(record, now.getTime()), { updated_at: now.toISOString() });
    await this.enqueueWrite(this.getLocalFilePath(userId, record.date), record);
    this.currentRecord = record;
  }

  async closeCurrentSegment(now = new Date()): Promise<void> {
    if (!this.currentRecord) return;
    this.closeOpenSegmentSync(this.currentRecord, now);
    Object.assign(this.currentRecord, recalculateActivityTotals(this.currentRecord, now.getTime()), { updated_at: now.toISOString() });
    await this.persistCurrent();
  }

  private closeOpenSegmentSync(rec: DailyActivityRecord, now: Date): void {
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    for (let i = rec.segments.length - 1; i >= 0; i--) {
      const seg = rec.segments[i];
      if (seg && seg.end_at === null) {
        seg.end_at = nowIso;
        seg.duration_seconds = Math.max(0, Math.floor((nowMs - Date.parse(seg.start_at)) / 1000));
        break;
      }
    }
  }

  async upsertScreenshotRecord(
    userId: string,
    timeZone: string,
    shot: ScreenshotRecord,
    dateKeyOverride?: string,
  ): Promise<void> {
    const shotDate =
      dateKeyOverride ?? getLocalDateParts(new Date(shot.captured_at), timeZone).dateKey;
    const todayParts = getLocalDateParts(new Date(), timeZone);

    if (shotDate === todayParts.dateKey) {
      const rec = await this.loadOrCreateToday(userId, timeZone);
      const idx = rec.screenshots.findIndex((s) => s.id === shot.id);
      if (idx >= 0) {
        rec.screenshots[idx] = shot;
      } else {
        rec.screenshots.push(shot);
      }
      rec.screenshots_count = rec.screenshots.length;
      rec.updated_at = new Date().toISOString();
      await this.persistCurrent();
      return;
    }

    // Historical day record update (e.g. offline queue flushed next day!)
    const histPath = this.getLocalFilePath(userId, shotDate);
    const existingRaw = await readJsonFile<unknown>(histPath);
    const parsed = existingRaw ? dailyActivityRecordSchema.safeParse(existingRaw) : null;
    const rec: DailyActivityRecord = parsed?.success
      ? parsed.data
      : {
          date: shotDate,
          timezone: timeZone,
          user_id: userId,
          device_id: this.device.device_id,
          device_name: this.device.device_name,
          os: this.device.os,
          monitored_seconds: 0,
          idle_seconds: 0,
          manual_pause_seconds: 0,
          system_pause_seconds: 0,
          screenshots_count: 0,
          segments: [],
          screenshots: [],
          updated_at: new Date().toISOString(),
        };

    const idx = rec.screenshots.findIndex((s) => s.id === shot.id);
    if (idx >= 0) rec.screenshots[idx] = shot;
    else rec.screenshots.push(shot);
    rec.screenshots_count = rec.screenshots.length;
    rec.updated_at = new Date().toISOString();
    await this.enqueueWrite(histPath, rec);
  }

  async recordAppUsage(
    userId: string,
    timeZone: string,
    name: string,
    type: 'app' | 'url',
    seconds: number,
    category: 'productive' | 'neutral' | 'unproductive' = 'neutral',
  ): Promise<void> {
    if (seconds <= 0 || !name.trim()) return;
    const rec = await this.loadOrCreateToday(userId, timeZone);
    if (!rec.app_usage) {
      rec.app_usage = [];
    }
    const normalized = name.trim();
    const existing = rec.app_usage.find(
      (item) => item.type === type && item.name.toLowerCase() === normalized.toLowerCase(),
    );
    if (existing) {
      existing.duration_seconds += seconds;
    } else {
      rec.app_usage.push({
        id: `${type}:${normalized.toLowerCase()}`,
        name: normalized,
        type,
        duration_seconds: seconds,
        category,
      });
    }
    rec.updated_at = new Date().toISOString();
  }

  async persistCurrent(): Promise<void> {
    if (!this.currentRecord) return;
    const snap = this.getSnapshot();
    if (!snap) return;
    snap.updated_at = new Date().toISOString();
    const targetPath = this.getLocalFilePath(snap.user_id, snap.date);
    await this.enqueueWrite(targetPath, snap);
  }

  private async enqueueWrite(filePath: string, data: DailyActivityRecord): Promise<void> {
    const write = this.writeChain.then(() => atomicWriteJson(filePath, data));
    this.writeChain = write.catch(() => undefined);
    await write;
  }

  async syncToDrive(params: {
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    employeeFolderId: string;
    userId: string;
    timeZone: string;
    status: MonitoringStatus;
    lastScreenshotAt: string | null;
  }): Promise<void> {
    const now = new Date();
    const rec = await this.loadOrCreateToday(params.userId, params.timeZone, now);
    const snap = this.getSnapshot(now.getTime()) ?? rec;
    const parts = getLocalDateParts(now, params.timeZone);

    // 1. Device-specific status_<device_id>.json (zero multi-device collision)
    const statusPayload: EmployeeStatusRecord = {
      user_id: params.userId,
      device_id: this.device.device_id,
      device_name: this.device.device_name,
      os: this.device.os,
      status: params.status,
      last_seen: now.toISOString(),
      last_screenshot: params.lastScreenshotAt,
      monitored_seconds: snap.monitored_seconds,
      screenshots_today: snap.screenshots_count,
      updated_at: now.toISOString(),
    };

    const deviceStatusName = `status_${this.device.device_id}.json`;
    const existingDeviceStatus = await params.drive.findChildFileByName(
      params.employeeFolderId,
      deviceStatusName,
    );
    await params.drive.uploadJsonFile({
      parentId: params.employeeFolderId,
      name: deviceStatusName,
      data: statusPayload,
      existingFileId: existingDeviceStatus?.id,
    });

    // Also update canonical status.json
    const existingStatus = await params.drive.findChildFileByName(
      params.employeeFolderId,
      DRIVE_FILE_NAMES.STATUS,
    );
    await params.drive.uploadJsonFile({
      parentId: params.employeeFolderId,
      name: DRIVE_FILE_NAMES.STATUS,
      data: statusPayload,
      existingFileId: existingStatus?.id,
    });

    // 2. Sync daily activity_<device_id>.json + merged activity.json under YYYY/MM/DD/
    await this.syncSpecificDateToDrive({
      drive: params.drive,
      provisioner: params.provisioner,
      employeeFolderId: params.employeeFolderId,
      dateParts: parts,
      record: snap,
    });
  }

  async syncHistoricalDateToDrive(params: {
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    employeeFolderId: string;
    userId: string;
    dateKey: string;
    timeZone: string;
  }): Promise<void> {
    const histPath = this.getLocalFilePath(params.userId, params.dateKey);
    const raw = await readJsonFile<unknown>(histPath);
    const parsed = raw ? dailyActivityRecordSchema.safeParse(raw) : null;
    if (!parsed?.success) return;

    const [year = '2026', month = '01', day = '01'] = params.dateKey.split('-');
    const dateParts = {
      ...getLocalDateParts(new Date(`${params.dateKey}T12:00:00Z`), params.timeZone),
      year,
      month,
      day,
      dateKey: params.dateKey,
    };

    await this.syncSpecificDateToDrive({
      drive: params.drive,
      provisioner: params.provisioner,
      employeeFolderId: params.employeeFolderId,
      dateParts,
      record: parsed.data,
    });
  }

  private async syncSpecificDateToDrive(params: {
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    employeeFolderId: string;
    dateParts: ReturnType<typeof getLocalDateParts>;
    record: DailyActivityRecord;
  }): Promise<void> {
    const dayFolderId = await params.provisioner.ensureDateFolderPath(
      params.employeeFolderId,
      params.dateParts,
    );

    const deviceActivityFileName = `activity_${this.device.device_id}.json`;
    const existingDeviceActivity = await params.drive.findChildFileByName(
      dayFolderId,
      deviceActivityFileName,
    );
    await params.drive.uploadJsonFile({
      parentId: dayFolderId,
      name: deviceActivityFileName,
      data: params.record,
      existingFileId: existingDeviceActivity?.id,
    });

    // Merge all activity_*.json files into canonical activity.json
    const allActivityFiles = await params.drive.listAllFiles({
      q: `'${dayFolderId}' in parents and trashed = false and name contains 'activity'`,
    });
    const deviceRecords: DailyActivityRecord[] = [];
    for (const file of allActivityFiles) {
      if (file.name === DRIVE_FILE_NAMES.ACTIVITY) continue;
      if (!file.name.startsWith('activity_') || !file.name.endsWith('.json')) continue;
      if (file.name === deviceActivityFileName) {
        deviceRecords.push(params.record);
        continue;
      }
      try {
        const downloaded = await params.drive.downloadJson<unknown>(file.id);
        const parsed = dailyActivityRecordSchema.safeParse(downloaded);
        if (parsed.success) deviceRecords.push(parsed.data);
      } catch {
        // ignore transient read issue
      }
    }

    if (deviceRecords.length === 0) deviceRecords.push(params.record);
    const merged = mergeDailyActivities(deviceRecords) ?? params.record;
    const existingCanonical = allActivityFiles.find((f) => f.name === DRIVE_FILE_NAMES.ACTIVITY);
    await params.drive.uploadJsonFile({
      parentId: dayFolderId,
      name: DRIVE_FILE_NAMES.ACTIVITY,
      data: merged,
      existingFileId: existingCanonical?.id,
    });
  }
}
