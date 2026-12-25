import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { loadTeamHierarchy, resolveTeamDefaultShiftId, type TeamHierarchyContext } from './teams.ts'

export interface AttendanceHelpers {
  db: SupabaseClient
  authenticate: (req: Request, allowedRoles?: string[]) => Promise<{
    user_id: string
    email: string
    role: string
    status: string
    organization_id: string | null
  }>
  resolveOrgId: (actor: { role: string; organization_id: string | null }, requestedOrgId: unknown) => string
  adminAudit: (entry: {
    actor_user_id: string
    actor_email: string
    actor_role: string
    organization_id?: string | null
    action: string
    target_id?: string | null
    details?: string | null
    metadata?: Record<string, unknown>
  }) => Promise<void>
  fail: (status: number, message: string) => never
  checked: <T>(result: { data: T; error: unknown }) => T
  onBreakEnded?: (params: { orgId: string; userId: string; localDate: string; nowIso: string }) => Promise<void>
}

const VALID_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const VALID_ATTENDANCE_STATUSES = new Set([
  'present', 'absent', 'half_day', 'leave', 'missing_checkout', 'holiday', 'weekly_off',
])
const VALID_HOLIDAY_TYPES = new Set(['public', 'company', 'optional'])
const VALID_HALF_DAY_PERIODS = new Set(['first_half', 'second_half'])

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 100) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

export function isValidTimeStr(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value)
}

export function normalizeTimeStr(value: string): string {
  return value.length === 5 ? `${value}:00` : value
}

export function shiftDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

export function getLocalDate(date = new Date(), timeZone = 'Asia/Kolkata'): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata'
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: safeTz,
  }).format(date)
}

function getWeekdayName(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  return VALID_WEEKDAYS[d.getUTCDay()] ?? 'sun'
}

export function diffSeconds(startIso: string, endIso: string): number {
  const s = Date.parse(startIso)
  const e = Date.parse(endIso)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0
  return Math.floor((e - s) / 1000)
}

function diffMinutes(startIso: string, endIso: string): number {
  return Math.floor(diffSeconds(startIso, endIso) / 60)
}

function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const map: Record<string, number> = {}
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value)
  }
  const hour = map.hour === 24 ? 0 : map.hour
  const utcFromLocal = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second)
  return Math.round((utcFromLocal - date.getTime()) / 60000)
}

/**
 * Two-pass DST-safe conversion of a local date + wall-clock time in `timeZone` to UTC ISO.
 */
export function buildScheduledTimestamp(dateStr: string, timeStr: string, timeZone = 'Asia/Kolkata'): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata'
  const cleanTime = normalizeTimeStr(timeStr)
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm, ss] = cleanTime.split(':').map(Number)
  const approxUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss)
  const offset1 = getTimeZoneOffsetMinutes(new Date(approxUtcMs), safeTz)
  const candidateMs = approxUtcMs - offset1 * 60000
  const offset2 = getTimeZoneOffsetMinutes(new Date(candidateMs), safeTz)
  return new Date(approxUtcMs - offset2 * 60000).toISOString()
}

export function buildShiftWindow(
  dateStr: string,
  startTime: string,
  endTime: string,
  timeZone = 'Asia/Kolkata',
): { scheduledStartAt: string; scheduledEndAt: string; isOvernight: boolean } {
  const normStart = normalizeTimeStr(startTime)
  const normEnd = normalizeTimeStr(endTime)
  const isOvernight = normEnd <= normStart
  const endDateStr = isOvernight ? shiftDateStr(dateStr, 1) : dateStr
  return {
    scheduledStartAt: buildScheduledTimestamp(dateStr, normStart, timeZone),
    scheduledEndAt: buildScheduledTimestamp(endDateStr, normEnd, timeZone),
    isOvernight,
  }
}

export function localDayRangeIso(
  dateStr: string,
  timeZone = 'Asia/Kolkata',
): { startIso: string; nextDayStartIso: string; endIso: string } {
  const startIso = buildScheduledTimestamp(dateStr, '00:00:00', timeZone)
  const nextDayStartIso = buildScheduledTimestamp(shiftDateStr(dateStr, 1), '00:00:00', timeZone)
  const endIso = new Date(Date.parse(nextDayStartIso) - 1).toISOString()
  return { startIso, nextDayStartIso, endIso }
}

export function computeBreakTotals(
  breaks: Array<{ start_at: string; end_at: string | null; is_paid: boolean }>,
) {
  let total_break_seconds = 0
  let paid_break_seconds = 0
  let unpaid_break_seconds = 0
  for (const b of breaks) {
    if (!b.end_at) continue
    const s = diffSeconds(b.start_at, b.end_at)
    total_break_seconds += s
    if (b.is_paid) paid_break_seconds += s
    else unpaid_break_seconds += s
  }
  return {
    total_break_seconds,
    paid_break_seconds,
    unpaid_break_seconds,
    total_break_minutes: Math.floor(total_break_seconds / 60),
    paid_break_minutes: Math.floor(paid_break_seconds / 60),
    unpaid_break_minutes: Math.floor(unpaid_break_seconds / 60),
  }
}

export function computeMetrics(params: {
  checkInAt: string | null
  checkOutAt: string | null
  scheduledStartAt: string | null
  scheduledEndAt: string | null
  scheduledDurationMinutes: number
  scheduledUnpaidBreakMinutes: number
  lateGraceMinutes: number
  earlyDepartureGraceMinutes: number
  overtimeEnabled: boolean
  overtimeMinMinutes: number
  breaks: Array<{ start_at: string; end_at: string | null; is_paid: boolean }>
}) {
  const expected = Math.max(0, params.scheduledDurationMinutes - params.scheduledUnpaidBreakMinutes)
  const breakTotals = computeBreakTotals(params.breaks)
  const gross_seconds = params.checkInAt && params.checkOutAt ? diffSeconds(params.checkInAt, params.checkOutAt) : 0
  const net_seconds = Math.max(0, gross_seconds - breakTotals.unpaid_break_seconds)
  const gross_minutes = Math.floor(gross_seconds / 60)
  const net_minutes = Math.floor(net_seconds / 60)

  let is_late = false
  let late_minutes = 0
  if (params.checkInAt && params.scheduledStartAt) {
    const rawLate = diffMinutes(params.scheduledStartAt, params.checkInAt)
    if (rawLate > params.lateGraceMinutes) {
      is_late = true
      late_minutes = rawLate
    }
  }
  let is_early_departure = false
  let early_departure_minutes = 0
  if (params.checkOutAt && params.scheduledEndAt) {
    const rawEarly = diffMinutes(params.checkOutAt, params.scheduledEndAt)
    if (rawEarly > params.earlyDepartureGraceMinutes) {
      is_early_departure = true
      early_departure_minutes = rawEarly
    }
  }
  let overtime_minutes = 0
  if (params.overtimeEnabled && params.checkOutAt) {
    const rawOt = net_minutes - expected
    if (rawOt >= params.overtimeMinMinutes) overtime_minutes = rawOt
  }
  const shortfall_minutes = params.checkOutAt ? Math.max(0, expected - net_minutes) : 0
  return {
    gross_minutes,
    total_break_minutes: breakTotals.total_break_minutes,
    paid_break_minutes: breakTotals.paid_break_minutes,
    unpaid_break_minutes: breakTotals.unpaid_break_minutes,
    net_minutes,
    overtime_minutes,
    shortfall_minutes,
    is_late,
    late_minutes,
    is_early_departure,
    early_departure_minutes,
  }
}

export function calculateLeaveDays(
  fromDate: string,
  toDate: string,
  isHalfDay: boolean,
  weeklyOffs: string[] = ['sun'],
  holidayDates: string[] = [],
): number {
  if (!isValidDateStr(fromDate) || !isValidDateStr(toDate) || toDate < fromDate) return 0
  const offSet = new Set(weeklyOffs.map(d => d.toLowerCase()))
  const holidaySet = new Set(holidayDates)

  if (isHalfDay) {
    if (fromDate !== toDate) return 0
    return offSet.has(getWeekdayName(fromDate)) || holidaySet.has(fromDate) ? 0 : 0.5
  }

  let count = 0
  let cursor = fromDate
  while (cursor <= toDate) {
    if (!offSet.has(getWeekdayName(cursor)) && !holidaySet.has(cursor)) {
      count += 1
    }
    cursor = shiftDateStr(cursor, 1)
  }
  return count
}

export interface MonthlySummaryInput {
  year: number
  month: number
  today: string
  timezone: string
  weeklyOffs: string[]
  autoMarkMissingCheckoutHours?: number
  defaultShiftExpectedMinutes?: number
  employees: Array<{ user_id: string; name: string; email?: string; department?: string | null; created_at?: string | null }>
  records: Array<{
    user_id: string
    attendance_date: string
    status: string
    check_in_at: string | null
    check_out_at: string | null
    scheduled_duration_minutes?: number
    scheduled_unpaid_break_minutes?: number
    gross_minutes?: number
    total_break_minutes?: number
    paid_break_minutes?: number
    unpaid_break_minutes?: number
    net_minutes?: number
    overtime_minutes?: number
    shortfall_minutes?: number
    is_late?: boolean
    is_early_departure?: boolean
  }>
  holidays: Array<{ holiday_date: string; name?: string }>
  leaves: Array<{ user_id: string; from_date: string; to_date: string; is_half_day: boolean }>
}

