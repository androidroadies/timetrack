import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseDesktopMonitor } from '../src/main/supabase/desktopMonitor';
import { CryptoService, type SafeStorageAdapter } from '../src/main/security/cryptoService';
import type { ScreenshotCaptureService } from '../src/main/screenshot/captureService';
import type { SensitiveAppGuard } from '../src/main/screenshot/sensitiveAppGuard';

const mockSafe: SafeStorageAdapter = {
  isEncryptionAvailable: () => true,
  encryptString: (p) => Buffer.from(p, 'utf8'),
  decryptString: (b) => b.toString('utf8'),
};

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-supa-monitor-'));
  tempDirs.push(dir);
  return dir;
}

describe('SupabaseDesktopMonitor per-minute active audit events', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T10:00:10.000Z'));
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  });

  afterEach(async () => {
    vi.useRealTimers();
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    while (tempDirs.length > 0) {
      await fs.promises.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('queues one active event per active minute when mouse/keyboard input occurs and omits idle minutes', async () => {
    const dir = await makeTempDir();
    const syncCalls: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (body.action === 'desktop_login') {
        return new Response(
          JSON.stringify({
            token: 'a'.repeat(64),
            expires: new Date(Date.now() + 48 * 3600_000).toISOString(),
            user: { user_id: 'emp-1', name: 'Alice', email: 'alice@example.com' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (body.action === 'desktop_settings') {
        return new Response(
          JSON.stringify({
            settings: {
              screenshot_interval_seconds: 3600,
              idle_timeout_seconds: 60,
              screenshot_quality: 75,
              screenshot_max_width: 1920,
              sync_interval_seconds: 60,
              timezone: 'UTC',
              enforce_working_hours: false,
              working_hours_start: '09:00',
              working_hours_end: '18:00',
              working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
              sensitive_app_exclusions: [],
              local_queue_max_mb: 500,
              local_queue_retention_days: 7,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (body.action === 'desktop_sync') {
        syncCalls.push(body);
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    let idleSeconds = 0;
    const validateAppVersion = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const monitor = new SupabaseDesktopMonitor({
      dir,
      crypto: new CryptoService(dir, mockSafe),
      device: {
        device_id: 'DEV-1',
        device_name: 'Alice-PC',
        os: 'Windows 11',
        platform: 'win32',
      },
      capture: {
        getMacScreenPermissionStatus: () => 'not-applicable',
        captureAllMonitors: async () => [],
      } as unknown as ScreenshotCaptureService,
      guard: {
        check: async () => ({ excluded: false }),
      } as unknown as SensitiveAppGuard,
      getIdleSeconds: () => idleSeconds,
      validateAppVersion,
    });

    expect(monitor.checkInReminder()).toBeNull();
    expect((await monitor.login('alice@example.com', 'supersecret123')).showCheckInReminder).toBe(true);
    expect(monitor.checkInReminder()).toEqual({ userId: 'emp-1', date: '2026-12-16' });
    expect(monitor.checkInReminder(new Date('2026-12-16T08:59:00Z'))).toBeNull();
    expect(monitor.checkInReminder(new Date('2026-12-16T18:01:00Z'))).toBeNull();
    syncCalls.length = 0;

    // Check in at 10:00:10 -> no active event for 10:00 (already check_in)
    validateAppVersion.mockRejectedValueOnce(new Error('Update required.'));
    await expect(monitor.control('start', true)).rejects.toThrow('Update required.');
    expect(monitor.state().status).toBe('idle');
    expect((await monitor.control('start', true)).showCheckInReminder).toBe(false);
    expect(syncCalls.at(-1)?.activeEvents).toEqual([]);

    // Active mouse movement in 10:01 (multiple ticks in same minute -> single 10:01 event)
    vi.setSystemTime(new Date('2026-12-16T10:01:05.000Z'));
    idleSeconds = 0;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    vi.setSystemTime(new Date('2026-12-16T10:01:30.000Z'));
    idleSeconds = 0;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    // Sync runs at 10:01:30 (because nextSync from 10:00:10 + 60s = 10:01:10 <= 10:01:30)
    const syncAfterMin1 = syncCalls.at(-1);
    expect(syncAfterMin1?.activeEvents).toEqual([
      { minute: '2026-12-16T10:01', timestamp: '2026-12-16T10:01:05.000Z' },
    ]);

    // Stop moving mouse at 10:01:30 -> by 10:02:30 osIdle reaches 60 -> goes idle without emitting 10:02 activeEvent
    vi.setSystemTime(new Date('2026-12-16T10:02:00.000Z'));
    idleSeconds = 30;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    vi.setSystemTime(new Date('2026-12-16T10:02:30.000Z'));
    idleSeconds = 60;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    const syncAtIdle = syncCalls.at(-1);
    expect(syncAtIdle?.isIdle).toBe(true);
    expect(syncAtIdle?.activeEvents).toEqual([]);

    // Resume mouse movement at 10:03:10 -> activity_resumed handles 10:03 without duplicate activeEvent
    vi.setSystemTime(new Date('2026-12-16T10:03:10.000Z'));
    idleSeconds = 0;
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    expect(syncCalls.at(-1)?.isIdle).toBe(false);
    expect(syncCalls.at(-1)?.activeEvents).toEqual([]);

    // Continue active mouse movement at 10:04:15 -> emits 10:04 activeEvent
    vi.setSystemTime(new Date('2026-12-16T10:04:15.000Z'));
    idleSeconds = 0;
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    expect(syncCalls.at(-1)?.activeEvents).toEqual([
      { minute: '2026-12-16T10:04', timestamp: '2026-12-16T10:04:15.000Z' },
    ]);

    await expect(monitor.control('pause')).rejects.toThrow('Choose a break type.');
    await expect(monitor.control('pause', true, '   ')).rejects.toThrow('Choose a break type.');
    await expect(monitor.control('pause', true, 'x'.repeat(501))).rejects.toThrow('500 characters');
    expect(monitor.state().status).toBe('monitoring');
    const pauseReason = 'Wrapping up a longer phone call before returning to regular work on this computer. '.repeat(2).trim();
    expect((await monitor.control('pause', true, `  ${pauseReason}  `)).status).toBe('paused_manual');
    expect(syncCalls.at(-1)?.status).toBe('paused_manual');
    expect(syncCalls.at(-1)?.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'paused_manual', reason: 'user_paused', pause_reason: pauseReason }),
    ]));
    await expect(monitor.logout()).rejects.toThrow('Check out before signing out.');
    expect((await monitor.control('resume')).status).toBe('monitoring');
    await monitor.systemPause();
    expect(monitor.state().status).toBe('paused_system');
    await expect(monitor.logout()).rejects.toThrow('Check out before signing out.');
    expect((await monitor.control('resume')).status).toBe('monitoring');
    await expect(monitor.control('stop')).rejects.toThrow('Enter a reason');
    await expect(monitor.control('stop', true, '  ')).rejects.toThrow('Enter a reason');
    await expect(monitor.control('stop', true, 'x'.repeat(501))).rejects.toThrow('500 characters');
    await expect(monitor.logout()).rejects.toThrow('Check out before signing out.');
    expect(monitor.state()).toMatchObject({ status: 'monitoring', checkoutReasonRequired: true });
    validateAppVersion.mockRejectedValue(new Error('Update required.'));
    expect(await monitor.control('stop', true, '  Leaving for an appointment.  ')).toMatchObject({ status: 'idle', showCheckInReminder: false });
    expect(syncCalls.at(-1)?.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: 'user_checked_out', checkout_reason: 'Leaving for an appointment.' }),
    ]));

    validateAppVersion.mockResolvedValue(undefined);
    vi.setSystemTime(new Date('2026-12-17T09:00:00Z'));
    await monitor.control('start');
    expect(syncCalls.find(call => call.historical && call.localDate === '2026-12-16')?.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'paused_manual', pause_reason: pauseReason }),
    ]));
    vi.setSystemTime(new Date('2026-12-17T17:00:00Z'));
    expect(monitor.state().checkoutReasonRequired).toBe(false);
    expect((await monitor.control('stop')).status).toBe('idle');
    expect((await monitor.logout()).user).toBeNull();

    await monitor.shutdown();
  });

  it('restores employee access after several days but forgets signed-out and revoked tokens', async () => {
    const dir = await makeTempDir();
    const createMonitor = () => new SupabaseDesktopMonitor({
      dir, crypto: new CryptoService(dir, mockSafe),
      device: { device_id: 'DEV-1', device_name: 'PC', os: 'Windows', platform: 'win32' },
      capture: { getMacScreenPermissionStatus: () => 'not-applicable' } as unknown as ScreenshotCaptureService,
      guard: {} as SensitiveAppGuard,
    });
    let revoked = false;
    let logins = 0;
    globalThis.fetch = vi.fn(async (_url, init) => {
      const { action } = JSON.parse(String(init?.body));
      if (action === 'desktop_login') {
        logins++;
        return Response.json({ token: 'a'.repeat(64), expires: null,
          user: { user_id: 'emp-1', name: 'Alice', email: 'alice@example.com' } });
      }
      if (revoked) return Response.json({ error: 'Access denied' }, { status: 403 });
      return Response.json({ settings: { timezone: 'UTC', sync_interval_seconds: 60, retention_days: 7 } });
    }) as typeof fetch;
    const first = createMonitor();
    await first.login('alice@example.com', 'password');
    vi.setSystemTime(new Date('2026-12-19T10:00:10Z'));
    await first.control('start');
    await first.shutdown();
    const next = createMonitor();
    await next.restoreSession();
    expect(next.state()).toMatchObject({ user: { user_id: 'emp-1' }, status: 'idle' });
    expect(logins).toBe(1);
    const signingOut = next.logout();
    await expect(next.control('start')).rejects.toThrow('Wait for the current action to finish.');
    await signingOut;
    const fresh = createMonitor();
    await fresh.restoreSession();
    expect(fresh.state().user).toBeNull();
    await fresh.login('alice@example.com', 'password');
    await fresh.shutdown();
    revoked = true;
    await expect(createMonitor().restoreSession()).rejects.toThrow('Access denied');
    revoked = false;
    const last = createMonitor();
    await last.restoreSession();
    expect(last.state().user).toBeNull();
  });

  it('replays a completed offline day without changing live status', async () => {
    vi.setSystemTime(new Date('2026-12-16T23:59:30Z'));
    const dir = await makeTempDir();
    let online = true;
    const syncCalls: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      if (!online) throw new Error('Offline');
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (body.action === 'desktop_login') return Response.json({
        token: 'a'.repeat(64), expires: '2026-12-18T00:00:00Z',
        user: { user_id: 'emp-1', name: 'Alice', email: 'alice@example.com' },
      });
      if (body.action === 'desktop_settings') return Response.json({ settings: {
        timezone: 'UTC', screenshot_interval_seconds: 3600, sync_interval_seconds: 60,
        screenshot_quality: 75, screenshot_max_width: 1920, retention_days: 7,
      } });
      if (body.action === 'desktop_sync') syncCalls.push(body);
      return Response.json({ ok: true });
    }) as typeof fetch;
    const monitor = new SupabaseDesktopMonitor({
      dir, crypto: new CryptoService(dir, mockSafe),
      device: { device_id: 'DEV-1', device_name: 'PC', os: 'Windows', platform: 'win32' },
      capture: { getMacScreenPermissionStatus: () => 'not-applicable', captureAllMonitors: async () => [] } as unknown as ScreenshotCaptureService,
      guard: { check: async () => ({ excluded: false }) } as unknown as SensitiveAppGuard,
    });
    await monitor.login('alice@example.com', 'password');
    await monitor.control('start');
    online = false;
    vi.setSystemTime(new Date('2026-12-17T00:00:10Z'));
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    online = true;
    vi.setSystemTime(new Date('2026-12-17T00:00:30Z'));
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    const historical = syncCalls.find(call => call.historical === true && call.localDate === '2026-12-16');
    expect(historical?.monitoredSeconds).toBe(30);
    expect((historical?.segments as Array<{ end_at: string }>)[0]?.end_at).toBe('2026-12-17T00:00:00.000Z');
    expect(syncCalls.at(-1)).toMatchObject({ localDate: '2026-12-17', status: 'monitoring', historical: false });
    await monitor.shutdown();
  });

  describe('breaks', () => {
    const LUNCH = '11111111-1111-4111-8111-111111111111';
    const MEETING = '22222222-2222-4222-8222-222222222222';

    async function checkedIn(breakTypes?: unknown) {
      const dir = await makeTempDir();
      const syncCalls: Array<Record<string, unknown>> = [];
      globalThis.fetch = vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (body.action === 'desktop_login') return Response.json({
          token: 'a'.repeat(64), expires: null, user: { user_id: 'emp-1', name: 'Alice', email: 'alice@example.com' },
        });
        if (body.action === 'desktop_settings') return Response.json({ settings: {
          timezone: 'UTC', screenshot_interval_seconds: 3600, sync_interval_seconds: 60,
          screenshot_quality: 75, screenshot_max_width: 1920, retention_days: 7, break_types: breakTypes,
        } });
        if (body.action === 'desktop_sync') syncCalls.push(body);
        return Response.json({ ok: true });
      }) as typeof fetch;
      const monitor = new SupabaseDesktopMonitor({
        dir, crypto: new CryptoService(dir, mockSafe),
        device: { device_id: 'DEV-1', device_name: 'PC', os: 'Windows', platform: 'win32' },
        capture: { getMacScreenPermissionStatus: () => 'not-applicable', captureAllMonitors: async () => [] } as unknown as ScreenshotCaptureService,
        guard: { check: async () => ({ excluded: false }) } as unknown as SensitiveAppGuard,
      });
      await monitor.login('alice@example.com', 'password');
      await monitor.control('start');
      const sentBreaks = () => (syncCalls.at(-1)?.segments as Array<Record<string, unknown>>).filter(s => s.type === 'paused_manual');
      return { monitor, syncCalls, sentBreaks, tick: () => (monitor as unknown as { tick(): Promise<void> }).tick() };
    }
    const companyTypes = [
      { id: LUNCH, name: 'Lunch Break', is_paid: false, max_duration_minutes: 45 },
      { id: MEETING, name: 'Meeting', is_paid: true, max_duration_minutes: 60 },
    ];

    it('starts a break from the company list, counts it, and ends it', async () => {
      const { monitor, sentBreaks } = await checkedIn(companyTypes);
      expect(monitor.state().breakTypes).toEqual([
        { id: LUNCH, name: 'Lunch Break', isPaid: false, allowedMinutes: 45 },
        { id: MEETING, name: 'Meeting', isPaid: true, allowedMinutes: 60 },
      ]);
      expect(monitor.state().currentBreak).toBeNull();

      await expect(monitor.control('pause', true, undefined, 'gone')).rejects.toThrow('Choose a break type.');
      expect(monitor.state().status).toBe('monitoring');

      await monitor.control('pause', true, undefined, LUNCH);
      expect(sentBreaks()).toEqual([expect.objectContaining({ break_type_id: LUNCH, pause_reason: 'Lunch Break', reason: 'user_paused' })]);
      vi.setSystemTime(Date.now() + 5 * 60_000);
      expect(monitor.state().currentBreak).toEqual({ name: 'Lunch Break', allowedMinutes: 45, elapsedSeconds: 300 });

      await monitor.control('resume');
      expect(monitor.state().currentBreak).toBeNull();

      await monitor.control('pause', true, '  with a client  ', MEETING);
      expect(sentBreaks().at(-1)).toMatchObject({ break_type_id: MEETING, pause_reason: 'Meeting: with a client' });
      await monitor.control('stop', true, 'Done for today');
      expect(monitor.state().currentBreak).toBeNull();
      await monitor.shutdown();
    });

    it('keeps the longest note within what the server accepts', async () => {
      const { monitor, sentBreaks } = await checkedIn(companyTypes);
      await monitor.control('pause', true, 'x'.repeat(500), LUNCH);
      expect(String(sentBreaks()[0]?.pause_reason)).toHaveLength(500);
      await monitor.shutdown();
    });

    it('does not call an automatic pause a break', async () => {
      const { monitor } = await checkedIn(companyTypes);
      await monitor.systemPause();
      expect(monitor.state()).toMatchObject({ status: 'paused_system', currentBreak: null });
      await monitor.shutdown();
    });

    it('carries the break and its type past midnight', async () => {
      vi.setSystemTime(new Date('2026-12-16T23:50:00Z'));
      const { monitor, syncCalls, tick } = await checkedIn(companyTypes);
      await monitor.control('pause', true, undefined, MEETING);
      vi.setSystemTime(new Date('2026-12-17T00:10:00Z'));
      await tick();
      expect(monitor.state().currentBreak).toEqual({ name: 'Meeting', allowedMinutes: 60, elapsedSeconds: 1200 });
      const breakOn = (date: string) => (syncCalls.filter(call => call.localDate === date).at(-1)?.segments as Array<Record<string, unknown>>)
        .find(segment => segment.type === 'paused_manual');
      expect(breakOn('2026-12-16')).toMatchObject({ break_type_id: MEETING, end_at: '2026-12-17T00:00:00.000Z' });
      expect(breakOn('2026-12-17')).toMatchObject({ break_type_id: MEETING, reason: 'day_rollover', end_at: null });
      await monitor.shutdown();
    });

    it('offers one plain break when the server lists no usable types', async () => {
      for (const listed of [undefined, [], [{ id: 7, name: '' }]]) {
        const { monitor, sentBreaks } = await checkedIn(listed);
        expect(monitor.state().breakTypes).toEqual([{ id: null, name: 'Break', isPaid: false, allowedMinutes: null }]);
        await monitor.control('pause', true, 'Break');
        expect(sentBreaks()[0]).toMatchObject({ pause_reason: 'Break' });
        expect(sentBreaks()[0]).not.toHaveProperty('break_type_id');
        expect(monitor.state().currentBreak).toEqual({ name: 'Break', allowedMinutes: null, elapsedSeconds: 0 });
        await monitor.shutdown();
      }
    });
  });

  it('reports live idle notification state across idle start, repeat, resume, pause, and midnight rollover', async () => {
    vi.setSystemTime(new Date('2026-12-16T23:55:00.000Z'));
    const dir = await makeTempDir();
    globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (body.action === 'desktop_login') {
        return Response.json({
          token: 'b'.repeat(64),
          expires: null,
          user: { user_id: 'emp-idle', name: 'Bob', email: 'bob@example.com' },
        });
      }
      if (body.action === 'desktop_settings') {
        return Response.json({
          settings: {
            timezone: 'UTC',
            screenshot_interval_seconds: 3600,
            idle_timeout_seconds: 60,
            sync_interval_seconds: 60,
            screenshot_quality: 75,
            screenshot_max_width: 1920,
            retention_days: 7,
          },
        });
      }
      return Response.json({ ok: true });
    }) as typeof fetch;

    let idleSeconds = 0;
    const monitor = new SupabaseDesktopMonitor({
      dir,
      crypto: new CryptoService(dir, mockSafe),
      device: { device_id: 'DEV-IDLE', device_name: 'Bob-PC', os: 'Windows 11', platform: 'win32' },
      capture: {
        getMacScreenPermissionStatus: () => 'not-applicable',
        captureAllMonitors: async () => [],
      } as unknown as ScreenshotCaptureService,
      guard: { check: async () => ({ excluded: false }) } as unknown as SensitiveAppGuard,
      getIdleSeconds: () => idleSeconds,
    });

    expect(monitor.idleNotificationState()).toBeNull();
    await monitor.login('bob@example.com', 'password123');
    expect(monitor.idleNotificationState()).toBeNull();

    await monitor.control('start', true);
    expect(monitor.idleNotificationState()).toBeNull();

    // Stop activity at 23:56:00 -> reaches idle threshold at 23:57:00
    vi.setSystemTime(new Date('2026-12-16T23:57:00.000Z'));
    idleSeconds = 60;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    const started = monitor.idleNotificationState();
    expect(started).toEqual({
      userId: 'emp-idle',
      idleStartedAtMs: Date.parse('2026-12-16T23:56:00.000Z'),
      idleDurationSeconds: 60,
    });

    // Crosses midnight while still continuously idle -> preserves idleStartedAtMs & grows duration
    vi.setSystemTime(new Date('2026-12-17T00:02:00.000Z'));
    idleSeconds = 360;
    await (monitor as unknown as { tick(): Promise<void> }).tick();

    expect(monitor.idleNotificationState()).toEqual({
      userId: 'emp-idle',
      idleStartedAtMs: Date.parse('2026-12-16T23:56:00.000Z'),
      idleDurationSeconds: 360,
    });

    // Immediately clears notification state once OS input resumes (even before next tick)
    idleSeconds = 0;
    expect(monitor.idleNotificationState()).toBeNull();

    // Tick transitions back to active monitoring
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    expect(monitor.state().isIdle).toBe(false);
    expect(monitor.idleNotificationState()).toBeNull();

    // Go idle again, then systemPause clears idle notification state
    vi.setSystemTime(new Date('2026-12-17T00:05:00.000Z'));
    idleSeconds = 60;
    await (monitor as unknown as { tick(): Promise<void> }).tick();
    expect(monitor.idleNotificationState()?.idleDurationSeconds).toBe(60);

    await monitor.systemPause();
    expect(monitor.idleNotificationState()).toBeNull();

    await monitor.shutdown();
  });
});
