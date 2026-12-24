import crypto from 'node:crypto';
import { getLocalDateParts, isWithinWorkingSchedule } from '@shared/time';
import type {
  DailyActivityRecord,
  MonitoringStatus,
  MonitorRuntimeState,
  ScreenPermissionStatus,
} from '@shared/types';
import { AuthRevokedError, NetworkUnavailableError } from '../auth/oauthService';
import type { AuthorizationService } from '../auth/authorizationService';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import type { WorkspaceProvisioner } from '../google-drive/workspaceProvisioner';
import { CryptoService } from '../security/cryptoService';
import type { CapturedDisplayFrame } from '../screenshot/captureService';
import {
  parseForegroundAppOrUrl,
  queryWindowsForegroundTitle,
  type SensitiveAppGuard,
} from '../screenshot/sensitiveAppGuard';
import type { ActivityStore } from '../storage/activityStore';
import type { DeviceIdentity } from '../storage/deviceIdentity';
import type { OfflineQueueService } from '../storage/offlineQueue';
import type { SettingsStore } from '../storage/settingsStore';

export interface CaptureAdapter {
  getMacScreenPermissionStatus(): ScreenPermissionStatus;
  captureAllMonitors(params: { quality: number; maxWidth: number }): Promise<CapturedDisplayFrame[]>;
}

export class MonitoringEngine {
  private readonly auth: AuthorizationService;
  private readonly settingsStore: SettingsStore;
  private readonly activityStore: ActivityStore;
  private readonly offlineQueue: OfflineQueueService;
  private readonly captureService: CaptureAdapter;
  private readonly sensitiveAppGuard: SensitiveAppGuard;
  private readonly drive: GoogleDriveClient;
  private readonly provisioner: WorkspaceProvisioner;
  private readonly device: DeviceIdentity;

  private status: MonitoringStatus = 'idle';
  private sessionStartedAt: string | null = null;
  private lastScreenshotAt: string | null = null;
  private nextScreenshotAtMs: number | null = null;
  private lastSyncAt: string | null = null;
  private lastCaptureMessage: string | null = null;

  private tickTimer: NodeJS.Timeout | null = null;
  private captureTimer: NodeJS.Timeout | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private capturePromise: Promise<void> | null = null;
  private syncPromise: Promise<void> | null = null;
  private tickCount = 0;

  private readonly stateListeners = new Set<(state: MonitorRuntimeState) => void>();

  constructor(params: {
    auth: AuthorizationService;
    settingsStore: SettingsStore;
    activityStore: ActivityStore;
    offlineQueue: OfflineQueueService;
    captureService: CaptureAdapter;
    sensitiveAppGuard: SensitiveAppGuard;
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    device: DeviceIdentity;
  }) {
    this.auth = params.auth;
    this.settingsStore = params.settingsStore;
    this.activityStore = params.activityStore;
    this.offlineQueue = params.offlineQueue;
    this.captureService = params.captureService;
    this.sensitiveAppGuard = params.sensitiveAppGuard;
    this.drive = params.drive;
    this.provisioner = params.provisioner;
    this.device = params.device;
  }

