import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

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
}

export function getLocalDate(date = new Date(), timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date)
}

function diffSeconds(startIso: string, endIso: string): number {
  const s = Date.parse(startIso)
  const e = Date.parse(endIso)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0
  return Math.floor((e - s) / 1000)
}

function diffMinutes(startIso: string, endIso: string): number {
  return Math.floor(diffSeconds(startIso, endIso) / 60)
}

function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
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

export function buildScheduledTimestamp(dateStr: string, timeStr: string, timeZone = 'Asia/Kolkata'): string {
  const cleanTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm, ss] = cleanTime.split(':').map(Number)
  const approxUtc = new Date(Date.UTC(y, m - 1, d, hh, mm, ss))
  const offsetMin = getTimeZoneOffsetMinutes(approxUtc, timeZone)
  return new Date(approxUtc.getTime() - offsetMin * 60000).toISOString()
}

function localDayRangeIso(dateStr: string, timeZone = 'Asia/Kolkata'): { startIso: string; endIso: string } {
  const startIso = buildScheduledTimestamp(dateStr, '00:00:00', timeZone)
  const endIso = buildScheduledTimestamp(dateStr, '23:59:59', timeZone)
  return { startIso, endIso }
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
  let total_break_seconds = 0
  let paid_break_seconds = 0
  let unpaid_break_seconds = 0
  for (const b of params.breaks) {
    if (!b.end_at) continue
    const s = diffSeconds(b.start_at, b.end_at)
    total_break_seconds += s
    if (b.is_paid) paid_break_seconds += s
    else unpaid_break_seconds += s
  }
  const gross_seconds = params.checkInAt && params.checkOutAt ? diffSeconds(params.checkInAt, params.checkOutAt) : 0
  const net_seconds = Math.max(0, gross_seconds - unpaid_break_seconds)
  const total_break_minutes = Math.floor(total_break_seconds / 60)
  const paid_break_minutes = Math.floor(paid_break_seconds / 60)
  const unpaid_break_minutes = Math.floor(unpaid_break_seconds / 60)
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
    total_break_minutes,
    paid_break_minutes,
    unpaid_break_minutes,
    net_minutes,
    overtime_minutes,
    shortfall_minutes,
    is_late,
    late_minutes,
    is_early_departure,
    early_departure_minutes,
  }
}

export async function resolveEmployeeShift(
  { db, checked }: Pick<AttendanceHelpers, 'db' | 'checked'>,
  orgId: string,
  userId: string,
  date: string,
) {
  const assignments = checked(await db.from('employee_shift_assignments')
    .select('effective_to, shift:work_shifts(*)')
    .eq('organization_id', orgId).eq('user_id', userId)
    .lte('effective_from', date).or(`effective_to.is.null,effective_to.gte.${date}`)
    .order('effective_from', { ascending: false }).order('created_at', { ascending: false }))
  const assignment = assignments.find(({ shift }) => shift?.organization_id === orgId && shift.is_active)
  return assignment?.shift ?? checked(await db.from('work_shifts').select('*')
    .eq('organization_id', orgId).eq('is_default', true).eq('is_active', true)
    .order('created_at').order('id').limit(1).maybeSingle())
}

