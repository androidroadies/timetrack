import crypto from 'node:crypto';
import path from 'node:path';
import { DEFAULT_GLOBAL_SETTINGS } from '@shared/constants';
import { getLocalDateParts, isWithinWorkingSchedule, startOfLocalDay } from '@shared/time';
import { ACTIVITY_REASON_MAX_LENGTH, BREAK_TYPE_REQUIRED, EARLY_CHECKOUT_REASON_REQUIRED, SIGN_OUT_REQUIRES_CHECKOUT } from '@shared/supabaseDesktop';
import type { BreakTypeOption, SupabaseDesktopState, TeamTrackingSettingsDTO } from '@shared/supabaseDesktop';
import { sanitizeChatOutbox, type ChatOutboxItem } from '@shared/chat';
import { encodeChatError } from '@shared/chatErrors';
import type { LiveScreenInbox, LiveScreenOperation } from '@shared/liveScreen';
import type { DailyActivityRecord, GlobalSettingsConfig, MonitorRuntimeState, Weekday } from '@shared/types';
import { ActivityStore } from '../storage/activityStore';
import { OfflineQueueService } from '../storage/offlineQueue';
import { atomicWriteJson, readJsonFile } from '../storage/atomicFs';
import type { DeviceIdentity } from '../storage/deviceIdentity';
import type { CryptoService } from '../security/cryptoService';
import type { ScreenshotCaptureService } from '../screenshot/captureService';
import type { SensitiveAppGuard } from '../screenshot/sensitiveAppGuard';
import { WindowsMouseAudit, type MouseAuditEvent } from '../input/windowsMouseAudit';
import { AppUsageTracker, type AppLogEntry } from '../input/appUsageTracker';
import { applyWindowsBrowserPolicy, applyWindowsBrowserPolicyAsAdmin } from '../input/windowsBrowserPolicy';
import { normalizeBlockedUrls } from '../../../supabase/functions/_shared/blockedUrls';
import type { IdleNotificationState } from '../notifications/idleNotifier';

type DesktopSession = {
  token: string;
  expires: string | null;
  user: {
    user_id: string;
    name: string;
    email: string;
    organization_id?: string | null;
    organization_name?: string | null;
  };
};
const sessionFile = 'supabase-session.enc';
const PLAIN_BREAK: BreakTypeOption = { id: null, name: 'Break', isPaid: false, allowedMinutes: null };

declare const __BUILD_SUPABASE_URL__: string | undefined;
declare const __BUILD_SUPABASE_KEY__: string | undefined;
export function supabaseDesktopConfig() {
  const url = (process.env.SUPABASE_URL || (typeof __BUILD_SUPABASE_URL__ !== 'undefined' ? __BUILD_SUPABASE_URL__ : '') || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || (typeof __BUILD_SUPABASE_KEY__ !== 'undefined' ? __BUILD_SUPABASE_KEY__ : '') || '';
  if (url && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url))
    throw new Error('SUPABASE_URL must be an HTTPS API URL or local development URL.');
  const isSupabaseHost = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url);
  return { url, key, enabled: Boolean(url && (!isSupabaseHost || key)) };
}

