import { createClient } from 'npm:@supabase/supabase-js@2'
import { normalizeBlockedUrls } from '../_shared/blockedUrls.ts'
import { createDefaultEmailTransport, type EmailTransportFn } from '../_shared/emailService.ts'
import { deleteDriveFile, ensureDriveFolderPath, fetchDriveDataUrl, isGoogleDriveConfigured, uploadDriveJpeg } from '../_shared/googleDrive.ts'
import { evaluateDesktopSyncAlerts, evaluateOvertimeBreakAlerts, handleAlertAction, sanitizeVisitedUrl } from './alerts.ts'
import { buildShiftWindow, getLocalDate, handleAttendanceAction, isValidTimeZone, resolveEmployeeShift, shiftDateStr, syncDesktopAttendance } from './attendance.ts'
import { handleAdminChat, handleDesktopChat } from './chat.ts'
import { cleanupOrgCalls, cleanupUserCalls } from './chatCalls.ts'
import {
  getAuthorizedUserIdsForManager,
  handleTeamAction,
  isValidUuid,
  loadTeamHierarchy,
  resolveEffectiveTeamTrackingSettings,
  resolveTeamDefaultShiftId,
} from './teams.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AdminApiDbClient = any

export interface AdminApiDeps {
  db: AdminApiDbClient
  env?: (key: string) => string | undefined
  drive?: {
    isConfigured?: () => boolean
    ensureFolderPath?: typeof ensureDriveFolderPath
    uploadJpeg?: typeof uploadDriveJpeg
    fetchDataUrl?: typeof fetchDriveDataUrl
    deleteFile?: typeof deleteDriveFile
  }
  emailTransport?: EmailTransportFn | null
  syncEmailDelivery?: boolean
  pbkdf2Iterations?: number
  /** Overrides fetch when verifying uploaded chat files (tests). */
  fetchImpl?: typeof fetch
}

const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const digest = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
const random = (size: number) => hex(crypto.getRandomValues(new Uint8Array(size)))

type AuthUser = { user_id: string; email: string; role: string; status: string; organization_id: string | null }

function fail(status: number, message: string): never {
  throw new Response(JSON.stringify({ error: message }), { status, headers: { 'Content-Type': 'application/json' } })
}

function checked<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error('Database operation failed')
  return result.data
}

function equal(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function resolveOrgId(actor: AuthUser, requestedOrgId: unknown): string {
  if (actor.role === 'super_admin') {
    if (typeof requestedOrgId === 'string' && requestedOrgId.trim()) return requestedOrgId.trim()
    return actor.organization_id || 'org_001'
  }
  if (!actor.organization_id) fail(403, 'No organization assigned')
  if (typeof requestedOrgId === 'string' && requestedOrgId.trim() && requestedOrgId.trim() !== actor.organization_id) {
    fail(403, 'Access denied')
  }
  return actor.organization_id
}

function sanitizeHttpsUrl(value: unknown, label: string, max = 500): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') fail(400, 'Invalid ' + label)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) fail(400, 'Invalid ' + label)
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') fail(400, label + ' must use https://')
    return parsed.toString()
  } catch (err) {
    if (err instanceof Response) throw err
    fail(400, 'Invalid ' + label)
  }
}

const userFields = 'user_id,name,email,employee_code,department,role,status,is_hr,organization_id,last_login_at,created_at,updated_at'

function stringField(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, 'Invalid ' + label)
  return value.trim()
}

function passwordField(value: unknown) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) fail(400, 'Password must contain 12–128 characters')
  return value
}

function dateField(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    fail(400, 'Invalid date')
  }
  return value
}

function timestampField(value: unknown, label: string) {
  const timestamp = Date.parse(stringField(value, label, 40))
  if (!Number.isFinite(timestamp)) fail(400, 'Invalid ' + label)
  return new Date(timestamp).toISOString()
}

function assertTimestampNearLocalDate(iso: string, localDate: string, label: string) {
  const tsMs = Date.parse(iso)
  const minMs = Date.parse(`${shiftDateStr(localDate, -1)}T00:00:00.000Z`)
  const maxMs = Date.parse(`${shiftDateStr(localDate, 2)}T23:59:59.999Z`)
  if (!Number.isFinite(tsMs) || tsMs < minMs || tsMs > maxMs) {
    fail(400, `${label} is outside valid bounds for ${localDate}`)
  }
}

function assertLocalDateNotFuture(localDate: string, timeZone: string) {
  const maxAllowedDate = shiftDateStr(getLocalDate(new Date(), timeZone), 1)
  if (localDate > maxAllowedDate) {
    fail(400, 'Activity date cannot be in the future')
  }
}

function sanitizeStorageConfig(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const cfg = { ...(raw as Record<string, unknown>) }
  if (cfg.root_folder_id !== undefined && cfg.root_folder_id !== null && String(cfg.root_folder_id).trim() !== '') {
    const folderId = String(cfg.root_folder_id).trim()
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(folderId)) {
      fail(400, 'Invalid Google Drive root folder ID')
    }
    cfg.root_folder_id = folderId
  }
  return cfg
}

function resolveClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const hops = xff.split(',').map((s) => s.trim()).filter(Boolean)
    if (hops.length > 0) return hops[hops.length - 1]
  }
  return ''
}

function mapSegmentAudit(segment: { id: string; type: string; start_at: string; reason: string | null }, pauseReason: string | null) {
  if (segment.reason === 'day_rollover') return null
  if (segment.type === 'idle') return { action: 'idle_started', details: 'No mouse/keyboard activity' }
  if (segment.type === 'paused_manual') return { action: 'manual_pause', details: pauseReason || segment.reason || 'Manual pause' }
  if (segment.type === 'paused_system') return { action: 'system_pause', details: segment.reason || 'Screen lock or sleep' }
  if (segment.reason === 'activity_resumed') return { action: 'activity_resumed', details: 'Mouse/keyboard activity resumed' }
  if (segment.reason === 'user_resumed') return { action: 'check_in', details: 'Resumed work' }
  return { action: 'check_in', details: 'Checked in' }
}