export async function handleAttendanceAction(
  action: string,
  body: Record<string, unknown>,
  req: Request,
  h: AttendanceHelpers,
): Promise<unknown | undefined> {
  const { db, authenticate, resolveOrgId, adminAudit, fail, checked } = h

  async function requireEmployees(orgId: string, userIds: string[], activeOnly: boolean) {
    let query = db.from('approved_users').select('user_id').eq('organization_id', orgId)
      .eq('role', 'employee').in('user_id', userIds)
    if (activeOnly) query = query.eq('status', 'active')
    const employees = checked(await query)
    if (employees.length !== userIds.length) fail(404, 'Employee not found')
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
    const payload = {
      organization_id: orgId,
      timezone: typeof body.timezone === 'string' && body.timezone ? body.timezone : 'Asia/Kolkata',
      weekly_offs: Array.isArray(body.weekly_offs) ? body.weekly_offs : ['sun'],
      late_grace_minutes: Number(body.late_grace_minutes ?? 15),
      early_departure_grace_minutes: Number(body.early_departure_grace_minutes ?? 15),
      overtime_enabled: body.overtime_enabled !== false,
      overtime_min_minutes: Number(body.overtime_min_minutes ?? 30),
      half_day_threshold_minutes: Number(body.half_day_threshold_minutes ?? 240),
      auto_mark_missing_checkout_hours: Number(body.auto_mark_missing_checkout_hours ?? 16),
      updated_at: new Date().toISOString(),
    }
    const saved = checked(await db.from('organization_attendance_settings').upsert(payload, { onConflict: 'organization_id' }).select().single())
    await adminAudit({ actor_user_id: actor.user_id, actor_email: actor.email, actor_role: actor.role, organization_id: orgId, action: 'save_attendance_settings', details: 'Updated attendance settings' })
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
    const id = typeof body.id === 'string' && body.id ? body.id : undefined
    const name = String(body.name ?? '').trim()
    if (!name) fail(400, 'Shift name is required')
    const payload = {
      organization_id: orgId,
      name,
      start_time: String(body.start_time ?? '10:30:00'),
      end_time: String(body.end_time ?? '19:30:00'),
      scheduled_duration_minutes: Number(body.scheduled_duration_minutes ?? 540),
      break_duration_minutes: Number(body.break_duration_minutes ?? 60),
      paid_break_minutes: Number(body.paid_break_minutes ?? 0),
      unpaid_break_minutes: Number(body.unpaid_break_minutes ?? 60),
      late_grace_minutes: Number(body.late_grace_minutes ?? 15),
      early_departure_grace_minutes: Number(body.early_departure_grace_minutes ?? 15),
      working_days: Array.isArray(body.working_days) ? body.working_days : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      is_default: Boolean(body.is_default),
      updated_at: new Date().toISOString(),
    }
    if (payload.is_default) {
      await db.from('work_shifts').update({ is_default: false }).eq('organization_id', orgId)
    }
    const shift = id
      ? checked(await db.from('work_shifts').update(payload).eq('id', id).eq('organization_id', orgId).select().single())
      : checked(await db.from('work_shifts').insert(payload).select().single())
    await adminAudit({ actor_user_id: actor.user_id, actor_email: actor.email, actor_role: actor.role, organization_id: orgId, action: 'save_shift', target_id: shift.id, details: `Saved shift ${name}` })
    return { shift }
  }

  if (action === 'delete_shift') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '')
    if (!id) fail(400, 'Shift ID is required')
    checked(await db.from('work_shifts').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', id).eq('organization_id', orgId))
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
    const userIds = [...new Set(Array.isArray(body.user_ids) ? body.user_ids.map(String) : body.user_id ? [String(body.user_id)] : [])]
    const shiftId = String(body.shift_id ?? '')
    const effectiveFrom = String(body.effective_from ?? '')
    const effectiveTo = body.effective_to ? String(body.effective_to) : null
    if (!userIds.length || !shiftId || !effectiveFrom) fail(400, 'Employees, shift, and effective start date are required')
    if (effectiveTo && effectiveTo < effectiveFrom) fail(400, 'Effective end date must be on or after start date')

    await requireEmployees(orgId, userIds, true)
    const shift = checked(await db.from('work_shifts').select('id').eq('id', shiftId).eq('organization_id', orgId).maybeSingle())
    if (!shift) fail(404, 'Shift not found')

    for (const uid of userIds) {
      const existing = checked(await db.from('employee_shift_assignments').select('id,effective_from,effective_to').eq('organization_id', orgId).eq('user_id', uid))
      for (const ex of existing) {
        const exEnd = ex.effective_to || '9999-12-31'
        const newEnd = effectiveTo || '9999-12-31'
        if (ex.effective_from <= newEnd && effectiveFrom <= exEnd) {
          fail(409, `Overlapping shift assignment exists for employee ${uid} (${ex.effective_from} to ${ex.effective_to || 'ongoing'})`)
        }
      }
    }

    const rows = userIds.map(uid => ({
      organization_id: orgId,
      user_id: uid,
      shift_id: shiftId,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      assigned_by: actor.user_id,
      notes: typeof body.notes === 'string' ? body.notes : null,
    }))
    const inserted = checked(await db.from('employee_shift_assignments').insert(rows).select())
    await adminAudit({ actor_user_id: actor.user_id, actor_email: actor.email, actor_role: actor.role, organization_id: orgId, action: 'assign_shift', details: `Assigned shift to ${userIds.length} employee(s)` })
    return { assignments: inserted }
  }

  if (action === 'delete_shift_assignment') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '')
    if (!id) fail(400, 'Assignment ID is required')
    checked(await db.from('employee_shift_assignments').delete().eq('id', id).eq('organization_id', orgId))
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
    const holidayDate = String(body.holiday_date ?? '')
    const name = String(body.name ?? '').trim()
    if (!holidayDate || !name) fail(400, 'Holiday date and name are required')
    const holiday = checked(await db.from('organization_holidays').upsert({
      organization_id: orgId,
      holiday_date: holidayDate,
      name,
      holiday_type: String(body.holiday_type ?? 'public'),
      is_optional: Boolean(body.is_optional),
    }, { onConflict: 'organization_id,holiday_date' }).select().single())
    return { holiday }
  }

  if (action === 'delete_holiday') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '')
    checked(await db.from('organization_holidays').delete().eq('id', id).eq('organization_id', orgId))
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
    const code = String(body.code ?? name.toLowerCase().replace(/\s+/g, '_')).trim()
    if (!name) fail(400, 'Break type name is required')
    const payload = {
      organization_id: orgId,
      name,
      code,
      is_paid: Boolean(body.is_paid),
      max_duration_minutes: Number(body.max_duration_minutes ?? 30),
      is_active: body.is_active !== false,
    }
    const bt = body.id
      ? checked(await db.from('break_types').update(payload).eq('id', String(body.id)).eq('organization_id', orgId).select().single())
      : checked(await db.from('break_types').upsert(payload, { onConflict: 'organization_id,code' }).select().single())
    return { breakType: bt }
  }

  // ── 3. EMPLOYEE ATTENDANCE & BREAKS ──
  if (action === 'employee_attendance_status') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const today = getLocalDate(new Date(), tz)

    const record = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    const breaks = record
      ? checked(await db.from('break_sessions').select('*').eq('attendance_record_id', record.id).order('start_at'))
      : []
    const activeBreak = breaks.find(b => !b.end_at) ?? null

    // Find assigned shift for today
    const shift = await resolveEmployeeShift(h, orgId, targetUserId, today)

    return { today, timezone: tz, record, breaks, activeBreak, shift }
  }

  if (action === 'employee_check_in') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    await requireEmployees(orgId, [targetUserId], true)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const now = new Date()
    const today = getLocalDate(now, tz)

    const existing = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    if (existing?.check_in_at && !existing?.check_out_at) {
      fail(409, 'Already checked in for today')
    }
    if (existing?.check_in_at && existing?.check_out_at) {
      fail(409, 'Attendance already completed for today')
    }

    const shift = await resolveEmployeeShift(h, orgId, targetUserId, today)

    const scheduledStartAt = shift ? buildScheduledTimestamp(today, shift.start_time, tz) : null
    const scheduledEndAt = shift ? buildScheduledTimestamp(today, shift.end_time, tz) : null
    const lateGrace = shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15
    const checkInIso = now.toISOString()
    const rawLate = scheduledStartAt ? diffMinutes(scheduledStartAt, checkInIso) : 0
    const isLate = rawLate > lateGrace

    const record = checked(await db.from('attendance_records').upsert({
      organization_id: orgId,
      user_id: targetUserId,
      attendance_date: today,
      shift_id: shift?.id ?? null,
      shift_name_snapshot: shift?.name ?? 'Default Shift',
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: shift?.scheduled_duration_minutes ?? 540,
      scheduled_unpaid_break_minutes: shift?.unpaid_break_minutes ?? 60,
      check_in_at: checkInIso,
      status: 'present',
      is_late: isLate,
      late_minutes: isLate ? rawLate : 0,
      updated_at: checkInIso,
    }, { onConflict: 'organization_id,user_id,attendance_date' }).select().single())

    return { record }
  }

  if (action === 'employee_check_out') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const nowIso = new Date().toISOString()
    const today = getLocalDate(new Date(), tz)

    let record = checked(await db.from('attendance_records').select('*')
      .eq('organization_id', orgId).eq('user_id', targetUserId)
      .not('check_in_at', 'is', null).is('check_out_at', null)
      .order('attendance_date', { ascending: false }).limit(1).maybeSingle())
    if (!record) {
      record = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    }
    if (!record || !record.check_in_at) fail(400, 'Cannot check out without an active check-in')
    if (record.check_out_at) fail(409, 'Already checked out for today')

    // Close any active break session automatically on check-out without losing it
    const breaks = checked(await db.from('break_sessions').select('*').eq('attendance_record_id', record.id))
    for (const b of breaks) {
      if (!b.end_at) {
        const dur = diffMinutes(b.start_at, nowIso)
        const excess = Math.max(0, dur - (b.allowed_minutes || 0))
        checked(await db.from('break_sessions').update({
          end_at: nowIso,
          duration_minutes: dur,
          excess_minutes: excess,
          updated_at: nowIso,
        }).eq('id', b.id))
        b.end_at = nowIso
        b.duration_minutes = dur
        b.excess_minutes = excess
      }
    }

    const shift = record.shift_id
      ? checked(await db.from('work_shifts').select('late_grace_minutes,early_departure_grace_minutes').eq('id', record.shift_id).maybeSingle())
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
      breaks,
    })

    const updated = checked(await db.from('attendance_records').update({
      check_out_at: nowIso,
      ...metrics,
      updated_at: nowIso,
    }).eq('id', record.id).select().single())

    return { record: updated }
  }

  if (action === 'employee_start_break') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const today = getLocalDate(new Date(), tz)
    const nowIso = new Date().toISOString()

    const record = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).eq('attendance_date', today).maybeSingle())
    if (!record || !record.check_in_at) fail(400, 'Please check in before starting a break')
    if (record.check_out_at) fail(400, 'Cannot start a break after check-out')

    const existingBreaks = checked(await db.from('break_sessions').select('*').eq('attendance_record_id', record.id))
    if (existingBreaks.some(b => !b.end_at)) fail(409, 'An active break is already in progress')

    const breakTypeId = typeof body.break_type_id === 'string' && body.break_type_id ? body.break_type_id : null
    let breakType = breakTypeId
      ? checked(await db.from('break_types').select('*').eq('id', breakTypeId).eq('organization_id', orgId).maybeSingle())
      : null
    if (!breakType) {
      breakType = checked(await db.from('break_types').select('*').eq('organization_id', orgId).eq('is_active', true).limit(1).maybeSingle())
    }

    const session = checked(await db.from('break_sessions').insert({
      organization_id: orgId,
      attendance_record_id: record.id,
      user_id: targetUserId,
      break_type_id: breakType?.id ?? null,
      break_type_name: breakType?.name ?? String(body.break_type_name ?? 'Break'),
      is_paid: Boolean(breakType?.is_paid ?? false),
      allowed_minutes: Number(breakType?.max_duration_minutes ?? 30),
      start_at: nowIso,
      notes: typeof body.notes === 'string' ? body.notes : null,
    }).select().single())

    return { breakSession: session }
  }

  if (action === 'employee_end_break') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const nowIso = new Date().toISOString()

    const active = checked(await db.from('break_sessions').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).is('end_at', null).order('start_at', { ascending: false }).limit(1).maybeSingle())
    if (!active) fail(400, 'No active break found')

    const dur = diffMinutes(active.start_at, nowIso)
    const excess = Math.max(0, dur - (active.allowed_minutes || 0))
    const updated = checked(await db.from('break_sessions').update({
      end_at: nowIso,
      duration_minutes: dur,
      excess_minutes: excess,
      updated_at: nowIso,
    }).eq('id', active.id).select().single())

    // Update attendance record break totals
    const allBreaks = checked(await db.from('break_sessions').select('*').eq('attendance_record_id', active.attendance_record_id))
    let totalBreak = 0
    let paidBreak = 0
    let unpaidBreak = 0
    for (const b of allBreaks) {
      if (!b.end_at) continue
      totalBreak += b.duration_minutes || 0
      if (b.is_paid) paidBreak += b.duration_minutes || 0
      else unpaidBreak += b.duration_minutes || 0
    }
    await db.from('attendance_records').update({
      total_break_minutes: totalBreak,
      paid_break_minutes: paidBreak,
      unpaid_break_minutes: unpaidBreak,
      updated_at: nowIso,
    }).eq('id', active.attendance_record_id)

    return { breakSession: updated }
  }

  if (action === 'employee_attendance_history') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const limit = Math.min(90, Math.max(1, Number(body.limit ?? 30)))
    const records = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', targetUserId).order('attendance_date', { ascending: false }).limit(limit))
    return { records }
  }

  // ── 4. ADMIN REPORTS & OVERRIDES ──
  if (action === 'daily_attendance_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const orgToday = getLocalDate(new Date(), tz)
    const dateStr = String(body.date ?? orgToday)
    const employees = checked(await db.from('approved_users').select('user_id,name,email,department,role,status').eq('organization_id', orgId).eq('role', 'employee').eq('status', 'active').order('name'))
    const records = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('attendance_date', dateStr))
    const leaves = checked(await db.from('leave_requests').select('*').eq('organization_id', orgId).eq('status', 'approved').lte('from_date', dateStr).gte('to_date', dateStr))
    const activeBreaks = checked(await db.from('break_sessions').select('user_id').eq('organization_id', orgId).is('end_at', null))
    const assignments = checked(await db.from('employee_shift_assignments').select('user_id,shift:work_shifts(id,name,start_time,end_time)').eq('organization_id', orgId).lte('effective_from', dateStr).order('effective_from', { ascending: false }))

    const recMap = new Map(records.map(r => [r.user_id, r]))
    const leaveMap = new Map(leaves.map(l => [l.user_id, l]))
    const breakSet = new Set(activeBreaks.map(b => b.user_id))
    const shiftMap = new Map<string, { id: string; name: string; start_time: string; end_time: string }>()
    for (const a of assignments) {
      if (!shiftMap.has(a.user_id) && a.shift) shiftMap.set(a.user_id, a.shift as never)
    }

    const rows = employees.map(emp => {
      const rec = recMap.get(emp.user_id) ?? null
      const lv = leaveMap.get(emp.user_id) ?? null
      const sh = shiftMap.get(emp.user_id) ?? null
      const onBreak = breakSet.has(emp.user_id)
      const status = rec ? (rec.check_in_at && !rec.check_out_at && dateStr < orgToday ? 'missing_checkout' : rec.status) : lv ? 'leave' : 'absent'
      return {
        user_id: emp.user_id,
        name: emp.name,
        email: emp.email,
        department: emp.department || 'General',
        shift_name: rec?.shift_name_snapshot || sh?.name || 'Day Shift',
        scheduled_start_at: rec?.scheduled_start_at || null,
        scheduled_end_at: rec?.scheduled_end_at || null,
        check_in_at: rec?.check_in_at || null,
        check_out_at: rec?.check_out_at || null,
        gross_minutes: rec?.gross_minutes || 0,
        total_break_minutes: rec?.total_break_minutes || 0,
        net_minutes: rec?.net_minutes || 0,
        late_minutes: rec?.late_minutes || 0,
        early_departure_minutes: rec?.early_departure_minutes || 0,
        overtime_minutes: rec?.overtime_minutes || 0,
        is_late: rec?.is_late || false,
        is_early_departure: rec?.is_early_departure || false,
        on_break: onBreak,
        status,
        record_id: rec?.id || null,
      }
    })

    const summary = {
      total_employees: rows.length,
      present: rows.filter(r => r.status === 'present' || r.status === 'half_day').length,
      absent: rows.filter(r => r.status === 'absent').length,
      late_arrivals: rows.filter(r => r.is_late).length,
      early_departures: rows.filter(r => r.is_early_departure).length,
      on_leave: rows.filter(r => r.status === 'leave').length,
      currently_working: rows.filter(r => r.check_in_at && !r.check_out_at && !r.on_break).length,
      currently_on_break: rows.filter(r => r.on_break).length,
      missing_checkouts: rows.filter(r => r.status === 'missing_checkout').length,
    }

    return { date: dateStr, summary, rows }
  }

  if (action === 'monthly_attendance_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const year = Number(body.year ?? new Date().getFullYear())
    const month = Number(body.month ?? new Date().getMonth() + 1)
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

    const employees = checked(await db.from('approved_users').select('user_id,name,email,department').eq('organization_id', orgId).eq('role', 'employee').eq('status', 'active').order('name'))
    const records = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).gte('attendance_date', startDate).lte('attendance_date', endDate))
    const holidays = checked(await db.from('organization_holidays').select('*').eq('organization_id', orgId).gte('holiday_date', startDate).lte('holiday_date', endDate))
    const leaves = checked(await db.from('leave_requests').select('*').eq('organization_id', orgId).eq('status', 'approved').lte('from_date', endDate).gte('to_date', startDate))
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())

    return {
      year,
      month,
      daysInMonth: lastDay,
      weeklyOffs: settings?.weekly_offs ?? ['sun'],
      employees,
      records,
      holidays,
      leaves,
    }
  }

  if (action === 'override_attendance') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const userId = String(body.user_id ?? '')
    const attendanceDate = String(body.attendance_date ?? '')
    const reason = String(body.reason ?? '').trim()
    if (!userId || !attendanceDate || !reason) fail(400, 'User, date, and mandatory reason are required')
    await requireEmployees(orgId, [userId], false)

    const existing = checked(await db.from('attendance_records').select('*').eq('organization_id', orgId).eq('user_id', userId).eq('attendance_date', attendanceDate).maybeSingle())
    const checkInAt = body.check_in_at ? String(body.check_in_at) : existing?.check_in_at ?? null
    const checkOutAt = body.check_out_at ? String(body.check_out_at) : existing?.check_out_at ?? null
    if (checkInAt && checkOutAt && Date.parse(checkOutAt) < Date.parse(checkInAt)) {
      fail(400, 'Check-out time cannot be earlier than check-in time')
    }
    const status = String(body.status ?? existing?.status ?? 'present')
    const settings = checked(await db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const breaks = existing
      ? checked(await db.from('break_sessions').select('*').eq('attendance_record_id', existing.id))
      : []
    const metrics = computeMetrics({
      checkInAt,
      checkOutAt,
      scheduledStartAt: existing?.scheduled_start_at ?? null,
      scheduledEndAt: existing?.scheduled_end_at ?? null,
      scheduledDurationMinutes: existing?.scheduled_duration_minutes ?? 540,
      scheduledUnpaidBreakMinutes: existing?.scheduled_unpaid_break_minutes ?? 60,
      lateGraceMinutes: settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks,
    })

    const updated = checked(await db.from('attendance_records').upsert({
      organization_id: orgId,
      user_id: userId,
      attendance_date: attendanceDate,
      check_in_at: checkInAt,
      check_out_at: checkOutAt,
      status,
      ...metrics,
      is_manual_override: true,
      override_reason: reason,
      updated_by: actor.user_id,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,user_id,attendance_date' }).select().single())

    await db.from('attendance_audit_logs').insert({
      organization_id: orgId,
      attendance_record_id: updated.id,
      user_id: userId,
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      reason,
      previous_data: existing ?? {},
      new_data: updated,
    })

    return { record: updated }
  }

  if (action === 'daily_break_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const orgToday = getLocalDate(new Date(), tz)
    const dateStr = String(body.date ?? orgToday)
    const startIso = `${dateStr}T00:00:00+05:30`
    const endIso = `${dateStr}T23:59:59+05:30`
    const sessions = checked(await db.from('break_sessions').select('*, user:approved_users!break_sessions_user_id_fkey(name,email,department)').eq('organization_id', orgId).gte('start_at', startIso).lte('start_at', endIso).order('start_at', { ascending: false }))
    return { date: dateStr, sessions }
  }

  if (action === 'monthly_break_report') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const settings = checked(await db.from('organization_attendance_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'
    const year = Number(body.year ?? new Date().getFullYear())
    const month = Number(body.month ?? new Date().getMonth() + 1)
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    const { startIso } = localDayRangeIso(startDate, tz)
    const { endIso } = localDayRangeIso(endDate, tz)
    const sessions = checked(await db.from('break_sessions').select('*, user:approved_users!break_sessions_user_id_fkey(name,email,department)').eq('organization_id', orgId).gte('start_at', startIso).lte('start_at', endIso).order('start_at', { ascending: false }))
    return { year, month, sessions }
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
    const code = String(body.code ?? name.toLowerCase().replace(/\s+/g, '_')).trim()
    if (!name) fail(400, 'Leave type name is required')
    const lt = checked(await db.from('leave_types').upsert({
      organization_id: orgId,
      name,
      code,
      is_paid: body.is_paid !== false,
      default_annual_quota: Number(body.default_annual_quota ?? 12),
      requires_approval: body.requires_approval !== false,
      is_active: body.is_active !== false,
    }, { onConflict: 'organization_id,code' }).select().single())
    return { leaveType: lt }
  }

  if (action === 'list_leave_balances') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const year = Number(body.year ?? new Date().getFullYear())
    let q = db.from('leave_balances').select('*, leave_type:leave_types(*), user:approved_users!leave_balances_user_id_fkey(name,email,department)').eq('organization_id', orgId).eq('year', year)
    if (actor.role === 'employee') q = q.eq('user_id', actor.user_id)
    else if (typeof body.user_id === 'string' && body.user_id) q = q.eq('user_id', body.user_id)
    const balances = checked(await q)
    return { balances, year }
  }

  if (action === 'list_leave_requests') {
    const actor = await authenticate(req, ['admin', 'super_admin', 'employee'])
    const orgId = resolveOrgId(actor, body.organization_id)
    let q = db.from('leave_requests').select('*, user:approved_users!leave_requests_user_id_fkey(name,email,department)').eq('organization_id', orgId).order('created_at', { ascending: false })
    if (actor.role === 'employee') q = q.eq('user_id', actor.user_id)
    else if (typeof body.status === 'string' && body.status) q = q.eq('status', body.status)
    const requests = checked(await q)
    return { requests }
  }

  if (action === 'apply_leave') {
    const actor = await authenticate(req, ['employee', 'admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const targetUserId = actor.role === 'employee' ? actor.user_id : String(body.user_id ?? actor.user_id)
    const leaveTypeId = String(body.leave_type_id ?? '')
    const fromDate = String(body.from_date ?? '')
    const toDate = String(body.to_date ?? fromDate)
    const isHalfDay = Boolean(body.is_half_day)
    const reason = String(body.reason ?? '').trim()
    if (!leaveTypeId || !fromDate || !reason) fail(400, 'Leave type, date, and reason are required')
    if (toDate < fromDate) fail(400, 'To date cannot be before From date')
    await requireEmployees(orgId, [targetUserId], true)

    const overlapping = checked(await db.from('leave_requests').select('id').eq('organization_id', orgId).eq('user_id', targetUserId).in('status', ['pending', 'approved']).lte('from_date', toDate).gte('to_date', fromDate))
    if (overlapping.length > 0) fail(409, 'Overlapping leave request already exists for these dates')

    const lt = checked(await db.from('leave_types').select('*').eq('id', leaveTypeId).eq('organization_id', orgId).single())
    const totalDays = isHalfDay ? 0.5 : Math.max(1, Math.round((Date.parse(toDate) - Date.parse(fromDate)) / 86400000) + 1)
    const status = actor.role !== 'employee' && body.auto_approve ? 'approved' : 'pending'

    const request = checked(await db.from('leave_requests').insert({
      organization_id: orgId,
      user_id: targetUserId,
      leave_type_id: lt.id,
      leave_type_name: lt.name,
      from_date: fromDate,
      to_date: toDate,
      is_half_day: isHalfDay,
      half_day_period: isHalfDay ? String(body.half_day_period ?? 'first_half') : null,
      total_days: totalDays,
      reason,
      status,
      applied_by: actor.user_id,
      reviewed_by: status === 'approved' ? actor.user_id : null,
      reviewed_at: status === 'approved' ? new Date().toISOString() : null,
    }).select().single())

    return { request }
  }

  if (action === 'review_leave') {
    const actor = await authenticate(req, ['admin', 'super_admin'])
    const orgId = resolveOrgId(actor, body.organization_id)
    const id = String(body.id ?? '')
    const decision = String(body.status ?? '')
    if (!id || !['approved', 'rejected'].includes(decision)) fail(400, 'Valid leave request ID and decision are required')

    const updated = checked(await db.from('leave_requests').update({
      status: decision,
      reviewed_by: actor.user_id,
      reviewed_at: new Date().toISOString(),
      remarks: typeof body.remarks === 'string' ? body.remarks : null,
      updated_at: new Date().toISOString(),
    }).eq('id', id).eq('organization_id', orgId).select().single())

    return { request: updated }
  }

  return undefined
}