export class SupabaseDesktopMonitor {
  private session: DesktopSession | null = null;
  private status: SupabaseDesktopState['status'] = 'idle';
  private settings: GlobalSettingsConfig = { ...DEFAULT_GLOBAL_SETTINGS,
    updated_at: new Date().toISOString(), working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days] };
  private queue: OfflineQueueService | null = null;
  private activity: ActivityStore | null = null;
  private timer: NodeJS.Timeout | null = null;
  private work: Promise<void> | null = null;
  private controlPending = false;
  private nextCapture = 0;
  private nextSync = 0;
  private lastInputSampleAt = 0;
  private message = 'Ready to check in.';
  private consent = true;
  private isIdle = false;
  private idleStartedAtMs: number | null = null;
  private accessRevoked = false;
  private chatOutboxWrite: Promise<void> = Promise.resolve();
  private lastActiveAuditMinute: string | null = null;
  private lastActiveTransitionMs = 0;
  private pendingActiveEvents: Array<{ minute: string; timestamp: string }> = [];
  private eventsPath: string | null = null;
  private retentionDays = 7;
  private readonly mouseAudit = new WindowsMouseAudit();
  private readonly appTracker = new AppUsageTracker();
  private teamInfo: { id: string; name: string } | null = null;
  private teamTrackingSettings: TeamTrackingSettingsDTO = {
    screenshot_tracking: true,
    screenshot_interval_seconds: DEFAULT_GLOBAL_SETTINGS.screenshot_interval_seconds,
    activity_tracking: true,
    website_tracking: true,
    inactivity_tracking: true,
    break_tracking: true,
    alert_monitoring: true,
  };
  private breakTypes: BreakTypeOption[] = [PLAIN_BREAK];
  // The latest break taken. It is the current one only while the status is paused_manual.
  private lastBreak: { type: BreakTypeOption; startedAtMs: number } | null = null;
  private appliedBrowserPolicy: string | undefined;
  private browserPolicyWarning: string | undefined;
  private browserPolicyNeedsAdmin = false;
  constructor(private readonly deps: {
    dir: string; crypto: CryptoService; device: DeviceIdentity;
    capture: ScreenshotCaptureService; guard: SensitiveAppGuard;
    getIdleSeconds?: () => number;
    validateAppVersion?: () => Promise<void>;
    windowsMouseScript?: string;
  }) {}

  private async request<T>(action: string, payload: Record<string, unknown> = {}, token = this.session?.token): Promise<T> {
    const { url, key } = supabaseDesktopConfig();
    const response = await fetch(url + '/functions/v1/admin-api', {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(key ? { apikey: key } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ ...payload, action }), signal: AbortSignal.timeout(
        action === 'desktop_live_screen' ? 8000 : action === 'desktop_settings' ? 10000 : 60000),
    });
    const result = await response.json().catch(() => ({})) as T & { error?: string };
    if (!response.ok) {
      if (token && (response.status === 401 || response.status === 403)) {
        this.accessRevoked = true;
        await this.deps.crypto.deleteSecretFile(sessionFile);
      }
      throw new Error(result.error || 'Supabase request failed');
    }
    return result;
  }
  async liveScreen(operation: LiveScreenOperation, id?: string, answer?: string) {
    if (!this.session || this.accessRevoked) return { request: null };
    return this.request<LiveScreenInbox>('desktop_live_screen', {
      operation, id, answer, deviceId: this.deps.device.device_id,
    });
  }

  async chat<T = Record<string, unknown>>(operation: string, payload: Record<string, unknown> = {}): Promise<T> {
    if (!this.session || this.accessRevoked) {
      throw new Error(encodeChatError(401, 'Sign in first.'));
    }
    const { url, key } = supabaseDesktopConfig();
    let response: Response;
    try {
      response = await fetch(url + '/functions/v1/admin-api', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { apikey: key } : {}),
          Authorization: 'Bearer ' + this.session.token,
        },
        body: JSON.stringify({ ...payload, action: 'desktop_chat', operation }),
        // Checking a large upload or copying a forwarded file takes longer than an ordinary request
        signal: AbortSignal.timeout(operation === 'complete_upload' || operation === 'forward_message' ? 60000 : 15000),
      });
    } catch {
      throw new Error(encodeChatError(0, 'No connection to the chat server.'));
    }
    const result = await response.json().catch(() => ({})) as T & { error?: string };
    if (!response.ok) {
      // Only revoke desktop session on 401 (expired/revoked session), never on 403 chat policy/permission errors
      if (response.status === 401) {
        this.accessRevoked = true;
        await this.deps.crypto.deleteSecretFile(sessionFile);
      }
      throw new Error(encodeChatError(response.status, result.error || 'Chat request failed'));
    }
    return result;
  }

  /** Messages written while offline, encrypted on this computer and kept per account. */
  private chatOutboxFile() {
    if (!this.session) return null;
    const owner = JSON.stringify([supabaseDesktopConfig().url, this.session.user.organization_id ?? '', this.session.user.user_id]);
    return 'chat-outbox-' + crypto.createHash('sha256').update(owner).digest('hex') + '.enc';
  }

  async loadChatOutbox(): Promise<ChatOutboxItem[]> {
    const file = this.chatOutboxFile();
    if (!file) return [];
    try {
      return sanitizeChatOutbox(await this.deps.crypto.decryptSecretJson<unknown>(file));
    } catch {
      return [];
    }
  }

  async saveChatOutbox(items: unknown): Promise<void> {
    const file = this.chatOutboxFile();
    if (!file) return;
    const clean = sanitizeChatOutbox(items);
    // Serialised, so an older list can never overwrite a newer one
    this.chatOutboxWrite = this.chatOutboxWrite.then(() =>
      clean.length ? this.deps.crypto.encryptSecretJson(file, clean) : this.deps.crypto.deleteSecretFile(file),
    ).catch(() => console.warn('Could not save unsent chat messages'));
    await this.chatOutboxWrite;
  }

  lifetimeScreenFile() {
    if (!this.session) return null;
    const owner = JSON.stringify([supabaseDesktopConfig().url, this.session.user.user_id, this.deps.device.device_id]);
    return 'live-screen-' + crypto.createHash('sha256').update(owner).digest('hex') + '.enc';
  }

  async login(email: string, password: string) {
    if (this.session) throw new Error('Sign out first.');
    const session = await this.request<DesktopSession>('desktop_login', {
      email,
      password,
      deviceId: this.deps.device.device_id,
      deviceName: this.deps.device.device_name,
    }, undefined);
    return this.openSession(session, true);
  }
  async restoreSession() {
    const saved = await this.deps.crypto.decryptSecretJson<{ url: string; session: DesktopSession }>(sessionFile);
    if (!saved || saved.url !== supabaseDesktopConfig().url || saved.session.expires !== null) return;
    await this.openSession(saved.session, false);
  }
  private async openSession(session: DesktopSession, remember: boolean) {
    const remote = await this.request<{ settings: Record<string, unknown> }>('desktop_settings', {}, session.token);
    const userDir = path.join(this.deps.dir, 'supabase', crypto.createHash('sha256').update(session.user.user_id).digest('hex'));
    await this.mouseAudit.load(userDir);
    const queue = new OfflineQueueService(userDir, this.deps.crypto);
    await queue.init();
    const activity = new ActivityStore(userDir, this.deps.device);
    const eventsPath = path.join(userDir, 'pending-active-events.json');
    const pendingEvents = await readJsonFile<typeof this.pendingActiveEvents>(eventsPath);
    const s = remote.settings;
    this.applySettings(s);
    await this.syncBrowserPolicy(s.blocked_urls);
    await activity.loadOrCreateToday(session.user.user_id, this.settings.timezone);
    if (remember && session.expires === null) {
      await this.deps.crypto.encryptSecretJson(sessionFile, { url: supabaseDesktopConfig().url, session });
    }
    this.accessRevoked = false;
    this.session = session; this.queue = queue; this.activity = activity;
    this.isIdle = false;
    this.idleStartedAtMs = null;
    this.lastActiveAuditMinute = null;
    this.lastActiveTransitionMs = 0;
    this.eventsPath = eventsPath;
    this.pendingActiveEvents = pendingEvents ?? [];
    this.message = 'Ready to check in.';
    this.startTimer();
    // On startup the timer will flush queued uploads after the window opens.
    if (remember) await this.tick();
    return this.state();
  }
  private applySettings(s: Record<string, unknown>) {
    const interval = Number(s.screenshot_interval_seconds);
    const idleTimeout = Number(s.idle_timeout_seconds);
    const retention = Number(s.retention_days);
    if (Number.isInteger(retention) && retention >= 1 && retention <= 3650) this.retentionDays = retention;
    const weekdays: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    this.settings = { ...DEFAULT_GLOBAL_SETTINGS,
      updated_at: typeof s.updated_at === 'string' ? s.updated_at : new Date().toISOString(),
      screenshot_interval_seconds: Number.isInteger(interval) && interval >= 30 && interval <= 3600
        ? interval : DEFAULT_GLOBAL_SETTINGS.screenshot_interval_seconds,
      idle_timeout_seconds: Number.isInteger(idleTimeout) && idleTimeout >= 60 && idleTimeout <= 3600
        ? idleTimeout : DEFAULT_GLOBAL_SETTINGS.idle_timeout_seconds,
      screenshot_quality: Number(s.screenshot_quality), screenshot_max_width: Number(s.screenshot_max_width),
      drive_sync_interval_seconds: Number(s.sync_interval_seconds), timezone: String(s.timezone),
      enforce_working_hours: Boolean(s.enforce_working_hours),
      working_hours_start: String(s.working_hours_start), working_hours_end: String(s.working_hours_end),
      working_days: Array.isArray(s.working_days)
        ? weekdays.filter(day => (s.working_days as unknown[]).includes(day)) : [...DEFAULT_GLOBAL_SETTINGS.working_days],
      sensitive_app_exclusions: Array.isArray(s.sensitive_app_exclusions) ? s.sensitive_app_exclusions.map(String) : DEFAULT_GLOBAL_SETTINGS.sensitive_app_exclusions,
      local_queue_max_mb: Number(s.local_queue_max_mb), local_queue_retention_days: Number(s.local_queue_retention_days),
    };
    const teamId = typeof s.team_id === 'string' && s.team_id ? s.team_id : null;
    const teamName = typeof s.team_name === 'string' && s.team_name ? s.team_name : null;
    this.teamInfo = teamId && teamName ? { id: teamId, name: teamName } : null;
    const breakTypes = (Array.isArray(s.break_types) ? s.break_types as Array<Record<string, unknown> | null> : [])
      .flatMap((type): BreakTypeOption[] => typeof type?.id === 'string' && type.id && typeof type.name === 'string' && type.name.trim()
        ? [{ id: type.id, name: type.name.trim(), isPaid: type.is_paid === true,
          allowedMinutes: Number.isInteger(type.max_duration_minutes) ? Number(type.max_duration_minutes) : null }]
        : []);
    this.breakTypes = breakTypes.length ? breakTypes : [PLAIN_BREAK];
    const rawTracking = s.team_tracking_settings as Partial<TeamTrackingSettingsDTO> | undefined;
    if (rawTracking && typeof rawTracking === 'object') {
      const effectiveInterval = Number(rawTracking.screenshot_interval_seconds);
      this.teamTrackingSettings = {
        screenshot_tracking: rawTracking.screenshot_tracking !== false,
        screenshot_interval_seconds: Number.isInteger(effectiveInterval) && effectiveInterval >= 30 && effectiveInterval <= 3600
          ? effectiveInterval
          : this.settings.screenshot_interval_seconds,
        activity_tracking: rawTracking.activity_tracking !== false,
        website_tracking: rawTracking.website_tracking !== false,
        inactivity_tracking: rawTracking.inactivity_tracking !== false,
        break_tracking: rawTracking.break_tracking !== false,
        alert_monitoring: rawTracking.alert_monitoring !== false,
      };
      this.settings.screenshot_interval_seconds = this.teamTrackingSettings.screenshot_interval_seconds;
    } else {
      this.teamTrackingSettings = {
        screenshot_tracking: true,
        screenshot_interval_seconds: this.settings.screenshot_interval_seconds,
        activity_tracking: true,
        website_tracking: true,
        inactivity_tracking: true,
        break_tracking: true,
        alert_monitoring: true,
      };
    }
  }

  private async syncBrowserPolicy(value: unknown) {
    if (process.platform !== 'win32' || value === undefined) return;
    try {
      const rules = normalizeBlockedUrls(value);
      const revision = JSON.stringify(rules);
      if (revision === this.appliedBrowserPolicy) return;
      const result = await applyWindowsBrowserPolicy(rules);
      this.appliedBrowserPolicy = result.problems.length ? undefined : revision;
      this.browserPolicyNeedsAdmin = result.requiresAdmin;
      this.browserPolicyWarning = result.problems.length ? `Website blocking could not be applied. ${result.problems.join(' · ')}` : undefined;
    } catch {
      this.appliedBrowserPolicy = undefined;
      this.browserPolicyNeedsAdmin = false;
      this.browserPolicyWarning = 'Website blocking could not be applied. Contact your workspace administrator.';
    }
  }

  async applyBrowserPolicyAsAdmin() {
    return this.runSessionAction(async () => {
      if (!this.session || this.accessRevoked || !this.browserPolicyNeedsAdmin || process.platform !== 'win32') return this.state();
      if (this.work) await this.work;
      const { settings } = await this.request<{ settings: Record<string, unknown> }>('desktop_settings');
      const rules = normalizeBlockedUrls(settings.blocked_urls);
      await this.syncBrowserPolicy(rules);
      if (!this.browserPolicyNeedsAdmin) return this.state();
      try {
        await applyWindowsBrowserPolicyAsAdmin(rules);
      } catch {
        throw new Error('Windows did not apply all browser policies. Approve the Windows prompt or contact your administrator.');
      } finally {
        await this.syncBrowserPolicy(rules);
      }
      return this.state();
    });
  }
  private startTimer() {
    if (!this.timer) this.timer = setInterval(() => {
      if (!this.controlPending) void this.tick();
    }, 1000);
  }
  private stopInputAudits() {
    this.mouseAudit.stop();
    this.appTracker.stop();
  }

  private async tick() {
    if (this.work || !this.session) return;
    this.work = this.performTick().catch(err => {
      this.message = err instanceof Error ? err.message : 'Sync failed';
      this.nextSync = Date.now() + 15000;
      if (this.accessRevoked && this.status !== 'idle' && this.session && this.activity) {
        this.stopInputAudits();
        this.status = 'paused_system';
        this.isIdle = false;
        this.idleStartedAtMs = null;
        this.consent = false;
        void this.activity.closeActiveSegment(this.session.user.user_id, this.settings.timezone);
        this.message = 'Access expired or was revoked. Sign out and contact your administrator.';
      }
    }).finally(() => { this.work = null; });
    await this.work;
  }
  private async performTick() {
    const session = this.session, queue = this.queue, activity = this.activity;
    if (!session || !queue || !activity) return;
    if (this.accessRevoked) return;
    if (this.status === 'monitoring' && this.teamTrackingSettings.activity_tracking && this.deps.windowsMouseScript) {
      this.mouseAudit.start(this.deps.windowsMouseScript);
    } else {
      this.mouseAudit.stop();
    }
    if (this.status === 'monitoring' && (this.teamTrackingSettings.activity_tracking || this.teamTrackingSettings.website_tracking)) {
      this.appTracker.start();
    } else {
      this.appTracker.stop();
    }
    if (session.expires !== null && Date.parse(session.expires) <= Date.now()) {
      if (this.status !== 'idle') await activity.closeActiveSegment(session.user.user_id, this.settings.timezone);
      this.status = 'idle'; this.consent = false;
      this.isIdle = false; this.idleStartedAtMs = null;
      this.message = 'Session expired. Sign out and sign in again.';
      return;
    }
    const zone = this.settings.timezone;
    const today = getLocalDateParts(new Date(), zone).dateKey;
    if (activity.getSnapshot()?.date !== today) {
      const previous = activity.getSnapshot();
      const todayStart = startOfLocalDay(new Date(), zone);
      const adjacentDay = previous && getLocalDateParts(new Date(todayStart.getTime() - 1), zone).dateKey === previous.date;
      // A suspended app can wake several days later. Close the old record at
      // its own day boundary and only open a segment for the current day.
      let boundary = todayStart.getTime();
      if (previous && getLocalDateParts(new Date(boundary - 1), zone).dateKey !== previous.date) {
        let low = Date.parse(previous.segments.at(-1)?.start_at ?? previous.updated_at);
        let high = boundary;
        if (Number.isFinite(low) && low < high) {
          while (high - low > 1) {
            const mid = Math.floor((low + high) / 2);
            if (getLocalDateParts(new Date(mid), zone).dateKey <= previous.date) low = mid;
            else high = mid;
          }
          boundary = high;
        }
      }
      await activity.closeCurrentSegment(new Date(boundary));
      await activity.loadOrCreateToday(session.user.user_id, zone);
      if (this.status !== 'idle') {
        const segType = this.status === 'monitoring' && this.isIdle ? 'idle' : this.status;
        await activity.openSegment(session.user.user_id, zone, segType, 'day_rollover', adjacentDay ? todayStart : new Date(),
          undefined, segType === 'paused_manual' ? this.lastBreak?.type.id ?? undefined : undefined);
      }
    }
    if (this.status === 'monitoring' && this.deps.getIdleSeconds) {
      const nowMs = Date.now();
      const threshold = this.settings.idle_timeout_seconds ?? DEFAULT_GLOBAL_SETTINGS.idle_timeout_seconds;
      const osIdle = Math.max(0, Math.floor(this.deps.getIdleSeconds()));
      const elapsedSec = this.lastInputSampleAt > 0
        ? Math.min(5, Math.max(0, Math.round((nowMs - this.lastInputSampleAt) / 1000)))
        : 1;
      this.lastInputSampleAt = nowMs;
      const inputAtMs = nowMs - osIdle * 1000;
      const inputAtIso = new Date(inputAtMs).toISOString();
      if (osIdle <= 2 && elapsedSec > 0) {
        activity.recordInputActivity(elapsedSec, inputAtIso);
      } else if (osIdle < threshold) {
        const prevInputAt = activity.getSnapshot(nowMs)?.last_input_at;
        const prevInputMs = prevInputAt ? Date.parse(prevInputAt) : 0;
        if (inputAtMs - prevInputMs >= 2000) {
          activity.recordInputActivity(1, inputAtIso);
        }
      }
      if (!this.isIdle && this.teamTrackingSettings.inactivity_tracking && osIdle >= threshold) {
        const rec = await activity.splitOpenSegmentToIdle(session.user.user_id, zone, new Date(inputAtMs));
        if (this.status === 'monitoring') {
          const openIdle = [...rec.segments].reverse().find(seg => seg.type === 'idle' && seg.end_at === null);
          const parsedStart = openIdle ? Date.parse(openIdle.start_at) : Number.NaN;
          this.idleStartedAtMs = Number.isFinite(parsedStart) ? parsedStart : inputAtMs;
          this.isIdle = true;
          this.message = 'Idle (no mouse/keyboard activity).';
          this.nextSync = 0;
        }
      } else if (this.isIdle && osIdle < threshold) {
        this.isIdle = false;
        this.idleStartedAtMs = null;
        this.message = 'Checked in.';
        const resumedAt = new Date(nowMs);
        this.lastActiveAuditMinute = resumedAt.toISOString().slice(0, 16);
        this.lastActiveTransitionMs = nowMs;
        await activity.openSegment(session.user.user_id, zone, 'monitoring', 'activity_resumed', resumedAt);
        this.nextSync = 0;
      } else if (!this.isIdle && osIdle < Math.min(60, threshold)) {
        const inputMinute = inputAtIso.slice(0, 16);
        if (inputMinute !== this.lastActiveAuditMinute && inputAtMs - this.lastActiveTransitionMs >= 2000) {
          this.lastActiveAuditMinute = inputMinute;
          this.pendingActiveEvents.push({ minute: inputMinute, timestamp: inputAtIso });
          if (this.pendingActiveEvents.length > 480) {
            this.pendingActiveEvents.splice(0, this.pendingActiveEvents.length - 480);
          }
          if (this.eventsPath) await atomicWriteJson(this.eventsPath, this.pendingActiveEvents);
        }
      }
    } else {
      this.lastInputSampleAt = 0;
    }
    if (this.status === 'monitoring') {
      if (this.settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), this.settings)) {
        this.status = 'paused_system';
        this.isIdle = false;
        this.idleStartedAtMs = null;
        this.stopInputAudits();
        await activity.openSegment(session.user.user_id, zone, 'paused_system', 'outside_working_hours');
        this.message = 'Paused outside configured working hours.';
      }
    }
    if (this.status === 'monitoring' && this.teamTrackingSettings.screenshot_tracking && Date.now() >= this.nextCapture) {
      this.nextCapture = Date.now() + this.settings.screenshot_interval_seconds * 1000;
      const excluded = await this.deps.guard.check(this.settings.sensitive_app_exclusions);
      if (excluded.excluded) this.message = 'Capture skipped for a sensitive application.';
      else if (this.status === 'monitoring') {
        const frames = await this.deps.capture.captureAllMonitors({ quality: this.settings.screenshot_quality, maxWidth: this.settings.screenshot_max_width });
        const now = new Date(), parts = getLocalDateParts(now, zone);
        if (this.status !== 'monitoring') return;
        for (const frame of frames) {
          await queue.enqueue({ item: {
            id: crypto.randomUUID(), user_id: session.user.user_id, device_id: this.deps.device.device_id,
            device_name: this.deps.device.device_name, file_name: parts.timeFilenamePart + '.jpg',
            local_date: parts.dateKey, captured_at: now.toISOString(), monitor: frame.monitor,
            width: frame.width, height: frame.height, size_bytes: frame.jpegBuffer.length,
            sha256: CryptoHash(frame.jpegBuffer),
          }, jpegBuffer: frame.jpegBuffer, maxStorageMb: this.settings.local_queue_max_mb,
          retentionDays: this.settings.local_queue_retention_days });
        }
        this.message = 'Screenshot captured.';
      }
    }
    if (Date.now() >= this.nextSync) {
      this.nextSync = Date.now() + this.settings.drive_sync_interval_seconds * 1000;
      // Save progress before any network call so an offline crash can recover it.
      await activity.persistCurrent();
      const device = this.deps.device;
      const identity = { deviceId: device.device_id, deviceName: device.device_name, os: device.os };
      const remote = await this.request<{ settings: Record<string, unknown> }>('desktop_settings');
      this.applySettings(remote.settings);
      await this.syncBrowserPolicy(remote.settings.blocked_urls);
      const earliestDay = getLocalDateParts(new Date(Date.now() - this.retentionDays * 86400000), zone).dateKey;
      let deferredError: unknown;
      try {
        const history = await activity.pendingHistory(session.user.user_id, today, earliestDay);
        for (const { record, fingerprint } of history) {
          await this.syncRecord(record, identity, true);
          await activity.acknowledgeHistory(session.user.user_id, record.date, fingerprint);
        }
      } catch (err) {
        deferredError = err;
      }
      try {
        await queue.flushTo(async (item, jpeg) => {
          if (item.user_id !== session.user.user_id) throw new Error('Queue belongs to another user');
          await this.request('desktop_upload', { ...identity, id: item.id, localDate: item.local_date,
            capturedAt: item.captured_at, width: item.width, height: item.height, monitor: item.monitor, image: jpeg.toString('base64') });
          await activity.upsertScreenshotRecord(session.user.user_id, zone, {
            id: item.id, user_id: item.user_id, device_id: item.device_id, device_name: item.device_name,
            file_name: item.file_name, google_drive_file_id: item.id, captured_at: item.captured_at,
            uploaded_at: new Date().toISOString(), monitor: item.monitor, status: 'uploaded',
          }, item.local_date);
        });
      } catch (err) {
        deferredError ??= err;
      }
      const snap = activity.getSnapshot();
      if (snap) {
        const activeEventsToSend = this.teamTrackingSettings.activity_tracking ? this.pendingActiveEvents.slice(0, 120) : [];
        const mouseEvents = this.teamTrackingSettings.activity_tracking ? this.mouseAudit.snapshot() : [];
        const rawAppLogs = (this.teamTrackingSettings.activity_tracking || this.teamTrackingSettings.website_tracking)
          ? this.appTracker.snapshot()
          : [];
        const applicationLogs = this.teamTrackingSettings.website_tracking
          ? rawAppLogs
          : rawAppLogs.map((entry) => ({ ...entry, url: null }));
        await this.syncRecord(snap, identity, false, activeEventsToSend, mouseEvents, applicationLogs);
        if (mouseEvents.length) await this.mouseAudit.acknowledge(mouseEvents);
        if (rawAppLogs.length) this.appTracker.acknowledge(rawAppLogs);
        if (activeEventsToSend.length > 0) {
          this.pendingActiveEvents.splice(0, activeEventsToSend.length);
          if (this.eventsPath) await atomicWriteJson(this.eventsPath, this.pendingActiveEvents);
        }
      }
      if (this.status === 'monitoring') {
        this.message = this.isIdle ? 'Idle (no mouse/keyboard activity).' : 'Checked in.';
      }
      await activity.persistCurrent();
      if (deferredError) throw deferredError;
    }
  }

  private async syncRecord(record: DailyActivityRecord, identity: Record<string, unknown>, historical: boolean,
    activeEvents: Array<{ minute: string; timestamp: string }> = [], mouseEvents: MouseAuditEvent[] = [],
    applicationLogs: AppLogEntry[] = []) {
    const now = Date.now();
    const segments = record.segments.map(seg => ({
      ...seg,
      duration_seconds: seg.end_at ? seg.duration_seconds : Math.max(0, Math.floor((now - Date.parse(seg.start_at)) / 1000)),
    }));
    // Send all segments, including days with more than the API's batch limit.
    const batches = segments.length ? Array.from({ length: Math.ceil(segments.length / 100) },
      (_, index) => segments.slice(index * 100, (index + 1) * 100)) : [[]];
    for (let index = 0; index < batches.length; index++) {
      const live = !historical && index === batches.length - 1;
      await this.request('desktop_sync', { ...identity, localDate: record.date, timezone: record.timezone,
        historical: !live, status: live ? this.status : 'idle', isIdle: live && this.status === 'monitoring' && this.isIdle,
        ...(live && this.isIdle && this.idleStartedAtMs ? { idleStartedAt: new Date(this.idleStartedAtMs).toISOString() } : {}),
        monitoredSeconds: record.monitored_seconds, idleSeconds: record.idle_seconds ?? 0,
        activeInputSeconds: record.active_input_seconds ?? 0, lastInputAt: record.last_input_at ?? null,
        manualPauseSeconds: record.manual_pause_seconds, systemPauseSeconds: record.system_pause_seconds,
        screenshotsCount: record.screenshots_count, segments: batches[index],
        activeEvents: live ? activeEvents : [],
        ...(live ? { injectedMouseEvents: mouseEvents } : {}),
        ...(live && applicationLogs.length ? { applicationLogs } : {}),
      });
    }
  }
  state(): SupabaseDesktopState {
    const snap = this.activity?.getSnapshot();
    const currentBreak = this.status === 'paused_manual' ? this.lastBreak : null;
    return { enabled: true, user: this.session?.user ?? null, team: this.teamInfo,
      teamTrackingSettings: { ...this.teamTrackingSettings },
      status: this.status, seconds: snap?.monitored_seconds ?? 0,
      idleSeconds: snap?.idle_seconds ?? 0, isIdle: this.status === 'monitoring' && this.isIdle,
      screenshots: snap?.screenshots_count ?? 0, screenshotIntervalSeconds: this.settings.screenshot_interval_seconds,
      pending: this.queue?.getPendingStats().count ?? 0,
      message: this.message, browserPolicyWarning: this.browserPolicyWarning,
      browserPolicyNeedsAdmin: this.browserPolicyNeedsAdmin, macPermission: this.deps.capture.getMacScreenPermissionStatus(),
      showCheckInReminder: this.checkInReminder() !== null, checkoutReasonRequired: this.checkoutReasonRequired(),
      breakTypes: this.breakTypes,
      currentBreak: currentBreak && {
        name: currentBreak.type.name, allowedMinutes: currentBreak.type.allowedMinutes,
        elapsedSeconds: Math.max(0, Math.floor((Date.now() - currentBreak.startedAtMs) / 1000)),
      } };
  }
  private checkoutReasonRequired(now = new Date()): boolean {
    if (this.status === 'idle') return false;
    const activity = this.activity?.getSnapshot(now.getTime());
    return activity?.date !== getLocalDateParts(now, this.settings.timezone).dateKey || activity.monitored_seconds < 8 * 3600;
  }
  checkInReminder(now = new Date()): { userId: string; date: string } | null {
    const session = this.session;
    if (this.deps.device.platform !== 'win32' || !session || this.accessRevoked || this.status === 'monitoring') return null;
    if (session.expires !== null && Date.parse(session.expires) <= now.getTime()) return null;
    if (!isWithinWorkingSchedule(now, this.settings)) return null;

    const date = getLocalDateParts(now, this.settings.timezone).dateKey;
    const activity = this.activity?.getSnapshot(now.getTime());
    if (activity?.date === date && activity.segments.some(segment => segment.type === 'monitoring')) return null;
    return { userId: session.user.user_id, date };
  }
  idleNotificationState(nowMs = Date.now()): IdleNotificationState | null {
    const session = this.session;
    if (!session || this.accessRevoked || this.status !== 'monitoring' || !this.isIdle) return null;
    if (session.expires !== null && Date.parse(session.expires) <= nowMs) return null;
    const threshold = this.settings.idle_timeout_seconds ?? DEFAULT_GLOBAL_SETTINGS.idle_timeout_seconds;
    let osIdle: number | null = null;
    if (this.deps.getIdleSeconds) {
      osIdle = Math.max(0, Math.floor(this.deps.getIdleSeconds()));
      if (osIdle < threshold) return null;
    }
    const idleStartedAtMs = this.idleStartedAtMs ?? (osIdle !== null ? nowMs - osIdle * 1000 : nowMs);
    const idleDurationSeconds = Math.max(0, Math.floor((nowMs - idleStartedAtMs) / 1000));
    return {
      userId: session.user.user_id,
      idleStartedAtMs,
      idleDurationSeconds,
    };
  }
  private async runSessionAction(action: () => Promise<SupabaseDesktopState>): Promise<SupabaseDesktopState> {
    if (this.controlPending) throw new Error('Wait for the current action to finish.');
    this.controlPending = true;
    try {
      return await action();
    } finally {
      this.controlPending = false;
    }
  }

  async control(action: 'start' | 'pause' | 'resume' | 'stop', _consent = true, reason?: unknown, breakTypeId?: unknown) {
    return this.runSessionAction(() => this.performControl(action, reason, breakTypeId));
  }

  private async performControl(action: 'start' | 'pause' | 'resume' | 'stop', inputReason: unknown, breakTypeId: unknown) {
    if (!this.session || !this.activity) throw new Error('Sign in first.');
    if (this.accessRevoked && action !== 'stop' && action !== 'pause') throw new Error('Access revoked. Sign out and sign in again.');
    if (this.session.expires !== null && Date.parse(this.session.expires) <= Date.now() && action !== 'stop' && action !== 'pause')
      throw new Error('Session expired. Sign out and sign in again.');
    const previous = this.status;
    if ((action === 'pause' || action === 'stop') && inputReason !== undefined &&
        (typeof inputReason !== 'string' || inputReason.length > ACTIVITY_REASON_MAX_LENGTH)) {
      throw new Error(`Enter a reason of ${ACTIVITY_REASON_MAX_LENGTH} characters or fewer.`);
    }
    const reason = typeof inputReason === 'string' ? inputReason.trim() : '';
    const typeChosen = breakTypeId !== undefined && breakTypeId !== null;
    const breakType = typeChosen ? this.breakTypes.find(type => type.id === breakTypeId) : reason ? PLAIN_BREAK : undefined;
    if (action === 'pause' && previous === 'monitoring' && !breakType) throw new Error(BREAK_TYPE_REQUIRED);
    if (this.status !== 'monitoring') this.stopInputAudits();
    if (this.work) await this.work;
    if (action === 'stop' && this.status !== 'idle' &&
        this.activity.getSnapshot()?.date !== getLocalDateParts(new Date(), this.settings.timezone).dateKey) {
      await this.tick();
    }
    const id = this.session.user.user_id, zone = this.settings.timezone;
    if (action === 'start' && previous === 'idle') {
      await this.deps.validateAppVersion?.();
      const permission = this.deps.capture.getMacScreenPermissionStatus();
      if (permission === 'denied' || permission === 'restricted') throw new Error('Enable screen recording permission first.');
      if (this.settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), this.settings)) throw new Error('Outside working hours.');
      const startedAt = new Date();
      this.consent = true; this.isIdle = false; this.idleStartedAtMs = null; this.status = 'monitoring'; this.nextCapture = 0;
      this.lastActiveAuditMinute = startedAt.toISOString().slice(0, 16);
      this.lastActiveTransitionMs = startedAt.getTime();
      await this.activity.openSegment(id, zone, 'monitoring', 'user_started', startedAt);
    } else if (action === 'resume' && (this.status === 'paused_manual' || this.status === 'paused_system')) {
      await this.deps.validateAppVersion?.();
      if (this.settings.enforce_working_hours && !isWithinWorkingSchedule(new Date(), this.settings)) throw new Error('Outside working hours.');
      const resumedAt = new Date();
      this.isIdle = false; this.idleStartedAtMs = null; this.status = 'monitoring'; this.nextCapture = 0;
      this.lastActiveAuditMinute = resumedAt.toISOString().slice(0, 16);
      this.lastActiveTransitionMs = resumedAt.getTime();
      await this.activity.openSegment(id, zone, 'monitoring', 'user_resumed', resumedAt);
    } else if (action === 'pause' && previous === 'monitoring' && breakType) {
      const startedAt = new Date();
      const label = !breakType.id ? reason : reason ? `${breakType.name}: ${reason}` : breakType.name;
      this.status = 'paused_manual';
      try {
        await this.activity.openSegment(id, zone, 'paused_manual', 'user_paused', startedAt,
          label.slice(0, ACTIVITY_REASON_MAX_LENGTH), breakType.id ?? undefined);
      } catch (error) {
        this.status = previous;
        throw error;
      }
      this.lastBreak = { type: breakType, startedAtMs: startedAt.getTime() };
      this.stopInputAudits();
      this.isIdle = false;
      this.idleStartedAtMs = null;
    } else if (action === 'stop' && this.status !== 'idle') {
      const now = new Date();
      if (this.checkoutReasonRequired(now) && !reason) throw new Error(EARLY_CHECKOUT_REASON_REQUIRED);
      const status = this.status;
      this.status = 'idle';
      try {
        await this.activity.recordCheckout(id, zone, now, reason || undefined);
      } catch (error) {
        this.status = status;
        throw error;
      }
      this.stopInputAudits();
      this.isIdle = false;
      this.idleStartedAtMs = null;
    }
    this.message = this.status === 'monitoring' ? 'Checked in.' : this.status === 'idle' ? 'Checked out.'
      : this.status === 'paused_manual' ? 'On break.' : 'Paused.';
    this.nextSync = 0;
    await this.tick();
    return this.state();
  }
  async systemPause() {
    if (this.status !== 'monitoring' || !this.session || !this.activity) return;
    if (this.work) await this.work;
    if (this.status !== 'monitoring' || !this.session || !this.activity) return;
    this.isIdle = false;
    this.idleStartedAtMs = null;
    this.stopInputAudits();
    this.lastInputSampleAt = 0;
    this.status = 'paused_system';
    await this.activity.openSegment(this.session.user.user_id, this.settings.timezone, 'paused_system', 'system_lock_or_sleep');
    this.message = 'Paused (screen locked or asleep).';
    this.nextSync = 0;
  }
  async logout() {
    return this.runSessionAction(() => this.performLogout());
  }

  private async performLogout() {
    if (this.status !== 'idle') throw new Error(SIGN_OUT_REQUIRES_CHECKOUT);
    this.stopInputAudits();
    await this.saveChatOutbox([]);
    await this.deps.crypto.deleteSecretFile(sessionFile);
    this.isIdle = false;
    this.idleStartedAtMs = null;
    this.lastInputSampleAt = 0;
    this.status = 'idle';
    if (this.work) await this.work;
    if (this.activity && this.session) await this.activity.closeActiveSegment(this.session.user.user_id, this.settings.timezone);
    this.status = 'idle';
    if (this.session) {
      this.nextSync = 0; await this.tick();
      await this.request('desktop_logout', {
        deviceId: this.deps.device.device_id,
        deviceName: this.deps.device.device_name,
      }).catch(() => undefined);
    }
    this.session = null; this.activity = null; this.queue = null;
    this.lastActiveAuditMinute = null; this.lastActiveTransitionMs = 0; this.pendingActiveEvents = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = null; this.message = 'Signed out.';
    return this.state();
  }
  async shutdown() {
    this.stopInputAudits();
    this.isIdle = false;
    this.idleStartedAtMs = null;
    this.lastInputSampleAt = 0;
    this.status = 'idle';
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.work) await this.work;
    if (this.session && this.activity) {
      this.status = 'idle';
      await this.activity.closeActiveSegment(this.session.user.user_id, this.settings.timezone);
      this.nextSync = 0; await this.tick();
    }
    this.lastActiveAuditMinute = null; this.lastActiveTransitionMs = 0; this.pendingActiveEvents = [];
  }
  trayState(): MonitorRuntimeState {
    const s = this.state();
    return { status: s.status, sessionStartedAt: null, todayMonitoredSeconds: s.seconds, todayManualPauseSeconds: 0,
      todaySystemPauseSeconds: 0, todayScreenshotsCount: s.screenshots, lastScreenshotAt: null, nextScreenshotAt: null,
      pendingUploadsCount: s.pending, pendingUploadsBytes: this.queue?.getPendingStats().totalBytes ?? 0,
      driveStatus: this.session ? 'connected' : 'unconfigured', lastSyncAt: null, lastCaptureMessage: s.message,
      deviceId: this.deps.device.device_id, deviceName: this.deps.device.device_name, osName: this.deps.device.os,
      macScreenPermission: this.deps.capture.getMacScreenPermissionStatus(), consentRequired: false, outsideWorkingHours: false,
      breakTypes: s.breakTypes };
  }
}
function CryptoHash(buffer: Buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