  subscribe(listener: (state: MonitorRuntimeState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState(): void {
    const state = this.getRuntimeState();
    for (const listener of this.stateListeners) {
      listener(state);
    }
  }

  async initializeForAuthenticatedUser(): Promise<void> {
    const ctx = this.auth.getActiveContext();
    if (!ctx) return;

    await this.settingsStore.applyRemoteGlobalSettings(ctx.workspace.settings);
    if (ctx.approvedEntry.role !== 'employee') return;
    const settings = this.settingsStore.getGlobalSettings();
    const rec = await this.activityStore.loadOrCreateToday(ctx.profile.user_id, settings.timezone);
    const lastShot = rec.screenshots[rec.screenshots.length - 1];
    if (lastShot) {
      this.lastScreenshotAt = lastShot.captured_at;
    }

    this.startSyncLoop();
    this.startUiTicker();
    await this.offlineQueue.enforceRetentionAndQuota(
      settings.local_queue_max_mb,
      settings.local_queue_retention_days,
    );
    this.emitState();
  }

  getRuntimeState(): MonitorRuntimeState {
    const settings = this.settingsStore.getGlobalSettings();
    const snap = this.activityStore.getSnapshot();
    const queueStats = this.offlineQueue.getPendingStats();
    const macPerm = this.captureService.getMacScreenPermissionStatus();
    const todayDateKey = getLocalDateParts(new Date(), settings.timezone).dateKey;
    const queuedToday = this.offlineQueue
      .getItemsSnapshot()
      .filter((item) => item.local_date === todayDateKey).length;

    return {
      status: this.status,
      sessionStartedAt: this.sessionStartedAt,
      todayMonitoredSeconds: snap?.monitored_seconds ?? 0,
      todayManualPauseSeconds: snap?.manual_pause_seconds ?? 0,
      todaySystemPauseSeconds: snap?.system_pause_seconds ?? 0,
      todayScreenshotsCount: (snap?.screenshots_count ?? 0) + queuedToday,
      lastScreenshotAt: this.lastScreenshotAt,
      nextScreenshotAt:
        this.status === 'monitoring' && this.nextScreenshotAtMs
          ? new Date(this.nextScreenshotAtMs).toISOString()
          : null,
      pendingUploadsCount: queueStats.count,
      pendingUploadsBytes: queueStats.totalBytes,
      driveStatus: this.auth.getDriveStatus(),
      lastSyncAt: this.lastSyncAt,
      lastCaptureMessage: this.lastCaptureMessage,
      deviceId: this.device.device_id,
      deviceName: this.device.device_name,
      osName: this.device.os,
      macScreenPermission: macPerm,
      consentRequired: this.settingsStore.isConsentRequired(),
      outsideWorkingHours: !isWithinWorkingSchedule(new Date(), settings),
    };
  }

  async getTodayActivity(): Promise<DailyActivityRecord | null> {
    const ctx = this.auth.getActiveContext();
    if (!ctx) return null;
    const settings = this.settingsStore.getGlobalSettings();
    await this.activityStore.loadOrCreateToday(ctx.profile.user_id, settings.timezone);
    return this.activityStore.getSnapshot();
  }

  async startMonitoring(): Promise<MonitorRuntimeState> {
    const ctx = this.auth.requireAuthenticated();
    if (ctx.approvedEntry.role !== 'employee') {
      throw new Error('Monitoring is available for employee accounts only.');
    }
    if (this.settingsStore.isConsentRequired()) {
      throw new Error('Monitoring consent must be acknowledged before starting a session.');
    }
    if (!ctx.isolationVerified || !ctx.employeeFolderId) {
      throw new Error(
        ctx.isolationWarning ||
          'Google Drive employee folder isolation is not verified. Contact your Administrator.',
      );
    }

    const macPerm = this.captureService.getMacScreenPermissionStatus();
    if (macPerm === 'denied' || macPerm === 'restricted') {
      throw new Error(
        'macOS Screen Recording permission is denied. Enable permission in System Settings before monitoring.',
      );
    }

    if (this.status === 'monitoring') {
      return this.getRuntimeState();
    }

    const settings = this.settingsStore.getGlobalSettings();
    if (settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), settings)) {
      throw new Error(
        `Monitoring is restricted to configured working hours (${settings.working_hours_start}–${settings.working_hours_end}, ${settings.timezone}).`,
      );
    }

    const now = new Date();
    this.status = 'monitoring';
    this.sessionStartedAt = this.sessionStartedAt ?? now.toISOString();
    this.lastCaptureMessage = 'Monitoring session active';
    await this.activityStore.openSegment(
      ctx.profile.user_id,
      settings.timezone,
      'monitoring',
      'user_started',
      now,
    );

    this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
    this.startUiTicker();
    this.startSyncLoop();
    this.emitState();

    // Perform an initial capture shortly after start? Let's capture on interval or immediately if first today?
    // Section 5: "Automatically capture screenshots every five minutes by default." -> Wait: capturing initial screenshot or waiting interval?
    // Usually capturing first screenshot immediately on Start (or after 3 seconds) gives instant feedback that capture & permissions work, then every interval! Let's check: doing a capture right at start (after 1.5s or immediately) or strictly on interval?
    // Wait: if someone restarts monitoring 10 times, immediate capture creates 10 screenshots. Better: capture at start if lastScreenshotAt is null or >= interval ago, otherwise wait remaining interval! Even cleaner and prevents spam!
    const lastMs = this.lastScreenshotAt ? Date.parse(this.lastScreenshotAt) : 0;
    if (!lastMs || Date.now() - lastMs >= settings.screenshot_interval_seconds * 1000) {
      void this.captureTick();
    } else {
      void this.syncNow();
    }

    return this.getRuntimeState();
  }