export function computeMonthlyAttendanceSummary(input: MonthlySummaryInput) {
  const daysInMonth = new Date(Date.UTC(input.year, input.month, 0)).getUTCDate()
  const offSet = new Set(input.weeklyOffs.map(d => d.toLowerCase()))
  const holidaySet = new Set(input.holidays.map(h => h.holiday_date))
  const recordMap = new Map(input.records.map(r => [`${r.user_id}:${r.attendance_date}`, r]))
  const leavesByUser = new Map<string, MonthlySummaryInput['leaves']>()
  for (const lv of input.leaves) {
    const arr = leavesByUser.get(lv.user_id) ?? []
    arr.push(lv)
    leavesByUser.set(lv.user_id, arr)
  }
  const defaultExpected = input.defaultShiftExpectedMinutes ?? 480
  const missingHours = input.autoMarkMissingCheckoutHours ?? 16
  const nowMs = Date.now()

  const employee_summaries = input.employees.map(emp => {
    const joinDate = emp.created_at && Number.isFinite(Date.parse(emp.created_at))
      ? getLocalDate(new Date(emp.created_at), input.timezone)
      : null
    const empLeaves = leavesByUser.get(emp.user_id) ?? []

    let scheduled_working_days = 0
    let present_days = 0
    let absent_days = 0
    let half_days = 0
    let leave_days = 0
    let weekly_offs = 0
    let public_holidays = 0
    let missing_checkout_days = 0
    let upcoming_days = 0
    let late_arrival_count = 0
    let early_departure_count = 0
    let total_gross_minutes = 0
    let total_net_minutes = 0
    let expected_working_minutes = 0
    let total_break_minutes = 0
    let total_paid_break_minutes = 0
    let total_unpaid_break_minutes = 0
    let total_overtime_minutes = 0
    let shortfall_minutes = 0

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${input.year}-${String(input.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const rec = recordMap.get(`${emp.user_id}:${dateStr}`) ?? null
      const isHoliday = holidaySet.has(dateStr)
      const isWeeklyOff = offSet.has(getWeekdayName(dateStr))
      const lv = empLeaves.find(l => l.from_date <= dateStr && l.to_date >= dateStr) ?? null

      // Exclude dates prior to joining date when no attendance record exists
      if (!rec && joinDate && dateStr < joinDate) {
        continue
      }

      if (rec) {
        const isStaleOpen = Boolean(
          rec.check_in_at && !rec.check_out_at && (
            dateStr < input.today ||
            (dateStr === input.today && (nowMs - Date.parse(rec.check_in_at)) >= missingHours * 3600_000)
          ),
        )
        const effectiveStatus = isStaleOpen ? 'missing_checkout' : rec.status

        if (!isHoliday && !isWeeklyOff) scheduled_working_days += 1
        if (isHoliday) public_holidays += 1
        else if (isWeeklyOff) weekly_offs += 1

        if (effectiveStatus === 'present') present_days += 1
        else if (effectiveStatus === 'half_day') {
          half_days += 1
          if (lv?.is_half_day) leave_days += 0.5
        } else if (effectiveStatus === 'leave') leave_days += lv?.is_half_day ? 0.5 : 1
        else if (effectiveStatus === 'missing_checkout') missing_checkout_days += 1
        else if (effectiveStatus === 'absent') absent_days += 1

        if (rec.is_late) late_arrival_count += 1
        if (rec.is_early_departure) early_departure_count += 1

        const recExpected = Math.max(0, (rec.scheduled_duration_minutes ?? 540) - (rec.scheduled_unpaid_break_minutes ?? 60))
        if (!isHoliday && !isWeeklyOff) expected_working_minutes += recExpected
        total_gross_minutes += rec.gross_minutes ?? 0
        total_net_minutes += rec.net_minutes ?? 0
        total_break_minutes += rec.total_break_minutes ?? 0
        total_paid_break_minutes += rec.paid_break_minutes ?? 0
        total_unpaid_break_minutes += rec.unpaid_break_minutes ?? 0
        total_overtime_minutes += rec.overtime_minutes ?? 0
        shortfall_minutes += rec.shortfall_minutes ?? 0
        continue
      }

      if (isHoliday) {
        public_holidays += 1
        continue
      }
      if (isWeeklyOff) {
        weekly_offs += 1
        continue
      }
      if (dateStr > input.today) {
        upcoming_days += 1
        continue
      }

      scheduled_working_days += 1
      if (lv) {
        if (lv.is_half_day) {
          leave_days += 0.5
          if (dateStr < input.today) absent_days += 0.5
        } else {
          leave_days += 1
        }
        continue
      }
      expected_working_minutes += defaultExpected
      if (dateStr < input.today) {
        absent_days += 1
        shortfall_minutes += defaultExpected
      }
    }

    const effectiveScheduled = Math.max(0, scheduled_working_days - leave_days)
    const attendance_percentage = scheduled_working_days > 0
      ? Math.min(100, Math.round(((present_days + half_days * 0.5) / scheduled_working_days) * 10000) / 100)
      : 0
    const effective_attendance_percentage = effectiveScheduled > 0
      ? Math.min(100, Math.round(((present_days + half_days * 0.5) / effectiveScheduled) * 10000) / 100)
      : (leave_days > 0 ? 100 : 0)

    return {
      user_id: emp.user_id,
      name: emp.name,
      email: emp.email ?? '',
      department: emp.department || 'General',
      total_calendar_days: daysInMonth,
      scheduled_working_days,
      present_days,
      absent_days,
      half_days,
      leave_days,
      weekly_offs,
      public_holidays,
      missing_checkout_days,
      upcoming_days,
      late_arrival_count,
      early_departure_count,
      total_gross_minutes,
      total_net_minutes,
      expected_working_minutes,
      total_break_minutes,
      total_paid_break_minutes,
      total_unpaid_break_minutes,
      total_overtime_minutes,
      shortfall_minutes,
      attendance_percentage,
      effective_attendance_percentage,
    }
  })

  const totals = employee_summaries.reduce(
    (acc, row) => ({
      total_employees: acc.total_employees + 1,
      scheduled_working_days: acc.scheduled_working_days + row.scheduled_working_days,
      present_days: acc.present_days + row.present_days,
      absent_days: acc.absent_days + row.absent_days,
      half_days: acc.half_days + row.half_days,
      leave_days: acc.leave_days + row.leave_days,
      weekly_offs: acc.weekly_offs + row.weekly_offs,
      public_holidays: acc.public_holidays + row.public_holidays,
      missing_checkout_days: acc.missing_checkout_days + row.missing_checkout_days,
      late_arrival_count: acc.late_arrival_count + row.late_arrival_count,
      early_departure_count: acc.early_departure_count + row.early_departure_count,
      total_gross_minutes: acc.total_gross_minutes + row.total_gross_minutes,
      total_net_minutes: acc.total_net_minutes + row.total_net_minutes,
      expected_working_minutes: acc.expected_working_minutes + row.expected_working_minutes,
      total_break_minutes: acc.total_break_minutes + row.total_break_minutes,
      total_overtime_minutes: acc.total_overtime_minutes + row.total_overtime_minutes,
      shortfall_minutes: acc.shortfall_minutes + row.shortfall_minutes,
    }),
    {
      total_employees: 0,
      scheduled_working_days: 0,
      present_days: 0,
      absent_days: 0,
      half_days: 0,
      leave_days: 0,
      weekly_offs: 0,
      public_holidays: 0,
      missing_checkout_days: 0,
      late_arrival_count: 0,
      early_departure_count: 0,
      total_gross_minutes: 0,
      total_net_minutes: 0,
      expected_working_minutes: 0,
      total_break_minutes: 0,
      total_overtime_minutes: 0,
      shortfall_minutes: 0,
    },
  )

  return {
    total_calendar_days: daysInMonth,
    summary: {
      ...totals,
      total_calendar_days: daysInMonth,
      attendance_percentage: totals.scheduled_working_days > 0
        ? Math.min(100, Math.round(((totals.present_days + totals.half_days * 0.5) / totals.scheduled_working_days) * 10000) / 100)
        : 0,
    },
    employee_summaries,
  }
}

export async function resolveEmployeeShift(
  { db, checked }: Pick<AttendanceHelpers, 'db' | 'checked'>,
  orgId: string,
  userId: string,
  date: string,
  preloadedTeamCtx?: TeamHierarchyContext,
) {
  const assignments = checked(await db.from('employee_shift_assignments')
    .select('effective_to, shift:work_shifts(*)')
    .eq('organization_id', orgId).eq('user_id', userId)
    .lte('effective_from', date).or(`effective_to.is.null,effective_to.gte.${date}`)
    .order('effective_from', { ascending: false }).order('created_at', { ascending: false })) ?? []
  const assignment = assignments.find(({ shift }) => shift?.organization_id === orgId && shift.is_active)
  if (assignment?.shift) return assignment.shift

  // Check employee's assigned team (or parent team) default work shift before falling back to organization default shift
  try {
    const teamCtx = preloadedTeamCtx ?? await loadTeamHierarchy(db, checked, orgId)
    const teamId = teamCtx.memberTeamByUserId.get(userId) ?? null
    const teamShiftId = resolveTeamDefaultShiftId(teamCtx, teamId)
    if (teamShiftId) {
      const teamShift = checked(await db.from('work_shifts').select('*')
        .eq('id', teamShiftId).eq('organization_id', orgId).eq('is_active', true).maybeSingle())
      if (teamShift) return teamShift
    }
  } catch {
    // Fallback safely if team tables are unavailable during partial migrations
  }

  return checked(await db.from('work_shifts').select('*')
    .eq('organization_id', orgId).eq('is_default', true).eq('is_active', true)
    .order('created_at').order('id').limit(1).maybeSingle())
}

function deterministicUuidFromHex(hexStr: string): string {
  const clean = hexStr.replace(/[^a-f0-9]/gi, '').padEnd(32, '0').toLowerCase()
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-4${clean.slice(13, 16)}-8${clean.slice(17, 20)}-${clean.slice(20, 32)}`
}

// Desktop apps that predate break types send only the typed reason
function matchDesktopBreakType(
  reasonText: string | null | undefined,
  breakTypes: Array<{ id: string; name: string; code: string; is_paid: boolean; max_duration_minutes: number }>,
) {
  const lower = String(reasonText ?? '').trim().toLowerCase()
  const sameName = breakTypes.find(bt => bt.name.trim().toLowerCase() === lower)
  if (sameName) return sameName
  const byCode = (code: string) => breakTypes.find(bt => bt.code.toLowerCase() === code)
  const byName = (term: string) => breakTypes.find(bt => bt.name.toLowerCase().includes(term))
  if (lower.includes('lunch')) return byCode('lunch') ?? byName('lunch') ?? breakTypes[0] ?? null
  if (lower.includes('tea') || lower.includes('coffee')) return byCode('tea') ?? byName('tea') ?? byName('coffee') ?? breakTypes[0] ?? null
  if (lower.includes('personal')) return byCode('personal') ?? byName('personal') ?? breakTypes[0] ?? null
  if (lower.includes('meeting')) {
    const meeting = byCode('meeting') ?? byName('meeting')
    if (meeting) return meeting
  }
  return byCode('other') ?? byName('other') ?? breakTypes[0] ?? null
}

/**
 * Synchronizes Sky Track desktop monitoring check-in, manual pause (break), and check-out
 * events into `attendance_records` and `break_sessions` so Attendance Reports stay 100% in sync.
 * Never overwrites records explicitly modified by an administrator (`is_manual_override = true`).
 */
export async function syncDesktopAttendance(
  h: Pick<AttendanceHelpers, 'db' | 'checked'>,
  params: {
    orgId: string
    userId: string
    localDate: string
    status: string
    historical: boolean
    monitoredSeconds: number
    explicitCheckout: boolean
    explicitCheckoutAt: string | null
    legacyCheckout?: boolean
    pauseReasons?: Map<string, string>
    breakTypeIds?: Map<string, string>
  },
): Promise<void> {
  const { db, checked } = h
  const { orgId, userId, localDate, status, historical, monitoredSeconds, explicitCheckout, explicitCheckoutAt, legacyCheckout, pauseReasons, breakTypeIds } = params

  const existing = checked(
    await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', userId).eq('attendance_date', localDate).maybeSingle(),
  )
  // Preserve explicit administrator overrides
  if (existing?.is_manual_override) return

  const allSegments = (checked(
    await db.from('time_segments').select('id,type,start_at,end_at,duration_seconds,reason')
      .eq('organization_id', orgId).eq('user_id', userId).eq('local_date', localDate)
      .order('start_at', { ascending: true }),
  ) ?? []) as Array<{
    id: string; type: string; start_at: string; end_at: string | null; duration_seconds: number; reason: string | null
  }>

  const workSegments = allSegments.filter(s => s.type === 'monitoring' || s.type === 'paused_manual' || s.type === 'paused_system' || s.type === 'idle')
  const hasDesktopActivity = status !== 'idle' || monitoredSeconds > 0 || explicitCheckout || Boolean(legacyCheckout) || workSegments.length > 0
  if (!hasDesktopActivity) return

  const nowIso = new Date().toISOString()
  const monitoringSegs = allSegments.filter(s => s.type === 'monitoring')
  const earliestSeg = monitoringSegs[0] ?? workSegments[0] ?? null
  let checkInAt = earliestSeg?.start_at ?? existing?.check_in_at ?? new Date(Date.now() - Math.max(0, monitoredSeconds) * 1000).toISOString()
  if (existing?.check_in_at && Date.parse(existing.check_in_at) < Date.parse(checkInAt)) {
    checkInAt = existing.check_in_at
  }

  const [settingsRes, holidayRes, leaveRes, breakTypesRes] = await Promise.all([
    db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle(),
    db.from('organization_holidays').select('id').eq('organization_id', orgId).eq('holiday_date', localDate).maybeSingle(),
    db.from('leave_requests').select('id,is_half_day').eq('organization_id', orgId).eq('user_id', userId).eq('status', 'approved').lte('from_date', localDate).gte('to_date', localDate).maybeSingle(),
    db.from('break_types').select('id,name,code,is_paid,max_duration_minutes,is_active').eq('organization_id', orgId),
  ])
  const settings = checked(settingsRes)
  const tz = settings?.timezone || 'Asia/Kolkata'
  const isHoliday = Boolean(checked(holidayRes))
  const approvedLeave = checked(leaveRes)
  const allBreakTypes = (checked(breakTypesRes) ?? []) as Array<{
    id: string; name: string; code: string; is_paid: boolean; max_duration_minutes: number; is_active: boolean
  }>
  const activeBreakTypes = allBreakTypes.filter(bt => bt.is_active)
  const weeklyOffs: string[] = settings?.weekly_offs ?? ['sun']
  const isWeeklyOff = weeklyOffs.map(d => d.toLowerCase()).includes(getWeekdayName(localDate))
  const isNonWorkingDay = isHoliday || isWeeklyOff

  let shift = existing?.shift_id
    ? checked(await db.from('work_shifts').select('*').eq('id', existing.shift_id).eq('organization_id', orgId).maybeSingle())
    : null
  if (!existing && !shift) {
    shift = await resolveEmployeeShift(h, orgId, userId, localDate)
  }

  const shiftWindow = !existing && shift ? buildShiftWindow(localDate, shift.start_time, shift.end_time, tz) : null
  const scheduledStartAt = existing ? existing.scheduled_start_at : (isNonWorkingDay ? null : (shiftWindow?.scheduledStartAt ?? null))
  const scheduledEndAt = existing ? existing.scheduled_end_at : (isNonWorkingDay ? null : (shiftWindow?.scheduledEndAt ?? null))
  const scheduledDurationMinutes = existing?.scheduled_duration_minutes ?? (isNonWorkingDay ? 0 : (shift?.scheduled_duration_minutes ?? 540))
  const scheduledUnpaidBreakMinutes = existing?.scheduled_unpaid_break_minutes ?? (isNonWorkingDay ? 0 : (shift?.unpaid_break_minutes ?? 60))
  const lateGrace = shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15
  const earlyGrace = shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15

  const rawLate = scheduledStartAt ? diffMinutes(scheduledStartAt, checkInAt) : 0
  const isLate = !isNonWorkingDay && rawLate > lateGrace
  const baseStatus = approvedLeave?.is_half_day ? 'half_day' : 'present'

  // Ensure the attendance_records row exists before syncing break_sessions
  let record = existing
  if (!record) {
    const insertRes = await db.from('attendance_records').insert({
      organization_id: orgId,
      user_id: userId,
      attendance_date: localDate,
      shift_id: shift?.id ?? null,
      shift_name_snapshot: shift?.name ?? 'Default Shift',
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: scheduledDurationMinutes,
      scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
      check_in_at: checkInAt,
      status: baseStatus,
      is_late: isLate,
      late_minutes: isLate ? rawLate : 0,
      updated_at: nowIso,
    }).select().single()
    if (insertRes.error?.code === '23505') {
      record = checked(await db.from('attendance_records').select('*')
        .eq('organization_id', orgId).eq('user_id', userId).eq('attendance_date', localDate).single())
    } else {
      record = checked(insertRes)
    }
  }
  if (!record || record.is_manual_override) return

  // Sync manual pause segments from desktop into break_sessions idempotently
  const manualPauses = allSegments.filter(s => s.type === 'paused_manual')
  if (manualPauses.length > 0) {
    const existingBreaks = (checked(
      await db.from('break_sessions').select('id,end_at,notes,break_type_id,break_type_name,is_paid,allowed_minutes')
        .eq('organization_id', orgId).eq('attendance_record_id', record.id),
    ) ?? []) as Array<{
      id: string; end_at: string | null; notes: string | null
      break_type_id: string | null; break_type_name: string; is_paid: boolean; allowed_minutes: number
    }>
    const existingOpenOther = existingBreaks.find(b => !b.end_at && !String(b.notes ?? '').startsWith('[desktop]'))
    const breakRowsToUpsert: Array<Record<string, unknown>> = []

    for (const seg of manualPauses) {
      const breakUuid = deterministicUuidFromHex(seg.id)
      const pauseReason = pauseReasons?.get(seg.id)
      const chosenId = breakTypeIds?.get(seg.id)
      // The type may have been removed since the employee chose it, so look past the active ones
      const chosen = chosenId ? allBreakTypes.find(bt => bt.id === chosenId) : undefined
      const pauseLabel = pauseReason ?? chosen?.name ?? seg.reason ?? 'Manual pause'
      // This sync may cover only part of the day or another device. What it says nothing about stays as recorded.
      const recorded = !chosen && !pauseReason ? existingBreaks.find(b => b.id === breakUuid) : undefined
      const matched = chosen ?? matchDesktopBreakType(pauseLabel, activeBreakTypes)
      const allowed = Number(recorded?.allowed_minutes ?? matched?.max_duration_minutes ?? 30)
      const dur = seg.end_at ? diffMinutes(seg.start_at, seg.end_at) : 0
      const excess = seg.end_at ? Math.max(0, dur - allowed) : 0

      // Avoid tripping single-active-break unique index if an explicit non-desktop break is already open
      if (!seg.end_at && existingOpenOther && existingOpenOther.id !== breakUuid) continue
      if (!seg.end_at) {
        // Close any stale open desktop breaks for this user before opening this one
        const staleDesktopIds = existingBreaks
          .filter(ob => !ob.end_at && ob.id !== breakUuid && String(ob.notes ?? '').startsWith('[desktop]'))
          .map(ob => ob.id)
        if (staleDesktopIds.length > 0) {
          await db.from('break_sessions').update({ end_at: seg.start_at, updated_at: nowIso })
            .in('id', staleDesktopIds).eq('organization_id', orgId).is('end_at', null)
        }
      }

      breakRowsToUpsert.push({
        id: breakUuid,
        organization_id: orgId,
        attendance_record_id: record.id,
        user_id: userId,
        break_type_id: recorded ? recorded.break_type_id : (matched?.id ?? null),
        break_type_name: recorded?.break_type_name ?? matched?.name ?? 'Break',
        is_paid: Boolean((recorded ?? matched)?.is_paid ?? false),
        allowed_minutes: allowed,
        start_at: seg.start_at,
        end_at: seg.end_at,
        duration_minutes: dur,
        excess_minutes: excess,
        notes: recorded ? recorded.notes : `[desktop] ${String(pauseLabel).slice(0, 480)}`,
        updated_at: nowIso,
      })
    }
    if (breakRowsToUpsert.length > 0) {
      await db.from('break_sessions').upsert(breakRowsToUpsert, { onConflict: 'id' })
    }
  }

  const isCurrentlyActive = !historical && status !== 'idle'
  const closedEnds = workSegments.map(s => s.end_at).filter((v): v is string => Boolean(v)).sort()
  const latestDesktopEnd = closedEnds[closedEnds.length - 1] ?? null
  const hasClosedDesktopSessionForRecord =
    workSegments.length > 0 &&
    workSegments.every(s => Boolean(s.end_at)) &&
    (!record.check_in_at || !latestDesktopEnd || Date.parse(latestDesktopEnd) >= Date.parse(record.check_in_at))

  const isCompletedCheckout = explicitCheckout || Boolean(legacyCheckout) ||
    (!historical && status === 'idle' && hasClosedDesktopSessionForRecord) ||
    (historical && hasClosedDesktopSessionForRecord)

  let checkOutAt: string | null = record.check_out_at ?? null
  if (isCurrentlyActive) {
    checkOutAt = null
  } else if (isCompletedCheckout) {
    checkOutAt = explicitCheckoutAt ?? latestDesktopEnd ?? nowIso
    if (Date.parse(checkOutAt) < Date.parse(checkInAt)) checkOutAt = checkInAt

    // Close any remaining open breaks on checkout
    const openBreaks = (checked(
      await db.from('break_sessions').select('id,start_at,allowed_minutes')
        .eq('organization_id', orgId).eq('attendance_record_id', record.id).is('end_at', null),
    ) ?? []) as Array<{ id: string; start_at: string; allowed_minutes: number }>
    for (const ob of openBreaks) {
      const dur = diffMinutes(ob.start_at, checkOutAt)
      const excess = Math.max(0, dur - (ob.allowed_minutes || 0))
      await db.from('break_sessions').update({
        end_at: checkOutAt,
        duration_minutes: dur,
        excess_minutes: excess,
        updated_at: nowIso,
      }).eq('id', ob.id).eq('organization_id', orgId).is('end_at', null)
    }
  }

  const allBreaks = (checked(
    await db.from('break_sessions').select('start_at,end_at,is_paid')
      .eq('organization_id', orgId).eq('attendance_record_id', record.id),
  ) ?? []) as Array<{ start_at: string; end_at: string | null; is_paid: boolean }>

  const metrics = computeMetrics({
    checkInAt,
    checkOutAt,
    scheduledStartAt,
    scheduledEndAt,
    scheduledDurationMinutes,
    scheduledUnpaidBreakMinutes,
    lateGraceMinutes: lateGrace,
    earlyDepartureGraceMinutes: earlyGrace,
    overtimeEnabled: settings?.overtime_enabled !== false,
    overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
    breaks: allBreaks,
  })

  const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240
  const nextStatus = baseStatus === 'half_day'
    ? 'half_day'
    : (checkOutAt && scheduledDurationMinutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold)
      ? 'half_day'
      : 'present'

  checked(
    await db.from('attendance_records').update({
      check_in_at: checkInAt,
      check_out_at: checkOutAt,
      status: nextStatus,
      ...metrics,
      updated_at: nowIso,
    }).eq('id', record.id).eq('organization_id', orgId),
  )
}

interface DesktopFallbackSegment {
  user_id: string
  local_date: string
  type: string
  start_at: string
  end_at: string | null
  duration_seconds: number
  reason?: string | null
}

interface DesktopFallbackActivity {
  user_id: string
  local_date: string
  monitored_seconds: number
  idle_seconds?: number
  manual_pause_seconds: number
  system_pause_seconds?: number
}

interface DesktopFallbackDevice {
  user_id: string
  local_date?: string | null
  status: string
  monitored_seconds?: number
  last_seen?: string | null
}

interface FallbackShiftInfo {
  id?: string
  name: string
  start_time: string
  end_time: string
  scheduled_duration_minutes?: number
  unpaid_break_minutes?: number
  late_grace_minutes?: number
  early_departure_grace_minutes?: number
}

function synthesizeDesktopRecord(params: {
  userId: string
  dateStr: string
  orgToday: string
  tz: string
  isNonWorkingDay: boolean
  isHalfDayLeave: boolean
  shift: FallbackShiftInfo | null
  settings: {
    late_grace_minutes?: number
    early_departure_grace_minutes?: number
    overtime_enabled?: boolean
    overtime_min_minutes?: number
    half_day_threshold_minutes?: number
  } | null
  segments: DesktopFallbackSegment[]
  activities: DesktopFallbackActivity[]
  devices: DesktopFallbackDevice[]
  breakTypes?: Array<{ id: string; name: string; code: string; is_paid: boolean; max_duration_minutes: number }>
}) {
  const { userId, dateStr, orgToday, tz, isNonWorkingDay, isHalfDayLeave, shift, settings, segments, activities, devices, breakTypes } = params
  const dayDevices = devices.filter(d => d.local_date === dateStr)
  const activeDevice = dayDevices.find(d => d.status === 'monitoring' || d.status === 'paused_manual' || d.status === 'paused_system')
  const totalMonitored = activities.reduce((s, a) => s + (a.monitored_seconds || 0), 0)
  const totalIdle = activities.reduce((s, a) => s + (a.idle_seconds || 0), 0)
  const totalManualPause = activities.reduce((s, a) => s + (a.manual_pause_seconds || 0), 0)
  const totalSystemPause = activities.reduce((s, a) => s + (a.system_pause_seconds || 0), 0)
  const deviceMonitored = dayDevices.reduce((s, d) => s + (d.monitored_seconds || 0), 0)

  const hasTracking = segments.length > 0 || Boolean(activeDevice) || totalMonitored > 0 || totalIdle > 0 || totalManualPause > 0 || totalSystemPause > 0 || deviceMonitored > 0
  if (!hasTracking) return null

  const sortedSegs = [...segments].sort((a, b) => a.start_at.localeCompare(b.start_at))
  const monSegs = sortedSegs.filter(s => s.type === 'monitoring')
  const firstSeg = monSegs[0] ?? sortedSegs[0] ?? null

  let checkInAt: string | null = firstSeg?.start_at ?? null
  if (!checkInAt && dayDevices.length > 0) {
    const latestSeen = dayDevices.map(d => d.last_seen).filter((v): v is string => Boolean(v)).sort().pop()
    if (latestSeen) {
      const secs = Math.max(totalMonitored, deviceMonitored)
      checkInAt = new Date(Date.parse(latestSeen) - secs * 1000).toISOString()
    }
  }

  const isCurrentlyActiveToday = dateStr === orgToday && (Boolean(activeDevice) || sortedSegs.some(s => !s.end_at))
  const hasUnclosedPastSegment = dateStr < orgToday && sortedSegs.some(s => !s.end_at)
  let checkOutAt: string | null = null
  if (!isCurrentlyActiveToday && !hasUnclosedPastSegment) {
    const closedEnds = sortedSegs.map(s => s.end_at).filter((v): v is string => Boolean(v)).sort()
    checkOutAt = closedEnds[closedEnds.length - 1] ?? null
    if (!checkOutAt && checkInAt && dayDevices.length > 0 && dateStr <= orgToday) {
      const latestSeen = dayDevices.map(d => d.last_seen).filter((v): v is string => Boolean(v)).sort().pop()
      if (latestSeen && Date.parse(latestSeen) >= Date.parse(checkInAt)) checkOutAt = latestSeen
    }
  }

  const shiftWindow = shift && !isNonWorkingDay ? buildShiftWindow(dateStr, shift.start_time, shift.end_time, tz) : null
  const scheduledStartAt = shiftWindow?.scheduledStartAt ?? null
  const scheduledEndAt = shiftWindow?.scheduledEndAt ?? null
  const scheduledDurationMinutes = isNonWorkingDay ? 0 : (shift?.scheduled_duration_minutes ?? 540)
  const scheduledUnpaidBreakMinutes = isNonWorkingDay ? 0 : (shift?.unpaid_break_minutes ?? 60)

  const pauseBreaks = sortedSegs
    .filter(s => s.type === 'paused_manual')
    .map(s => {
      const matched = breakTypes?.length ? matchDesktopBreakType(s.reason, breakTypes) : null
      return { start_at: s.start_at, end_at: s.end_at, is_paid: Boolean(matched?.is_paid ?? false) }
    })

  const metrics = computeMetrics({
    checkInAt,
    checkOutAt,
    scheduledStartAt,
    scheduledEndAt,
    scheduledDurationMinutes,
    scheduledUnpaidBreakMinutes,
    lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
    earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
    overtimeEnabled: settings?.overtime_enabled !== false,
    overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
    breaks: pauseBreaks,
  })

  // If activity exists without segment timestamps (legacy sync), fill completed totals from daily_activities
  if (!checkInAt && !isCurrentlyActiveToday && totalMonitored > 0) {
    const grossMins = Math.floor((totalMonitored + totalIdle + totalManualPause + totalSystemPause) / 60)
    const breakMins = Math.floor(totalManualPause / 60)
    const netMins = Math.max(0, grossMins - breakMins)
    const expected = Math.max(0, scheduledDurationMinutes - scheduledUnpaidBreakMinutes)
    metrics.gross_minutes = grossMins
    metrics.total_break_minutes = breakMins
    metrics.unpaid_break_minutes = breakMins
    metrics.net_minutes = netMins
    metrics.shortfall_minutes = Math.max(0, expected - netMins)
    if (settings?.overtime_enabled !== false && netMins - expected >= (settings?.overtime_min_minutes ?? 30)) {
      metrics.overtime_minutes = netMins - expected
    }
  }

  const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240
  const status = isHalfDayLeave
    ? 'half_day'
    : (checkOutAt && scheduledDurationMinutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold)
      ? 'half_day'
      : 'present'

  return {
    id: null as string | null,
    user_id: userId,
    attendance_date: dateStr,
    shift_name_snapshot: shift?.name ?? null,
    scheduled_start_at: scheduledStartAt,
    scheduled_end_at: scheduledEndAt,
    scheduled_duration_minutes: scheduledDurationMinutes,
    scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
    check_in_at: checkInAt,
    check_out_at: checkOutAt,
    status,
    ...metrics,
    _desktop_on_break: dateStr === orgToday && dayDevices.some(d => d.status === 'paused_manual'),
  }
}

export async function handleAttendanceAction(
  action: string,
  body: Record<string, unknown>,
  req: Request,
  h: AttendanceHelpers,
): Promise<unknown | undefined> {
  const { db, authenticate, resolveOrgId, adminAudit, fail, checked } = h

  async function requireEmployees(orgId: string, userIds: string[], activeOnly: boolean) {
    if (!userIds.length) fail(400, 'Employee ID is required')
    let query = db.from('approved_users').select('user_id').eq('organization_id', orgId)
      .eq('role', 'employee').in('user_id', userIds)
    if (activeOnly) query = query.eq('status', 'active')
    const employees = checked(await query) ?? []
    if (employees.length !== userIds.length) fail(404, 'Employee not found')
  }

  function requireDate(val: unknown, label = 'date'): string {
    const str = String(val ?? '').trim()
    if (!isValidDateStr(str)) fail(400, `Invalid ${label}`)
    return str
  }

  function requireNonNegInt(val: unknown, label: string, max = 100000): number {
    const n = Number(val)
    if (!Number.isInteger(n) || n < 0 || n > max) fail(400, `Invalid ${label}`)
    return n
  }

  function requireYearMonth(rawYear: unknown, rawMonth: unknown, tz: string): { year: number; month: number } {
    const today = getLocalDate(new Date(), tz)
    const year = rawYear === undefined || rawYear === null || rawYear === '' ? Number(today.slice(0, 4)) : Number(rawYear)
    const month = rawMonth === undefined || rawMonth === null || rawMonth === '' ? Number(today.slice(5, 7)) : Number(rawMonth)
    if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, 'Invalid year')
    if (!Number.isInteger(month) || month < 1 || month > 12) fail(400, 'Invalid month')
    return { year, month }
  }

  async function getOrInitLeaveBalance(
    orgId: string,
    userId: string,
    leaveType: { id: string; default_annual_quota: number },
    year: number,
  ) {
    const existing = checked(
      await db.from('leave_balances').select('*')
        .eq('organization_id', orgId).eq('user_id', userId)
        .eq('leave_type_id', leaveType.id).eq('year', year).maybeSingle(),
    )
    if (existing) return existing
    const inserted = checked(
      await db.from('leave_balances').upsert({
        organization_id: orgId,
        user_id: userId,
        leave_type_id: leaveType.id,
        year,
        allocated_days: Number(leaveType.default_annual_quota ?? 0),
        used_days: 0,
        pending_days: 0,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'organization_id,user_id,leave_type_id,year' }).select().single(),
    )
    return inserted
  }

  // ── 1. WORK SCHEDULE & SETTINGS ──
  if (action === 'get_attendance_settings') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const row = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    return {
      settings: row ?? {
        organization_id: orgId,
        timezone: 'Asia/Kolkata',
        weekly_offs: ['sun'],
        late_grace_minutes: 15,
        early_departure_grace_minutes: 15,
        overtime_enabled: true,
        overtime_min_minutes: 30,
        half_day_threshold_minutes: 240,
        auto_mark_missing_checkout_hours: 16,
      },
    }
  }

  if (action === 'save_attendance_settings') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const previous = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const timezone = typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim()
      : (previous?.timezone ?? 'Asia/Kolkata')
    if (!isValidTimeZone(timezone)) fail(400, 'Invalid IANA timezone')

    let weeklyOffs: string[] = previous?.weekly_offs ?? ['sun']
    if (body.weekly_offs !== undefined) {
      if (!Array.isArray(body.weekly_offs)) fail(400, 'Invalid weekly_offs')
      const cleaned = [...new Set(body.weekly_offs.map(d => String(d).toLowerCase().trim()))]
      if (cleaned.some(d => !(VALID_WEEKDAYS as readonly string[]).includes(d))) fail(400, 'Invalid weekly_offs day')
      weeklyOffs = cleaned
    }

    const lateGrace = requireNonNegInt(body.late_grace_minutes ?? previous?.late_grace_minutes ?? 15, 'late_grace_minutes', 240)
    const earlyGrace = requireNonNegInt(body.early_departure_grace_minutes ?? previous?.early_departure_grace_minutes ?? 15, 'early_departure_grace_minutes', 240)
    const overtimeMin = requireNonNegInt(body.overtime_min_minutes ?? previous?.overtime_min_minutes ?? 30, 'overtime_min_minutes', 720)
    const halfDayThreshold = requireNonNegInt(body.half_day_threshold_minutes ?? previous?.half_day_threshold_minutes ?? 240, 'half_day_threshold_minutes', 720)
    const autoMissingHours = requireNonNegInt(body.auto_mark_missing_checkout_hours ?? previous?.auto_mark_missing_checkout_hours ?? 16, 'auto_mark_missing_checkout_hours', 72)
    if (autoMissingHours < 1) fail(400, 'auto_mark_missing_checkout_hours must be at least 1')

    const payload = {
      organization_id: orgId,
      timezone,
      weekly_offs: weeklyOffs,
      late_grace_minutes: lateGrace,
      early_departure_grace_minutes: earlyGrace,
      overtime_enabled: body.overtime_enabled !== undefined ? Boolean(body.overtime_enabled) : (previous?.overtime_enabled !== false),
      overtime_min_minutes: overtimeMin,
      half_day_threshold_minutes: halfDayThreshold,
      auto_mark_missing_checkout_hours: autoMissingHours,
      updated_at: new Date().toISOString(),
    }
    const saved = checked(await db.from('organization_attendance_settings').upsert(payload, { onConflict: 'organization_id' }).select().single())
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'save_attendance_settings',
      target_id: orgId,
      details: 'Updated attendance settings',
      metadata: { previous: previous ?? null, updated: saved },
    })
    return { settings: saved }
  }

  if (action === 'list_shifts') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const shifts = checked(await db.from('work_shifts').select('*').eq('organization_id', orgId).eq('is_active', true).order('is_default', { ascending: false }).order('name'))
    return { shifts }
  }

  if (action === 'save_shift') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 100) fail(400, 'Shift name is required')

    const startTime = String(body.start_time ?? '10:30:00').trim()
    const endTime = String(body.end_time ?? '19:30:00').trim()
    if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) fail(400, 'Invalid shift start or end time')

    const scheduledDuration = requireNonNegInt(body.scheduled_duration_minutes ?? 540, 'scheduled_duration_minutes', 1440)
    if (scheduledDuration < 30) fail(400, 'Scheduled duration must be at least 30 minutes')
    const paidBreak = requireNonNegInt(body.paid_break_minutes ?? 0, 'paid_break_minutes', 720)
    const unpaidBreak = requireNonNegInt(body.unpaid_break_minutes ?? 60, 'unpaid_break_minutes', 720)
    const breakDuration = body.break_duration_minutes !== undefined
      ? requireNonNegInt(body.break_duration_minutes, 'break_duration_minutes', 720)
      : paidBreak + unpaidBreak
    if (paidBreak + unpaidBreak > scheduledDuration || breakDuration > scheduledDuration) {
      fail(400, 'Break duration cannot exceed scheduled shift duration')
    }
    const lateGrace = requireNonNegInt(body.late_grace_minutes ?? 15, 'late_grace_minutes', 240)
    const earlyGrace = requireNonNegInt(body.early_departure_grace_minutes ?? 15, 'early_departure_grace_minutes', 240)

    let workingDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
    if (body.working_days !== undefined) {
      if (!Array.isArray(body.working_days) || body.working_days.length === 0) fail(400, 'At least one working day is required')
      const cleaned = [...new Set(body.working_days.map(d => String(d).toLowerCase().trim()))]
      if (cleaned.some(d => !(VALID_WEEKDAYS as readonly string[]).includes(d))) fail(400, 'Invalid working_days')
      workingDays = cleaned
    }

    let previousShift: Record<string, unknown> | null = null
    if (id) {
      previousShift = checked(await db.from('work_shifts').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle())
      if (!previousShift) fail(404, 'Shift not found')
    }

    const payload = {
      organization_id: orgId,
      name,
      start_time: normalizeTimeStr(startTime),
      end_time: normalizeTimeStr(endTime),
      scheduled_duration_minutes: scheduledDuration,
      break_duration_minutes: breakDuration,
      paid_break_minutes: paidBreak,
      unpaid_break_minutes: unpaidBreak,
      late_grace_minutes: lateGrace,
      early_departure_grace_minutes: earlyGrace,
      working_days: workingDays,
      is_default: Boolean(body.is_default),
      updated_at: new Date().toISOString(),
    }

    // Only clear other default flags AFTER validation & existence check succeed
    if (payload.is_default) {
      checked(await db.from('work_shifts').update({ is_default: false }).eq('organization_id', orgId).eq('is_default', true))
    }

    const shift = id
      ? checked(await db.from('work_shifts').update(payload).eq('id', id).eq('organization_id', orgId).select().single())
      : checked(await db.from('work_shifts').insert(payload).select().single())
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'save_shift',
      target_id: shift.id,
      details: `Saved shift ${name}`,
      metadata: { previous: previousShift, updated: shift },
    })
    return { shift }
  }

  if (action === 'delete_shift') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '').trim()
    if (!id) fail(400, 'Shift ID is required')
    const existing = checked(await db.from('work_shifts').select('*').eq('id', id).eq('organization_id', orgId).eq('is_active', true).maybeSingle())
    if (!existing) fail(404, 'Shift not found')
    checked(await db.from('work_shifts').update({ is_active: false, is_default: false, updated_at: new Date().toISOString() }).eq('id', id).eq('organization_id', orgId))
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'delete_shift',
      target_id: id,
      details: `Deactivated shift ${existing.name}`,
      metadata: { previous: existing },
    })
    return { ok: true }
  }

  if (action === 'list_shift_assignments') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    let q = db.from('employee_shift_assignments').select('*, shift:work_shifts(*), user:approved_users!employee_shift_assignments_user_id_fkey(user_id,name,email,department)').eq('organization_id', orgId).order('effective_from', { ascending: false })
    if (actor.role === 'employee') q = q.eq('user_id', actor.user_id)
    else if (typeof body.user_id === 'string' && body.user_id) q = q.eq('user_id', body.user_id)
    const assignments = checked(await q)
    return { assignments }
  }

  if (action === 'assign_shift') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const userIds = [...new Set(Array.isArray(body.user_ids) ? body.user_ids.map(String).filter(Boolean) : body.user_id ? [String(body.user_id)] : [])]
    const shiftId = String(body.shift_id ?? '').trim()
    const effectiveFrom = String(body.effective_from ?? '').trim()
    const effectiveTo = body.effective_to ? String(body.effective_to).trim() : null
    const replaceAssignmentId = typeof body.replace_assignment_id === 'string' && body.replace_assignment_id.trim()
      ? body.replace_assignment_id.trim()
      : null
    if (!userIds.length || !shiftId || !effectiveFrom) fail(400, 'Employees, shift, and effective start date are required')
    if (userIds.length > 500) fail(400, 'Select at most 500 employees at a time')
    if (replaceAssignmentId && userIds.length !== 1) fail(400, 'Replacing a shift assignment applies to a single employee')
    if (!isValidDateStr(effectiveFrom)) fail(400, 'Invalid effective start date')
    if (effectiveTo && !isValidDateStr(effectiveTo)) fail(400, 'Invalid effective end date')
    if (effectiveTo && effectiveTo < effectiveFrom) fail(400, 'Effective end date must be on or after start date')

    await requireEmployees(orgId, userIds, true)
    const shift = checked(await db.from('work_shifts').select('id,name,is_active').eq('id', shiftId).eq('organization_id', orgId).eq('is_active', true).maybeSingle())
    if (!shift) fail(404, 'Shift not found')

    // Batched overlap query across all target employees (eliminates N+1 queries)
    const existingAll = checked(
      await db.from('employee_shift_assignments')
        .select('id,user_id,effective_from,effective_to')
        .eq('organization_id', orgId)
        .in('user_id', userIds),
    ) ?? []

    if (replaceAssignmentId) {
      const targetRow = existingAll.find((ex: { id: string; user_id: string }) => ex.id === replaceAssignmentId && ex.user_id === userIds[0])
      if (!targetRow) fail(404, 'Shift assignment not found')
    }

    const newEnd = effectiveTo || '9999-12-31'
    for (const ex of existingAll) {
      if (replaceAssignmentId && ex.id === replaceAssignmentId) continue
      const exEnd = ex.effective_to || '9999-12-31'
      if (ex.effective_from <= newEnd && effectiveFrom <= exEnd) {
        fail(409, `Overlapping shift assignment exists for employee ${ex.user_id} (${ex.effective_from} to ${ex.effective_to || 'ongoing'})`)
      }
    }

    if (replaceAssignmentId) {
      const updated = checked(
        await db.from('employee_shift_assignments')
          .update({
            shift_id: shiftId,
            effective_from: effectiveFrom,
            effective_to: effectiveTo,
            assigned_by: actor.user_id,
            ...(body.notes !== undefined ? { notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : null } : {}),
          })
          .eq('id', replaceAssignmentId)
          .eq('organization_id', orgId)
          .select()
          .single(),
      )
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: 'assign_shift',
        target_id: shiftId,
        details: `Updated shift assignment to ${shift.name} for ${userIds[0]}`,
        metadata: { shift_id: shiftId, user_ids: userIds, replace_assignment_id: replaceAssignmentId, effective_from: effectiveFrom, effective_to: effectiveTo },
      })
      return { assignments: [updated] }
    }

    const rows = userIds.map(uid => ({
      organization_id: orgId,
      user_id: uid,
      shift_id: shiftId,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      assigned_by: actor.user_id,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : null,
    }))
    const inserted = checked(await db.from('employee_shift_assignments').insert(rows).select())
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'assign_shift',
      target_id: shiftId,
      details: `Assigned shift ${shift.name} to ${userIds.length} employee(s)`,
      metadata: { shift_id: shiftId, user_ids: userIds, effective_from: effectiveFrom, effective_to: effectiveTo },
    })
    return { assignments: inserted }
  }

  if (action === 'delete_shift_assignment') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '').trim()
    if (!id) fail(400, 'Assignment ID is required')
    const existing = checked(await db.from('employee_shift_assignments').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle())
    if (!existing) fail(404, 'Shift assignment not found')
    checked(await db.from('employee_shift_assignments').delete().eq('id', id).eq('organization_id', orgId))
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'delete_shift_assignment',
      target_id: id,
      details: `Removed shift assignment for ${existing.user_id}`,
      metadata: { previous: existing },
    })
    return { ok: true }
  }

  if (action === 'list_holidays') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const holidays = checked(await db.from('organization_holidays').select('*').eq('organization_id', orgId).order('holiday_date'))
    return { holidays }
  }

  if (action === 'save_holiday') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const holidayDate = requireDate(body.holiday_date, 'holiday date')
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 120) fail(400, 'Holiday date and name are required')
    const holidayType = String(body.holiday_type ?? 'public').trim().toLowerCase()
    if (!VALID_HOLIDAY_TYPES.has(holidayType)) fail(400, 'Invalid holiday type')
    const holiday = checked(await db.from('organization_holidays').upsert({
      organization_id: orgId,
      holiday_date: holidayDate,
      name,
      holiday_type: holidayType,
      is_optional: Boolean(body.is_optional),
    }, { onConflict: 'organization_id,holiday_date' }).select().single())
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'save_holiday',
      target_id: holiday.id,
      details: `Saved holiday ${name} (${holidayDate})`,
      metadata: { updated: holiday },
    })
    return { holiday }
  }

  if (action === 'delete_holiday') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '').trim()
    if (!id) fail(400, 'Holiday ID is required')
    const existing = checked(await db.from('organization_holidays').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle())
    if (!existing) fail(404, 'Holiday not found')
    checked(await db.from('organization_holidays').delete().eq('id', id).eq('organization_id', orgId))
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'delete_holiday',
      target_id: id,
      details: `Deleted holiday ${existing.name} (${existing.holiday_date})`,
      metadata: { previous: existing },
    })
    return { ok: true }
  }

  // ── 2. BREAK TYPES ──
  if (action === 'list_break_types') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const breakTypes = checked(await db.from('break_types').select('*').eq('organization_id', orgId).eq('is_active', true).order('name'))
    return { breakTypes }
  }

  if (action === 'save_break_type') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 80) fail(400, 'Break type name is required')
    const explicitCode = typeof body.code === 'string' ? body.code.trim() : ''
    const generatedCode = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const maxDuration = requireNonNegInt(body.max_duration_minutes ?? 30, 'max_duration_minutes', 480)
    const isActive = body.is_active !== false
    let bt
    let previous: Record<string, unknown> | null = null
    if (body.id) {
      const existing = checked(await db.from('break_types').select('*').eq('id', String(body.id)).eq('organization_id', orgId).maybeSingle())
      if (!existing) fail(404, 'Break type not found')
      previous = existing
      const code = (explicitCode || String(existing.code ?? '') || generatedCode).trim()
      if (!code) fail(400, 'Break type code is required')
      const payload = {
        organization_id: orgId,
        name,
        code,
        is_paid: Boolean(body.is_paid),
        max_duration_minutes: maxDuration,
        is_active: isActive,
      }
      bt = checked(await db.from('break_types').update(payload).eq('id', String(body.id)).eq('organization_id', orgId).select().single())
    } else {
      let matchedByName: Record<string, unknown> | null = null
      if (!explicitCode) {
        const activeTypes = (checked(
          await db.from('break_types').select('*').eq('organization_id', orgId).eq('is_active', true),
        ) ?? []) as Array<Record<string, unknown>>
        const lowerName = name.toLowerCase()
        const sameName = activeTypes.filter(row => String(row.name ?? '').trim().toLowerCase() === lowerName)
        if (sameName.length > 0) {
          const canonicalCodes = new Set(['lunch', 'tea', 'personal', 'other'])
          matchedByName = sameName.find(row => canonicalCodes.has(String(row.code ?? '').toLowerCase()))
            ?? sameName.find(row => String(row.code ?? '').toLowerCase() === generatedCode)
            ?? sameName[0]
        }
      }
      if (matchedByName) {
        previous = matchedByName
        const payload = {
          organization_id: orgId,
          name,
          code: String(matchedByName.code),
          is_paid: Boolean(body.is_paid),
          max_duration_minutes: maxDuration,
          is_active: isActive,
        }
        bt = checked(await db.from('break_types').update(payload).eq('id', String(matchedByName.id)).eq('organization_id', orgId).select().single())
      } else {
        const code = (explicitCode || generatedCode).trim()
        if (!code) fail(400, 'Break type code is required')
        const payload = {
          organization_id: orgId,
          name,
          code,
          is_paid: Boolean(body.is_paid),
          max_duration_minutes: maxDuration,
          is_active: isActive,
        }
        bt = checked(await db.from('break_types').upsert(payload, { onConflict: 'organization_id,code' }).select().single())
      }
    }
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'save_break_type',
      target_id: bt.id,
      details: isActive ? `Saved break type ${name}` : `Removed break type ${name}`,
      metadata: previous ? { previous, updated: bt } : { updated: bt },
    })
    return { breakType: bt }
  }

  // ── 3. EMPLOYEE ATTENDANCE & BREAKS ──
  if (action === 'employee_attendance_status') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    if (actor.role !== 'employee' && body.user_id) {
      await requireEmployees(orgId, [targetUserId], false)
    }
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const today = getLocalDate(new Date(), tz)

    // Check for an active open overnight session first before falling back to today's record
    let record = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId)
      .not('check_in_at', 'is', null).is('check_out_at', null)
      .order('attendance_date', { ascending: false }).limit(1).maybeSingle())
    if (!record) {
      record = checked(await db.from('attendance_records').select('*')
        .eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    }
    const breaks = record
      ? checked(await db.from('break_sessions').select('*').eq('organization_id', orgId).eq('attendance_record_id', record.id).order('start_at')) ?? []
      : []
    const activeBreak = breaks.find(b => !b.end_at) ?? null
    const shift = await resolveEmployeeShift(h, orgId, targetUserId, record?.attendance_date ?? today)

    return { today, timezone: tz, record, breaks, activeBreak, shift }
  }

  if (action === 'employee_check_in') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    await requireEmployees(orgId, [targetUserId], true)

    const idempotencyKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
      ? body.idempotency_key.trim().slice(0, 128)
      : null

    if (idempotencyKey) {
      const dup = checked(await db.from('attendance_records').select('*')
        .eq('organization_id', orgId).eq('user_id', targetUserId).eq('idempotency_key', idempotencyKey).maybeSingle())
      if (dup) return { record: dup, idempotent: true }
    }

    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const now = new Date()
    const today = getLocalDate(now, tz)

    // Prevent check-in during an approved full-day leave
    const approvedLeave = checked(
      await db.from('leave_requests').select('id,is_half_day')
        .eq('organization_id', orgId).eq('user_id', targetUserId)
        .eq('status', 'approved').lte('from_date', today).gte('to_date', today).maybeSingle(),
    )
    if (approvedLeave && !approvedLeave.is_half_day) {
      fail(409, 'Cannot check in while on approved full-day leave')
    }

    // Check if an unclosed session from a prior day (e.g. overnight) is already active
    const existing = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    if (existing?.check_in_at && !existing?.check_out_at) {
      fail(409, 'Already checked in for today')
    }
    if (existing?.check_in_at && existing?.check_out_at) {
      fail(409, 'Attendance already completed for today')
    }

    const [shift, holiday] = await Promise.all([
      resolveEmployeeShift(h, orgId, targetUserId, today),
      db.from('organization_holidays').select('id').eq('organization_id', orgId).eq('holiday_date', today).maybeSingle(),
    ])
    const isHoliday = Boolean(checked(holiday))
    const weeklyOffs: string[] = settings?.weekly_offs ?? ['sun']
    const isWeeklyOff = weeklyOffs.map(d => d.toLowerCase()).includes(getWeekdayName(today))
    const isNonWorkingDay = isHoliday || isWeeklyOff

    const shiftWindow = shift ? buildShiftWindow(today, shift.start_time, shift.end_time, tz) : null
    const scheduledStartAt = isNonWorkingDay ? null : (shiftWindow?.scheduledStartAt ?? null)
    const scheduledEndAt = isNonWorkingDay ? null : (shiftWindow?.scheduledEndAt ?? null)
    const lateGrace = shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15
    const checkInIso = now.toISOString()
    const rawLate = scheduledStartAt ? diffMinutes(scheduledStartAt, checkInIso) : 0
    const isLate = !isNonWorkingDay && rawLate > lateGrace

    const recordData = {
      organization_id: orgId,
      user_id: targetUserId,
      attendance_date: today,
      shift_id: shift?.id ?? null,
      shift_name_snapshot: shift?.name ?? 'Default Shift',
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: isNonWorkingDay ? 0 : (shift?.scheduled_duration_minutes ?? 540),
      scheduled_unpaid_break_minutes: isNonWorkingDay ? 0 : (shift?.unpaid_break_minutes ?? 60),
      check_in_at: checkInIso,
      status: approvedLeave?.is_half_day ? 'half_day' : 'present',
      is_late: isLate,
      late_minutes: isLate ? rawLate : 0,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      updated_at: checkInIso,
    }

    // Atomic state transition: INSERT when absent (catches 23505 race), or conditional UPDATE where check_in_at IS NULL
    if (!existing) {
      const insertRes = await db.from('attendance_records').insert(recordData).select().single()
      if (insertRes.error?.code === '23505') {
        if (idempotencyKey) {
          const dup = checked(await db.from('attendance_records').select('*')
            .eq('organization_id', orgId).eq('user_id', targetUserId).eq('idempotency_key', idempotencyKey).maybeSingle())
          if (dup) return { record: dup, idempotent: true }
        }
        fail(409, 'Already checked in for today')
      }
      return { record: checked(insertRes) }
    }

    const updated = checked(
      await db.from('attendance_records').update(recordData)
        .eq('id', existing.id).eq('organization_id', orgId).is('check_in_at', null)
        .select().maybeSingle(),
    )
    if (!updated) fail(409, 'Already checked in for today')
    return { record: updated }
  }

  if (action === 'employee_check_out') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    await requireEmployees(orgId, [targetUserId], true)

    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const nowIso = new Date().toISOString()
    const today = getLocalDate(new Date(), tz)

    let record = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId)
      .not('check_in_at', 'is', null).is('check_out_at', null)
      .order('attendance_date', { ascending: false }).limit(1).maybeSingle())
    if (!record) {
      record = checked(await db.from('attendance_records').select('*')
        .eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    }
    if (!record || !record.check_in_at) fail(400, 'Cannot check out without an active check-in')
    if (record.check_out_at) fail(409, 'Already checked out for today')

    // Fetch breaks and prepare closures
    const breaks = checked(await db.from('break_sessions').select('*')
      .eq('organization_id', orgId).eq('attendance_record_id', record.id)) ?? []
    const openBreakIds: string[] = []
    const evaluatedBreaks = breaks.map(b => {
      if (b.end_at) return b
      openBreakIds.push(b.id)
      const dur = diffMinutes(b.start_at, nowIso)
      const excess = Math.max(0, dur - (b.allowed_minutes || 0))
      return { ...b, end_at: nowIso, duration_minutes: dur, excess_minutes: excess }
    })

    const shift = record.shift_id
      ? checked(await db.from('work_shifts').select('late_grace_minutes,early_departure_grace_minutes')
        .eq('id', record.shift_id).eq('organization_id', orgId).maybeSingle())
      : null
    const metrics = computeMetrics({
      checkInAt: record.check_in_at,
      checkOutAt: nowIso,
      scheduledStartAt: record.scheduled_start_at,
      scheduledEndAt: record.scheduled_end_at,
      scheduledDurationMinutes: record.scheduled_duration_minutes,
      scheduledUnpaidBreakMinutes: record.scheduled_unpaid_break_minutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks: evaluatedBreaks,
    })

    // Conditional checkout FIRST (atomic guard prevents concurrent double-checkout & orphaned break closures)
    const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240
    const nextStatus = record.status === 'half_day'
      ? 'half_day'
      : (record.scheduled_duration_minutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold)
        ? 'half_day'
        : 'present'

    const updated = checked(await db.from('attendance_records').update({
      check_out_at: nowIso,
      status: nextStatus,
      ...metrics,
      updated_at: nowIso,
    }).eq('id', record.id).eq('organization_id', orgId).is('check_out_at', null).select().maybeSingle())

    if (!updated) fail(409, 'Already checked out for today')

    // Now close any active breaks belonging to this checked-out session
    for (const b of evaluatedBreaks) {
      if (!openBreakIds.includes(b.id)) continue
      checked(await db.from('break_sessions').update({
        end_at: nowIso,
        duration_minutes: b.duration_minutes,
        excess_minutes: b.excess_minutes,
        updated_at: nowIso,
      }).eq('id', b.id).eq('organization_id', orgId).is('end_at', null))
    }

    return { record: updated }
  }

  if (action === 'employee_start_break') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    await requireEmployees(orgId, [targetUserId], true)

    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const today = getLocalDate(new Date(), tz)
    const nowIso = new Date().toISOString()

    // Support overnight active sessions as well as today's session
    let record = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId)
      .not('check_in_at', 'is', null).is('check_out_at', null)
      .order('attendance_date', { ascending: false }).limit(1).maybeSingle())
    if (!record) {
      record = checked(await db.from('attendance_records').select('*')
        .eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    }
    if (!record || !record.check_in_at) fail(400, 'Please check in before starting a break')
    if (record.check_out_at) fail(400, 'Cannot start a break after check-out')

    // Ensure only one active break per employee across the organization
    const activeBreak = checked(
      await db.from('break_sessions').select('id')
        .eq('organization_id', orgId).eq('user_id', targetUserId).is('end_at', null).limit(1).maybeSingle(),
    )
    if (activeBreak) fail(409, 'An active break is already in progress')

    const breakTypeId = typeof body.break_type_id === 'string' && body.break_type_id.trim() ? body.break_type_id.trim() : null
    let breakType = null
    if (breakTypeId) {
      breakType = checked(await db.from('break_types').select('*')
        .eq('id', breakTypeId).eq('organization_id', orgId).eq('is_active', true).maybeSingle())
      if (!breakType) fail(404, 'Break type not found')
    } else {
      breakType = checked(await db.from('break_types').select('*')
        .eq('organization_id', orgId).eq('is_active', true).order('name').limit(1).maybeSingle())
    }

    const insertRes = await db.from('break_sessions').insert({
      organization_id: orgId,
      attendance_record_id: record.id,
      user_id: targetUserId,
      break_type_id: breakType?.id ?? null,
      break_type_name: breakType?.name ?? String(body.break_type_name ?? 'Break').slice(0, 80),
      is_paid: Boolean(breakType?.is_paid ?? false),
      allowed_minutes: Number(breakType?.max_duration_minutes ?? 30),
      start_at: nowIso,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : null,
    }).select().single()

    if (insertRes.error?.code === '23505') fail(409, 'An active break is already in progress')
    return { breakSession: checked(insertRes) }
  }

  if (action === 'employee_end_break') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    await requireEmployees(orgId, [targetUserId], true)
    const nowIso = new Date().toISOString()

    const active = checked(await db.from('break_sessions').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId).is('end_at', null)
      .order('start_at', { ascending: false }).limit(1).maybeSingle())
    if (!active) fail(400, 'No active break found')

    const dur = diffMinutes(active.start_at, nowIso)
    const excess = Math.max(0, dur - (active.allowed_minutes || 0))
    const updated = checked(await db.from('break_sessions').update({
      end_at: nowIso,
      duration_minutes: dur,
      excess_minutes: excess,
      updated_at: nowIso,
    }).eq('id', active.id).eq('organization_id', orgId).is('end_at', null).select().maybeSingle())

    if (!updated) fail(409, 'Break has already ended')

    // Recalculate attendance record break totals using second-precision aggregation
    const allBreaks = checked(await db.from('break_sessions').select('start_at,end_at,is_paid')
      .eq('organization_id', orgId).eq('attendance_record_id', active.attendance_record_id)) ?? []
    const totals = computeBreakTotals(allBreaks)
    checked(await db.from('attendance_records').update({
      total_break_minutes: totals.total_break_minutes,
      paid_break_minutes: totals.paid_break_minutes,
      unpaid_break_minutes: totals.unpaid_break_minutes,
      updated_at: nowIso,
    }).eq('id', active.attendance_record_id).eq('organization_id', orgId))

    if (h.onBreakEnded) {
      const attRec = checked(await db.from('attendance_records').select('attendance_date')
        .eq('id', active.attendance_record_id).eq('organization_id', orgId).maybeSingle())
      if (attRec?.attendance_date) {
        await h.onBreakEnded({
          orgId,
          userId: targetUserId,
          localDate: String(attRec.attendance_date),
          nowIso,
        }).catch((err) => {
          console.error('onBreakEnded alert evaluation error:', err instanceof Error ? err.message : 'unknown')
        })
      }
    }

    return { breakSession: updated }
  }

  if (action === 'override_break') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const breakId = String(body.break_id ?? body.id ?? '').trim()
    const reason = String(body.reason ?? '').trim()
    if (!breakId || !reason) fail(400, 'Break ID and mandatory reason are required')

    const existing = checked(await db.from('break_sessions').select('*').eq('id', breakId).eq('organization_id', orgId).maybeSingle())
    if (!existing) fail(404, 'Break session not found')

    const startAt = body.start_at ? String(body.start_at) : existing.start_at
    const endAt = body.end_at !== undefined ? (body.end_at ? String(body.end_at) : null) : existing.end_at
    if (!Number.isFinite(Date.parse(startAt))) fail(400, 'Invalid break start timestamp')
    if (endAt !== null && (!Number.isFinite(Date.parse(endAt)) || Date.parse(endAt) < Date.parse(startAt))) {
      fail(400, 'Break end time cannot be earlier than start time')
    }

    const parent = checked(await db.from('attendance_records').select('*')
      .eq('id', existing.attendance_record_id).eq('organization_id', orgId).single())
    if (parent.check_in_at && Date.parse(startAt) < Date.parse(parent.check_in_at)) {
      fail(400, 'Break cannot start before attendance check-in')
    }
    if (parent.check_out_at && endAt && Date.parse(endAt) > Date.parse(parent.check_out_at)) {
      fail(400, 'Break cannot end after attendance check-out')
    }

    const dur = endAt ? diffMinutes(startAt, endAt) : 0
    const excess = endAt ? Math.max(0, dur - (existing.allowed_minutes || 0)) : 0
    const nowIso = new Date().toISOString()

    const updatedBreak = checked(await db.from('break_sessions').update({
      start_at: new Date(Date.parse(startAt)).toISOString(),
      end_at: endAt ? new Date(Date.parse(endAt)).toISOString() : null,
      duration_minutes: dur,
      excess_minutes: excess,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : existing.notes,
      updated_at: nowIso,
    }).eq('id', breakId).eq('organization_id', orgId).select().single())

    const allBreaks = checked(await db.from('break_sessions').select('*')
      .eq('organization_id', orgId).eq('attendance_record_id', parent.id)) ?? []
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const shift = parent.shift_id
      ? checked(await db.from('work_shifts').select('late_grace_minutes,early_departure_grace_minutes')
        .eq('id', parent.shift_id).eq('organization_id', orgId).maybeSingle())
      : null
    const metrics = computeMetrics({
      checkInAt: parent.check_in_at,
      checkOutAt: parent.check_out_at,
      scheduledStartAt: parent.scheduled_start_at,
      scheduledEndAt: parent.scheduled_end_at,
      scheduledDurationMinutes: parent.scheduled_duration_minutes,
      scheduledUnpaidBreakMinutes: parent.scheduled_unpaid_break_minutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks: allBreaks,
    })

    const updatedRecord = checked(await db.from('attendance_records').update({
      ...metrics,
      updated_by: actor.user_id,
      updated_at: nowIso,
    }).eq('id', parent.id).eq('organization_id', orgId).select().single())

    checked(await db.from('attendance_audit_logs').insert({
      organization_id: orgId,
      attendance_record_id: parent.id,
      user_id: parent.user_id,
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      reason: `Break correction: ${reason}`,
      previous_data: { break: existing, record: parent },
      new_data: { break: updatedBreak, record: updatedRecord },
    }))
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'override_break',
      target_id: breakId,
      details: `Corrected break for ${parent.user_id}: ${reason}`,
      metadata: { previous: existing, updated: updatedBreak, reason },
    })

    return { breakSession: updatedBreak, record: updatedRecord }
  }

  if (action === 'employee_attendance_history') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    if (actor.role !== 'employee' && body.user_id) {
      await requireEmployees(orgId, [targetUserId], false)
    }
    const limit = Math.min(90, Math.max(1, Number(body.limit ?? 30)))
    const records = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId)
      .order('attendance_date', { ascending: false }).limit(limit))
    return { records }
  }

  // ── 4. ADMIN REPORTS & OVERRIDES ──
  if (action === 'daily_attendance_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const orgToday = getLocalDate(new Date(), tz)
    const dateStr = body.date ? requireDate(body.date, 'date') : orgToday
    const weeklyOffs: string[] = settings?.weekly_offs ?? ['sun']
    const missingHours = settings?.auto_mark_missing_checkout_hours ?? 16
    const isWeeklyOff = weeklyOffs.map(d => d.toLowerCase()).includes(getWeekdayName(dateStr))

    const [allOrgEmployeesRes, recordsRes, leavesRes, holidaysRes, assignmentsRes, defaultShiftRes, desktopDevicesRes] = await Promise.all([
      db.from('approved_users').select('user_id,name,email,department,role,status,created_at').eq('organization_id', orgId).eq('role', 'employee').order('name'),
      db.from('attendance_records').select('*').eq('organization_id', orgId).eq('attendance_date', dateStr),
      db.from('leave_requests').select('*').eq('organization_id', orgId).eq('status', 'approved').lte('from_date', dateStr).gte('to_date', dateStr),
      db.from('organization_holidays').select('holiday_date,name').eq('organization_id', orgId).eq('holiday_date', dateStr),
      db.from('employee_shift_assignments')
        .select('user_id,effective_from,effective_to,shift:work_shifts(id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes,is_active)')
        .eq('organization_id', orgId).lte('effective_from', dateStr)
        .or(`effective_to.is.null,effective_to.gte.${dateStr}`)
        .order('effective_from', { ascending: false }),
      db.from('work_shifts').select('id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes').eq('organization_id', orgId).eq('is_default', true).eq('is_active', true).limit(1).maybeSingle(),
      dateStr === orgToday
        ? db.from('device_status').select('user_id,local_date,status,monitored_seconds,last_seen').eq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
    ])

    const allOrgEmployeesList = (checked(allOrgEmployeesRes) ?? []) as Array<{
      user_id: string; name: string; email: string; department: string | null; role: string; status: string; created_at: string | null
    }>
    const recordList = checked(recordsRes) ?? []
    const recordIds = recordList.map(r => r.id)
    const recMap = new Map(recordList.map(r => [r.user_id, r]))
    const missingUserIds = allOrgEmployeesList.filter(e => !recMap.has(e.user_id)).map(e => e.user_id)

    const [activeBreaksRes, desktopSegmentsRes, desktopActivitiesRes, breakTypesRes] = await Promise.all([
      recordIds.length > 0
        ? db.from('break_sessions').select('user_id,attendance_record_id,start_at,is_paid').eq('organization_id', orgId).in('attendance_record_id', recordIds).is('end_at', null)
        : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0
        ? db.from('time_segments').select('user_id,local_date,type,start_at,end_at,duration_seconds,reason').eq('organization_id', orgId).eq('local_date', dateStr).in('user_id', missingUserIds)
        : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0
        ? db.from('daily_activities').select('user_id,local_date,monitored_seconds,idle_seconds,manual_pause_seconds,system_pause_seconds').eq('organization_id', orgId).eq('local_date', dateStr).in('user_id', missingUserIds)
        : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0
        ? db.from('break_types').select('id,name,code,is_paid,max_duration_minutes').eq('organization_id', orgId).eq('is_active', true)
        : Promise.resolve({ data: [], error: null }),
    ])

    const activeBreaks = (checked(activeBreaksRes) ?? []) as Array<{
      user_id: string; attendance_record_id: string; start_at: string; is_paid: boolean
    }>
    const desktopBreakTypes = (checked(breakTypesRes) ?? []) as Array<{ id: string; name: string; code: string; is_paid: boolean; max_duration_minutes: number }>
    const leaveMap = new Map((checked(leavesRes) ?? []).map(l => [l.user_id, l]))
    const isHoliday = (checked(holidaysRes) ?? []).length > 0
    const breakSet = new Set(activeBreaks.map(b => b.user_id))
    const openBreaksByRecord = new Map<string, Array<{ start_at: string; is_paid: boolean }>>()
    for (const b of activeBreaks) {
      const list = openBreaksByRecord.get(b.attendance_record_id) ?? []
      list.push({ start_at: b.start_at, is_paid: Boolean(b.is_paid) })
      openBreaksByRecord.set(b.attendance_record_id, list)
    }
    const defaultShiftRow = checked(defaultShiftRes) as FallbackShiftInfo | null
    const shiftMap = new Map<string, FallbackShiftInfo>()
    for (const a of (checked(assignmentsRes) ?? [])) {
      const sh = a.shift as unknown as (FallbackShiftInfo & { is_active?: boolean }) | null
      if (!shiftMap.has(a.user_id) && sh && sh.is_active !== false) shiftMap.set(a.user_id, sh)
    }

    const segsByUser = new Map<string, DesktopFallbackSegment[]>()
    for (const s of ((checked(desktopSegmentsRes) ?? []) as DesktopFallbackSegment[])) {
      const list = segsByUser.get(s.user_id) ?? []
      list.push(s)
      segsByUser.set(s.user_id, list)
    }
    const actsByUser = new Map<string, DesktopFallbackActivity[]>()
    for (const a of ((checked(desktopActivitiesRes) ?? []) as DesktopFallbackActivity[])) {
      const list = actsByUser.get(a.user_id) ?? []
      list.push(a)
      actsByUser.set(a.user_id, list)
    }
    const devsByUser = new Map<string, DesktopFallbackDevice[]>()
    for (const d of ((checked(desktopDevicesRes) ?? []) as DesktopFallbackDevice[])) {
      const devDate = d.local_date || (d.last_seen && Number.isFinite(Date.parse(d.last_seen)) ? getLocalDate(new Date(d.last_seen), tz) : null)
      if (devDate !== dateStr) continue
      const normalizedDev = { ...d, local_date: devDate }
      const list = devsByUser.get(d.user_id) ?? []
      list.push(normalizedDev)
      devsByUser.set(d.user_id, list)
    }

    // Reconcile desktop tracking records for employees who checked in via Sky Track desktop app without a direct attendance_records row yet
    const desktopOnBreakUsers = new Set<string>()
    const desktopSystemPausedUsers = new Set<string>()
    for (const [uid, devs] of devsByUser) {
      const hasMonitoring = devs.some(d => d.status === 'monitoring')
      const hasManualPause = devs.some(d => d.status === 'paused_manual')
      if (hasManualPause) desktopOnBreakUsers.add(uid)
      else if (!hasMonitoring && devs.some(d => d.status === 'paused_system')) desktopSystemPausedUsers.add(uid)
    }
    for (const emp of allOrgEmployeesList) {
      if (recMap.has(emp.user_id)) continue
      const lv = leaveMap.get(emp.user_id) ?? null
      const sh = shiftMap.get(emp.user_id) ?? defaultShiftRow
      const synth = synthesizeDesktopRecord({
        userId: emp.user_id,
        dateStr,
        orgToday,
        tz,
        isNonWorkingDay: isHoliday || isWeeklyOff,
        isHalfDayLeave: Boolean(lv?.is_half_day),
        shift: sh,
        settings,
        segments: segsByUser.get(emp.user_id) ?? [],
        activities: actsByUser.get(emp.user_id) ?? [],
        devices: devsByUser.get(emp.user_id) ?? [],
        breakTypes: desktopBreakTypes,
      })
      if (synth) {
        recMap.set(emp.user_id, synth as never)
        if (synth._desktop_on_break) breakSet.add(emp.user_id)
      }
    }

    // Preserve historical attendance for archived/suspended employees who have a record or leave on dateStr
    const employees = allOrgEmployeesList.filter(emp =>
      emp.status === 'active' || recMap.has(emp.user_id) || leaveMap.has(emp.user_id),
    )

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const rows = employees.map(emp => {
      const rec = recMap.get(emp.user_id) ?? null
      const lv = leaveMap.get(emp.user_id) ?? null
      const sh = shiftMap.get(emp.user_id) ?? null
      const onBreak = breakSet.has(emp.user_id) || Boolean(rec && rec.check_in_at && !rec.check_out_at && dateStr === orgToday && desktopOnBreakUsers.has(emp.user_id))
      const joinDate = emp.created_at && Number.isFinite(Date.parse(emp.created_at))
        ? getLocalDate(new Date(emp.created_at), tz)
        : null

      let status: string
      if (rec) {
        const staleOpen = Boolean(
          rec.check_in_at && !rec.check_out_at && (
            dateStr < orgToday ||
            (dateStr === orgToday && (nowMs - Date.parse(rec.check_in_at)) >= missingHours * 3600_000)
          ),
        )
        status = staleOpen ? 'missing_checkout' : rec.status
      } else if (isHoliday) {
        status = 'holiday'
      } else if (isWeeklyOff) {
        status = 'weekly_off'
      } else if (lv) {
        status = lv.is_half_day ? 'half_day' : 'leave'
      } else if (dateStr > orgToday) {
        status = 'upcoming'
      } else if (joinDate && dateStr < joinDate) {
        status = 'not_joined'
      } else {
        status = 'absent'
      }

      const isOpenToday = Boolean(
        dateStr === orgToday && rec && rec.check_in_at && !rec.check_out_at && status !== 'missing_checkout',
      )
      const isSystemPaused = Boolean(isOpenToday && !onBreak && desktopSystemPausedUsers.has(emp.user_id))

      let grossMinutes = rec?.gross_minutes || 0
      let totalBreakMinutes = rec?.total_break_minutes || 0
      let paidBreakMinutes = rec?.paid_break_minutes || 0
      let unpaidBreakMinutes = rec?.unpaid_break_minutes || 0
      let netMinutes = rec?.net_minutes || 0

      if (isOpenToday && rec?.check_in_at) {
        const liveGrossSecs = diffSeconds(rec.check_in_at, nowIso)
        let openTotalSecs = 0
        let openPaidSecs = 0
        let openUnpaidSecs = 0
        if (rec.id) {
          for (const ob of (openBreaksByRecord.get(rec.id) ?? [])) {
            const secs = diffSeconds(ob.start_at, nowIso)
            openTotalSecs += secs
            if (ob.is_paid) openPaidSecs += secs
            else openUnpaidSecs += secs
          }
        } else {
          for (const seg of (segsByUser.get(emp.user_id) ?? [])) {
            if (seg.type !== 'paused_manual' || seg.end_at) continue
            const secs = diffSeconds(seg.start_at, nowIso)
            const matched = desktopBreakTypes.length ? matchDesktopBreakType(seg.reason, desktopBreakTypes) : null
            openTotalSecs += secs
            if (matched?.is_paid) openPaidSecs += secs
            else openUnpaidSecs += secs
          }
        }
        grossMinutes = Math.floor(liveGrossSecs / 60)
        totalBreakMinutes = (rec.total_break_minutes || 0) + Math.floor(openTotalSecs / 60)
        paidBreakMinutes = (rec.paid_break_minutes || 0) + Math.floor(openPaidSecs / 60)
        unpaidBreakMinutes = (rec.unpaid_break_minutes || 0) + Math.floor(openUnpaidSecs / 60)
        const totalUnpaidSecs = (rec.unpaid_break_minutes || 0) * 60 + openUnpaidSecs
        netMinutes = Math.floor(Math.max(0, liveGrossSecs - totalUnpaidSecs) / 60)
      }

      return {
        user_id: emp.user_id,
        name: emp.name,
        email: emp.email,
        department: emp.department || 'General',
        shift_name: rec?.shift_name_snapshot || sh?.name || defaultShiftRow?.name || 'Day Shift',
        scheduled_start_at: rec?.scheduled_start_at || null,
        scheduled_end_at: rec?.scheduled_end_at || null,
        check_in_at: rec?.check_in_at || null,
        check_out_at: rec?.check_out_at || null,
        gross_minutes: grossMinutes,
        total_break_minutes: totalBreakMinutes,
        paid_break_minutes: paidBreakMinutes,
        unpaid_break_minutes: unpaidBreakMinutes,
        net_minutes: netMinutes,
        late_minutes: rec?.late_minutes || 0,
        early_departure_minutes: rec?.early_departure_minutes || 0,
        overtime_minutes: rec?.overtime_minutes || 0,
        shortfall_minutes: rec?.shortfall_minutes || 0,
        is_late: rec?.is_late || false,
        is_early_departure: rec?.is_early_departure || false,
        on_break: onBreak,
        is_paused: isSystemPaused,
        status,
        record_id: rec?.id || null,
      }
    })

    const summary = {
      total_employees: rows.length,
      present: rows.filter(r => r.status === 'present' || r.status === 'half_day').length,
      absent: rows.filter(r => r.status === 'absent').length,
      half_days: rows.filter(r => r.status === 'half_day').length,
      late_arrivals: rows.filter(r => r.is_late).length,
      early_departures: rows.filter(r => r.is_early_departure).length,
      on_leave: rows.filter(r => r.status === 'leave').length,
      holidays: rows.filter(r => r.status === 'holiday').length,
      weekly_offs: rows.filter(r => r.status === 'weekly_off').length,
      currently_working: rows.filter(r => r.check_in_at && !r.check_out_at && !r.on_break && !r.is_paused && r.status !== 'missing_checkout').length,
      currently_on_break: rows.filter(r => r.on_break).length,
      currently_paused: rows.filter(r => r.is_paused).length,
      missing_checkouts: rows.filter(r => r.status === 'missing_checkout').length,
      total_gross_minutes: rows.reduce((s, r) => s + r.gross_minutes, 0),
      total_net_minutes: rows.reduce((s, r) => s + r.net_minutes, 0),
      total_break_minutes: rows.reduce((s, r) => s + r.total_break_minutes, 0),
      total_paid_break_minutes: rows.reduce((s, r) => s + r.paid_break_minutes, 0),
      total_unpaid_break_minutes: rows.reduce((s, r) => s + r.unpaid_break_minutes, 0),
      total_overtime_minutes: rows.reduce((s, r) => s + r.overtime_minutes, 0),
      total_shortfall_minutes: rows.reduce((s, r) => s + r.shortfall_minutes, 0),
    }

    return { date: dateStr, timezone: tz, summary, rows }
  }

  if (action === 'monthly_attendance_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const { year, month } = requireYearMonth(body.year, body.month, tz)
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    const orgToday = getLocalDate(new Date(), tz)

    // Paginate full-month tables so orgs with >=40 employees never hit PostgREST's 1,000-row silent truncation
    async function fetchAllPaged<T>(buildQuery: (from: number, to: number) => Promise<{ data: T[] | null; error: unknown }>, maxRows = 15000): Promise<T[]> {
      const out: T[] = []
      for (let offset = 0; offset < maxRows; ) {
        const page = (checked(await buildQuery(offset, offset + 999)) ?? []) as T[]
        out.push(...page)
        if (page.length < 1000) break
        offset += page.length
      }
      return out
    }

    const [allOrgEmployees, records, holidaysRes, leavesRes, defaultShiftRes, monthAssignmentsRes, monthActivities, monthDevicesRes] = await Promise.all([
      db.from('approved_users').select('user_id,name,email,department,status,created_at').eq('organization_id', orgId).eq('role', 'employee').order('name'),
      fetchAllPaged((from, to) =>
        db.from('attendance_records')
          .select('id,user_id,attendance_date,status,check_in_at,check_out_at,net_minutes,gross_minutes,overtime_minutes,shortfall_minutes,total_break_minutes,paid_break_minutes,unpaid_break_minutes,is_late,late_minutes,is_early_departure,early_departure_minutes')
          .eq('organization_id', orgId).gte('attendance_date', startDate).lte('attendance_date', endDate)
          .order('attendance_date').order('user_id').range(from, to),
      ),
      db.from('organization_holidays').select('*').eq('organization_id', orgId).gte('holiday_date', startDate).lte('holiday_date', endDate),
      db.from('leave_requests').select('*').eq('organization_id', orgId).eq('status', 'approved').lte('from_date', endDate).gte('to_date', startDate),
      db.from('work_shifts').select('id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes').eq('organization_id', orgId).eq('is_default', true).eq('is_active', true).limit(1).maybeSingle(),
      db.from('employee_shift_assignments')
        .select('user_id,effective_from,effective_to,shift:work_shifts(id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes,is_active)')
        .eq('organization_id', orgId).lte('effective_from', endDate)
        .or(`effective_to.is.null,effective_to.gte.${startDate}`)
        .order('effective_from', { ascending: false }),
      fetchAllPaged<DesktopFallbackActivity>((from, to) =>
        db.from('daily_activities').select('user_id,local_date,monitored_seconds,idle_seconds,manual_pause_seconds,system_pause_seconds')
          .eq('organization_id', orgId).gte('local_date', startDate).lte('local_date', endDate)
          .order('local_date').order('user_id').range(from, to),
      ),
      orgToday >= startDate && orgToday <= endDate
        ? db.from('device_status').select('user_id,local_date,status,monitored_seconds,last_seen').eq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
    ])

    const holidays = checked(holidaysRes) ?? []
    const leaves = checked(leavesRes) ?? []
    const defaultShift = checked(defaultShiftRes) as FallbackShiftInfo | null
    const monthAssignments = (checked(monthAssignmentsRes) ?? []) as Array<{
      user_id: string
      effective_from: string
      effective_to: string | null
      shift: (FallbackShiftInfo & { is_active?: boolean }) | null
    }>
    const weeklyOffs: string[] = settings?.weekly_offs ?? ['sun']
    const holidaySet = new Set(holidays.map(h => h.holiday_date))
    const offSet = new Set(weeklyOffs.map(d => d.toLowerCase()))

    // Reconcile desktop tracking activity ONLY for (user_id, local_date) pairs missing from attendance_records
    const existingKeys = new Set(records.map(r => `${r.user_id}:${r.attendance_date}`))
    const desktopSegMap = new Map<string, DesktopFallbackSegment[]>()
    const desktopActMap = new Map<string, DesktopFallbackActivity[]>()
    const desktopDevMap = new Map<string, DesktopFallbackDevice[]>()
    const candidateKeys = new Set<string>()
    const missingUserIdsForSegs = new Set<string>()
    for (const a of monthActivities) {
      const k = `${a.user_id}:${a.local_date}`
      if (existingKeys.has(k)) continue
      candidateKeys.add(k)
      missingUserIdsForSegs.add(a.user_id)
      const list = desktopActMap.get(k) ?? []
      list.push(a)
      desktopActMap.set(k, list)
    }
    for (const d of ((checked(monthDevicesRes) ?? []) as DesktopFallbackDevice[])) {
      const devDate = d.local_date || (d.last_seen && Number.isFinite(Date.parse(d.last_seen)) ? getLocalDate(new Date(d.last_seen), tz) : null)
      if (devDate !== orgToday) continue
      const k = `${d.user_id}:${devDate}`
      if (existingKeys.has(k)) continue
      candidateKeys.add(k)
      missingUserIdsForSegs.add(d.user_id)
      const list = desktopDevMap.get(k) ?? []
      list.push({ ...d, local_date: devDate })
      desktopDevMap.set(k, list)
    }

    let desktopBreakTypes: Array<{ id: string; name: string; code: string; is_paid: boolean; max_duration_minutes: number }> = []
    if (missingUserIdsForSegs.size > 0) {
      const missingIdsArr = [...missingUserIdsForSegs]
      const [monthSegments, breakTypesRes] = await Promise.all([
        fetchAllPaged<DesktopFallbackSegment>((from, to) =>
          db.from('time_segments')
            .select('user_id,local_date,type,start_at,end_at,duration_seconds,reason')
            .eq('organization_id', orgId)
            .in('user_id', missingIdsArr)
            .gte('local_date', startDate)
            .lte('local_date', endDate)
            .order('start_at').range(from, to),
        ),
        db.from('break_types')
          .select('id,name,code,is_paid,max_duration_minutes')
          .eq('organization_id', orgId)
          .eq('is_active', true),
      ])
      desktopBreakTypes = (checked(breakTypesRes) ?? []) as typeof desktopBreakTypes
      for (const s of monthSegments) {
        const k = `${s.user_id}:${s.local_date}`
        if (existingKeys.has(k)) continue
        candidateKeys.add(k)
        const list = desktopSegMap.get(k) ?? []
        list.push(s)
        desktopSegMap.set(k, list)
      }
    }

    for (const key of candidateKeys) {
      if (existingKeys.has(key)) continue
      const sep = key.lastIndexOf(':')
      const uid = key.slice(0, sep)
      const dStr = key.slice(sep + 1)
      const lv = leaves.find(l => l.user_id === uid && l.from_date <= dStr && l.to_date >= dStr)
      const empAssign = monthAssignments.find(
        a => a.user_id === uid && a.effective_from <= dStr && (!a.effective_to || a.effective_to >= dStr) && a.shift && a.shift.is_active !== false,
      )
      const synth = synthesizeDesktopRecord({
        userId: uid,
        dateStr: dStr,
        orgToday,
        tz,
        isNonWorkingDay: holidaySet.has(dStr) || offSet.has(getWeekdayName(dStr)),
        isHalfDayLeave: Boolean(lv?.is_half_day),
        shift: empAssign?.shift ?? defaultShift,
        settings,
        segments: desktopSegMap.get(key) ?? [],
        activities: desktopActMap.get(key) ?? [],
        devices: desktopDevMap.get(key) ?? [],
        breakTypes: desktopBreakTypes,
      })
      if (synth) {
        records.push(synth as never)
        existingKeys.add(key)
      }
    }

    const recordUsers = new Set(records.map(r => r.user_id))
    const leaveUsers = new Set(leaves.map(l => l.user_id))
    const employees = (checked(allOrgEmployees) ?? []).filter(emp =>
      emp.status === 'active' || recordUsers.has(emp.user_id) || leaveUsers.has(emp.user_id),
    )

    const defaultExpected = defaultShift
      ? Math.max(0, (defaultShift.scheduled_duration_minutes ?? 540) - (defaultShift.unpaid_break_minutes ?? 60))
      : 480

    const aggregated = computeMonthlyAttendanceSummary({
      year,
      month,
      today: orgToday,
      timezone: tz,
      weeklyOffs,
      autoMarkMissingCheckoutHours: settings?.auto_mark_missing_checkout_hours ?? 16,
      defaultShiftExpectedMinutes: defaultExpected,
      employees,
      records,
      holidays,
      leaves,
    })

    return {
      year,
      month,
      today: orgToday,
      timezone: tz,
      daysInMonth: lastDay,
      weeklyOffs,
      employees,
      records,
      holidays,
      leaves,
      summary: aggregated.summary,
      employee_summaries: aggregated.employee_summaries,
    }
  }

  if (action === 'override_attendance') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const userId = String(body.user_id ?? '').trim()
    const attendanceDate = requireDate(body.attendance_date, 'attendance date')
    const reason = String(body.reason ?? '').trim()
    if (!userId || !reason) fail(400, 'User, date, and mandatory reason are required')
    await requireEmployees(orgId, [userId], false)

    const existing = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', userId).eq('attendance_date', attendanceDate).maybeSingle())

    const checkInAt = body.check_in_at !== undefined
      ? (body.check_in_at ? String(body.check_in_at) : null)
      : (existing?.check_in_at ?? null)
    const checkOutAt = body.check_out_at !== undefined
      ? (body.check_out_at ? String(body.check_out_at) : null)
      : (existing?.check_out_at ?? null)

    if (checkInAt !== null && !Number.isFinite(Date.parse(checkInAt))) fail(400, 'Invalid check-in timestamp')
    if (checkOutAt !== null && !Number.isFinite(Date.parse(checkOutAt))) fail(400, 'Invalid check-out timestamp')
    if (checkOutAt && !checkInAt) fail(400, 'Check-out time requires a check-in time')
    if (checkInAt && checkOutAt && Date.parse(checkOutAt) < Date.parse(checkInAt)) {
      fail(400, 'Check-out time cannot be earlier than check-in time')
    }

    const status = String(body.status ?? existing?.status ?? 'present').trim()
    if (!VALID_ATTENDANCE_STATUSES.has(status)) fail(400, 'Invalid attendance status')

    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'

    let shift = existing?.shift_id
      ? checked(await db.from('work_shifts').select('*').eq('id', existing.shift_id).eq('organization_id', orgId).maybeSingle())
      : null
    if (!existing && !shift) {
      shift = await resolveEmployeeShift(h, orgId, userId, attendanceDate)
    }

    const shiftWindow = !existing && shift ? buildShiftWindow(attendanceDate, shift.start_time, shift.end_time, tz) : null
    const scheduledStartAt = existing ? existing.scheduled_start_at : (shiftWindow?.scheduledStartAt ?? null)
    const scheduledEndAt = existing ? existing.scheduled_end_at : (shiftWindow?.scheduledEndAt ?? null)
    const scheduledDurationMinutes = existing?.scheduled_duration_minutes ?? shift?.scheduled_duration_minutes ?? 540
    const scheduledUnpaidBreakMinutes = existing?.scheduled_unpaid_break_minutes ?? shift?.unpaid_break_minutes ?? 60

    const breaks = existing
      ? (checked(await db.from('break_sessions').select('*').eq('organization_id', orgId).eq('attendance_record_id', existing.id)) ?? [])
      : []

    const normCheckIn = checkInAt ? new Date(Date.parse(checkInAt)).toISOString() : null
    const normCheckOut = checkOutAt ? new Date(Date.parse(checkOutAt)).toISOString() : null

    const metrics = computeMetrics({
      checkInAt: normCheckIn,
      checkOutAt: normCheckOut,
      scheduledStartAt,
      scheduledEndAt,
      scheduledDurationMinutes,
      scheduledUnpaidBreakMinutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks,
    })

    const updated = checked(await db.from('attendance_records').upsert({
      organization_id: orgId,
      user_id: userId,
      attendance_date: attendanceDate,
      shift_id: existing?.shift_id ?? shift?.id ?? null,
      shift_name_snapshot: existing?.shift_name_snapshot ?? shift?.name ?? 'Default Shift',
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: scheduledDurationMinutes,
      scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
      check_in_at: normCheckIn,
      check_out_at: normCheckOut,
      status,
      ...metrics,
      is_manual_override: true,
      override_reason: reason,
      updated_by: actor.user_id,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,user_id,attendance_date' }).select().single())

    checked(await db.from('attendance_audit_logs').insert({
      organization_id: orgId,
      attendance_record_id: updated.id,
      user_id: userId,
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      reason,
      previous_data: existing ?? {},
      new_data: updated,
    }))
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'override_attendance',
      target_id: updated.id,
      details: `Manual attendance correction for ${userId} on ${attendanceDate}: ${reason}`,
      metadata: { user_id: userId, attendance_date: attendanceDate, reason, previous: existing ?? null, updated },
    })

    return { record: updated }
  }

  if (action === 'daily_break_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const orgToday = getLocalDate(new Date(), tz)
    const dateStr = body.date ? requireDate(body.date, 'date') : orgToday
    const { startIso, nextDayStartIso } = localDayRangeIso(dateStr, tz)
    const sessions: Array<Record<string, unknown>> = []
    for (let offset = 0; offset < 15000; ) {
      const page = (checked(
        await db.from('break_sessions')
          .select('*, user:approved_users!break_sessions_user_id_fkey(name,email,department)')
          .eq('organization_id', orgId)
          .gte('start_at', startIso)
          .lt('start_at', nextDayStartIso)
          .order('start_at', { ascending: false })
          .range(offset, offset + 999),
      ) ?? []) as Array<Record<string, unknown>>
      sessions.push(...page)
      if (page.length < 1000) break
      offset += page.length
    }
    const totals = computeBreakTotals(sessions)
    return {
      date: dateStr,
      timezone: tz,
      sessions,
      summary: {
        total_breaks: sessions.length,
        active_breaks: sessions.filter(s => !s.end_at).length,
        total_break_minutes: totals.total_break_minutes,
        paid_break_minutes: totals.paid_break_minutes,
        unpaid_break_minutes: totals.unpaid_break_minutes,
        excess_break_minutes: sessions.reduce((acc, s) => acc + (s.excess_minutes || 0), 0),
      },
    }
  }

  if (action === 'monthly_break_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const { year, month } = requireYearMonth(body.year, body.month, tz)
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    const { startIso } = localDayRangeIso(startDate, tz)
    const { nextDayStartIso } = localDayRangeIso(endDate, tz)
    const sessions: Array<Record<string, unknown>> = []
    for (let offset = 0; offset < 15000; ) {
      const page = (checked(
        await db.from('break_sessions')
          .select('*, user:approved_users!break_sessions_user_id_fkey(name,email,department)')
          .eq('organization_id', orgId)
          .gte('start_at', startIso)
          .lt('start_at', nextDayStartIso)
          .order('start_at', { ascending: false })
          .range(offset, offset + 999),
      ) ?? []) as Array<Record<string, unknown>>
      sessions.push(...page)
      if (page.length < 1000) break
      offset += page.length
    }
    const totals = computeBreakTotals(sessions)
    return {
      year,
      month,
      timezone: tz,
      sessions,
      summary: {
        total_breaks: sessions.length,
        active_breaks: sessions.filter(s => !s.end_at).length,
        total_break_minutes: totals.total_break_minutes,
        paid_break_minutes: totals.paid_break_minutes,
        unpaid_break_minutes: totals.unpaid_break_minutes,
        excess_break_minutes: sessions.reduce((acc, s) => acc + (s.excess_minutes || 0), 0),
      },
    }
  }

  // ── 5. LEAVE MANAGEMENT ──
  if (action === 'list_leave_types') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const leaveTypes = checked(await db.from('leave_types').select('*').eq('organization_id', orgId).eq('is_active', true).order('name'))
    return { leaveTypes }
  }

  if (action === 'save_leave_type') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 80) fail(400, 'Leave type name is required')
    const code = String(body.code ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).trim()
    if (!code) fail(400, 'Leave type code is required')
    const quota = Number(body.default_annual_quota ?? 12)
    if (!Number.isFinite(quota) || quota < 0 || quota > 365) fail(400, 'Invalid default annual quota')
    const lt = checked(await db.from('leave_types').upsert({
      organization_id: orgId,
      name,
      code,
      is_paid: body.is_paid !== false,
      default_annual_quota: Math.round(quota * 10) / 10,
      requires_approval: body.requires_approval !== false,
      is_active: body.is_active !== false,
    }, { onConflict: 'organization_id,code' }).select().single())
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'save_leave_type',
      target_id: lt.id,
      details: `Saved leave type ${name}`,
      metadata: { updated: lt },
    })
    return { leaveType: lt }
  }

  if (action === 'list_leave_balances') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const year = Number(body.year ?? new Date().getUTCFullYear())
    if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, 'Invalid year')
    let q = db.from('leave_balances')
      .select('*, leave_type:leave_types(*), user:approved_users!leave_balances_user_id_fkey(name,email,department)')
      .eq('organization_id', orgId).eq('year', year)
    if (actor.role === 'employee') q = q.eq('user_id', actor.user_id)
    else if (typeof body.user_id === 'string' && body.user_id) {
      await requireEmployees(orgId, [body.user_id], false)
      q = q.eq('user_id', body.user_id)
    }
    const balances = checked(await q)
    return { balances, year }
  }

  if (action === 'adjust_leave_balance') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const userId = String(body.user_id ?? '').trim()
    const leaveTypeId = String(body.leave_type_id ?? '').trim()
    const year = Number(body.year ?? new Date().getUTCFullYear())
    const allocatedDays = Number(body.allocated_days)
    const reason = String(body.reason ?? '').trim()
    if (!userId || !leaveTypeId) fail(400, 'Employee and leave type are required')
    if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, 'Invalid year')
    if (!Number.isFinite(allocatedDays) || allocatedDays < 0 || allocatedDays > 365) {
      fail(400, 'Allocated days must be between 0 and 365')
    }
    await requireEmployees(orgId, [userId], false)
    const lt = checked(await db.from('leave_types').select('*').eq('id', leaveTypeId).eq('organization_id', orgId).maybeSingle())
    if (!lt) fail(404, 'Leave type not found')

    const existing = await getOrInitLeaveBalance(orgId, userId, lt, year)
    const roundedAlloc = Math.round(allocatedDays * 10) / 10
    const committed = Number(existing.used_days ?? 0) + Number(existing.pending_days ?? 0)
    if (roundedAlloc < committed) {
      fail(400, `Allocated balance (${roundedAlloc}) cannot be less than used + pending days (${committed})`)
    }
    const updated = checked(await db.from('leave_balances').update({
      allocated_days: roundedAlloc,
      updated_at: new Date().toISOString(),
    }).eq('id', existing.id).eq('organization_id', orgId).select().single())

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'adjust_leave_balance',
      target_id: updated.id,
      details: `Adjusted ${lt.name} balance for ${userId} (${year}) to ${roundedAlloc} days${reason ? `: ${reason}` : ''}`,
      metadata: { previous: existing, updated, reason: reason || null },
    })
    return { balance: updated }
  }

  if (action === 'list_leave_requests') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    let q = db.from('leave_requests')
      .select('*, user:approved_users!leave_requests_user_id_fkey(name,email,department)')
      .eq('organization_id', orgId).order('created_at', { ascending: false })
    if (actor.role === 'employee') q = q.eq('user_id', actor.user_id)
    else if (typeof body.user_id === 'string' && body.user_id) q = q.eq('user_id', body.user_id)
    if (typeof body.status === 'string' && body.status) q = q.eq('status', body.status)
    const requests = checked(await q)
    return { requests }
  }

  if (action === 'apply_leave') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const leaveTypeId = String(body.leave_type_id ?? '').trim()
    const fromDate = requireDate(body.from_date, 'from_date')
    const toDate = body.to_date ? requireDate(body.to_date, 'to_date') : fromDate
    const isHalfDay = Boolean(body.is_half_day)
    const reason = String(body.reason ?? '').trim()
    if (!leaveTypeId || !reason) fail(400, 'Leave type, date, and reason are required')
    if (toDate < fromDate) fail(400, 'To date cannot be before From date')
    const spanDays = Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400_000) + 1
    if (!Number.isFinite(spanDays) || spanDays > 366) {
      fail(400, 'Leave request cannot span more than 366 calendar days')
    }
    const nowYear = new Date().getUTCFullYear()
    const fromYear = Number(fromDate.slice(0, 4))
    const toYear = Number(toDate.slice(0, 4))
    if (fromYear < nowYear - 1 || toYear > nowYear + 2) {
      fail(400, `Leave dates must be between ${nowYear - 1} and ${nowYear + 2}`)
    }
    if (isHalfDay && fromDate !== toDate) fail(400, 'Half-day leave must start and end on the same date')
    const halfDayPeriod = isHalfDay ? String(body.half_day_period ?? 'first_half').trim() : null
    if (isHalfDay && (!halfDayPeriod || !VALID_HALF_DAY_PERIODS.has(halfDayPeriod))) {
      fail(400, 'Half-day period must be first_half or second_half')
    }
    await requireEmployees(orgId, [targetUserId], true)

    const overlapping = checked(
      await db.from('leave_requests').select('id')
        .eq('organization_id', orgId).eq('user_id', targetUserId)
        .in('status', ['pending', 'approved'])
        .lte('from_date', toDate).gte('to_date', fromDate),
    ) ?? []
    if (overlapping.length > 0) fail(409, 'Overlapping leave request already exists for these dates')

    const [ltRes, settingsRes, holidaysRes] = await Promise.all([
      db.from('leave_types').select('*').eq('id', leaveTypeId).eq('organization_id', orgId).eq('is_active', true).maybeSingle(),
      db.from('organization_attendance_settings').select('weekly_offs').eq('organization_id', orgId).maybeSingle(),
      db.from('organization_holidays').select('holiday_date').eq('organization_id', orgId).gte('holiday_date', fromDate).lte('holiday_date', toDate),
    ])
    const lt = checked(ltRes)
    if (!lt) fail(404, 'Leave type not found')
    const weeklyOffs: string[] = checked(settingsRes)?.weekly_offs ?? ['sun']
    const holidayDates = (checked(holidaysRes) ?? []).map(h => h.holiday_date)

    const totalDays = calculateLeaveDays(fromDate, toDate, isHalfDay, weeklyOffs, holidayDates)
    if (totalDays <= 0) {
      fail(400, 'Selected dates fall entirely on weekly offs or public holidays')
    }

    const leaveYear = Number(fromDate.slice(0, 4))
    const balance = await getOrInitLeaveBalance(orgId, targetUserId, lt, leaveYear)
    const allocated = Number(balance.allocated_days ?? 0)
    const used = Number(balance.used_days ?? 0)
    const pending = Number(balance.pending_days ?? 0)
    const available = Math.round((allocated - used - pending) * 10) / 10

    if ((lt.is_paid || allocated > 0) && available < totalDays) {
      fail(400, `Insufficient ${lt.name} balance (available: ${available}d, requested: ${totalDays}d)`)
    }

    const autoApproved = (actor.role !== 'employee' && Boolean(body.auto_approve)) || lt.requires_approval === false
    const status = autoApproved ? 'approved' : 'pending'
    const nowIso = new Date().toISOString()

    // Reserve balance (optimistic concurrency check on balance values)
    const nextUsed = autoApproved ? Math.round((used + totalDays) * 10) / 10 : used
    const nextPending = autoApproved ? pending : Math.round((pending + totalDays) * 10) / 10
    const balanceUpdate = checked(
      await db.from('leave_balances').update({
        used_days: nextUsed,
        pending_days: nextPending,
        updated_at: nowIso,
      })
        .eq('id', balance.id).eq('organization_id', orgId)
        .eq('used_days', balance.used_days).eq('pending_days', balance.pending_days)
        .select().maybeSingle(),
    )
    if (!balanceUpdate) fail(409, 'Leave balance changed concurrently. Please retry.')

    let request: Record<string, unknown>
    try {
      request = checked(await db.from('leave_requests').insert({
        organization_id: orgId,
        user_id: targetUserId,
        leave_type_id: lt.id,
        leave_type_name: lt.name,
        from_date: fromDate,
        to_date: toDate,
        is_half_day: isHalfDay,
        half_day_period: halfDayPeriod,
        total_days: totalDays,
        reason: reason.slice(0, 500),
        status,
        applied_by: actor.user_id,
        reviewed_by: autoApproved ? actor.user_id : null,
        reviewed_at: autoApproved ? nowIso : null,
      }).select().single())
    } catch (err) {
      // Compensating rollback so reserved pending/used balance is not leaked if request insert fails
      await db.from('leave_balances').update({
        used_days: balance.used_days,
        pending_days: balance.pending_days,
        updated_at: new Date().toISOString(),
      }).eq('id', balance.id).eq('organization_id', orgId)
        .eq('used_days', nextUsed).eq('pending_days', nextPending)
      throw err
    }

    if (actor.role !== 'employee') {
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: 'apply_leave',
        target_id: request.id,
        details: `Created ${status} ${lt.name} (${totalDays}d) for ${targetUserId}`,
        metadata: { request, balance: balanceUpdate },
      })
    }

    return { request, balance: balanceUpdate }
  }

  if (action === 'review_leave') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '').trim()
    const decision = String(body.status ?? '').trim()
    if (!id || !['approved', 'rejected'].includes(decision)) fail(400, 'Valid leave request ID and decision are required')

    const existing = checked(await db.from('leave_requests').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle())
    if (!existing) fail(404, 'Leave request not found')
    if (existing.status !== 'pending') fail(409, `Leave request has already been ${existing.status}`)

    const remarks = typeof body.remarks === 'string' ? body.remarks.slice(0, 500) : null
    const leaveYear = Number(String(existing.from_date).slice(0, 4))
    const days = Number(existing.total_days ?? 0)
    let updated: Record<string, unknown> | null = null
    let updatedBalance: Record<string, unknown> | null = null

    // Prefer single-transaction row-locked PostgreSQL RPC (`review_leave_atomic`) for full ACID consistency
    const rpcRes = typeof db.rpc === 'function'
      ? await db.rpc('review_leave_atomic', {
        p_organization_id: orgId,
        p_request_id: id,
        p_decision: decision,
        p_actor_user_id: actor.user_id,
        p_remarks: remarks,
      })
      : { data: null, error: { code: '42883', message: 'RPC unavailable' } }

    if (!rpcRes.error && rpcRes.data) {
      updated = rpcRes.data as Record<string, unknown>
      updatedBalance = checked(
        await db.from('leave_balances').select('*')
          .eq('organization_id', orgId).eq('user_id', existing.user_id)
          .eq('leave_type_id', existing.leave_type_id).eq('year', leaveYear).maybeSingle(),
      )
    } else {
      const rpcErrMsg = String((rpcRes.error as { message?: string } | null)?.message ?? '')
      const rpcErrCode = String((rpcRes.error as { code?: string } | null)?.code ?? '')
      if (rpcErrMsg.includes('LEAVE_NOT_FOUND')) fail(404, 'Leave request not found')
      if (rpcErrMsg.includes('LEAVE_ALREADY_PROCESSED')) fail(409, 'Leave request has already been processed')
      if (rpcErrCode !== '42883' && !rpcErrMsg.includes('Unknown RPC') && !rpcErrMsg.includes('Could not find the function')) {
        throw new Error('Database operation failed')
      }

      // Rolling-migration fallback: conditional status transition + balance update
      const nowIso = new Date().toISOString()
      updated = checked(
        await db.from('leave_requests').update({
          status: decision,
          reviewed_by: actor.user_id,
          reviewed_at: nowIso,
          remarks,
          updated_at: nowIso,
        })
          .eq('id', id).eq('organization_id', orgId).eq('status', 'pending')
          .select().maybeSingle(),
      )
      if (!updated) fail(409, 'Leave request has already been processed')

      const lt = checked(await db.from('leave_types').select('id,default_annual_quota').eq('id', existing.leave_type_id).eq('organization_id', orgId).maybeSingle())
      const balance = await getOrInitLeaveBalance(orgId, existing.user_id, lt ?? { id: existing.leave_type_id, default_annual_quota: 0 }, leaveYear)
      const nextPending = Math.max(0, Math.round((Number(balance.pending_days ?? 0) - days) * 10) / 10)
      const nextUsed = decision === 'approved'
        ? Math.round((Number(balance.used_days ?? 0) + days) * 10) / 10
        : Number(balance.used_days ?? 0)

      updatedBalance = checked(await db.from('leave_balances').update({
        pending_days: nextPending,
        used_days: nextUsed,
        updated_at: nowIso,
      }).eq('id', balance.id).eq('organization_id', orgId).select().single())
    }

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: decision === 'approved' ? 'approve_leave' : 'reject_leave',
      target_id: id,
      details: `${decision === 'approved' ? 'Approved' : 'Rejected'} ${existing.leave_type_name} (${days}d) for ${existing.user_id}`,
      metadata: { previous: existing, updated, balance: updatedBalance },
    })

    return { request: updated, balance: updatedBalance }
  }

  if (action === 'cancel_leave') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '').trim()
    if (!id) fail(400, 'Leave request ID is required')

    const existing = checked(await db.from('leave_requests').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle())
    if (!existing) fail(404, 'Leave request not found')
    if (actor.role === 'employee' && existing.user_id !== actor.user_id) fail(403, 'Access denied')
    if (!['pending', 'approved'].includes(existing.status)) {
      fail(409, `Cannot cancel a leave request with status "${existing.status}"`)
    }
    if (actor.role === 'employee' && existing.status === 'approved') {
      const attSettings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
      const orgToday = getLocalDate(new Date(), attSettings?.timezone || 'Asia/Kolkata')
      if (String(existing.from_date) <= orgToday) {
        fail(403, 'Approved leaves that have already started cannot be cancelled by employees. Contact your administrator.')
      }
    }

    const nowIso = new Date().toISOString()
    const priorStatus = existing.status
    const updated = checked(
      await db.from('leave_requests').update({
        status: 'cancelled',
        remarks: typeof body.reason === 'string' && body.reason.trim()
          ? `Cancelled: ${body.reason.trim().slice(0, 480)}`
          : (existing.remarks ?? 'Cancelled'),
        updated_at: nowIso,
      })
        .eq('id', id).eq('organization_id', orgId).eq('status', priorStatus)
        .select().maybeSingle(),
    )
    if (!updated) fail(409, 'Leave request was already updated')

    const leaveYear = Number(String(existing.from_date).slice(0, 4))
    const days = Number(existing.total_days ?? 0)
    let updatedBalance: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      const balance = checked(await db.from('leave_balances').select('*')
        .eq('organization_id', orgId).eq('user_id', existing.user_id)
        .eq('leave_type_id', existing.leave_type_id).eq('year', leaveYear).maybeSingle())
      if (!balance) break
      const patch = priorStatus === 'approved'
        ? { used_days: Math.max(0, Math.round((Number(balance.used_days ?? 0) - days) * 10) / 10), updated_at: nowIso }
        : { pending_days: Math.max(0, Math.round((Number(balance.pending_days ?? 0) - days) * 10) / 10), updated_at: nowIso }
      const res = checked(
        await db.from('leave_balances').update(patch)
          .eq('id', balance.id).eq('organization_id', orgId)
          .eq('used_days', balance.used_days).eq('pending_days', balance.pending_days)
          .select().maybeSingle(),
      )
      if (res) {
        updatedBalance = res
        break
      }
    }

    if (actor.role !== 'employee') {
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: 'cancel_leave',
        target_id: id,
        details: `Cancelled ${priorStatus} ${existing.leave_type_name} (${existing.total_days}d) for ${existing.user_id}`,
        metadata: { previous: existing, updated, balance: updatedBalance },
      })
    }

    return { request: updated, balance: updatedBalance }
  }

  return undefined
}
