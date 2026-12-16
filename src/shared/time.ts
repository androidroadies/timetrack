import type { GlobalSettingsConfig, Weekday } from './types';

export interface LocalDateParts {
  year: string;
  month: string;
  day: string;
  dateKey: string;
  hour: string;
  minute: string;
  second: string;
  timeFilenamePart: string;
  hhMm: string;
  weekday: Weekday;
}

const WEEKDAY_MAP: Record<string, Weekday> = {
  Mon: 'mon',
  Tue: 'tue',
  Wed: 'wed',
  Thu: 'thu',
  Fri: 'fri',
  Sat: 'sat',
  Sun: 'sun',
};

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalDateParts(date: Date, timeZone: string): LocalDateParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '00';

  const year = lookup('year');
  const month = lookup('month');
  const day = lookup('day');
  let hour = lookup('hour');
  if (hour === '24') hour = '00';
  const minute = lookup('minute');
  const second = lookup('second');
  const rawWeekday = lookup('weekday');
  const weekday = WEEKDAY_MAP[rawWeekday] ?? 'mon';

  return {
    year,
    month,
    day,
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
    second,
    timeFilenamePart: `${hour}-${minute}-${second}`,
    hhMm: `${hour}:${minute}`,
    weekday,
  };
}

/** Find the first instant of the local day, including days with a DST change. */
export function startOfLocalDay(date: Date, timeZone: string): Date {
  const day = getLocalDateParts(date, timeZone).dateKey;
  let low = date.getTime() - 48 * 60 * 60 * 1000;
  let high = date.getTime();
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (getLocalDateParts(new Date(mid), timeZone).dateKey < day) low = mid;
    else high = mid;
  }
  return new Date(high);
}

export function formatDurationHms(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

export function formatDurationHm(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function formatDisplayTime(isoUtc: string | null | undefined, timeZone: string): string {
  if (!isoUtc) return '—';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return '—';
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatDisplayDateTime(isoUtc: string | null | undefined, timeZone: string): string {
  if (!isoUtc) return '—';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return '—';
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(d);
}

export function isWithinWorkingSchedule(date: Date, settings: GlobalSettingsConfig): boolean {
  const parts = getLocalDateParts(date, settings.timezone);
  const currentMin = parseHhMmToMinutes(parts.hhMm);
  const startMin = parseHhMmToMinutes(settings.working_hours_start);
  const endMin = parseHhMmToMinutes(settings.working_hours_end);
  if (startMin === null || endMin === null || currentMin === null) return settings.working_days.includes(parts.weekday);
  if (startMin <= endMin) {
    return settings.working_days.includes(parts.weekday) && currentMin >= startMin && currentMin <= endMin;
  }
  // The portion after midnight belongs to the previous day's shift.
  const days: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  if (currentMin >= startMin) return settings.working_days.includes(parts.weekday);
  const previous = days[(days.indexOf(parts.weekday) + 6) % 7]!;
  return currentMin <= endMin && settings.working_days.includes(previous);
}

export function parseHhMmToMinutes(hhMm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhMm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