  async pauseMonitoring(): Promise<MonitorRuntimeState> {
    const ctx = this.auth.requireAuthenticated();
    if (this.status !== 'monitoring' && this.status !== 'paused_system') {
      return this.getRuntimeState();
    }
    const settings = this.settingsStore.getGlobalSettings();
    this.status = 'paused_manual';
    this.clearCaptureTimer();
    this.lastCaptureMessage = 'Monitoring paused by user';
    await this.activityStore.openSegment(
      ctx.profile.user_id,
      settings.timezone,
      'paused_manual',
      'manual_pause',
    );
    this.emitState();
    void this.syncNow();
    return this.getRuntimeState();
  }

  async resumeMonitoring(): Promise<MonitorRuntimeState> {
    const ctx = this.auth.requireAuthenticated();
    if (this.status !== 'paused_manual' && this.status !== 'paused_system') {
      return this.getRuntimeState();
    }
    const settings = this.settingsStore.getGlobalSettings();
    if (settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), settings)) {
      throw new Error('Cannot resume outside configured working hours.');
    }

    this.status = 'monitoring';
    this.lastCaptureMessage = 'Monitoring resumed';
    await this.activityStore.openSegment(
      ctx.profile.user_id,
      settings.timezone,
      'monitoring',
      'resumed',
    );
    this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
    this.emitState();
    void this.syncNow();
    return this.getRuntimeState();
  }

  async stopMonitoring(): Promise<MonitorRuntimeState> {
    const ctx = this.auth.getActiveContext();
    this.clearCaptureTimer();
    this.status = 'idle';
    this.sessionStartedAt = null;
    this.nextScreenshotAtMs = null;
    this.lastCaptureMessage = 'Monitoring stopped';

    if (ctx) {
      const settings = this.settingsStore.getGlobalSettings();
      await this.activityStore.closeActiveSegment(ctx.profile.user_id, settings.timezone);
      await this.syncNow().catch(() => undefined);
    }

    this.emitState();
    return this.getRuntimeState();
  }

  async resetOnSignOut(): Promise<void> {
    await this.stopMonitoring();
    this.clearTimers();
  }

  async handleSystemPause(reason: 'sleep' | 'lock-screen'): Promise<void> {
    if (this.status !== 'monitoring') return;
    const ctx = this.auth.getActiveContext();
    if (!ctx) return;
    const settings = this.settingsStore.getGlobalSettings();
    this.status = 'paused_system';
    this.clearCaptureTimer();
    this.lastCaptureMessage =
      reason === 'sleep' ? 'Paused automatically (system asleep)' : 'Paused automatically (screen locked)';
    await this.activityStore.openSegment(
      ctx.profile.user_id,
      settings.timezone,
      'paused_system',
      reason,
    );
    this.emitState();
  }

  async handleSystemResume(): Promise<void> {
    if (this.status !== 'paused_system') return;
    const ctx = this.auth.getActiveContext();
    if (!ctx) return;
    const settings = this.settingsStore.getGlobalSettings();
    if (settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), settings)) {
      this.status = 'idle';
      await this.activityStore.closeActiveSegment(ctx.profile.user_id, settings.timezone);
      this.lastCaptureMessage = 'Stopped automatically (outside working hours)';
      this.emitState();
      return;
    }
    this.status = 'monitoring';
    this.lastCaptureMessage = 'Resumed automatically after system unlock/wake';
    await this.activityStore.openSegment(
      ctx.profile.user_id,
      settings.timezone,
      'monitoring',
      'system_resume',
    );
    this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
    this.emitState();
    void this.syncNow();
  }

  async handleShutdown(): Promise<void> {
    this.clearCaptureTimer();
    this.clearTimers();
    await Promise.allSettled([
      this.capturePromise ?? Promise.resolve(),
      this.syncPromise ?? Promise.resolve(),
    ]);
    const ctx = this.auth.getActiveContext();
    if (ctx && this.status !== 'idle') {
      const settings = this.settingsStore.getGlobalSettings();
      this.status = 'idle';
      await this.activityStore.closeActiveSegment(ctx.profile.user_id, settings.timezone);
    } else {
      await this.activityStore.persistCurrent();
    }
  }

  async handleSettingsUpdated(): Promise<void> {
    const settings = this.settingsStore.getGlobalSettings();
    if (this.status === 'monitoring') {
      this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
    }
    this.startSyncLoop();
    await this.offlineQueue.enforceRetentionAndQuota(
      settings.local_queue_max_mb,
      settings.local_queue_retention_days,
    );
    this.emitState();
  }

  async captureTick(): Promise<void> {
    if (this.capturePromise) return this.capturePromise;
    if (this.status !== 'monitoring') return;
    const ctx = this.auth.getActiveContext();
    if (!ctx || ctx.approvedEntry.role !== 'employee' || !ctx.employeeFolderId || !ctx.isolationVerified) return;

    this.capturePromise = this.performCaptureTick(ctx).finally(() => {
      this.capturePromise = null;
    });
    return this.capturePromise;
  }

  private async performCaptureTick(
    ctx: NonNullable<ReturnType<AuthorizationService['getActiveContext']>>,
  ): Promise<void> {
    if (!ctx.employeeFolderId) return;
    const settings = this.settingsStore.getGlobalSettings();

    try {
      if (settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), settings)) {
        this.status = 'paused_manual';
        this.clearCaptureTimer();
        await this.activityStore.openSegment(
          ctx.profile.user_id,
          settings.timezone,
          'paused_manual',
          'outside_working_hours',
        );
        this.lastCaptureMessage = 'Paused automatically outside configured working hours';
        this.emitState();
        return;
      }

      const exclusion = await this.sensitiveAppGuard.check(settings.sensitive_app_exclusions);
      if (exclusion.excluded) {
        this.lastCaptureMessage = `Capture skipped: excluded app active (${exclusion.matchedRule})`;
        this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
        this.emitState();
        return;
      }

      const frames = await this.captureService.captureAllMonitors({
        quality: settings.screenshot_quality,
        maxWidth: settings.screenshot_max_width,
      });

      const captureTime = new Date();
      const parts = getLocalDateParts(captureTime, settings.timezone);

      for (const frame of frames) {
        const screenshotId = crypto.randomUUID();
        const fileName = `${parts.timeFilenamePart}_${this.device.device_name}_Display${frame.monitor}.jpg`;
        const sha256 = CryptoService.sha256Hex(frame.jpegBuffer);

        await this.offlineQueue.enqueue({
          item: {
            id: screenshotId,
            user_id: ctx.profile.user_id,
            device_id: this.device.device_id,
            device_name: this.device.device_name,
            file_name: fileName,
            local_date: parts.dateKey,
            captured_at: captureTime.toISOString(),
            monitor: frame.monitor,
            width: frame.width,
            height: frame.height,
            size_bytes: frame.jpegBuffer.length,
            sha256,
          },
          jpegBuffer: frame.jpegBuffer,
          maxStorageMb: settings.local_queue_max_mb,
          retentionDays: settings.local_queue_retention_days,
        });
      }

      this.lastScreenshotAt = captureTime.toISOString();
      this.lastCaptureMessage = `Captured ${frames.length} display${frames.length > 1 ? 's' : ''} at ${parts.hhMm}`;
      this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
      this.emitState();

      // Upload immediately when online; stays encrypted in offlineQueue if disconnected
      await this.flushQueueAndSync({ forceRetryAll: false });
    } catch (err) {
      if (err instanceof AuthRevokedError) {
        await this.stopMonitoring();
        this.lastCaptureMessage = err.message;
      } else {
        this.lastCaptureMessage =
          err instanceof Error ? err.message : 'Screenshot capture encountered an error';
        if (this.status === 'monitoring') {
          this.scheduleNextCapture(settings.screenshot_interval_seconds * 1000);
        }
      }
      this.emitState();
    }
  }

  async syncNow(forceRetryAll = true): Promise<MonitorRuntimeState> {
    await this.flushQueueAndSync({ forceRetryAll });
    return this.getRuntimeState();
  }

  private async flushQueueAndSync(opts: { forceRetryAll: boolean }): Promise<void> {
    if (this.syncPromise) return this.syncPromise;
    const ctx = this.auth.getActiveContext();
    if (!ctx || ctx.approvedEntry.role !== 'employee' || !ctx.employeeFolderId || !ctx.isolationVerified) return;

    this.syncPromise = this.performFlushQueueAndSync(ctx, opts).finally(() => {
      this.syncPromise = null;
    });
    return this.syncPromise;
  }

  private async performFlushQueueAndSync(
    ctx: NonNullable<ReturnType<AuthorizationService['getActiveContext']>>,
    opts: { forceRetryAll: boolean },
  ): Promise<void> {
    if (!ctx.employeeFolderId) return;
    const settings = this.settingsStore.getGlobalSettings();
    const flushedHistoricalDates = new Set<string>();
    const todayDate = getLocalDateParts(new Date(), settings.timezone).dateKey;

    try {
      await this.offlineQueue.flush({
        drive: this.drive,
        provisioner: this.provisioner,
        employeeFolderId: ctx.employeeFolderId,
        timeZone: settings.timezone,
        forceRetryAll: opts.forceRetryAll,
        onUploaded: async (record, localDate) => {
          await this.activityStore.upsertScreenshotRecord(
            ctx.profile.user_id,
            settings.timezone,
            record,
            localDate,
          );
          if (localDate !== todayDate) {
            flushedHistoricalDates.add(localDate);
          }
        },
      });

      for (const histDate of flushedHistoricalDates) {
        await this.activityStore.syncHistoricalDateToDrive({
          drive: this.drive,
          provisioner: this.provisioner,
          employeeFolderId: ctx.employeeFolderId,
          userId: ctx.profile.user_id,
          dateKey: histDate,
          timeZone: settings.timezone,
        });
      }

      await this.activityStore.syncToDrive({
        drive: this.drive,
        provisioner: this.provisioner,
        employeeFolderId: ctx.employeeFolderId,
        userId: ctx.profile.user_id,
        timeZone: settings.timezone,
        status: this.status,
        lastScreenshotAt: this.lastScreenshotAt,
      });

      // Pull latest Config/settings.json & check auth status periodically
      const remoteWorkspace = await this.provisioner
        .resolveWorkspace(ctx.workspace.rootFolderId)
        .catch(() => null);
      if (remoteWorkspace) {
        await this.settingsStore.applyRemoteGlobalSettings(remoteWorkspace.settings);
        const me = remoteWorkspace.approvedUsers.users.find(
          (u) => u.user_id === ctx.profile.user_id,
        );
        if (!me || me.status !== 'active') {
          await this.stopMonitoring();
          await this.auth.signOut();
          return;
        }
      }

      this.auth.setDriveStatus('connected');
      this.lastSyncAt = new Date().toISOString();
    } catch (err) {
      if (err instanceof AuthRevokedError) {
        await this.stopMonitoring();
        this.auth.setDriveStatus('auth_revoked');
      } else if (err instanceof NetworkUnavailableError) {
        this.auth.setDriveStatus('offline');
      }
    } finally {
      this.emitState();
    }
  }

  private scheduleNextCapture(intervalMs: number): void {
    this.clearCaptureTimer();
    const safeMs = Math.max(30_000, intervalMs);
    this.nextScreenshotAtMs = Date.now() + safeMs;
    this.captureTimer = setTimeout(() => {
      void this.captureTick();
    }, safeMs);
  }

  private clearCaptureTimer(): void {
    if (this.captureTimer) {
      clearTimeout(this.captureTimer);
      this.captureTimer = null;
    }
    this.nextScreenshotAtMs = null;
  }

  private startSyncLoop(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.auth.getActiveContext()?.approvedEntry.role !== 'employee') return;
    const settings = this.settingsStore.getGlobalSettings();
    const intervalMs = Math.max(15_000, settings.drive_sync_interval_seconds * 1000);
    this.syncTimer = setInterval(() => {
      void this.flushQueueAndSync({ forceRetryAll: false });
    }, intervalMs);
  }

  private rolloverPromise: Promise<void> | null = null;

  private startUiTicker(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      this.tickCount += 1;
      void this.handleMidnightRolloverIfNeeded();
      if (this.status === 'monitoring' && this.tickCount % 5 === 0) {
        void this.sampleForegroundAppUsage();
      }
      if (this.status === 'monitoring' && this.tickCount % 15 === 0) {
        void this.activityStore.persistCurrent();
      }
      if (this.status !== 'idle' || this.tickCount % 15 === 0) {
        this.emitState();
      }
    }, 1000);
  }

  private async sampleForegroundAppUsage(): Promise<void> {
    const ctx = this.auth.getActiveContext();
    if (!ctx || this.status !== 'monitoring') return;
    const raw = await queryWindowsForegroundTitle().catch(() => null);
    if (!raw) return;
    const parsed = parseForegroundAppOrUrl(raw);
    if (!parsed) return;
    const settings = this.settingsStore.getGlobalSettings();
    await this.activityStore.recordAppUsage(
      ctx.profile.user_id,
      settings.timezone,
      parsed.name,
      parsed.type,
      5,
    );
  }

  private async handleMidnightRolloverIfNeeded(): Promise<void> {
    if (this.rolloverPromise) return this.rolloverPromise;
    const ctx = this.auth.getActiveContext();
    const snap = this.activityStore.getSnapshot();
    if (!ctx || !snap) return;

    const settings = this.settingsStore.getGlobalSettings();
    const todayKey = getLocalDateParts(new Date(), settings.timezone).dateKey;
    if (snap.date === todayKey) return;

    const run = (async () => {
      await this.activityStore.closeActiveSegment(ctx.profile.user_id, settings.timezone);
      if (ctx.employeeFolderId) {
        await this.activityStore
          .syncHistoricalDateToDrive({
            drive: this.drive,
            provisioner: this.provisioner,
            employeeFolderId: ctx.employeeFolderId,
            userId: ctx.profile.user_id,
            dateKey: snap.date,
            timeZone: settings.timezone,
          })
          .catch(() => undefined);
      }

      await this.activityStore.loadOrCreateToday(ctx.profile.user_id, settings.timezone);
      if (this.status !== 'idle') {
        await this.activityStore.openSegment(
          ctx.profile.user_id,
          settings.timezone,
          this.status === 'monitoring' ? 'monitoring' : this.status,
          'day_rollover',
        );
      }
    })();
    this.rolloverPromise = run;
    try {
      await run;
    } finally {
      if (this.rolloverPromise === run) this.rolloverPromise = null;
    }
  }

  private clearTimers(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }
}