export function createAdminApiHandler(deps: AdminApiDeps) {
  const { db } = deps
  const getEnv = deps.env ?? ((k: string) => (typeof Deno !== 'undefined' ? Deno.env.get(k) : undefined))
  const iterations = deps.pbkdf2Iterations ?? 600000
  const emailTransport: EmailTransportFn | null =
    deps.emailTransport !== undefined ? deps.emailTransport : createDefaultEmailTransport(getEnv)
  const scheduleBackground = deps.syncEmailDelivery
    ? undefined
    : (promise: Promise<unknown>) => {
      const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
      if (rt?.waitUntil) {
        rt.waitUntil(promise)
      }
      // Without EdgeRuntime (e.g. local tests when syncEmailDelivery is omitted), keep promise handled
      void promise.catch(() => undefined)
    }
  const driveApi = {
    isConfigured: deps.drive?.isConfigured ?? isGoogleDriveConfigured,
    ensureFolderPath: deps.drive?.ensureFolderPath ?? ensureDriveFolderPath,
    uploadJpeg: deps.drive?.uploadJpeg ?? uploadDriveJpeg,
    fetchDataUrl: deps.drive?.fetchDataUrl ?? fetchDriveDataUrl,
    deleteFile: deps.drive?.deleteFile ?? deleteDriveFile,
  }

  async function passwordHash(password: string, salt: string) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations }, key, 256,
    )
    return hex(new Uint8Array(bits))
  }

  async function authenticate(req: Request, allowedRoles: string[] = ['admin', 'super_admin']) {
    const token = req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (!token) fail(401, 'Please sign in')
    const sessionKey = await digest(token)
    const session = checked(await db.from('user_sessions')
      .select('client_type,device_id,expires_at,revoked_at,user:approved_users!user_sessions_user_id_fkey(user_id,email,role,status,organization_id,org:organizations(status))')
      .eq('token_hash', sessionKey).maybeSingle().overrideTypes<{
        client_type: string
        device_id: string | null
        expires_at: string | null
        revoked_at: string | null
        user: (AuthUser & { org: { status: string } | null }) | null
      }, { merge: false }>())
    if (!session || session.revoked_at) fail(401, 'Session expired')
    // Web sessions MUST always have a finite, non-expired expiry timestamp
    if (session.client_type === 'web' && (session.expires_at === null || !(Date.parse(session.expires_at) > Date.now()))) {
      fail(401, 'Session expired')
    }
    if (session.expires_at !== null && !(Date.parse(session.expires_at) > Date.now())) {
      fail(401, 'Session expired')
    }
    const user = session.user
    if (!user || user.status !== 'active' || !allowedRoles.includes(user.role)) fail(403, 'Access denied')
    const expectedClient = user.role === 'employee' ? 'desktop' : 'web'
    if (session.client_type !== expectedClient) fail(403, 'Access denied')
    if (user.role !== 'super_admin') {
      if (!user.organization_id) fail(403, 'No organization assigned')
      const org = user.org
      if (!org || org.status !== 'active') fail(403, 'Organization is inactive')
    }
    const { user_id, email, role, status, organization_id } = user
    return { user_id, email, role, status, organization_id, sessionKey, deviceId: session.device_id }
  }

  /** Scheduled hours only. Deliberately ignores check-in state, so chat never depends on attendance. */
  async function isWithinWorkingHours(orgId: string, userId: string, now = new Date()): Promise<boolean> {
    const settings = checked(await db.from('workspace_settings')
      .select('timezone,working_hours_start,working_hours_end,working_days').eq('organization_id', orgId).maybeSingle())
    if (!settings) return true
    const timeZone = String(settings.timezone)
    const today = getLocalDate(now, timeZone)
    const teamCtx = await loadTeamHierarchy(db, checked, orgId)
    // Yesterday covers overnight shifts that end this morning
    for (const date of [today, shiftDateStr(today, -1)]) {
      const shift = await resolveEmployeeShift({ db, checked }, orgId, userId, date, teamCtx)
      const start = String(shift?.start_time ?? settings.working_hours_start)
      const end = String(shift?.end_time ?? settings.working_hours_end)
      const days = ((shift?.working_days ?? settings.working_days) as string[] | null) ?? []
      const weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${date}T00:00:00Z`).getUTCDay()]
      if (!days.includes(weekday)) continue
      const window = buildShiftWindow(date, start, end, timeZone)
      if (now.getTime() >= Date.parse(window.scheduledStartAt) && now.getTime() <= Date.parse(window.scheduledEndAt)) return true
    }
    return false
  }

  async function adminAudit(entry: {
    actor_user_id: string; actor_email: string; actor_role: string;
    organization_id?: string | null; action: string; target_id?: string | null;
    details?: string | null; metadata?: Record<string, unknown>;
  }) {
    await db.from('admin_audit_logs').insert({
      actor_user_id: entry.actor_user_id,
      actor_email: entry.actor_email,
      actor_role: entry.actor_role,
      organization_id: entry.organization_id ?? null,
      action: entry.action,
      target_id: entry.target_id ?? null,
      details: entry.details ?? null,
      metadata: entry.metadata ?? {},
    })
  }

  async function employeeAudit(entry: {
    id?: string; timestamp?: string; user_id: string; organization_id: string;
    device_id?: string | null; device_name?: string | null;
    action: string; details?: string | null;
  }) {
    checked(await db.from('employee_audit_logs').upsert({
      id: entry.id ?? crypto.randomUUID(),
      timestamp: entry.timestamp ?? new Date().toISOString(),
      user_id: entry.user_id,
      organization_id: entry.organization_id,
      device_id: entry.device_id ?? null,
      device_name: entry.device_name ?? null,
      action: entry.action,
      details: entry.details ?? null,
    }, { onConflict: 'id', ignoreDuplicates: true }))
  }

  type LiveScreenActor = Awaited<ReturnType<typeof authenticate>>

  function parseIceServersEnv(key: string): Array<Record<string, unknown>> | null {
    const configured = getEnv(key)
    if (!configured) return null
    try {
      const parsed = JSON.parse(configured)
      if (Array.isArray(parsed) && parsed.length > 0) return parsed
    } catch {
      // Ignore malformed env config and fall back safely
    }
    return null
  }

  function liveScreenIceServers() {
    return parseIceServersEnv('LIVE_SCREEN_ICE_SERVERS') ?? [{ urls: 'stun:stun.cloudflare.com:3478' }]
  }

  function chatCallIceServers() {
    return parseIceServersEnv('CHAT_CALL_ICE_SERVERS') ?? liveScreenIceServers()
  }

  function liveScreenId(value: unknown) {
    if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
      fail(400, 'Invalid live screen request')
    }
    return value
  }

  function liveScreenSdp(value: unknown) {
    if (typeof value !== 'string' || !value.startsWith('v=0\r\n') || value.length > 12000) {
      fail(400, 'Invalid screen connection description')
    }
    return value
  }

  async function adminLiveScreen(admin: LiveScreenActor, orgId: string, body: Record<string, unknown>) {
    const now = new Date().toISOString()
    const viewerUntil = new Date(Date.now() + 20000).toISOString()
    if (body.operation === 'request') {
      const employeeId = stringField(body.employeeId, 'employee ID', 64)
      const deviceId = stringField(body.deviceId, 'device ID', 64)
      const offer = liveScreenSdp(body.offer)
      const [employee, device] = await Promise.all([
        db.from('approved_users').select('user_id').eq('organization_id', orgId)
          .eq('user_id', employeeId).eq('role', 'employee').eq('status', 'active').maybeSingle(),
        db.from('device_status').select('device_id').eq('organization_id', orgId)
          .eq('user_id', employeeId).eq('device_id', deviceId).maybeSingle(),
      ])
      if (!checked(employee) || !checked(device)) fail(404, 'Employee device unavailable')
      const expired = await db.from('live_screen_sessions').delete().eq('organization_id', orgId)
        .eq('employee_id', employeeId).eq('device_id', deviceId)
        .or(`expires_at.lte.${now},viewer_until.lte.${now}`)
      checked(expired)
      const result = await db.from('live_screen_sessions').insert({
        organization_id: orgId, employee_id: employeeId, device_id: deviceId,
        admin_session: admin.sessionKey, requester_email: admin.email, offer, viewer_until: viewerUntil,
      }).select('id').single()
      if (result.error?.code === '23505') fail(409, 'This device already has a live screen request')
      const row = checked(result)
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'live_screen_requested', target_id: employeeId,
        metadata: { device_id: deviceId, request_id: row!.id },
      })
      return { id: row!.id }
    }
    if (body.operation === 'ice') return { iceServers: liveScreenIceServers() }
    const id = liveScreenId(body.id)
    const owned = () => db.from('live_screen_sessions').update(body.operation === 'end'
      ? { status: 'ended', offer: null, answer: null }
      : { viewer_until: viewerUntil })
      .eq('organization_id', orgId).eq('admin_session', admin.sessionKey).eq('id', id)
    if (body.operation === 'end') {
      checked(await owned().in('status', ['pending', 'approved']))
      return { status: 'ended' }
    }
    if (body.operation !== 'poll') fail(400, 'Unknown live screen operation')
    const active = checked(await owned().in('status', ['pending', 'approved'])
      .gt('expires_at', now).gt('viewer_until', now).select('status,answer').maybeSingle())
    if (active) return active
    const declined = checked(await db.from('live_screen_sessions').select('id').eq('organization_id', orgId)
      .eq('admin_session', admin.sessionKey).eq('id', id).eq('status', 'declined').maybeSingle())
    return { status: declined ? 'declined' : 'ended' }
  }

  async function desktopLiveScreen(user: LiveScreenActor, orgId: string, body: Record<string, unknown>) {
    const now = new Date().toISOString()
    const deviceId = stringField(body.deviceId, 'device ID', 64)
    if (!user.deviceId) {
      const binding = checked(await db.from('user_sessions').update({ device_id: deviceId })
        .eq('token_hash', user.sessionKey).is('device_id', null).select('device_id').maybeSingle())
      if (!binding) return { request: null }
    } else if (user.deviceId !== deviceId) {
      fail(409, 'Live screen session belongs to a different device')
    }
    const scope = { organization_id: orgId, employee_id: user.user_id, device_id: deviceId }
    if (body.operation === 'poll') {
      const row = checked(await db.from('live_screen_sessions').select('id,status,requester_email,offer,admin:user_sessions!live_screen_sessions_admin_session_fkey(user_id,revoked_at)')
        .match(scope).gt('expires_at', now).gt('viewer_until', now)
        .or(`status.eq.pending,and(status.eq.approved,employee_session.eq.${user.sessionKey})`).maybeSingle()
        .overrideTypes<{ id: string; status: string; requester_email: string; offer: string | null; admin: { user_id: string; revoked_at: string | null } | null }, { merge: false }>())
      if (!row?.admin || row.admin.revoked_at) return { request: null }
      const request = { id: row.id, status: row.status, requester_email: row.requester_email, requester_id: row.admin.user_id, offer: row.offer }
      return { request, ...(row.status === 'pending' ? { iceServers: liveScreenIceServers() } : {}) }
    }
    const id = liveScreenId(body.id)
    if (body.operation === 'end') {
      checked(await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
        .match(scope).eq('id', id).eq('employee_session', user.sessionKey).eq('status', 'approved'))
      return { status: 'ended' }
    }
    const approvalDetails: Record<string, string> = {
      approve: 'Approved this live screen request',
      approve_shift: 'Approved live screen requests for this shift',
      approve_with_shift: 'Used existing shift approval for live screen viewing',
      approve_lifetime: 'Granted lifetime approval for live screen viewing',
      approve_with_lifetime: 'Used existing lifetime approval for live screen viewing',
      decline: 'Declined this live screen request',
    }
    if (typeof body.operation !== 'string' || !Object.hasOwn(approvalDetails, body.operation)) fail(400, 'Unknown live screen operation')
    const status = body.operation === 'decline' ? 'declined' : 'approved'
    const row = checked(await db.from('live_screen_sessions').update({
      status, offer: null, answer: status === 'approved' ? liveScreenSdp(body.answer) : null,
      employee_session: user.sessionKey,
      expires_at: new Date(Date.now() + (status === 'approved' ? 15 * 60000 : 20000)).toISOString(),
    }).match(scope).eq('id', id).eq('status', 'pending').gt('expires_at', now).gt('viewer_until', now)
      .select('id').maybeSingle())
    if (!row) fail(409, 'The live screen request has ended')
    await employeeAudit({
      user_id: user.user_id, organization_id: orgId, device_id: deviceId,
      action: status === 'approved' ? 'live_screen_approved' : 'live_screen_declined',
      details: approvalDetails[body.operation],
    })
    return { status }
  }

  async function provisionOrganization(params: {
    name: string
    slug: string
    adminName: string
    adminEmail: string
    adminPassword: string
    timezone?: string
    screenshotIntervalSeconds?: number
    status?: 'active' | 'inactive'
    storageProvider?: 'supabase' | 'google_drive'
    logoUrl?: string | null
    storageConfig?: Record<string, unknown>
  }) {
    const tz = params.timezone && isValidTimeZone(params.timezone) ? params.timezone : 'Asia/Kolkata'
    const orgId = 'org_' + random(6)
    const orgInsert = await db.from('organizations').insert({
      id: orgId,
      name: params.name,
      slug: params.slug,
      logo_url: params.logoUrl ?? null,
      status: params.status ?? 'active',
      storage_provider: params.storageProvider ?? 'supabase',
      storage_config: params.storageConfig ?? {},
    })
    if (orgInsert.error?.code === '23505') fail(409, 'Organization code already exists')
    checked(orgInsert)

    checked(await db.from('workspace_settings').insert({
      organization_id: orgId,
      timezone: tz,
      screenshot_interval_seconds: params.screenshotIntervalSeconds ?? 300,
    }))

    // Seed organization defaults: chat, attendance policy, default shifts (Day + Afternoon), break types, leave types
    await Promise.all([
      db.from('chat_org_settings').upsert({ organization_id: orgId }),
      db.from('organization_attendance_settings').upsert({ organization_id: orgId, timezone: tz }, { onConflict: 'organization_id' }),
      db.from('work_shifts').insert([
        {
          organization_id: orgId,
          name: 'Day Shift',
          start_time: '10:30:00',
          end_time: '19:30:00',
          scheduled_duration_minutes: 540,
          break_duration_minutes: 60,
          paid_break_minutes: 0,
          unpaid_break_minutes: 60,
          late_grace_minutes: 15,
          early_departure_grace_minutes: 15,
          working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
          is_default: true,
          is_active: true,
        },
        {
          organization_id: orgId,
          name: 'Afternoon Shift',
          start_time: '12:00:00',
          end_time: '21:00:00',
          scheduled_duration_minutes: 540,
          break_duration_minutes: 60,
          paid_break_minutes: 0,
          unpaid_break_minutes: 60,
          late_grace_minutes: 15,
          early_departure_grace_minutes: 15,
          working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
          is_default: false,
          is_active: true,
        },
      ]),
      db.from('break_types').upsert([
        { organization_id: orgId, name: 'Lunch Break', code: 'lunch', is_paid: false, max_duration_minutes: 45, is_active: true },
        { organization_id: orgId, name: 'Tea Break', code: 'tea', is_paid: true, max_duration_minutes: 15, is_active: true },
        { organization_id: orgId, name: 'Personal Break', code: 'personal', is_paid: false, max_duration_minutes: 15, is_active: true },
        { organization_id: orgId, name: 'Meeting', code: 'meeting', is_paid: true, max_duration_minutes: 60, is_active: true },
        { organization_id: orgId, name: 'Other Break', code: 'other', is_paid: false, max_duration_minutes: 15, is_active: true },
      ], { onConflict: 'organization_id,code' }),
      db.from('leave_types').upsert([
        { organization_id: orgId, name: 'Casual Leave', code: 'casual', is_paid: true, default_annual_quota: 12.0, requires_approval: true, is_active: true },
        { organization_id: orgId, name: 'Sick Leave', code: 'sick', is_paid: true, default_annual_quota: 10.0, requires_approval: true, is_active: true },
        { organization_id: orgId, name: 'Paid Leave', code: 'paid', is_paid: true, default_annual_quota: 15.0, requires_approval: true, is_active: true },
        { organization_id: orgId, name: 'Unpaid Leave', code: 'unpaid', is_paid: false, default_annual_quota: 30.0, requires_approval: true, is_active: true },
        { organization_id: orgId, name: 'Emergency Leave', code: 'emergency', is_paid: true, default_annual_quota: 5.0, requires_approval: true, is_active: true },
        { organization_id: orgId, name: 'Other Leave', code: 'other', is_paid: false, default_annual_quota: 5.0, requires_approval: true, is_active: true },
      ], { onConflict: 'organization_id,code' }),
    ])

    const salt = random(16)
    const adminUserId = random(16)
    const userInsert = await db.from('approved_users').insert({
      user_id: adminUserId,
      name: params.adminName,
      email: params.adminEmail,
      role: 'admin',
      status: 'active',
      organization_id: orgId,
      password_salt: salt,
      password_hash: await passwordHash(params.adminPassword, salt),
    })
    if (userInsert.error?.code === '23505') {
      await db.from('organizations').delete().eq('id', orgId)
      fail(409, 'Administrator email already exists')
    }
    checked(userInsert)

    return { orgId, adminUserId }
  }

  async function handle(req: Request) {
    if (req.method !== 'POST') fail(405, 'Use POST')
    if (Number(req.headers.get('content-length') || 0) > 14 * 1024 * 1024) fail(413, 'Request too large')
    let raw: string
    let body: Record<string, unknown>
    try {
      raw = await req.text()
      if (raw.length > 14 * 1024 * 1024) fail(413, 'Request too large')
      body = JSON.parse(raw)
      if (!body || Array.isArray(body) || typeof body !== 'object') fail(400, 'Invalid request')
    } catch (err) {
      if (err instanceof Response) throw err
      fail(400, 'Invalid request')
    }
    const action = body.action
    const largeAdminActions = new Set([
      'desktop_upload',
      'desktop_sync',
      'save_alert_rule',
      'add_team_members',
      'move_team_members',
      'bulk_update_users_team',
    ])
    if (raw.length > 131072 && action !== 'desktop_upload' && largeAdminActions.has(String(action))) {
      fail(413, 'Request too large')
    }
    if (action === 'desktop_chat') {
      const chatOp = typeof body.operation === 'string' ? body.operation.trim() : ''
      if (chatOp !== 'upload_attachment') {
        const chatLimit = chatOp === 'call_signal_send' ? 98304 : 32768
        if (raw.length > chatLimit) fail(413, 'Request too large')
      }
    } else if (raw.length > 16384 && !largeAdminActions.has(String(action))) {
      fail(413, 'Request too large')
    }

    if (action === 'login' || action === 'desktop_login') {
      const email = stringField(body.email, 'email', 254).toLowerCase()
      const password = typeof body.password === 'string' ? body.password : ''
      if (!password || password.length > 128) fail(401, 'Invalid email or password')

      const clientIp = resolveClientIp(req)
      if (clientIp) {
        const ipAllowed = checked(await db.rpc('consume_rate_limit', {
          p_key: await digest('login-ip:' + clientIp),
          p_max_attempts: 30,
          p_window_minutes: 15,
        }))
        if (!ipAllowed) {
          fail(429, 'Too many attempts. Try again in 15 minutes.')
        }
      }
      const allowed = checked(await db.rpc('consume_admin_login_attempt', { p_key: await digest(email) }))
      if (!allowed) fail(429, 'Too many attempts. Try again in 15 minutes.')

      const user = checked(await db.from('approved_users').select('*').eq('email', email).maybeSingle())
      const hash = await passwordHash(password, user?.password_salt ?? '00000000000000000000000000000000')
      if (!user || !equal(hash, user.password_hash) || user.status !== 'active' ||
        (action === 'login' && user.role !== 'admin' && user.role !== 'super_admin' && user.role !== 'manager'))
        fail(401, 'Invalid email or password')
      if (action === 'desktop_login' && user.role !== 'employee') fail(403, 'Use the admin website for admin access')
      let orgName: string | null = null
      if (user.role !== 'super_admin') {
        if (!user.organization_id) fail(403, 'No organization assigned to this account')
        const org = checked(await db.from('organizations').select('id,name,status').eq('id', user.organization_id).maybeSingle())
        if (!org || org.status !== 'active') fail(403, 'Your organization is currently inactive. Contact your administrator.')
        orgName = org.name
      }
      const token = random(32)
      checked(await db.from('admin_login_limits').delete().eq('key_hash', await digest(email)))
      // Bounded revocable remember-me for web sessions (7 days max); standard web session is 12h; desktop sessions are explicitly revocable persistent tokens
      const webTtlMs = body.rememberMe === true ? 7 * 24 * 3600000 : 12 * 3600000
      const expires = action === 'desktop_login' ? null : new Date(Date.now() + webTtlMs).toISOString()
      checked(await db.from('user_sessions').insert({
        user_id: user.user_id, organization_id: user.organization_id,
        token_hash: await digest(token), client_type: action === 'login' ? 'web' : 'desktop', expires_at: expires,
        device_id: action === 'desktop_login' && typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : null,
      }))
      checked(await db.from('approved_users').update({ last_login_at: new Date().toISOString() }).eq('user_id', user.user_id))
      if (action !== 'login' && user.role === 'employee' && user.organization_id) {
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : null
        const devName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 100) : null
        await employeeAudit({
          user_id: user.user_id, organization_id: user.organization_id, device_id: devId, device_name: devName,
          action: 'sign_in', details: 'Signed in on desktop app',
        })
      }
      return {
        token, expires,
        user: {
          user_id: user.user_id, name: user.name, email: user.email,
          role: user.role, organization_id: user.organization_id, organization_name: orgName,
        },
      }
    }

    if (action === 'signup_organization') {
      const name = stringField(body.name, 'organization name', 120)
      const slug = stringField(body.slug, 'organization code', 64).toLowerCase()
      if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) {
        fail(400, 'Organization code must be 2–63 lowercase letters, numbers, hyphens, or underscores')
      }
      const adminName = stringField(body.adminName, 'your name', 100)
      const adminEmail = stringField(body.adminEmail, 'email', 254).toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) fail(400, 'Invalid email address')
      const adminPass = passwordField(body.adminPassword)
      const timezone = typeof body.timezone === 'string' && body.timezone.trim()
        ? body.timezone.trim().slice(0, 100) : 'Asia/Kolkata'
      if (!isValidTimeZone(timezone)) fail(400, 'Invalid timezone')

      const clientIp = resolveClientIp(req)
      if (clientIp) {
        const ipAllowed = checked(await db.rpc('consume_admin_login_attempt', { p_key: await digest('signup-ip:' + clientIp) }))
        if (!ipAllowed) fail(429, 'Too many signup attempts. Try again in 15 minutes.')
      }
      const emailAllowed = checked(await db.rpc('consume_admin_login_attempt', { p_key: await digest('signup-email:' + adminEmail) }))
      if (!emailAllowed) fail(429, 'Too many signup attempts. Try again in 15 minutes.')

      const { orgId, adminUserId } = await provisionOrganization({
        name, slug, adminName, adminEmail, adminPassword: adminPass, timezone,
      })

      await adminAudit({
        actor_user_id: adminUserId, actor_email: adminEmail, actor_role: 'admin',
        organization_id: orgId, action: 'org_created', target_id: orgId,
        details: `Self-service signup for organization "${name}" (${slug}) by ${adminEmail}`,
      })

      const token = random(32)
      const expires = new Date(Date.now() + 12 * 3600000).toISOString()
      checked(await db.from('user_sessions').insert({
        user_id: adminUserId, organization_id: orgId,
        token_hash: await digest(token), client_type: 'web', expires_at: expires,
      }))

      return {
        token, expires,
        user: {
          user_id: adminUserId, name: adminName, email: adminEmail,
          role: 'admin', organization_id: orgId, organization_name: name,
        },
      }
    }

    if (typeof action === 'string' && action.startsWith('desktop_')) {
      const user = await authenticate(req, ['employee'])
      const orgId = user.organization_id!
      if (action === 'desktop_chat') {
        return handleDesktopChat({
          db, fail, checked, getIceServers: chatCallIceServers, fetchImpl: deps.fetchImpl,
          isWithinWorkingHours: () => isWithinWorkingHours(orgId, user.user_id),
        }, user, orgId, body)
      }
      if (action === 'desktop_live_screen') return desktopLiveScreen(user, orgId, body)
      if (action === 'desktop_logout') {
        const token = req.headers.get('authorization')!.slice(7)
        const tokenHash = await digest(token)
        checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', tokenHash))
        await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
          .eq('organization_id', orgId).eq('employee_session', tokenHash).in('status', ['pending', 'approved'])
        await cleanupUserCalls({ db, checked }, orgId, user.email)
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : null
        const devName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 100) : null
        await employeeAudit({
          user_id: user.user_id, organization_id: orgId, device_id: devId, device_name: devName,
          action: 'sign_out', details: 'Signed out from desktop app',
        })
        return { ok: true }
      }
      if (action === 'desktop_settings') {
        const [settingsRes, teamCtx, breakTypesRes] = await Promise.all([
          db.from('workspace_settings').select('*').eq('organization_id', orgId).single(),
          loadTeamHierarchy(db, checked, orgId),
          db.from('break_types').select('id,name,is_paid,max_duration_minutes')
            .eq('organization_id', orgId).eq('is_active', true).order('name'),
        ])
        const settings = checked(settingsRes)
        settings.break_types = ((checked(breakTypesRes) ?? []) as Array<{
          id: string; name: string; is_paid: boolean; max_duration_minutes: number
        }>).map(({ id, name, is_paid, max_duration_minutes }) => ({ id, name, is_paid, max_duration_minutes }))
        const today = getLocalDate(new Date(), settings.timezone)
        const shift = await resolveEmployeeShift({ db, checked }, orgId, user.user_id, today, teamCtx)
        if (shift) {
          settings.working_hours_start = shift.start_time.slice(0, 5)
          settings.working_hours_end = shift.end_time.slice(0, 5)
          settings.working_days = shift.working_days
        }
        const teamId = teamCtx.memberTeamByUserId.get(user.user_id) ?? null
        const team = teamId ? teamCtx.teamById.get(teamId) ?? null : null
        const teamTrackingSettings = resolveEffectiveTeamTrackingSettings(teamCtx, teamId, settings)
        settings.screenshot_interval_seconds = teamTrackingSettings.screenshot_interval_seconds
        settings.team_id = team?.id ?? null
        settings.team_name = team?.name ?? null
        settings.team_tracking_settings = teamTrackingSettings
        return {
          settings,
          team: team ? { id: team.id, name: team.name, code: team.code } : null,
          teamTrackingSettings,
        }
      }
      const deviceId = stringField(body.deviceId, 'device ID', 64)
      if (!/^[A-Za-z0-9_-]+$/.test(deviceId)) fail(400, 'Invalid device ID')
      const deviceName = stringField(body.deviceName, 'device name', 100)
      const os = stringField(body.os, 'OS', 100)
      if (action === 'desktop_upload') {
        const id = stringField(body.id, 'screenshot ID', 36)
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) fail(400, 'Invalid screenshot ID')
        const date = dateField(body.localDate)
        assertLocalDateNotFuture(date, 'UTC')
        const captured = timestampField(body.capturedAt, 'capture time')
        assertTimestampNearLocalDate(captured, date, 'capture time')
        if (Date.parse(captured) > Date.now() + 24 * 3600_000) fail(400, 'Capture time cannot be in the future')
        const image = typeof body.image === 'string' ? body.image : ''
        if (!image || image.length > 13 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) fail(400, 'Invalid image')
        const bytes = Uint8Array.from(atob(image), c => c.charCodeAt(0))
        if (bytes.length > 10 * 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail(400, 'Invalid JPEG')
        const numberField = (value: unknown, max: number) => {
          if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > max) fail(400, 'Invalid image dimensions')
          return Number(value)
        }
        const width = numberField(body.width, 10000), height = numberField(body.height, 10000), monitor = numberField(body.monitor, 32)
        const ownedHash = await digest(orgId + ':' + user.user_id + ':' + id)
        const ownedId = ownedHash.slice(0, 8) + '-' + ownedHash.slice(8, 12) + '-4' + ownedHash.slice(13, 16) +
          '-8' + ownedHash.slice(17, 20) + '-' + ownedHash.slice(20, 32)
        const orgStorage = checked(await db.from('organizations').select('storage_provider,storage_config').eq('id', orgId).single())
        if (!orgStorage) throw new Error('Database operation failed')
        let storageBucket = 'screenshots'
        let storagePath = `organizations/${encodeURIComponent(orgId)}/employees/${encodeURIComponent(user.user_id)}/${date}/${ownedId}.jpg`
        if (orgStorage.storage_provider === 'google_drive') {
          const rootFolderId = typeof (orgStorage.storage_config as Record<string, unknown>)?.root_folder_id === 'string'
            ? String((orgStorage.storage_config as Record<string, unknown>).root_folder_id).trim() : ''
          if (!rootFolderId || !driveApi.isConfigured()) throw new Error('Google Drive storage is not configured for this organization')
          const folderId = await driveApi.ensureFolderPath(rootFolderId, ['organizations', orgId, 'employees', user.user_id, date])
          storagePath = await driveApi.uploadJpeg(folderId, ownedId + '.jpg', bytes)
          storageBucket = 'google_drive'
        } else {
          const upload = await db.storage.from('screenshots').upload(storagePath, bytes, { contentType: 'image/jpeg', upsert: true })
          if (upload.error) throw new Error('Storage upload failed')
        }
        checked(await db.from('screenshots').upsert({
          id: ownedId, user_id: user.user_id, organization_id: orgId, device_id: deviceId, device_name: deviceName, local_date: date,
          storage_bucket: storageBucket, storage_path: storagePath, file_name: ownedId + '.jpg', captured_at: captured, monitor, width, height,
          size_bytes: bytes.length, status: 'uploaded',
        }))
        return { ok: true }
      }
      if (action === 'desktop_sync') {
        const date = dateField(body.localDate)
        const status = body.status
        if (!['idle','monitoring','paused_manual','paused_system'].includes(String(status))) fail(400, 'Invalid activity')
        const count = (value: unknown, max = 2147483647) => {
          if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > max) fail(400, 'Invalid count')
          return Number(value)
        }
        const tz = stringField(body.timezone, 'timezone', 100)
        if (!isValidTimeZone(tz)) fail(400, 'Invalid timezone')
        assertLocalDateNotFuture(date, tz)
        const lastInputAt =
          typeof body.lastInputAt === 'string' && Number.isFinite(Date.parse(body.lastInputAt))
            ? new Date(Date.parse(body.lastInputAt)).toISOString()
            : null
        const activity = { user_id: user.user_id, organization_id: orgId, device_id: deviceId, device_name: deviceName, os,
          local_date: date, timezone: tz,
          monitored_seconds: count(body.monitoredSeconds, 90000),
          idle_seconds: body.idleSeconds === undefined ? 0 : count(body.idleSeconds, 90000),
          active_input_seconds: body.activeInputSeconds === undefined ? 0 : count(body.activeInputSeconds, 90000),
          manual_pause_seconds: count(body.manualPauseSeconds, 90000),
          system_pause_seconds: count(body.systemPauseSeconds, 90000), screenshots_count: count(body.screenshotsCount, 100000),
          updated_at: new Date().toISOString() }
        const historical = body.historical === true
        const auditRows: Array<{
          id: string; timestamp: string; user_id: string; organization_id: string;
          device_id: string; device_name: string; action: string; details: string;
        }> = []
        const transitionMinutes = new Set<string>()
        let explicitCheckout = false
        let explicitCheckoutAt: string | null = null
        const pauseReasons = new Map<string, string>()
        const breakTypeIds = new Map<string, string>()
        const segments = []
        if (Array.isArray(body.segments)) {
          if (body.segments.length > 100) fail(400, 'Too many segments')
          for (const segment of body.segments) {
            if (!segment || typeof segment !== 'object' || !['monitoring','paused_manual','paused_system','idle'].includes(segment.type) ||
              !Number.isFinite(Date.parse(segment.start_at)) || (segment.end_at && !Number.isFinite(Date.parse(segment.end_at)))) fail(400, 'Invalid segment')
            if (segment.end_at && Date.parse(segment.end_at) < Date.parse(segment.start_at)) fail(400, 'Invalid segment interval')
            assertTimestampNearLocalDate(new Date(Date.parse(segment.start_at)).toISOString(), date, 'segment start_at')
            if (segment.end_at) assertTimestampNearLocalDate(new Date(Date.parse(segment.end_at)).toISOString(), date, 'segment end_at')
            const segmentId = await digest(orgId + ':' + user.user_id + ':' + deviceId + ':' + stringField(segment.id, 'segment ID', 128))
            const normalized = { id: segmentId, user_id: user.user_id, organization_id: orgId, device_id: deviceId, local_date: date,
              type: segment.type, start_at: segment.start_at, end_at: segment.end_at || null,
              duration_seconds: count(segment.duration_seconds, 86400), reason: typeof segment.reason === 'string' ? segment.reason.slice(0, 100) : null }
            const pauseReason = segment.pause_reason === undefined ? null : stringField(segment.pause_reason, 'pause reason', 500)
            if (pauseReason && (normalized.type !== 'paused_manual' || normalized.reason !== 'user_paused')) fail(400, 'Invalid manual pause')
            if (pauseReason) pauseReasons.set(segmentId, pauseReason)
            if (segment.break_type_id !== undefined) {
              // A break that runs past midnight continues as a day_rollover segment, so any manual pause may carry a type
              if (normalized.type !== 'paused_manual' || !isValidUuid(segment.break_type_id)) fail(400, 'Invalid break type')
              breakTypeIds.set(segmentId, segment.break_type_id)
            }
            if (normalized.reason === 'user_checked_out') {
              if (normalized.type !== 'idle' || normalized.start_at !== normalized.end_at || normalized.duration_seconds !== 0) {
                fail(400, 'Invalid checkout event')
              }
              const reason = segment.checkout_reason === undefined ? null : stringField(segment.checkout_reason, 'checkout reason', 500)
              if (!reason && activity.monitored_seconds < 8 * 3600) fail(400, 'An early checkout reason is required')
              explicitCheckout = true
              explicitCheckoutAt = normalized.end_at
              auditRows.push({
                id: segmentId + ':checkout', timestamp: normalized.end_at, user_id: user.user_id, organization_id: orgId,
                device_id: deviceId, device_name: deviceName, action: 'check_out',
                details: reason ? `Checkout reason: ${reason}` : 'Checked out',
              })
              continue
            }
            segments.push(normalized)
            const mapped = mapSegmentAudit(normalized, pauseReason)
            if (mapped) {
              if (mapped.action === 'check_in' || mapped.action === 'activity_resumed') {
                transitionMinutes.add(new Date(normalized.start_at).toISOString().slice(0, 16))
              }
              auditRows.push({
                id: segmentId + ':start',
                timestamp: normalized.start_at,
                user_id: user.user_id,
                organization_id: orgId,
                device_id: deviceId,
                device_name: deviceName,
                action: mapped.action,
                details: mapped.details,
              })
            }
          }
        }
        const activeEvents = Array.isArray(body.activeEvents) ? body.activeEvents : null
        const needsPreviousDevice = !historical && (
          (status === 'idle' && !explicitCheckout) ||
          (status === 'monitoring' && body.isIdle !== true && !activeEvents)
        )
        const prevDevice = needsPreviousDevice
          ? checked(await db.from('device_status').select('status,is_idle,active_input_seconds,last_input_at')
            .eq('organization_id', orgId).eq('user_id', user.user_id).eq('device_id', deviceId).maybeSingle())
          : null
        if (activeEvents) {
          if (activeEvents.length > 120) fail(400, 'Too many active events')
          for (const ev of activeEvents) {
            if (!ev || typeof ev !== 'object' ||
              typeof ev.minute !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ev.minute) ||
              typeof ev.timestamp !== 'string' || ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp))) {
              fail(400, 'Invalid active event')
            }
            if (transitionMinutes.has(ev.minute)) continue
            auditRows.push({
              id: await digest(orgId + ':' + user.user_id + ':' + deviceId + ':active:' + ev.minute),
              timestamp: new Date(ev.timestamp).toISOString(),
              user_id: user.user_id,
              organization_id: orgId,
              device_id: deviceId,
              device_name: deviceName,
              action: 'employee_active',
              details: 'Mouse/keyboard activity detected',
            })
          }
        } else if (status === 'monitoring' && body.isIdle !== true && prevDevice?.status === 'monitoring' && prevDevice?.is_idle !== true) {
          const nowMs = Date.now()
          const minuteKey = new Date(nowMs).toISOString().slice(0, 16)
          const lastInputMs = lastInputAt ? Date.parse(lastInputAt) : NaN
          const prevInputMs = prevDevice.last_input_at ? Date.parse(prevDevice.last_input_at) : NaN
          const inputDetected =
            activity.active_input_seconds > (prevDevice.active_input_seconds ?? 0) ||
            (Number.isFinite(lastInputMs) &&
              (Number.isFinite(prevInputMs) ? lastInputMs > prevInputMs : nowMs - lastInputMs < 60000))
          if (inputDetected && !transitionMinutes.has(minuteKey)) {
            auditRows.push({
              id: await digest(orgId + ':' + user.user_id + ':' + deviceId + ':active:' + minuteKey),
              timestamp: new Date(nowMs).toISOString(),
              user_id: user.user_id,
              organization_id: orgId,
              device_id: deviceId,
              device_name: deviceName,
              action: 'employee_active',
              details: 'Mouse/keyboard activity detected',
            })
          }
        }
        if (Array.isArray(body.injectedMouseEvents)) {
          if (body.injectedMouseEvents.length > 120) fail(400, 'Too many mouse events')
          for (const ev of body.injectedMouseEvents) {
            if (!ev || typeof ev !== 'object' || typeof ev.timestamp !== 'string' ||
              ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp)) ||
              typeof ev.minute !== 'string' || new Date(ev.timestamp).toISOString().slice(0, 16) !== ev.minute) {
              fail(400, 'Invalid mouse event')
            }
            auditRows.push({
              id: await digest(orgId + ':' + user.user_id + ':' + deviceId + ':injected_mouse:' + ev.minute),
              timestamp: new Date(ev.timestamp).toISOString(), user_id: user.user_id, organization_id: orgId,
              device_id: deviceId, device_name: deviceName, action: 'injected_mouse_detected',
              details: 'Windows flagged software injected mouse movement. Input source is unverified.',
            })
          }
        }
        const usbRows: Record<string, unknown>[] = []
        if (Array.isArray(body.usbEvents)) {
          if (body.usbEvents.length > 120) fail(400, 'Too many USB events')
          for (const ev of body.usbEvents) {
            if (!ev || typeof ev !== 'object' ||
              (ev.eventType !== 'connected' && ev.eventType !== 'disconnected') ||
              typeof ev.timestamp !== 'string' || ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp))) {
              fail(400, 'Invalid USB event')
            }
            const iso = new Date(ev.timestamp).toISOString()
            const driveLetter = typeof ev.driveLetter === 'string' ? ev.driveLetter.slice(0, 16) : ''
            const volumeLabel = typeof ev.volumeLabel === 'string' ? ev.volumeLabel.slice(0, 128) : 'USB Drive'
            const serialNumber = typeof ev.serialNumber === 'string' ? ev.serialNumber.slice(0, 128) : ''
            const sizeBytes = typeof ev.sizeBytes === 'number' && Number.isFinite(ev.sizeBytes) ? Math.max(0, Math.floor(ev.sizeBytes)) : 0
            const eventId = await digest(orgId + ':' + user.user_id + ':' + deviceId + ':usb:' + ev.eventType + ':' + driveLetter + ':' + serialNumber + ':' + iso)
            usbRows.push({
              id: eventId,
              timestamp: iso,
              user_id: user.user_id,
              organization_id: orgId,
              device_id: deviceId,
              device_name: deviceName,
              event_type: ev.eventType,
              drive_letter: driveLetter || null,
              volume_label: volumeLabel || null,
              serial_number: serialNumber || null,
              size_bytes: sizeBytes,
            })
            const sizeGb = sizeBytes > 0 ? ` (${(sizeBytes / (1024 ** 3)).toFixed(1)} GB)` : ''
            const serialText = serialNumber ? ` [SN: ${serialNumber}]` : ''
            auditRows.push({
              id: eventId,
              timestamp: iso,
              user_id: user.user_id,
              organization_id: orgId,
              device_id: deviceId,
              device_name: deviceName,
              action: ev.eventType === 'connected' ? 'usb_storage_connected' : 'usb_storage_disconnected',
              details: `${driveLetter ? driveLetter + ' ' : ''}${volumeLabel}${sizeGb}${serialText}`.trim(),
            })
          }
        }
        // Always derive application_logs.id server-side scoped to (orgId, user_id, deviceId) to prevent cross-org/cross-user overwrite
        const appLogRows: Record<string, unknown>[] = []
        if (Array.isArray(body.applicationLogs)) {
          for (const log of body.applicationLogs.slice(0, 200)) {
            if (!log || typeof log !== 'object') fail(400, 'Invalid application log')
            const winStart = timestampField(log.windowStart, 'windowStart')
            const winEnd = timestampField(log.windowEnd, 'windowEnd')
            if (Date.parse(winEnd) < Date.parse(winStart)) fail(400, 'Invalid application log interval')
            assertTimestampNearLocalDate(winStart, date, 'windowStart')
            assertTimestampNearLocalDate(winEnd, date, 'windowEnd')
            const rawLogKey = String(log.id || `${winStart}:${log.appName || ''}:${log.url || ''}`).slice(0, 240)
            const ownedLogId = await digest(`${orgId}:${user.user_id}:${deviceId}:app:${rawLogKey}`)
            const rawUrl = log.url ? String(log.url).slice(0, 500) : null
            const sanitizedUrl = rawUrl ? (sanitizeVisitedUrl(rawUrl)?.canonical ?? null) : null
            appLogRows.push({
              id: ownedLogId,
              organization_id: orgId,
              user_id: user.user_id,
              device_id: deviceId,
              local_date: date,
              window_start: winStart,
              window_end: winEnd,
              app_name: String(log.appName || 'Unknown').slice(0, 160),
              window_title: log.windowTitle ? String(log.windowTitle).slice(0, 300) : null,
              url: sanitizedUrl,
              duration_seconds: count(log.durationSeconds, 86400),
              updated_at: new Date().toISOString(),
            })
          }
        }
        checked(await db.from('daily_activities').upsert(activity))
        if (segments.length) checked(await db.from('time_segments').upsert(segments))
        if (usbRows.length) checked(await db.from('usb_events').upsert(usbRows, { onConflict: 'id', ignoreDuplicates: true }))
        if (auditRows.length) checked(await db.from('employee_audit_logs').upsert(auditRows, { onConflict: 'id', ignoreDuplicates: true }))
        if (appLogRows.length) {
          const appLogRes = await db.from('application_logs').upsert(appLogRows, { onConflict: 'id' })
          if (appLogRes.error) console.error('application_logs upsert failed', (appLogRes.error as { code?: string }).code ?? 'db_error')
        }
        const legacyCheckout = !historical && !explicitCheckout && Boolean(prevDevice && prevDevice.status !== 'idle' && status === 'idle')
        if (legacyCheckout) {
          await employeeAudit({
            user_id: user.user_id, organization_id: orgId, device_id: deviceId, device_name: deviceName,
            action: 'check_out', details: 'Checked out',
          })
        }
        if (!historical) {
          checked(await db.from('device_status').upsert({
            user_id: user.user_id, organization_id: orgId, device_id: deviceId, device_name: deviceName, os, status,
            is_idle: status === 'monitoring' && body.isIdle === true,
            local_date: date, last_seen: new Date().toISOString(), monitored_seconds: activity.monitored_seconds,
            idle_seconds: activity.idle_seconds,
            active_input_seconds: activity.active_input_seconds,
            ...(lastInputAt ? { last_input_at: lastInputAt } : {}),
            screenshots_today: activity.screenshots_count,
          }))
        }
        // Keep attendance_records & break_sessions synchronized with desktop Check-In / Pause / Check-Out
        try {
          await syncDesktopAttendance({ db, checked }, {
            orgId,
            userId: user.user_id,
            localDate: date,
            status: String(status),
            historical,
            monitoredSeconds: activity.monitored_seconds,
            explicitCheckout,
            explicitCheckoutAt,
            legacyCheckout,
            pauseReasons,
            breakTypeIds,
          })
        } catch (err) {
          console.error('syncDesktopAttendance error:', err instanceof Error ? err.message : 'unknown')
        }
        // Evaluate team-based alert rules (Overtime Break, Inactivity, Restricted Website, Job Portal)
        try {
          await evaluateDesktopSyncAlerts(
            { db, checked, emailTransport, scheduleBackground },
            {
              orgId,
              userId: user.user_id,
              localDate: date,
              status: String(status),
              historical,
              explicitCheckout,
              legacyCheckout,
              segments,
              applicationLogs: appLogRows as Array<{
                id: string
                window_start: string
                window_end: string
                app_name: string
                window_title: string | null
                url: string | null
                duration_seconds: number
              }>,
            },
          )
        } catch (err) {
          console.error('evaluateDesktopSyncAlerts error:', err instanceof Error ? err.message : 'unknown')
        }
        return { ok: true }
      }
      fail(400, 'Unknown desktop action')
    }

    // Attendance actions check their own roles, including employee sessions from the desktop app.
    const attendanceResult = await handleAttendanceAction(String(action ?? ''), body, req, {
      db,
      authenticate,
      resolveOrgId,
      adminAudit,
      fail,
      checked,
      onBreakEnded: async (params) => {
        await evaluateOvertimeBreakAlerts({ db, checked, emailTransport, scheduleBackground }, params)
      },
    })
    if (attendanceResult !== undefined) return attendanceResult

    const managerAllowedActions = new Set([
      'logout',
      'dashboard',
      'users',
      'report',
      'gallery',
      'logs',
      'list_teams',
      'get_team_details',
      'save_team',
      'delete_team',
      'add_team_members',
      'remove_team_members',
      'move_team_members',
      'save_team_tracking_settings',
      'assign_user_team',
      'bulk_update_users_team',
      'alerts',
      'list_alert_logs',
      'get_alert_log_details',
      'update_alert_log_status',
      'export_alert_logs',
      'list_alert_rules',
      'get_alert_rule',
      'save_alert_rule',
      'duplicate_alert_rule',
      'toggle_alert_rule',
      'delete_alert_rule',
    ])
    const allowedWebRoles = managerAllowedActions.has(String(action ?? ''))
      ? ['admin', 'super_admin', 'manager']
      : ['admin', 'super_admin']
    const admin = await authenticate(req, allowedWebRoles)
    if (action === 'logout') {
      const token = req.headers.get('authorization')!.slice(7)
      const tokenHash = await digest(token)
      checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', tokenHash))
      await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
        .eq('admin_session', tokenHash).in('status', ['pending', 'approved'])
      return { ok: true }
    }

    // --- Super Admin Actions ---
    if (action === 'super_dashboard') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      return checked(await db.rpc('super_dashboard_snapshot'))
    }
    if (action === 'create_organization') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      const name = stringField(body.name, 'organization name', 120)
      const slug = stringField(body.slug, 'organization code', 64).toLowerCase()
      if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) fail(400, 'Organization code must be 2–63 lowercase letters, numbers, hyphens, or underscores')
      const adminName = stringField(body.adminName, 'administrator name', 100)
      const adminEmail = stringField(body.adminEmail, 'administrator email', 254).toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) fail(400, 'Invalid administrator email')
      const adminPass = passwordField(body.adminPassword)
      const timezone = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim().slice(0, 100) : 'Asia/Kolkata'
      if (!isValidTimeZone(timezone)) fail(400, 'Invalid timezone')
      const interval = Number.isInteger(body.screenshotIntervalSeconds) && Number(body.screenshotIntervalSeconds) >= 30 && Number(body.screenshotIntervalSeconds) <= 3600
        ? Number(body.screenshotIntervalSeconds) : 300
      const status = body.status === 'inactive' ? 'inactive' : 'active'
      const storageProvider = body.storageProvider === 'google_drive' ? 'google_drive' : 'supabase'
      const logoUrl = sanitizeHttpsUrl(body.logoUrl, 'logo URL', 500)
      const storageConfig = sanitizeStorageConfig(body.storageConfig)

      const { orgId } = await provisionOrganization({
        name, slug, adminName, adminEmail, adminPassword: adminPass,
        timezone, screenshotIntervalSeconds: interval, status, storageProvider, logoUrl, storageConfig,
      })

      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'org_created', target_id: orgId,
        details: `Created organization "${name}" (${slug}) with admin ${adminEmail}`,
      })
      return { ok: true, organizationId: orgId }
    }
    if (action === 'update_organization') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      const orgId = stringField(body.organizationId, 'organization ID', 64)
      const existing = checked(await db.from('organizations').select('*').eq('id', orgId).maybeSingle())
      if (!existing) fail(404, 'Organization not found')
      const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (body.name !== undefined) update.name = stringField(body.name, 'organization name', 120)
      if (body.slug !== undefined) {
        const slug = stringField(body.slug, 'organization code', 64).toLowerCase()
        if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) fail(400, 'Invalid organization code')
        update.slug = slug
      }
      if (body.logoUrl !== undefined) update.logo_url = sanitizeHttpsUrl(body.logoUrl, 'logo URL', 500)
      if (body.storageProvider === 'supabase' || body.storageProvider === 'google_drive') update.storage_provider = body.storageProvider
      if (body.storageConfig && typeof body.storageConfig === 'object' && !Array.isArray(body.storageConfig)) update.storage_config = sanitizeStorageConfig(body.storageConfig)
      const res = await db.from('organizations').update(update).eq('id', orgId)
      if (res.error?.code === '23505') fail(409, 'Organization code already exists')
      checked(res)
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'org_updated', target_id: orgId,
        details: `Updated organization "${update.name ?? existing.name}"`,
        metadata: { previous: { name: existing.name, slug: existing.slug, storage_provider: existing.storage_provider }, updated: update },
      })
      return { ok: true }
    }
    if (action === 'toggle_organization_status') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      const orgId = stringField(body.organizationId, 'organization ID', 64)
      const status = body.status === 'inactive' ? 'inactive' : 'active'
      const existing = checked(await db.from('organizations').select('id,name,status').eq('id', orgId).maybeSingle())
      if (!existing) fail(404, 'Organization not found')
      checked(await db.from('organizations').update({ status, updated_at: new Date().toISOString() }).eq('id', orgId))
      if (status === 'inactive') {
        checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('organization_id', orgId).is('revoked_at', null))
        await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
          .eq('organization_id', orgId).in('status', ['pending', 'approved'])
        await cleanupOrgCalls({ db, checked }, orgId)
      }
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: status === 'active' ? 'org_activated' : 'org_deactivated', target_id: orgId,
        details: `${status === 'active' ? 'Activated' : 'Deactivated'} organization "${existing.name}"`,
        metadata: { previous_status: existing.status, new_status: status },
      })
      return { ok: true }
    }
    if (action === 'assign_org_admin') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      const orgId = stringField(body.organizationId, 'organization ID', 64)
      const org = checked(await db.from('organizations').select('id,name').eq('id', orgId).maybeSingle())
      if (!org) fail(404, 'Organization not found')
      const name = stringField(body.name, 'name', 100)
      const email = stringField(body.email, 'email', 254).toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Invalid email')
      const pass = passwordField(body.password)
      const salt = random(16)
      const userId = random(16)
      const res = await db.from('approved_users').insert({
        user_id: userId, name, email, role: 'admin', status: 'active',
        organization_id: orgId, password_salt: salt, password_hash: await passwordHash(pass, salt),
      })
      if (res.error?.code === '23505') fail(409, 'Email already exists')
      checked(res)
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'org_admin_assigned', target_id: userId,
        details: `Assigned administrator ${email} to "${org.name}"`,
      })
      return { ok: true, userId }
    }
    if (action === 'delete_organization') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      const orgId = stringField(body.organizationId, 'organization ID', 64)
      if (orgId === 'org_001') fail(400, 'Cannot delete the default organization')
      const org = checked(await db.from('organizations').select('id,name,slug').eq('id', orgId).maybeSingle())
      if (!org) fail(404, 'Organization not found')

      let deletedImages = 0
      for (let offset = 0; ; ) {
        const shots = checked(await db.from('screenshots').select('id,storage_bucket,storage_path')
          .eq('organization_id', orgId).order('id').range(offset, offset + 99))
        if (!shots || !shots.length) break
        const paths = shots.filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'screenshots' && s.storage_path).map((s: { storage_path: string }) => s.storage_path)
        if (paths.length) {
          const removed = await db.storage.from('screenshots').remove(paths)
          if (removed.error) throw new Error('Failed to delete organization screenshot images')
          deletedImages += paths.length
        }
        const driveIds = shots.filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'google_drive' && s.storage_path).map((s: { storage_path: string }) => s.storage_path)
        for (let i = 0; i < driveIds.length; i += 10) {
          const chunk = driveIds.slice(i, i + 10)
          await Promise.all(chunk.map((fileId: string) => driveApi.deleteFile(fileId)))
          deletedImages += chunk.length
        }
        if (shots.length < 100) break
        offset += 100
      }

      // Clean up organization chat attachment files from Storage before cascade-deleting DB rows
      for (let offset = 0; ; ) {
        const atts = checked(await db.from('chat_message_attachments').select('id,storage_path')
          .eq('organization_id', orgId).order('id').range(offset, offset + 99)) ?? []
        if (!atts.length) break
        const attPaths = atts.map((a: { storage_path: string }) => a.storage_path).filter(Boolean)
        if (attPaths.length) {
          const removedAtt = await db.storage.from('chat-attachments').remove(attPaths)
          if (removedAtt.error) throw new Error('Failed to delete organization chat attachments')
        }
        if (atts.length < 100) break
        offset += 100
      }

      // Clear child tables with ON DELETE RESTRICT FKs (shift_id / leave_type_id) before cascading org deletion
      checked(await db.from('employee_shift_assignments').delete().eq('organization_id', orgId))
      checked(await db.from('leave_requests').delete().eq('organization_id', orgId))
      checked(await db.from('organizations').delete().eq('id', orgId))
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: null, action: 'org_deleted', target_id: orgId,
        details: `Deleted organization "${org.name}" (${org.slug}) and ${deletedImages} screenshot image(s)`,
      })
      return { ok: true, deletedImages }
    }
    if (action === 'super_audit_logs') {
      if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')
      let query = db.from('admin_audit_logs').select('*')
      if (typeof body.organizationId === 'string' && body.organizationId.trim()) {
        query = query.eq('organization_id', body.organizationId.trim())
      }
      return { logs: checked(await query.order('timestamp', { ascending: false }).limit(200)) }
    }

    // --- Organization-Scoped Admin & Team Manager Actions ---
    const orgId = resolveOrgId(admin, body.organizationId)

    const teamResult = await handleTeamAction(String(action ?? ''), body, admin, orgId, { db, fail, checked, adminAudit })
    if (teamResult !== undefined) return teamResult

    const alertResult = await handleAlertAction(String(action ?? ''), body, admin, orgId, {
      db,
      fail,
      checked,
      adminAudit,
      emailTransport,
      scheduleBackground,
    })
    if (alertResult !== undefined) return alertResult

    if (action === 'live_screen') return adminLiveScreen(admin, orgId, body)
    if (action === 'admin_chat') return handleAdminChat({ db, fail, checked, adminAudit }, admin, orgId, body)

    async function enrichUsersWithTeamAndShift(
      rawUsers: Array<Record<string, unknown>>,
      targetDate: string,
      preloadedTeamCtx?: Awaited<ReturnType<typeof loadTeamHierarchy>>,
    ) {
      const [teamCtx, shiftsRes, assignRes] = await Promise.all([
        preloadedTeamCtx ? Promise.resolve(preloadedTeamCtx) : loadTeamHierarchy(db, checked, orgId),
        db.from('work_shifts').select('id,name,is_default,is_active').eq('organization_id', orgId).eq('is_active', true),
        db.from('employee_shift_assignments').select('user_id,shift_id,effective_from,effective_to').eq('organization_id', orgId).order('effective_from', { ascending: false }),
      ])
      const shifts = (checked(shiftsRes) ?? []) as Array<{ id: string; name: string; is_default: boolean; is_active: boolean }>
      const assigns = (checked(assignRes) ?? []) as Array<{ user_id: string; shift_id: string; effective_from: string; effective_to: string | null }>
      const shiftById = new Map(shifts.map((s) => [s.id, s]))
      const defaultOrgShift = shifts.find((s) => s.is_default) ?? shifts[0] ?? null
      const directShiftByUser = new Map<string, string>()
      for (const a of assigns) {
        if (directShiftByUser.has(a.user_id)) continue
        if (a.effective_from <= targetDate && (!a.effective_to || a.effective_to >= targetDate) && shiftById.has(a.shift_id)) {
          directShiftByUser.set(a.user_id, a.shift_id)
        }
      }
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx)
      const scopedUsers = allowedUsers === null
        ? rawUsers
        : rawUsers.filter((u) => allowedUsers.has(String(u.user_id)) || String(u.user_id) === admin.user_id)

      const enriched = scopedUsers.map((u) => {
        const uid = String(u.user_id)
        const teamId = teamCtx.memberTeamByUserId.get(uid) ?? null
        const team = teamId ? teamCtx.teamById.get(teamId) ?? null : null
        const parentTeam = team?.parent_team_id ? teamCtx.teamById.get(team.parent_team_id) ?? null : null
        const explicitShiftId = directShiftByUser.get(uid) ?? null
        const teamShiftId = resolveTeamDefaultShiftId(teamCtx, teamId)
        const resolvedShift =
          (explicitShiftId ? shiftById.get(explicitShiftId) : null) ??
          (teamShiftId ? shiftById.get(teamShiftId) : null) ??
          defaultOrgShift
        return {
          ...u,
          team_id: team?.id ?? null,
          team_name: team?.name ?? null,
          parent_team_name: parentTeam?.name ?? null,
          shift_id: resolvedShift?.id ?? null,
          shift_name: resolvedShift?.name ?? null,
        }
      })
      return { enriched, allowedUsers }
    }

    if (action === 'dashboard') {
      const [settingsRes, teamCtx] = await Promise.all([
        db.from('workspace_settings').select('*').eq('organization_id', orgId).single(),
        loadTeamHierarchy(db, checked, orgId),
      ])
      const settings = checked(settingsRes)
      const today = body.date == null ? getLocalDate(new Date(), settings.timezone) : dateField(body.date)
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx)
      const allowedUserList = allowedUsers === null ? null : [...allowedUsers]
      const visibleUserList = allowedUsers === null ? null : [...new Set([...allowedUsers, admin.user_id])]

      let usersQuery = db.from('approved_users').select(userFields).eq('organization_id', orgId)
      if (admin.role !== 'super_admin') usersQuery = usersQuery.neq('role', 'super_admin')
      if (visibleUserList !== null) usersQuery = usersQuery.in('user_id', visibleUserList)

      const hasScopedUsers = allowedUserList === null || allowedUserList.length > 0
      let devicesQuery = db.from('device_status').select('*').eq('organization_id', orgId)
      let activitiesQuery = db.from('daily_activities').select('*').eq('organization_id', orgId).eq('local_date', today)
      let segmentsQuery = db.from('time_segments').select('*').eq('organization_id', orgId).eq('local_date', today)
      if (allowedUserList !== null && allowedUserList.length > 0) {
        devicesQuery = devicesQuery.in('user_id', allowedUserList)
        activitiesQuery = activitiesQuery.in('user_id', allowedUserList)
        segmentsQuery = segmentsQuery.in('user_id', allowedUserList)
      }

      // admin_daily_usage is organization-wide; never expose cross-team app/site usage to team-scoped managers
      const shouldIncludeUsage = body.includeUsage === true && admin.role !== 'manager'
      const [users, devices, activities, segments, usage] = await Promise.all([
        usersQuery.order('name').limit(1000),
        hasScopedUsers ? devicesQuery.order('last_seen', { ascending: false }).limit(2000) : Promise.resolve({ data: [], error: null }),
        hasScopedUsers ? activitiesQuery.limit(2000) : Promise.resolve({ data: [], error: null }),
        hasScopedUsers ? segmentsQuery.order('start_at', { ascending: false }).limit(500) : Promise.resolve({ data: [], error: null }),
        shouldIncludeUsage
          ? db.rpc('admin_daily_usage', { p_organization_id: orgId, p_date: today })
          : null,
      ])
      if (admin.role === 'super_admin' && body.auditAccess === true) {
        await adminAudit({
          actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
          organization_id: orgId, action: 'org_dashboard_accessed', target_id: orgId,
          details: `Accessed organization dashboard (${orgId})`,
        })
      }
      const { enriched: enrichedUsers } = await enrichUsersWithTeamAndShift(
        (checked(users) ?? []) as Array<Record<string, unknown>>,
        today,
        teamCtx,
      )
      const rawDevices = (checked(devices) ?? []) as Array<{ user_id: string; device_id: string; status: string }>
      const deviceRows = allowedUsers === null
        ? rawDevices
        : rawDevices.filter((d) => allowedUsers.has(d.user_id))
      const pausedDeviceKeys = new Set(
        deviceRows
          .filter((d: { status: string }) => d.status === 'paused_manual')
          .map((d: { user_id: string; device_id: string }) => `${d.user_id}:${d.device_id}`),
      )
      const pausedUserIds = [...new Set(
        deviceRows
          .filter((d: { status: string }) => d.status === 'paused_manual')
          .map((d: { user_id: string }) => d.user_id),
      )]
      const pauseReasonMap = new Map<string, string>()
      if (pausedDeviceKeys.size > 0 && pausedUserIds.length > 0) {
        const pauseLogs = checked(
          await db.from('employee_audit_logs')
            .select('user_id,device_id,details')
            .eq('organization_id', orgId)
            .eq('action', 'manual_pause')
            .in('user_id', pausedUserIds)
            .order('timestamp', { ascending: false })
            .limit(200),
        ) ?? []
        for (const log of pauseLogs) {
          const key = `${log.user_id}:${log.device_id}`
          if (pausedDeviceKeys.has(key) && !pauseReasonMap.has(key) && log.details && log.details !== 'Manual pause' && log.details !== 'user_paused') {
            pauseReasonMap.set(key, log.details)
          }
        }
      }
      const enrichedDevices = deviceRows.map((d: { user_id: string; device_id: string }) => {
        const reason = pauseReasonMap.get(`${d.user_id}:${d.device_id}`)
        return reason ? { ...d, pause_reason: reason } : d
      })
      const rawActivities = (checked(activities) ?? []) as Array<{ user_id: string }>
      const rawSegments = (checked(segments) ?? []) as Array<{ user_id: string }>
      const scopedActivities = allowedUsers === null ? rawActivities : rawActivities.filter((a) => allowedUsers.has(a.user_id))
      const scopedSegments = allowedUsers === null ? rawSegments : rawSegments.filter((s) => allowedUsers.has(s.user_id))
      if (usage?.error) console.error('Daily usage summary:', usage.error.message)
      return {
        settings, users: enrichedUsers, devices: enrichedDevices, activities: scopedActivities,
        segments: scopedSegments, date: today, usage: usage?.data ?? null,
      }
    }
    if (action === 'report') {
      const start = dateField(body.startDate), end = dateField(body.endDate)
      if (end < start || Date.parse(end) - Date.parse(start) > 89 * 86400000) fail(400, 'Choose a range of up to 90 days')
      const userId = body.userId === undefined ? undefined : stringField(body.userId, 'user', 128)
      const teamCtx = admin.role === 'manager' ? await loadTeamHierarchy(db, checked, orgId) : null
      const allowedUsers = teamCtx ? getAuthorizedUserIdsForManager(admin, teamCtx) : null
      if (userId) {
        const target = checked(await db.from('approved_users').select('user_id,organization_id').eq('user_id', userId).maybeSingle())
        if (!target || target.organization_id !== orgId) fail(403, 'Access denied')
        if (allowedUsers !== null && !allowedUsers.has(userId)) fail(403, 'Access denied')
      }
      if (allowedUsers !== null && allowedUsers.size === 0) {
        return { rows: [], startDate: start, endDate: end }
      }
      const allowedUserList = allowedUsers === null ? null : [...allowedUsers]
      const rows = []
      let total = 0
      for (let offset = 0; ;) {
        let query = db.from('daily_activities').select('*, employee:approved_users!daily_activities_user_id_fkey(name,email)',
          offset === 0 ? { count: 'exact' } : undefined)
          .eq('organization_id', orgId)
          .gte('local_date', start).lte('local_date', end)
        if (userId) query = query.eq('user_id', userId)
        else if (allowedUserList !== null) query = query.in('user_id', allowedUserList)
        const result = await query
          .order('local_date').order('user_id').order('device_id').range(offset, offset + 999)
        const page = checked(result) ?? []
        if (offset === 0) {
          total = result.count ?? 0
          if (total > 10000) fail(400, 'Report exceeds 10,000 rows. Choose a shorter range.')
        }
        const scopedPage = allowedUsers === null
          ? page
          : page.filter((r: { user_id: string }) => allowedUsers.has(r.user_id))
        rows.push(...scopedPage.map(({ employee, ...row }: { employee?: { name?: string; email?: string }; [key: string]: unknown }) => ({ ...row, employee_name: employee?.name, employee_email: employee?.email })))
        offset += page.length
        if (!page.length || offset >= total) break
      }
      return { rows, startDate: start, endDate: end }
    }
    if (action === 'gallery') {
      const userId = stringField(body.userId, 'user', 128)
      const targetUser = checked(await db.from('approved_users').select('user_id,organization_id').eq('user_id', userId).maybeSingle())
      if (!targetUser || targetUser.organization_id !== orgId) fail(403, 'Access denied')
      if (admin.role === 'manager') {
        const teamCtx = await loadTeamHierarchy(db, checked, orgId)
        const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx)
        if (allowedUsers !== null && !allowedUsers.has(userId)) fail(403, 'Access denied')
      }
      const date = dateField(body.date)
      const page = Number.isInteger(body.page) && Number(body.page) >= 0 ? Math.min(Number(body.page), 10000) : 0
      const [result, activities, segments, appLogs] = await Promise.all([
        db.from('screenshots').select('*', { count: 'exact' })
          .eq('organization_id', orgId).eq('user_id', userId).eq('local_date', date).eq('status', 'uploaded')
          .order('captured_at', { ascending: false }).range(page * 24, page * 24 + 23),
        db.from('daily_activities').select('*').eq('organization_id', orgId).eq('user_id', userId).eq('local_date', date),
        db.from('time_segments').select('*').eq('organization_id', orgId).eq('user_id', userId).eq('local_date', date).order('start_at'),
        db.from('application_logs').select('*').eq('organization_id', orgId).eq('user_id', userId).eq('local_date', date).order('duration_seconds', { ascending: false }),
      ])
      const rows = checked(result) ?? []
      const paths = [...new Set(rows.filter((row: { storage_bucket: string }) => row.storage_bucket === 'screenshots').map((row: { storage_path: string }) => row.storage_path))]
      const [signed, driveUrls] = await Promise.all([
        paths.length ? db.storage.from('screenshots').createSignedUrls(paths, 120) : null,
        Promise.all(rows.map((row: { storage_bucket: string; storage_path: string }) => row.storage_bucket === 'google_drive'
          ? driveApi.fetchDataUrl(row.storage_path).catch(() => null)
          : null)),
      ])
      const signedUrls = new Map(signed?.data?.map(({ path, signedUrl }: { path: string; signedUrl: string }) => [path, signedUrl]))
      const items = rows.map((row: { storage_bucket: string; storage_path: string; [key: string]: unknown }, index: number) => ({
        ...row,
        url: row.storage_bucket === 'screenshots' ? signedUrls.get(row.storage_path) ?? null : driveUrls[index],
      }))
      return { items, count: result.count ?? 0, page, currentAdminId: admin.user_id || admin.email || null, activities: checked(activities), segments: checked(segments), applicationLogs: appLogs.error ? [] : (appLogs.data ?? []) }
    }
    if (action === 'flag_screenshot') {
      const screenshotId = stringField(body.screenshotId, 'screenshot ID', 128)
      const flagged = Boolean(body.flagged)
      const shot = checked(await db.from('screenshots').select('id,organization_id,is_flagged').eq('id', screenshotId).maybeSingle())
      if (!shot || shot.organization_id !== orgId) fail(404, 'Screenshot not found')
      const actor = admin.user_id || admin.email || null
      const nextFlaggedBy = flagged ? actor : null
      checked(await db.from('screenshots').update({ is_flagged: flagged, flagged_by: nextFlaggedBy }).eq('id', screenshotId).eq('organization_id', orgId))
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: flagged ? 'screenshot_flagged' : 'screenshot_unflagged', target_id: screenshotId,
        details: `${flagged ? 'Flagged' : 'Unflagged'} screenshot ${screenshotId}`,
      })
      return { ok: true, id: screenshotId, is_flagged: flagged, flagged_by: nextFlaggedBy }
    }
    if (action === 'users') {
      const [settingsRes, teamCtx] = await Promise.all([
        db.from('workspace_settings').select('timezone').eq('organization_id', orgId).maybeSingle(),
        loadTeamHierarchy(db, checked, orgId),
      ])
      const settings = checked(settingsRes)
      const today = getLocalDate(new Date(), settings?.timezone || 'Asia/Kolkata')
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx)
      let query = db.from('approved_users').select(userFields).eq('organization_id', orgId)
      if (admin.role !== 'super_admin') query = query.neq('role', 'super_admin')
      if (allowedUsers !== null) query = query.in('user_id', [...new Set([...allowedUsers, admin.user_id])])
      const rawUsers = (checked(await query.order('name').limit(1000)) ?? []) as Array<Record<string, unknown>>
      const { enriched } = await enrichUsersWithTeamAndShift(rawUsers, today, teamCtx)
      return { users: enriched }
    }
    if (action === 'save_user') {
      const name = stringField(body.name, 'name', 100)
      const email = stringField(body.email, 'email', 254).toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Invalid email')
      if (body.role !== 'admin' && body.role !== 'manager' && body.role !== 'employee') fail(400, 'Invalid role')
      if (body.status !== 'active' && body.status !== 'suspended') fail(400, 'Invalid status')
      const department = body.department === undefined
        ? undefined
        : (typeof body.department === 'string' && body.department.trim() ? body.department.trim().slice(0, 100) : null)
      const employeeCode = body.employeeCode === undefined
        ? undefined
        : (typeof body.employeeCode === 'string' && body.employeeCode.trim() ? body.employeeCode.trim().slice(0, 40) : null)
      const isHr = body.isHr === undefined ? undefined : Boolean(body.isHr)
      const hasTeamIdField = Object.prototype.hasOwnProperty.call(body, 'teamId')
      const teamId = !hasTeamIdField
        ? undefined
        : (body.teamId === null || body.teamId === '' || body.teamId === 'unassigned' ? null : String(body.teamId).trim())
      if (teamId) {
        if (!isValidUuid(teamId)) fail(400, 'Invalid team ID')
        const targetTeam = checked(await db.from('teams').select('id').eq('id', teamId).eq('organization_id', orgId).maybeSingle())
        if (!targetTeam) fail(404, 'Selected team not found in this organization')
      }
      const shiftId = body.shiftId === undefined || body.shiftId === null || body.shiftId === '' ? null : String(body.shiftId).trim()
      let newUserShift: { id: string; name: string; effectiveFrom: string } | null = null
      if (shiftId) {
        if (body.userId) fail(400, 'Change an existing employee\'s shift in Work Schedule')
        if (body.role !== 'employee') fail(400, 'Only employees can have a shift')
        if (!isValidUuid(shiftId)) fail(400, 'Invalid shift')
        const [shiftRes, settingsRes] = await Promise.all([
          db.from('work_shifts').select('id,name').eq('id', shiftId).eq('organization_id', orgId).eq('is_active', true).maybeSingle(),
          db.from('workspace_settings').select('timezone').eq('organization_id', orgId).maybeSingle(),
        ])
        const shift = checked(shiftRes)
        if (!shift) fail(404, 'Shift not found')
        newUserShift = {
          id: shift.id, name: shift.name,
          effectiveFrom: getLocalDate(new Date(), checked(settingsRes)?.timezone || 'Asia/Kolkata'),
        }
      }
      const id = typeof body.userId === 'string' && body.userId ? body.userId : random(16)
      if (id === admin.user_id && (body.role !== 'admin' || body.status !== 'active')) fail(400, 'You cannot disable your own admin access')
      const values: Record<string, unknown> = {
        user_id: id, name, email, role: body.role, status: body.status, organization_id: orgId, updated_at: new Date().toISOString(),
        ...(department !== undefined ? { department } : {}),
        ...(employeeCode !== undefined ? { employee_code: employeeCode } : {}),
        ...(isHr !== undefined ? { is_hr: isHr } : {}),
      }
      if (body.password) {
        const salt = random(16)
        values.password_salt = salt
        values.password_hash = await passwordHash(passwordField(body.password), salt)
      }
      if (body.userId) {
        const existing = checked(await db.from('approved_users').select('user_id,name,email,department,role,status,organization_id').eq('user_id', id).maybeSingle())
        if (!existing || existing.organization_id !== orgId) fail(404, 'User not found')
        // Prevent organization admins from modifying or hijacking super_admin accounts, and prevent self-downgrade of super_admin
        if (existing.role === 'super_admin') {
          if (admin.role !== 'super_admin') fail(403, 'Access denied')
          fail(400, 'Super admin accounts cannot be modified through organization user management')
        }
        const res = await db.from('approved_users').update(values).eq('user_id', id).eq('organization_id', orgId)
        if (res.error?.code === '23505') fail(409, 'Email already exists')
        checked(res)

        const oldEmail = String(existing.email).trim().toLowerCase()
        if (oldEmail !== email) {
          // Migrate all email-keyed chat rows so renamed users keep their chats and the old email cannot be hijacked later
          const migrationResults = await Promise.all([
            db.from('chat_conversation_members').update({ employee_email: email }).eq('organization_id', orgId).eq('employee_email', oldEmail),
            db.from('chat_messages').update({ sender_email: email }).eq('organization_id', orgId).eq('sender_email', oldEmail),
            db.from('chat_message_reactions').update({ employee_email: email }).eq('organization_id', orgId).eq('employee_email', oldEmail),
            db.from('chat_message_receipts').update({ employee_email: email }).eq('organization_id', orgId).eq('employee_email', oldEmail),
            db.from('chat_message_attachments').update({ uploader_email: email }).eq('organization_id', orgId).eq('uploader_email', oldEmail),
            db.from('chat_user_presence').update({ employee_email: email }).eq('organization_id', orgId).eq('employee_email', oldEmail),
            db.from('chat_employee_permissions').update({ employee_email: email }).eq('organization_id', orgId).eq('employee_email', oldEmail),
            db.from('chat_pending_uploads').update({ uploader_email: email }).eq('organization_id', orgId).eq('uploader_email', oldEmail),
            db.from('chat_reported_messages').update({ reported_by: email }).eq('organization_id', orgId).eq('reported_by', oldEmail),
            db.from('chat_reported_messages').update({ message_sender_email: email }).eq('organization_id', orgId).eq('message_sender_email', oldEmail),
          ])
          for (const mr of migrationResults) checked(mr)
          const dmConvs = (checked(
            await db.from('chat_conversations').select('id,direct_pair_key').eq('organization_id', orgId).eq('type', 'direct'),
          ) ?? []) as Array<{ id: string; direct_pair_key: string | null }>
          const dmUpdates: Array<Promise<{ data: unknown; error: unknown }>> = []
          for (const c of dmConvs) {
            if (!c.direct_pair_key) continue
            const parts = c.direct_pair_key.split('|')
            if (parts.length === 2 && parts.includes(oldEmail)) {
              const other = parts[0] === oldEmail ? parts[1] : parts[0]
              const nextKey = email < other ? `${email}|${other}` : `${other}|${email}`
              dmUpdates.push(
                db.from('chat_conversations').update({ direct_pair_key: nextKey }).eq('id', c.id).eq('organization_id', orgId),
              )
            }
          }
          if (dmUpdates.length > 0) {
            const dmRes = await Promise.all(dmUpdates)
            for (const r of dmRes) checked(r)
          }
          await cleanupUserCalls({ db, checked }, orgId, oldEmail)
        }

        if (body.password || body.status === 'suspended' || existing.role !== body.role) {
          checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', id).is('revoked_at', null))
          await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
            .eq('organization_id', orgId).eq('employee_id', id).in('status', ['pending', 'approved'])
          if (body.status === 'suspended') {
            await cleanupUserCalls({ db, checked }, orgId, email)
            await db.from('chat_user_presence').update({ status: 'offline', typing_conversation_id: null, typing_at: null })
              .eq('organization_id', orgId).eq('employee_email', email)
          }
        }
        await adminAudit({
          actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
          organization_id: orgId, action: 'user_updated', target_id: id,
          details: `Updated user ${email} (${body.role}, ${body.status})`,
          metadata: {
            previous: { name: existing.name, email: existing.email, department: existing.department, role: existing.role, status: existing.status },
            updated: { name, email, department: department ?? existing.department, role: body.role, status: body.status, password_reset: Boolean(body.password) },
          },
        })
      } else {
        if (!values.password_hash) fail(400, 'A password is required for a new user')
        const result = await db.from('approved_users').insert(values)
        if (result.error?.code === '23505') fail(409, 'Email already exists')
        checked(result)
        if (newUserShift) {
          const assigned = await db.from('employee_shift_assignments').insert({
            organization_id: orgId,
            user_id: id,
            shift_id: newUserShift.id,
            effective_from: newUserShift.effectiveFrom,
            effective_to: null,
            assigned_by: admin.user_id,
          })
          if (assigned.error) {
            // Take the user back out so the admin can press Save again without "Email already exists"
            await db.from('approved_users').delete().eq('user_id', id).eq('organization_id', orgId)
            checked(assigned)
          }
        }
        await adminAudit({
          actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
          organization_id: orgId, action: 'user_created', target_id: id,
          details: `Created ${body.role} user ${email}`,
          metadata: {
            name, email, department: department ?? null, role: body.role, status: body.status,
            ...(newUserShift ? { shift_id: newUserShift.id, shift_name: newUserShift.name, shift_effective_from: newUserShift.effectiveFrom } : {}),
          },
        })
      }
      if (hasTeamIdField) {
        const nowIso = new Date().toISOString()
        if (teamId) {
          checked(await db.from('team_members').upsert({
            organization_id: orgId,
            team_id: teamId,
            user_id: id,
            assigned_by: admin.user_id,
            assigned_at: nowIso,
            updated_at: nowIso,
          }, { onConflict: 'organization_id,user_id' }))
        } else {
          checked(await db.from('team_members').delete().eq('organization_id', orgId).eq('user_id', id))
        }
      }
      return { ok: true, userId: id }
    }
    if (action === 'revoke_user_sessions') {
      const targetUserId = stringField(body.userId, 'user', 128)
      const existing = checked(await db.from('approved_users').select('user_id,email,role,organization_id').eq('user_id', targetUserId).maybeSingle())
      if (!existing || existing.organization_id !== orgId) fail(404, 'User not found')
      if (existing.role === 'super_admin' && admin.role !== 'super_admin') fail(403, 'Access denied')
      checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', targetUserId).is('revoked_at', null))
      await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
        .eq('organization_id', orgId).eq('employee_id', targetUserId).in('status', ['pending', 'approved'])
      await cleanupUserCalls({ db, checked }, orgId, String(existing.email))
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'user_sessions_revoked', target_id: targetUserId,
        details: `Revoked all active sessions for ${existing.email}`,
      })
      return { ok: true }
    }
    if (action === 'delete_user') {
      const targetUserId = stringField(body.userId, 'user', 128)
      const existing = checked(await db.from('approved_users')
        .select('user_id,name,email,department,role,status,organization_id')
        .eq('user_id', targetUserId)
        .maybeSingle())
      if (!existing || existing.organization_id !== orgId) fail(404, 'User not found')
      if (existing.role === 'super_admin' && admin.role !== 'super_admin') fail(403, 'Access denied')
      if (existing.user_id === admin.user_id) fail(400, 'You cannot delete your own account')
      if (existing.role !== 'employee') fail(400, 'Only employee accounts can be deleted')

      // Lock out active sessions first so concurrent desktop requests cannot upload new data during cleanup
      const now = new Date().toISOString()
      checked(await db.from('approved_users')
        .update({ status: 'suspended', updated_at: now })
        .eq('user_id', targetUserId)
        .eq('organization_id', orgId))
      checked(await db.from('user_sessions')
        .update({ revoked_at: now })
        .eq('user_id', targetUserId)
        .is('revoked_at', null))
      checked(await db.from('live_screen_sessions')
        .update({ status: 'ended', offer: null, answer: null })
        .eq('organization_id', orgId)
        .eq('employee_id', targetUserId)
        .in('status', ['pending', 'approved']))

      let deletedImages = 0
      for (;;) {
        const shots = checked(await db.from('screenshots')
          .select('id,storage_bucket,storage_path')
          .eq('organization_id', orgId)
          .eq('user_id', targetUserId)
          .order('id')
          .limit(100)) ?? []
        if (!shots.length) break
        const paths = shots
          .filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'screenshots' && s.storage_path)
          .map((s: { storage_path: string }) => s.storage_path)
        if (paths.length) {
          const removed = await db.storage.from('screenshots').remove(paths)
          if (removed.error) throw new Error('Failed to delete employee screenshot images')
          deletedImages += paths.length
        }
        const driveIds = shots
          .filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'google_drive' && s.storage_path)
          .map((s: { storage_path: string }) => s.storage_path)
        for (let i = 0; i < driveIds.length; i += 10) {
          const chunk = driveIds.slice(i, i + 10)
          await Promise.all(chunk.map((fileId: string) => driveApi.deleteFile(fileId)))
          deletedImages += chunk.length
        }
        checked(await db.from('screenshots')
          .delete()
          .eq('organization_id', orgId)
          .eq('user_id', targetUserId)
          .in('id', shots.map((s: { id: string }) => s.id)))
      }

      // Clean up email-keyed chat & active call state (not linked by FK to approved_users)
      // Mark group memberships removed, keep DM peer membership for the remaining employee's history,
      // and tombstone direct_pair_key ('deleted:<email>:<id>') + archive the DM so a recycled email can never read old DMs
      const normalizedEmail = String(existing.email).trim().toLowerCase()
      await cleanupUserCalls({ db, checked }, orgId, normalizedEmail)
      const activeMemberships = checked(await db.from('chat_conversation_members')
        .select('id,conversation_id')
        .eq('organization_id', orgId)
        .eq('employee_email', normalizedEmail)
        .is('removed_at', null)) ?? []
      if (activeMemberships.length) {
        const convIds = [...new Set(activeMemberships.map((m: { conversation_id: string }) => m.conversation_id))]
        const convs = (checked(await db.from('chat_conversations')
          .select('id,type,direct_pair_key')
          .eq('organization_id', orgId)
          .in('id', convIds)) ?? []) as Array<{ id: string; type: string; direct_pair_key: string | null }>
        const groupIds = convs.filter((c) => c.type === 'group').map((c) => c.id)
        if (groupIds.length) {
          checked(await db.from('chat_conversation_members')
            .update({ removed_at: now })
            .eq('organization_id', orgId)
            .eq('employee_email', normalizedEmail)
            .in('conversation_id', groupIds)
            .is('removed_at', null))
        }
        const directConvs = convs.filter((c) => c.type === 'direct')
        if (directConvs.length > 0) {
          const tombstoneRes = await Promise.all(
            directConvs.map((dc) =>
              db.from('chat_conversations')
                .update({
                  direct_pair_key: `deleted:${normalizedEmail}:${dc.id}`,
                  archived_at: now,
                  updated_at: now,
                })
                .eq('id', dc.id)
                .eq('organization_id', orgId),
            ),
          )
          for (const r of tombstoneRes) checked(r)
        }
      }
      checked(await db.from('chat_user_presence')
        .delete()
        .eq('organization_id', orgId)
        .eq('employee_email', normalizedEmail))
      checked(await db.from('chat_employee_permissions')
        .delete()
        .eq('organization_id', orgId)
        .eq('employee_email', normalizedEmail))
      await db.from('admin_login_limits').delete().eq('key_hash', await digest(normalizedEmail))

      checked(await db.from('approved_users')
        .delete()
        .eq('user_id', targetUserId)
        .eq('organization_id', orgId))

      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'user_deleted', target_id: targetUserId,
        details: `Deleted employee ${existing.name} (${existing.email}) and ${deletedImages} screenshot image(s)`,
        metadata: {
          user_id: existing.user_id,
          name: existing.name,
          email: existing.email,
          department: existing.department ?? null,
          role: existing.role,
          previous_status: existing.status,
          deleted_images: deletedImages,
        },
      })
      return { ok: true, userId: targetUserId, deletedImages }
    }
    if (action === 'settings') return { settings: checked(await db.from('workspace_settings').select('*').eq('organization_id', orgId).single()) }
    if (action === 'save_settings') {
      const patch = body.settings as Record<string, unknown>
      if (!patch || typeof patch !== 'object') fail(400, 'Invalid settings')
      const previous = checked(await db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle())
      const ranges: Record<string, [number, number]> = {
        screenshot_interval_seconds: [30, 3600], screenshot_quality: [30, 100],
        screenshot_max_width: [800, 3840], sync_interval_seconds: [15, 1800], retention_days: [1, 3650],
        idle_timeout_seconds: [60, 3600],
      }
      const update: Record<string, unknown> = {}
      for (const [key, [min, max]] of Object.entries(ranges)) {
        if (patch[key] === undefined) continue
        if (!Number.isInteger(patch[key]) || Number(patch[key]) < min || Number(patch[key]) > max) fail(400, 'Invalid ' + key)
        update[key] = patch[key]
      }
      for (const key of ['working_hours_start', 'working_hours_end']) {
        if (patch[key] === undefined) continue
        if (typeof patch[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch[key])) fail(400, 'Invalid working hours')
        update[key] = patch[key]
      }
      if (patch.timezone !== undefined) {
        if (typeof patch.timezone !== 'string' || !isValidTimeZone(patch.timezone.trim())) fail(400, 'Invalid timezone')
        update.timezone = patch.timezone.trim()
      }
      if (patch.enforce_working_hours !== undefined) {
        if (typeof patch.enforce_working_hours !== 'boolean') fail(400, 'Invalid schedule setting')
        update.enforce_working_hours = patch.enforce_working_hours
      }
      if (patch.working_days !== undefined) {
        const days = ['mon','tue','wed','thu','fri','sat','sun']
        if (!Array.isArray(patch.working_days) || !patch.working_days.length || patch.working_days.some(d => !days.includes(d))) fail(400, 'Invalid working days')
        update.working_days = [...new Set(patch.working_days)]
      }
      if (patch.blocked_urls !== undefined) {
        try {
          update.blocked_urls = normalizeBlockedUrls(patch.blocked_urls)
        } catch (error) {
          fail(400, error instanceof Error ? error.message : 'Invalid blocked sites')
        }
      }
      if (Object.keys(update).length === 0) fail(400, 'No settings provided')
      update.updated_at = new Date().toISOString()
      checked(await db.from('workspace_settings').update(update).eq('organization_id', orgId))
      await adminAudit({
        actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
        organization_id: orgId, action: 'settings_updated', target_id: orgId,
        details: 'Updated workspace settings',
        metadata: { previous: previous ?? null, updated: update },
      })
      return { ok: true }
    }
    if (action === 'logs') {
      const teamCtx = admin.role === 'manager' ? await loadTeamHierarchy(db, checked, orgId) : null
      const allowedUsers = teamCtx ? getAuthorizedUserIdsForManager(admin, teamCtx) : null
      if (allowedUsers !== null && allowedUsers.size === 0) {
        return { logs: [] }
      }
      let query = db.from('employee_audit_logs').select('*').eq('organization_id', orgId)
      if (allowedUsers !== null) query = query.in('user_id', [...allowedUsers])
      if (body.eventAction != null && body.eventAction !== 'all') {
        query = query.eq('action', stringField(body.eventAction, 'event action', 64))
      }
      const rows = (checked(await query.order('timestamp', { ascending: false }).limit(500)) ?? []) as Array<{ user_id: string }>
      const scopedLogs = allowedUsers === null ? rows : rows.filter((l) => allowedUsers.has(l.user_id))
      return { logs: scopedLogs }
    }
    fail(400, 'Unknown action')
  }

  return async function serveRequest(req: Request): Promise<Response> {
    const origin = req.headers.get('origin')
    const allowedOrigin = getEnv('ADMIN_WEB_ORIGIN')
    const cors: Record<string, string> = {
      'Access-Control-Allow-Origin': allowedOrigin || '*',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    }
    if (allowedOrigin && origin && origin !== allowedOrigin) return new Response('Forbidden', { status: 403 })
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
    try {
      return Response.json(await handle(req), { headers: cors })
    } catch (err) {
      if (err instanceof Response) {
        const headers = new Headers(err.headers)
        for (const [key, value] of Object.entries(cors)) headers.set(key, value)
        return new Response(err.body, { status: err.status, headers })
      }
      console.error('admin-api request failed', err instanceof Error ? err.message : 'unknown error')
      return Response.json({ error: 'Request failed. Check the function logs.' }, { status: 500, headers: cors })
    }
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
  Deno.serve(createAdminApiHandler({ db }))
}
