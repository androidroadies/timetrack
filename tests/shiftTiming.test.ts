import { describe, expect, it } from 'vitest';
import { newShiftPayload, shiftMinutes, shiftOptionLabel } from '../web-admin/src/attendance/shiftTiming';

describe('Shift timing in the Add user form', () => {
  it('shows each shift with its hours, once', () => {
    expect(shiftOptionLabel({ name: 'Day Shift', start_time: '10:30:00', end_time: '19:30:00' })).toBe('Day Shift, 10:30 AM – 7:30 PM');
    const created = newShiftPayload('09:00', '18:00');
    expect(shiftOptionLabel(created)).toBe('9:00 AM – 6:00 PM');
  });

  it('counts shifts that end the next day', () => {
    expect(shiftMinutes('09:00', '18:00')).toBe(540);
    expect(shiftMinutes('22:00', '06:00')).toBe(480);
    expect(shiftMinutes('09:00', '09:00')).toBe(0);
  });

  it('builds a reusable shift with the usual defaults', () => {
    expect(newShiftPayload('09:00', '17:30')).toEqual({
      name: '9:00 AM – 5:30 PM',
      start_time: '09:00',
      end_time: '17:30',
      scheduled_duration_minutes: 510,
      break_duration_minutes: 60,
      paid_break_minutes: 0,
      unpaid_break_minutes: 60,
      late_grace_minutes: 15,
      early_departure_grace_minutes: 15,
      working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      is_default: false,
    });
  });

  it('refuses hours that leave no working time', () => {
    for (const [start, end] of [['09:00', '09:00'], ['09:00', '10:00'], ['', '18:00'], ['09:00', '']] as const) {
      expect(() => newShiftPayload(start, end)).toThrow('longer than its 1-hour break');
    }
  });
});
