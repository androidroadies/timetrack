import { describe, expect, it } from 'vitest';
import { buildScheduledTimestamp, computeMetrics, getLocalDate } from '../supabase/functions/admin-api/attendance';

describe('Backend Attendance QA: Working Hours & Metrics', () => {
  const baseParams = {
    scheduledStartAt: '2026-12-23T05:00:00.000Z', // 10:30 IST
    scheduledEndAt: '2026-12-23T14:00:00.000Z',   // 19:30 IST
    scheduledDurationMinutes: 540,
    scheduledUnpaidBreakMinutes: 60,
    lateGraceMinutes: 15,
    earlyDepartureGraceMinutes: 15,
    overtimeEnabled: true,
    overtimeMinMinutes: 30,
  };

  it('calculates Normal Attendance (9h gross, 1h unpaid break -> 8h net)', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T09:00:00.000Z', is_paid: false }],
    });
    expect(m.gross_minutes).toBe(540);
    expect(m.unpaid_break_minutes).toBe(60);
    expect(m.net_minutes).toBe(480);
    expect(m.shortfall_minutes).toBe(0);
    expect(m.overtime_minutes).toBe(0);
    expect(m.is_late).toBe(false);
    expect(m.is_early_departure).toBe(false);
  });

  it('calculates Late Arrival (8h 30m gross, 1h unpaid break -> 7h 30m net, 30m shortfall)', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:30:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T09:00:00.000Z', is_paid: false }],
    });
    expect(m.gross_minutes).toBe(510);
    expect(m.net_minutes).toBe(450);
    expect(m.shortfall_minutes).toBe(30);
    expect(m.is_late).toBe(true);
    expect(m.late_minutes).toBe(30);
  });

  it('calculates Early Departure (8h gross, 1h unpaid break -> 7h net, 60m shortfall)', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T13:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T09:00:00.000Z', is_paid: false }],
    });
    expect(m.gross_minutes).toBe(480);
    expect(m.net_minutes).toBe(420);
    expect(m.shortfall_minutes).toBe(60);
    expect(m.is_early_departure).toBe(true);
    expect(m.early_departure_minutes).toBe(60);
  });

  it('calculates Excess Break (9h gross, 1h 30m unpaid break -> 7h 30m net)', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T09:30:00.000Z', is_paid: false }],
    });
    expect(m.gross_minutes).toBe(540);
    expect(m.unpaid_break_minutes).toBe(90);
    expect(m.net_minutes).toBe(450);
    expect(m.shortfall_minutes).toBe(30);
  });

  it('calculates Extended Working (10h gross, 1h unpaid break -> 9h net, 60m overtime)', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T15:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T09:00:00.000Z', is_paid: false }],
    });
    expect(m.gross_minutes).toBe(600);
    expect(m.net_minutes).toBe(540);
    expect(m.overtime_minutes).toBe(60);
    expect(m.shortfall_minutes).toBe(0);
  });

  it('calculates No Break & Paid Break accurately', () => {
    const noBreak = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [],
    });
    expect(noBreak.net_minutes).toBe(540);
    expect(noBreak.overtime_minutes).toBe(60);

    const paidBreak = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [{ start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T08:15:00.000Z', is_paid: true }],
    });
    expect(paidBreak.paid_break_minutes).toBe(15);
    expect(paidBreak.unpaid_break_minutes).toBe(0);
    expect(paidBreak.net_minutes).toBe(540);
  });

  it('accumulates sub-minute breaks in seconds without rounding loss', () => {
    const m = computeMetrics({
      ...baseParams,
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      breaks: [
        { start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T08:00:40.000Z', is_paid: false },
        { start_at: '2026-12-23T09:00:00.000Z', end_at: '2026-12-23T09:00:40.000Z', is_paid: false },
        { start_at: '2026-12-23T10:00:00.000Z', end_at: '2026-12-23T10:00:40.000Z', is_paid: false },
      ],
    });
    expect(m.total_break_minutes).toBe(2);
    expect(m.unpaid_break_minutes).toBe(2);
    expect(m.net_minutes).toBe(538);
  });
});

describe('Backend Attendance QA: Timezone & Date Handling', () => {
  it('builds scheduled timestamps accurately for Asia/Kolkata, America/New_York, and UTC', () => {
    expect(buildScheduledTimestamp('2026-12-23', '10:30:00', 'Asia/Kolkata')).toBe('2026-12-23T05:00:00.000Z');
    expect(buildScheduledTimestamp('2026-12-23', '09:00:00', 'America/New_York')).toBe('2026-12-23T14:00:00.000Z');
    expect(buildScheduledTimestamp('2026-12-23', '09:00:00', 'UTC')).toBe('2026-12-23T09:00:00.000Z');
  });

  it('formats local date in the specified timezone', () => {
    // 2026-12-23T20:00:00Z is 2026-12-24 in Asia/Kolkata (+05:30)
    const d = new Date('2026-12-23T20:00:00.000Z');
    expect(getLocalDate(d, 'Asia/Kolkata')).toBe('2026-12-24');
    expect(getLocalDate(d, 'UTC')).toBe('2026-12-23');
  });
});
