import { formatMinutes, formatTime12h, getLocalDateString } from '../../src/shared/attendanceUtils';
import { formatActionLabel } from './audit';
import type { BadgeTone } from './components/Badge';

export { formatMinutes, formatTime12h, getLocalDateString };

export function formatDurationSeconds(seconds: number, includeSeconds = false): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (includeSeconds && s > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatElapsedTimer(startIso: string, nowMs = Date.now()): string {
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) return '00:00';
  const elapsed = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const h = Math.floor(elapsed / 3600);
  const m = Math.floor((elapsed % 3600) / 60);
  const s = elapsed % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function formatTimestamp(value: string | null | undefined, timeZone: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return date.toLocaleString(undefined, {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

export function formatTimestampWithSeconds(value: string | null | undefined, timeZone: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return date.toLocaleString(undefined, {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
}

export function formatTimeOnly(value: string | null | undefined, timeZone: string, withSeconds = true): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return date.toLocaleTimeString(undefined, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      ...(withSeconds ? { second: '2-digit' } : {}),
    });
  } catch {
    return date.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      ...(withSeconds ? { second: '2-digit' } : {}),
    });
  }
}

export function formatBytes(bytes?: number | null): string {
  const safe = Math.max(0, bytes ?? 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

export function getZonedHourAndMinutes(iso: string, timeZone: string): { hour: number; minute: number } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value);
    const minute = Number(parts.find((p) => p.type === 'minute')?.value);
    if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
    return { hour: hour % 24, minute };
  } catch {
    return { hour: date.getHours(), minute: date.getMinutes() };
  }
}

export function isValidIanaTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export interface AttendanceStatusDisplay {
  label: string;
  tone: BadgeTone;
}

/**
 * Standardized attendance status labels and tones shared across all admin modules.
 */
export function getAttendanceStatusDisplay(
  status: string,
  options?: { onBreak?: boolean; isPaused?: boolean; checkedIn?: boolean; checkedOut?: boolean; isToday?: boolean },
): AttendanceStatusDisplay {
  if (options?.onBreak) {
    return { label: 'On Break', tone: 'warning' };
  }
  if (options?.isPaused) {
    return { label: 'System Pause', tone: 'neutral' };
  }
  if (options?.isToday && options.checkedIn && !options.checkedOut && status === 'present') {
    return { label: 'Currently Working', tone: 'positive' };
  }
  switch (status.toLowerCase()) {
    case 'checked_in':
      return { label: 'Checked In', tone: 'positive' };
    case 'checked_out':
      return { label: 'Checked Out', tone: 'neutral' };
    case 'currently_working':
      return { label: 'Currently Working', tone: 'positive' };
    case 'on_break':
      return { label: 'On Break', tone: 'warning' };
    case 'paused_system':
    case 'system_pause':
      return { label: 'System Pause', tone: 'neutral' };
    case 'present':
      return { label: 'Present', tone: 'positive' };
    case 'absent':
      return { label: 'Absent', tone: 'danger' };
    case 'late':
    case 'late_arrival':
      return { label: 'Late Arrival', tone: 'warning' };
    case 'early_departure':
      return { label: 'Early Departure', tone: 'warning' };
    case 'half_day':
      return { label: 'Half Day', tone: 'warning' };
    case 'leave':
    case 'approved_leave':
      return { label: 'Approved Leave', tone: 'accent' };
    case 'weekly_off':
      return { label: 'Weekly Off', tone: 'neutral' };
    case 'holiday':
      return { label: 'Holiday', tone: 'accent' };
    case 'missing_checkout':
      return { label: 'Missing Check-Out', tone: 'danger' };
    default:
      return { label: formatActionLabel(status), tone: 'neutral' };
  }
}
