import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatDurationHm,
  formatDurationHms,
  getLocalDateParts,
  isWithinWorkingSchedule,
  startOfLocalDay,
} from '../src/shared/time';
import { DEFAULT_GLOBAL_SETTINGS } from '../src/shared/constants';
import { ActivityStore, mergeDailyActivities } from '../src/main/storage/activityStore';
import type { DailyActivityRecord, GlobalSettingsConfig } from '../src/shared/types';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-activity-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

describe('Time formatting & ActivityStore', () => {
  it('handles overnight shifts and local day boundaries across daylight saving changes', () => {
    const settings: GlobalSettingsConfig = {
      ...DEFAULT_GLOBAL_SETTINGS, timezone: 'America/New_York',
      working_days: ['fri'], working_hours_start: '22:00', working_hours_end: '06:00',
    };
    expect(isWithinWorkingSchedule(new Date('2026-12-19T08:00:00Z'), settings)).toBe(true);
    expect(isWithinWorkingSchedule(new Date('2026-12-18T08:00:00Z'), settings)).toBe(false);
    expect(startOfLocalDay(new Date('2026-03-08T20:00:00Z'), settings.timezone).toISOString())
      .toBe('2026-03-08T05:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-03-09T20:00:00Z'), settings.timezone).toISOString())
      .toBe('2026-03-09T04:00:00.000Z');
  });

  it('formats durations and Asia/Kolkata local date parts accurately', () => {
    expect(formatDurationHms(3665)).toBe('1h 01m 05s');
    expect(formatDurationHm(3665)).toBe('1h 01m');

    // 2026-12-15T19:00:00Z is 2026-12-16 00:30:00 in Asia/Kolkata (+05:30)
    const parts = getLocalDateParts(new Date('2026-12-15T19:00:00.000Z'), 'Asia/Kolkata');
    expect(parts.dateKey).toBe('2026-12-16');
    expect(parts.timeFilenamePart).toBe('00-30-00');

    const settings: GlobalSettingsConfig = {
      ...DEFAULT_GLOBAL_SETTINGS,
      working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      sensitive_app_exclusions: [],
      updated_at: new Date().toISOString(),
    };
    // Tuesday 10:00 IST = 04:30 UTC on 2026-12-15
    expect(isWithinWorkingSchedule(new Date('2026-12-15T04:30:00.000Z'), settings)).toBe(true);
    // Tuesday 21:00 IST = 15:30 UTC
    expect(isWithinWorkingSchedule(new Date('2026-12-15T15:30:00.000Z'), settings)).toBe(false);
  });

  it('tracks monitoring duration while excluding manual pauses and system sleep/lock durations', async () => {
    const dir = await makeTempDir();
    const store = new ActivityStore(dir, {
      device_id: 'DEV1',
      device_name: 'John-PC',
      os: 'Windows 11',
      platform: 'win32',
    });

    const t0 = new Date('2026-12-15T03:30:00.000Z'); // 09:00 IST
    const t1 = new Date('2026-12-15T04:30:00.000Z'); // 10:00 IST (60m monitoring)
    const t2 = new Date('2026-12-15T04:45:00.000Z'); // 10:15 IST (15m manual pause)
    const t3 = new Date('2026-12-15T05:15:00.000Z'); // 10:45 IST (30m monitoring)
    const t4 = new Date('2026-12-15T05:35:00.000Z'); // 11:05 IST (20m system lock)
    const t5 = new Date('2026-12-15T06:05:00.000Z'); // 11:35 IST (30m monitoring)

    await store.openSegment('EMP001', 'Asia/Kolkata', 'monitoring', 'start', t0);
    await store.openSegment('EMP001', 'Asia/Kolkata', 'paused_manual', 'lunch', t1);
    await store.openSegment('EMP001', 'Asia/Kolkata', 'monitoring', 'resume', t2);
    await store.openSegment('EMP001', 'Asia/Kolkata', 'paused_system', 'lock-screen', t3);
    await store.openSegment('EMP001', 'Asia/Kolkata', 'monitoring', 'unlock', t4);
    const final = await store.closeActiveSegment('EMP001', 'Asia/Kolkata', t5);

    expect(final.monitored_seconds).toBe(120 * 60); // 60 + 30 + 30 min = 7200s
    expect(final.manual_pause_seconds).toBe(15 * 60);
    expect(final.system_pause_seconds).toBe(20 * 60);
  });

  it('merges multi-device daily activity records without losing or duplicating screenshots', () => {
    const dev1: DailyActivityRecord = {
      date: '2026-12-15',
      timezone: 'Asia/Kolkata',
      user_id: 'EMP001',
      device_id: 'DEV1',
      device_name: 'WinPC',
      os: 'Windows 11',
      monitored_seconds: 3600,
      manual_pause_seconds: 300,
      system_pause_seconds: 0,
      screenshots_count: 1,
      segments: [
        {
          id: 's1',
          type: 'monitoring',
          start_at: '2026-12-15T03:30:00.000Z',
          end_at: '2026-12-15T04:30:00.000Z',
          duration_seconds: 3600,
        },
      ],
      screenshots: [
        {
          id: 'shot-a',
          user_id: 'EMP001',
          device_id: 'DEV1',
          file_name: '09-05-00_WinPC_Display1.jpg',
          google_drive_file_id: 'g-a',
          captured_at: '2026-12-15T03:35:00.000Z',
          uploaded_at: '2026-12-15T03:35:04.000Z',
          monitor: 1,
          status: 'uploaded',
        },
      ],
      updated_at: '2026-12-15T04:30:00.000Z',
    };

    const dev2: DailyActivityRecord = {
      date: '2026-12-15',
      timezone: 'Asia/Kolkata',
      user_id: 'EMP001',
      device_id: 'DEV2',
      device_name: 'MacBook',
      os: 'macOS 15',
      monitored_seconds: 1800,
      manual_pause_seconds: 0,
      system_pause_seconds: 600,
      screenshots_count: 2,
      segments: [
        {
          id: 's2',
          type: 'monitoring',
          start_at: '2026-12-15T06:00:00.000Z',
          end_at: '2026-12-15T06:30:00.000Z',
          duration_seconds: 1800,
        },
      ],
      screenshots: [
        // Overlapping duplicate ID plus new shot-b
        dev1.screenshots[0]!,
        {
          id: 'shot-b',
          user_id: 'EMP001',
          device_id: 'DEV2',
          file_name: '11-35-00_MacBook_Display1.jpg',
          google_drive_file_id: 'g-b',
          captured_at: '2026-12-15T06:05:00.000Z',
          uploaded_at: '2026-12-15T06:05:03.000Z',
          monitor: 1,
          status: 'uploaded',
        },
      ],
      updated_at: '2026-12-15T06:30:00.000Z',
    };

    const merged = mergeDailyActivities([dev1, dev2]);
    expect(merged).not.toBeNull();
    expect(merged?.monitored_seconds).toBe(5400);
    expect(merged?.manual_pause_seconds).toBe(300);
    expect(merged?.system_pause_seconds).toBe(600);
    expect(merged?.screenshots).toHaveLength(2);
    expect(merged?.screenshots.map((s) => s.id)).toEqual(['shot-a', 'shot-b']);
  });

  it('moves inactive threshold time out of active monitored time into idle time', async () => {
    const dir = await makeTempDir();
    const store = new ActivityStore(dir, {
      device_id: 'DEV1',
      device_name: 'John-PC',
      os: 'Windows 11',
      platform: 'win32',
    });

    const tStart = new Date('2026-12-15T04:00:00.000Z');
    const tIdleStart = new Date('2026-12-15T04:10:00.000Z'); // 10m active
    const tIdleDetected = new Date('2026-12-15T04:15:00.000Z'); // 5m idle threshold reached
    const tResume = new Date('2026-12-15T04:20:00.000Z'); // 10m total idle
    const tEnd = new Date('2026-12-15T04:25:00.000Z'); // +5m active

    await store.openSegment('EMP001', 'Asia/Kolkata', 'monitoring', 'user_started', tStart);
    await store.splitOpenSegmentToIdle('EMP001', 'Asia/Kolkata', tIdleStart, tIdleDetected);
    await store.openSegment('EMP001', 'Asia/Kolkata', 'monitoring', 'activity_resumed', tResume);
    const final = await store.closeActiveSegment('EMP001', 'Asia/Kolkata', tEnd);

    expect(final.monitored_seconds).toBe(15 * 60);
    expect(final.idle_seconds).toBe(10 * 60);
    expect(final.segments.map((s) => s.type)).toEqual(['monitoring', 'idle', 'monitoring']);

    store.recordInputActivity(12, '2026-12-15T04:24:00.000Z');
    const snap = store.getSnapshot();
    expect(snap?.active_input_seconds).toBe(12);
    expect(snap?.last_input_at).toBe('2026-12-15T04:24:00.000Z');
  });
});
