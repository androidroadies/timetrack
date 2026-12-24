export interface ShiftConfig {
  id: string;
  name: string;
  start_time: string; // HH:MM:SS or HH:MM
  end_time: string;   // HH:MM:SS or HH:MM
  scheduled_duration_minutes: number;
  break_duration_minutes: number;
  paid_break_minutes: number;
  unpaid_break_minutes: number;
  late_grace_minutes: number;
  early_departure_grace_minutes: number;
  working_days: string[];
}

export interface BreakSessionInput {
  start_at: string;
  end_at: string | null;
  is_paid: boolean;
  allowed_minutes: number;
}

export interface AttendanceCalculationInput {
  checkInAt: string | null;
  checkOutAt: string | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  scheduledDurationMinutes: number;
  scheduledUnpaidBreakMinutes: number;
  lateGraceMinutes: number;
  earlyDepartureGraceMinutes: number;
  overtimeEnabled: boolean;
  overtimeMinMinutes: number;
  breaks: BreakSessionInput[];
}

export interface AttendanceCalculationResult {
  gross_minutes: number;
  total_break_minutes: number;
  paid_break_minutes: number;
  unpaid_break_minutes: number;
  net_minutes: number;
  expected_minutes: number;
  overtime_minutes: number;
  shortfall_minutes: number;
  is_late: boolean;
  late_minutes: number;
  is_early_departure: boolean;
  early_departure_minutes: number;
}

export function diffSeconds(startIso: string, endIso: string): number {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.floor((end - start) / 1000);
}

export function diffMinutes(startIso: string, endIso: string): number {
  return Math.floor(diffSeconds(startIso, endIso) / 60);
}

export function calculateAttendanceMetrics(input: AttendanceCalculationInput): AttendanceCalculationResult {
  const expected_minutes = Math.max(0, input.scheduledDurationMinutes - input.scheduledUnpaidBreakMinutes);

  let total_break_seconds = 0;
  let paid_break_seconds = 0;
  let unpaid_break_seconds = 0;

  for (const b of input.breaks) {
    if (!b.end_at) continue;
    const secs = diffSeconds(b.start_at, b.end_at);
    total_break_seconds += secs;
    if (b.is_paid) paid_break_seconds += secs;
    else unpaid_break_seconds += secs;
  }

  const gross_seconds = input.checkInAt && input.checkOutAt ? diffSeconds(input.checkInAt, input.checkOutAt) : 0;
  const net_seconds = Math.max(0, gross_seconds - unpaid_break_seconds);

  const total_break_minutes = Math.floor(total_break_seconds / 60);
  const paid_break_minutes = Math.floor(paid_break_seconds / 60);
  const unpaid_break_minutes = Math.floor(unpaid_break_seconds / 60);
  const gross_minutes = Math.floor(gross_seconds / 60);
  const net_minutes = Math.floor(net_seconds / 60);

  let is_late = false;
  let late_minutes = 0;
  if (input.checkInAt && input.scheduledStartAt) {
    const rawLate = diffMinutes(input.scheduledStartAt, input.checkInAt);
    if (rawLate > input.lateGraceMinutes) {
      is_late = true;
      late_minutes = rawLate;
    }
  }

  let is_early_departure = false;
  let early_departure_minutes = 0;
  if (input.checkOutAt && input.scheduledEndAt) {
    const rawEarly = diffMinutes(input.checkOutAt, input.scheduledEndAt);
    if (rawEarly > input.earlyDepartureGraceMinutes) {
      is_early_departure = true;
      early_departure_minutes = rawEarly;
    }
  }

  let overtime_minutes = 0;
  if (input.overtimeEnabled && input.checkOutAt) {
    const rawOvertime = net_minutes - expected_minutes;
    if (rawOvertime >= input.overtimeMinMinutes) {
      overtime_minutes = rawOvertime;
    }
  }

  const shortfall_minutes = input.checkOutAt ? Math.max(0, expected_minutes - net_minutes) : 0;

  return {
    gross_minutes,
    total_break_minutes,
    paid_break_minutes,
    unpaid_break_minutes,
    net_minutes,
    expected_minutes,
    overtime_minutes,
    shortfall_minutes,
    is_late,
    late_minutes,
    is_early_departure,
    early_departure_minutes,
  };
}

export function calculateLeaveDays(
  fromDate: string,
  toDate: string,
  isHalfDay: boolean,
  weeklyOffs: string[] = ['sun'],
  holidayDates: string[] = [],
): number {
  const start = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;

  const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const holidaySet = new Set(holidayDates);
  const offSet = new Set(weeklyOffs.map(d => d.toLowerCase()));

  if (isHalfDay) {
    if (fromDate !== toDate) return 0;
    const dayName = dayNames[start.getUTCDay()] ?? 'sun';
    return offSet.has(dayName) || holidaySet.has(fromDate) ? 0 : 0.5;
  }

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const iso = cursor.toISOString().slice(0, 10);
    const dayName = dayNames[cursor.getUTCDay()] ?? 'sun';
    if (!offSet.has(dayName) && !holidaySet.has(iso)) {
      count += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatTime12h(isoOrTime: string | null | undefined, timeZone = 'Asia/Kolkata'): string {
  if (!isoOrTime) return '—';
  // If it's HH:MM or HH:MM:SS
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(isoOrTime)) {
    const [hhStr, mmStr] = isoOrTime.split(':');
    let hh = Number(hhStr);
    const ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12 || 12;
    return `${String(hh).padStart(2, '0')}:${mmStr} ${ampm}`;
  }
  const d = new Date(isoOrTime);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(d);
}

export function getLocalDateString(date = new Date(), timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date);
}
