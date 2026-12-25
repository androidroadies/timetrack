import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDurationSeconds,
  formatElapsedTimer,
  getAttendanceStatusDisplay,
  getInitials,
  isValidIanaTimezone,
} from '../web-admin/src/formatters';
import { tablePage } from '../src/shared/TableFrame';

describe('admin formatters and attendance status mapping', () => {
  it('formats durations consistently in hours and minutes', () => {
    expect(formatDurationSeconds(0)).toBe('0h 00m');
    expect(formatDurationSeconds(5400)).toBe('1h 30m');
    expect(formatDurationSeconds(3665, true)).toBe('1h 01m 05s');
    expect(formatDurationSeconds(-120)).toBe('0h 00m');
  });

  it('formats elapsed active break timers accurately', () => {
    const start = '2026-12-23T10:00:00.000Z';
    expect(formatElapsedTimer(start, Date.parse('2026-12-23T10:12:34.000Z'))).toBe('12m 34s');
    expect(formatElapsedTimer(start, Date.parse('2026-12-23T11:05:09.000Z'))).toBe('1h 05m 09s');
    expect(formatElapsedTimer('invalid')).toBe('00:00');
  });

  it('formats bytes, initials, and validates IANA timezones', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(getInitials('Priya Venkataramanan-Krishnamurthy')).toBe('PV');
    expect(getInitials('Amal')).toBe('AM');
    expect(getInitials('   ')).toBe('?');
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
    expect(isValidIanaTimezone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);
  });

  it('maps all 13 attendance statuses to standardized labels and semantic tones', () => {
    const cases: Array<[string, string, string]> = [
      ['checked_in', 'Checked In', 'positive'],
      ['checked_out', 'Checked Out', 'neutral'],
      ['currently_working', 'Currently Working', 'positive'],
      ['on_break', 'On Break', 'warning'],
      ['paused_system', 'System Pause', 'neutral'],
      ['system_pause', 'System Pause', 'neutral'],
      ['present', 'Present', 'positive'],
      ['absent', 'Absent', 'danger'],
      ['late_arrival', 'Late Arrival', 'warning'],
      ['early_departure', 'Early Departure', 'warning'],
      ['half_day', 'Half Day', 'warning'],
      ['approved_leave', 'Approved Leave', 'accent'],
      ['weekly_off', 'Weekly Off', 'neutral'],
      ['holiday', 'Holiday', 'accent'],
      ['missing_checkout', 'Missing Check-Out', 'danger'],
    ];
    for (const [status, label, tone] of cases) {
      expect(getAttendanceStatusDisplay(status)).toEqual({ label, tone });
    }
    expect(getAttendanceStatusDisplay('present', { onBreak: true })).toEqual({ label: 'On Break', tone: 'warning' });
    expect(
      getAttendanceStatusDisplay('present', { isPaused: true, checkedIn: true, checkedOut: false, isToday: true }),
    ).toEqual({ label: 'System Pause', tone: 'neutral' });
    expect(
      getAttendanceStatusDisplay('present', { checkedIn: true, checkedOut: false, isToday: true }),
    ).toEqual({ label: 'Currently Working', tone: 'positive' });
  });

  it('supports configurable table page sizes while preserving default 20', () => {
    const rows = Array.from({ length: 55 }, (_, i) => i + 1);
    expect(tablePage(rows, 1).items).toHaveLength(20);
    expect(tablePage(rows, 1, 10)).toMatchObject({ page: 1, pages: 6, start: 0 });
    expect(tablePage(rows, 2, 50)).toMatchObject({ page: 2, pages: 2, start: 50 });
    expect(tablePage(rows, 2, 50).items).toHaveLength(5);
  });
});
