import { formatTime12h } from '../formatters';

/** Option value for entering hours that no existing shift has. */
export const NEW_TIMING = 'new';
const DAY_MINUTES = 24 * 60;
const UNPAID_BREAK_MINUTES = 60;

interface ShiftTimes {
  name: string;
  start_time: string;
  end_time: string;
}

function shiftHours(start: string, end: string): string {
  return [start, end].map(time => formatTime12h(time).replace(/^0/, '')).join(' – ');
}

export function shiftOptionLabel({ name, start_time, end_time }: ShiftTimes): string {
  const hours = shiftHours(start_time, end_time);
  return name === hours ? name : `${name}, ${hours}`;
}

function minuteOfDay(time: string): number {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** Length from start to end. An end before the start is on the next day. */
export function shiftMinutes(start: string, end: string): number {
  return (minuteOfDay(end) - minuteOfDay(start) + DAY_MINUTES) % DAY_MINUTES;
}

/** A new shift with the same defaults as Create Custom Shift in Work Schedule. */
export function newShiftPayload(start: string, end: string) {
  const minutes = shiftMinutes(start, end);
  if (!(minutes > UNPAID_BREAK_MINUTES)) {
    throw new Error('Enter a start and end time. The shift must be longer than its 1-hour break.');
  }
  return {
    name: shiftHours(start, end),
    start_time: start,
    end_time: end,
    scheduled_duration_minutes: minutes,
    break_duration_minutes: UNPAID_BREAK_MINUTES,
    paid_break_minutes: 0,
    unpaid_break_minutes: UNPAID_BREAK_MINUTES,
    late_grace_minutes: 15,
    early_departure_grace_minutes: 15,
    working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    is_default: false,
  };
}
