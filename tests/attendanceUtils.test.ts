import { describe, expect, it } from 'vitest';
import {
  calculateAttendanceMetrics,
  calculateLeaveDays,
  formatMinutes,
  formatTime12h,
} from '../src/shared/attendanceUtils';

describe('attendanceUtils', () => {
  it('calculates Day Shift working hours with unpaid break and no overtime', () => {
    const result = calculateAttendanceMetrics({
      checkInAt: '2026-12-23T10:30:00+05:30',
      checkOutAt: '2026-12-23T19:30:00+05:30',
      scheduledStartAt: '2026-12-23T10:30:00+05:30',
      scheduledEndAt: '2026-12-23T19:30:00+05:30',
      scheduledDurationMinutes: 540,
      scheduledUnpaidBreakMinutes: 60,
      lateGraceMinutes: 15,
      earlyDepartureGraceMinutes: 15,
      overtimeEnabled: true,
      overtimeMinMinutes: 30,
      breaks: [
        { start_at: '2026-12-23T13:00:00+05:30', end_at: '2026-12-23T14:00:00+05:30', is_paid: false, allowed_minutes: 60 },
      ],
    });

    expect(result.gross_minutes).toBe(540);
    expect(result.total_break_minutes).toBe(60);
    expect(result.unpaid_break_minutes).toBe(60);
    expect(result.net_minutes).toBe(480);
    expect(result.expected_minutes).toBe(480);
    expect(result.overtime_minutes).toBe(0);
    expect(result.is_late).toBe(false);
    expect(result.is_early_departure).toBe(false);
  });

  it('detects late arrival, early departure, and paid vs unpaid breaks', () => {
    const result = calculateAttendanceMetrics({
      checkInAt: '2026-12-23T12:25:00+05:30',
      checkOutAt: '2026-12-23T20:30:00+05:30',
      scheduledStartAt: '2026-12-23T12:00:00+05:30',
      scheduledEndAt: '2026-12-23T21:00:00+05:30',
      scheduledDurationMinutes: 540,
      scheduledUnpaidBreakMinutes: 60,
      lateGraceMinutes: 15,
      earlyDepartureGraceMinutes: 15,
      overtimeEnabled: true,
      overtimeMinMinutes: 30,
      breaks: [
        { start_at: '2026-12-23T15:00:00+05:30', end_at: '2026-12-23T15:15:00+05:30', is_paid: true, allowed_minutes: 15 },
        { start_at: '2026-12-23T17:00:00+05:30', end_at: '2026-12-23T17:45:00+05:30', is_paid: false, allowed_minutes: 45 },
      ],
    });

    expect(result.is_late).toBe(true);
    expect(result.late_minutes).toBe(25);
    expect(result.is_early_departure).toBe(true);
    expect(result.early_departure_minutes).toBe(30);
    expect(result.paid_break_minutes).toBe(15);
    expect(result.unpaid_break_minutes).toBe(45);
    expect(result.total_break_minutes).toBe(60);
  });

  it('calculates overtime when net working hours exceed expected working hours', () => {
    const result = calculateAttendanceMetrics({
      checkInAt: '2026-12-23T10:30:00+05:30',
      checkOutAt: '2026-12-23T20:30:00+05:30',
      scheduledStartAt: '2026-12-23T10:30:00+05:30',
      scheduledEndAt: '2026-12-23T19:30:00+05:30',
      scheduledDurationMinutes: 540,
      scheduledUnpaidBreakMinutes: 60,
      lateGraceMinutes: 15,
      earlyDepartureGraceMinutes: 15,
      overtimeEnabled: true,
      overtimeMinMinutes: 30,
      breaks: [
        { start_at: '2026-12-23T13:00:00+05:30', end_at: '2026-12-23T14:00:00+05:30', is_paid: false, allowed_minutes: 60 },
      ],
    });

    expect(result.net_minutes).toBe(540);
    expect(result.overtime_minutes).toBe(60);
  });

  it('calculates leave days excluding weekly offs and holidays', () => {
    // 2026-12-25 (Fri) to 2026-12-28 (Mon): 4 days, minus Sunday (27th) and holiday (25th) = 2 days
    const days = calculateLeaveDays('2026-12-25', '2026-12-28', false, ['sun'], ['2026-12-25']);
    expect(days).toBe(2);
    expect(calculateLeaveDays('2026-12-25', '2026-12-25', true, ['sun'], [])).toBe(0.5);
  });

  it('formats minutes and 12h time', () => {
    expect(formatMinutes(540)).toBe('9h 00m');
    expect(formatTime12h('10:30:00')).toBe('10:30 AM');
    expect(formatTime12h('21:00:00')).toBe('09:00 PM');
  });
});
