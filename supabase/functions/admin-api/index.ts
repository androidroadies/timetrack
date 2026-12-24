import { createClient } from 'npm:@supabase/supabase-js@2'
import { normalizeBlockedUrls } from '../_shared/blockedUrls.ts'
import { deleteDriveFile, ensureDriveFolderPath, fetchDriveDataUrl, isGoogleDriveConfigured, uploadDriveJpeg } from '../_shared/googleDrive.ts'
import { getLocalDate, handleAttendanceAction, isValidTimeZone, localDayRangeIso, resolveEmployeeShift, syncDesktopAttendance } from './attendance.ts'
import { handleAdminChat, handleDesktopChat } from './chat.ts'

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
  pbkdf2Iterations?: number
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

const userFields = 'user_id,name,email,department,role,status,organization_id,last_login_at,created_at,updated_at'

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

  function liveScreenIceServers() {
    const configured = getEnv('LIVE_SCREEN_ICE_SERVERS')
    return configured ? JSON.parse(configured) : [{ urls: 'stun:stun.cloudflare.com:3478' }]
  }

  function chatCallIceServers() {
    const configured = getEnv('CHAT_CALL_ICE_SERVERS')
    if (configured) {
      try {
        return JSON.parse(configured)
      } catch {
        // Fall through to LIVE_SCREEN_ICE_SERVERS
      }
    }
    return liveScreenIceServers()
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
    if (raw.length > 131072 && action === 'desktop_sync') fail(413, 'Request too large')
    if (raw.length > 16384 && action !== 'desktop_upload' && action !== 'desktop_sync' && action !== 'desktop_chat') fail(413, 'Request too large')

    if (action === 'login' || action === 'desktop_login') {
      const email = stringField(body.email, 'email', 254).toLowerCase()
      const password = typeof body.password === 'string' ? body.password : ''
      if (!password || password.length > 128) fail(401, 'Invalid email or password')

      const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || ''
      if (clientIp) {
        const ipRateRes = await db.rpc('consume_rate_limit', {
          p_key: await digest('login-ip:' + clientIp),
          p_max_attempts: 30,
          p_window_minutes: 15,
        })
        if (!ipRateRes.error && ipRateRes.data === false) {
          fail(429, 'Too many attempts. Try again in 15 minutes.')
        }
      }
      const allowed = checked(await db.rpc('consume_admin_login_attempt', { p_key: await digest(email) }))
      if (!allowed) fail(429, 'Too many attempts. Try again in 15 minutes.')

      const user = checked(await db.from('approved_users').select('*').eq('email', email).maybeSingle())
      const hash = await passwordHash(password, user?.password_salt ?? '00000000000000000000000000000000')
      if (!user || !equal(hash, user.password_hash) || user.status !== 'active' ||
        (action === 'login' && user.role !== 'admin' && user.role !== 'super_admin'))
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

      const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
      const ipAllowed = checked(await db.rpc('consume_admin_login_attempt', { p_key: await digest('signup-ip:' + clientIp) }))
      if (!ipAllowed) fail(429, 'Too many signup attempts. Try again in 15 minutes.')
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
        return handleDesktopChat({ db, fail, checked, getIceServers: chatCallIceServers }, user, orgId, body)
      }
      if (action === 'desktop_live_screen') return desktopLiveScreen(user, orgId, body)
      if (action === 'desktop_logout') {
        const token = req.headers.get('authorization')!.slice(7)
        const tokenHash = await digest(token)
        checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', tokenHash))
        await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
          .eq('organization_id', orgId).eq('employee_session', tokenHash).in('status', ['pending', 'approved'])
        const devId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : null
        const devName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 100) : null
        await employeeAudit({
          user_id: user.user_id, organization_id: orgId, device_id: devId, device_name: devName,
          action: 'sign_out', details: 'Signed out from desktop app',
        })
        return { ok: true }
      }
      if (action === 'desktop_settings') {
        const settings = checked(await db.from('workspace_settings').select('*').eq('organization_id', orgId).single())
        const today = getLocalDate(new Date(), settings.timezone)
        const shift = await resolveEmployeeShift({ db, checked }, orgId, user.user_id, today)
        if (shift) {
          settings.working_hours_start = shift.start_time.slice(0, 5)
          settings.working_hours_end = shift.end_time.slice(0, 5)
          settings.working_days = shift.working_days
        }
        return { settings }
      }
      const deviceId = stringField(body.deviceId, 'device ID', 64)
      if (!/^[A-Za-z0-9_-]+$/.test(deviceId)) fail(400, 'Invalid device ID')
      const deviceName = stringField(body.deviceName, 'device name', 100)
      const os = stringField(body.os, 'OS', 100)
      if (action === 'desktop_upload') {
        const id = stringField(body.id, 'screenshot ID', 36)
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) fail(400, 'Invalid screenshot ID')
        const date = dateField(body.localDate)
        const captured = timestampField(body.capturedAt, 'capture time')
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
        const count = (value: unknown) => {
          if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 2147483647) fail(400, 'Invalid count')
          return Number(value)
        }
        const tz = stringField(body.timezone, 'timezone', 100)
        if (!isValidTimeZone(tz)) fail(400, 'Invalid timezone')
        const lastInputAt =
          typeof body.lastInputAt === 'string' && Number.isFinite(Date.parse(body.lastInputAt))
            ? new Date(Date.parse(body.lastInputAt)).toISOString()
            : null
        const activity = { user_id: user.user_id, organization_id: orgId, device_id: deviceId, device_name: deviceName, os,
          local_date: date, timezone: tz,
          monitored_seconds: count(body.monitoredSeconds),
          idle_seconds: body.idleSeconds === undefined ? 0 : count(body.idleSeconds),
          active_input_seconds: body.activeInputSeconds === undefined ? 0 : count(body.activeInputSeconds),
          manual_pause_seconds: count(body.manualPauseSeconds),
          system_pause_seconds: count(body.systemPauseSeconds), screenshots_count: count(body.screenshotsCount),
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
        const segments = []
        if (Array.isArray(body.segments) && body.segments.length <= 100) {
          for (const segment of body.segments) {
            if (!segment || typeof segment !== 'object' || !['monitoring','paused_manual','paused_system','idle'].includes(segment.type) ||
              !Number.isFinite(Date.parse(segment.start_at)) || (segment.end_at && !Number.isFinite(Date.parse(segment.end_at)))) fail(400, 'Invalid segment')
            if (segment.end_at && Date.parse(segment.end_at) < Date.parse(segment.start_at)) fail(400, 'Invalid segment interval')
            const segmentId = await digest(orgId + ':' + user.user_id + ':' + deviceId + ':' + stringField(segment.id, 'segment ID', 128))
            const normalized = { id: segmentId, user_id: user.user_id, organization_id: orgId, device_id: deviceId, local_date: date,
              type: segment.type, start_at: segment.start_at, end_at: segment.end_at || null,
              duration_seconds: count(segment.duration_seconds), reason: typeof segment.reason === 'string' ? segment.reason.slice(0, 100) : null }
            const pauseReason = segment.pause_reason === undefined ? null : stringField(segment.pause_reason, 'pause reason', 500)
            if (pauseReason && (normalized.type !== 'paused_manual' || normalized.reason !== 'user_paused')) fail(400, 'Invalid manual pause')
            if (pauseReason) pauseReasons.set(segmentId, pauseReason)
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
            const rawLogKey = String(log.id || `${winStart}:${log.appName || ''}:${log.url || ''}`).slice(0, 240)
            const ownedLogId = await digest(`${orgId}:${user.user_id}:${deviceId}:app:${rawLogKey}`)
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
              url: log.url ? String(log.url).slice(0, 500) : null,
              duration_seconds: count(log.durationSeconds),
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
          if (appLogRes.error) console.error('application_logs upsert error:', appLogRes.error.message)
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
          })
        } catch (err) {
          console.error('syncDesktopAttendance error:', err instanceof Error ? err.message : 'unknown')
        }
        return { ok: true }
      }
      fail(400, 'Unknown desktop action')
    }

    // Attendance actions check their own roles, including employee sessions from the desktop app.
    const attendanceResult = await handleAttendanceAction(String(action ?? ''), body, req, { db, authenticate, resolveOrgId, adminAudit, fail, checked })
    if (attendanceResult !== undefined) return attendanceResult

    const admin = await authenticate(req, ['admin', 'super_admin'])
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
      const storageConfig = body.storageConfig && typeof body.storageConfig === 'object' && !Array.isArray(body.storageConfig)
        ? body.storageConfig as Record<string, unknown> : {}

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
      if (body.storageConfig && typeof body.storageConfig === 'object' && !Array.isArray(body.storageConfig)) update.storage_config = body.storageConfig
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
          .eq('organization_id', orgId).range(offset, offset + 99))
        if (!shots || !shots.length) break
        const paths = shots.filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'screenshots' && s.storage_path).map((s: { storage_path: string }) => s.storage_path)
        if (paths.length) {
          const removed = await db.storage.from('screenshots').remove(paths)
          if (removed.error) throw new Error('Failed to delete organization screenshot images')
          deletedImages += paths.length
        }
        const driveIds = shots.filter((s: { storage_bucket: string; storage_path: string }) => s.storage_bucket === 'google_drive' && s.storage_path).map((s: { storage_path: string }) => s.storage_path)
        for (const fileId of driveIds) {
          await driveApi.deleteFile(fileId)
          deletedImages += 1
        }
        if (shots.length < 100) break
        offset += 100
      }

      // Clean up organization chat attachment files from Storage before cascade-deleting DB rows
      for (let offset = 0; ; ) {
        const atts = checked(await db.from('chat_message_attachments').select('storage_path')
          .eq('organization_id', orgId).range(offset, offset + 99)) ?? []
        if (!atts.length) break
        const attPaths = atts.map((a: { storage_path: string }) => a.storage_path).filter(Boolean)
        if (attPaths.length) {
          await db.storage.from('chat-attachments').remove(attPaths)
        }
        if (atts.length < 100) break
        offset += 100
      }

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

    // --- Organization-Scoped Admin Actions ---
    const orgId = resolveOrgId(admin, body.organizationId)
    if (action === 'live_screen') return adminLiveScreen(admin, orgId, body)
    if (action === 'admin_chat') return handleAdminChat({ db, fail, checked, adminAudit }, admin, orgId, body)

    if (action === 'dashboard') {
      const settings = checked(await db.from('workspace_settings').select('*').eq('organization_id', orgId).single())
      const today = body.date == null ? getLocalDate(new Date(), settings.timezone) : dateField(body.date)
      let usersQuery = db.from('approved_users').select(userFields).eq('organization_id', orgId)
      if (admin.role !== 'super_admin') usersQuery = usersQuery.neq('role', 'super_admin')
      const [users, devices, activities, segments, usage] = await Promise.all([
        usersQuery.order('name').limit(1000),
        db.from('device_status').select('*').eq('organization_id', orgId).order('last_seen', { ascending: false }).limit(2000),
        db.from('daily_activities').select('*').eq('organization_id', orgId).eq('local_date', today).limit(2000),
        db.from('time_segments').select('*').eq('organization_id', orgId).eq('local_date', today).order('start_at', { ascending: false }).limit(500),
        body.includeUsage === true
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
      const deviceRows = checked(devices) ?? []
      const pausedDeviceKeys = new Set(
        deviceRows
          .filter((d: { status: string }) => d.status === 'paused_manual')
          .map((d: { user_id: string; device_id: string }) => `${d.user_id}:${d.device_id}`),
      )
      const pauseReasonMap = new Map<string, string>()
      if (pausedDeviceKeys.size > 0) {
        const pauseLogs = checked(
          await db.from('employee_audit_logs')
            .select('user_id,device_id,details')
            .eq('organization_id', orgId)
            .eq('action', 'manual_pause')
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
      if (usage?.error) console.error('Daily usage summary:', usage.error.message)
      return {
        settings, users: checked(users), devices: enrichedDevices, activities: checked(activities),
        segments: checked(segments), date: today, usage: usage?.data ?? null,
      }
    }
    if (action === 'report') {
      const start = dateField(body.startDate), end = dateField(body.endDate)
      if (end < start || Date.parse(end) - Date.parse(start) > 89 * 86400000) fail(400, 'Choose a range of up to 90 days')
      const userId = body.userId === undefined ? undefined : stringField(body.userId, 'user', 128)
      if (userId) {
        const target = checked(await db.from('approved_users').select('user_id,organization_id').eq('user_id', userId).maybeSingle())
        if (!target || target.organization_id !== orgId) fail(403, 'Access denied')
      }
      const rows = []
      let total = 0
      for (let offset = 0; ;) {
        let query = db.from('daily_activities').select('*, employee:approved_users!daily_activities_user_id_fkey(name,email)',
          offset === 0 ? { count: 'exact' } : undefined)
          .eq('organization_id', orgId)
          .gte('local_date', start).lte('local_date', end)
        if (userId) query = query.eq('user_id', userId)
        const result = await query
          .order('local_date').order('user_id').order('device_id').range(offset, offset + 999)
        const page = checked(result) ?? []
        if (offset === 0) {
          total = result.count ?? 0
          if (total > 10000) fail(400, 'Report exceeds 10,000 rows. Choose a shorter range.')
        }
        rows.push(...page.map(({ employee, ...row }: { employee?: { name?: string; email?: string }; [key: string]: unknown }) => ({ ...row, employee_name: employee?.name, employee_email: employee?.email })))
        offset += page.length
        if (!page.length || offset >= total) break
      }
      return { rows, startDate: start, endDate: end }
    }
    if (action === 'gallery') {
      const userId = stringField(body.userId, 'user', 128)
      const targetUser = checked(await db.from('approved_users').select('user_id,organization_id').eq('user_id', userId).maybeSingle())
      if (!targetUser || targetUser.organization_id !== orgId) fail(403, 'Access denied')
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
      let query = db.from('approved_users').select(userFields).eq('organization_id', orgId)
      if (admin.role !== 'super_admin') query = query.neq('role', 'super_admin')
      return { users: checked(await query.order('name').limit(1000)) }
    }
    if (action === 'save_user') {
      const name = stringField(body.name, 'name', 100)
      const email = stringField(body.email, 'email', 254).toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Invalid email')
      if (body.role !== 'admin' && body.role !== 'employee') fail(400, 'Invalid role')
      if (body.status !== 'active' && body.status !== 'suspended') fail(400, 'Invalid status')
      const department = body.department === undefined
        ? undefined
        : (typeof body.department === 'string' && body.department.trim() ? body.department.trim().slice(0, 100) : null)
      const id = typeof body.userId === 'string' && body.userId ? body.userId : random(16)
      if (id === admin.user_id && (body.role !== 'admin' || body.status !== 'active')) fail(400, 'You cannot disable your own admin access')
      const values: Record<string, unknown> = {
        user_id: id, name, email, role: body.role, status: body.status, organization_id: orgId, updated_at: new Date().toISOString(),
        ...(department !== undefined ? { department } : {}),
      }
      if (body.password) {
        const salt = random(16)
        values.password_salt = salt
        values.password_hash = await passwordHash(passwordField(body.password), salt)
      }
      if (body.userId) {
        const existing = checked(await db.from('approved_users').select('user_id,name,email,department,role,status,organization_id').eq('user_id', id).maybeSingle())
        if (!existing || existing.organization_id !== orgId) fail(404, 'User not found')
        // Prevent organization admins from modifying or hijacking super_admin accounts
        if (existing.role === 'super_admin' && admin.role !== 'super_admin') fail(403, 'Access denied')
        const res = await db.from('approved_users').update(values).eq('user_id', id).eq('organization_id', orgId)
        if (res.error?.code === '23505') fail(409, 'Email already exists')
        checked(res)
        if (body.password || body.status === 'suspended' || existing.role !== body.role) {
          checked(await db.from('user_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', id).is('revoked_at', null))
          await db.from('live_screen_sessions').update({ status: 'ended', offer: null, answer: null })
            .eq('organization_id', orgId).eq('employee_id', id).in('status', ['pending', 'approved'])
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
        await adminAudit({
          actor_user_id: admin.user_id, actor_email: admin.email, actor_role: admin.role,
          organization_id: orgId, action: 'user_created', target_id: id,
          details: `Created ${body.role} user ${email}`,
          metadata: { name, email, department: department ?? null, role: body.role, status: body.status },
        })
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
        for (const fileId of driveIds) {
          await driveApi.deleteFile(fileId)
          deletedImages += 1
        }
        checked(await db.from('screenshots')
          .delete()
          .eq('organization_id', orgId)
          .eq('user_id', targetUserId)
          .in('id', shots.map((s: { id: string }) => s.id)))
      }

      // Clean up email-keyed chat state (not linked by FK to approved_users)
      const normalizedEmail = String(existing.email).trim().toLowerCase()
      const activeMemberships = checked(await db.from('chat_conversation_members')
        .select('id,conversation_id')
        .eq('organization_id', orgId)
        .eq('employee_email', normalizedEmail)
        .is('removed_at', null)) ?? []
      if (activeMemberships.length) {
        const convIds = [...new Set(activeMemberships.map((m: { conversation_id: string }) => m.conversation_id))]
        const groupConvs = checked(await db.from('chat_conversations')
          .select('id')
          .eq('organization_id', orgId)
          .eq('type', 'group')
          .in('id', convIds)) ?? []
        const groupIds = groupConvs.map((c: { id: string }) => c.id)
        if (groupIds.length) {
          checked(await db.from('chat_conversation_members')
            .update({ removed_at: now })
            .eq('organization_id', orgId)
            .eq('employee_email', normalizedEmail)
            .in('conversation_id', groupIds)
            .is('removed_at', null))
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
      let query = db.from('employee_audit_logs').select('*').eq('organization_id', orgId)
      if (body.eventAction != null && body.eventAction !== 'all') {
        query = query.eq('action', stringField(body.eventAction, 'event action', 64))
      }
      return { logs: checked(await query.order('timestamp', { ascending: false }).limit(500)) }
    }
    if (action === 'alerts') {
      const userId = body.userId ? stringField(body.userId, 'user', 128) : undefined
      const date = body.date ? dateField(body.date) : undefined
      const [orgUsersRes, settingsRes] = await Promise.all([
        db.from('approved_users').select('user_id,name,email').eq('organization_id', orgId),
        db.from('workspace_settings').select('timezone').eq('organization_id', orgId).maybeSingle(),
      ])
      const orgUsers = checked(orgUsersRes) ?? []
      const tz = checked(settingsRes)?.timezone || 'Asia/Kolkata'
      const userMap = new Map(orgUsers.map((u: { user_id: string; name: string; email: string }) => [u.user_id, u]))
      if (userId && !userMap.has(userId)) fail(403, 'Access denied')

      let usbQuery = db.from('usb_events')
        .select('id,timestamp,user_id,device_id,device_name,drive_letter,volume_label,serial_number')
        .eq('organization_id', orgId)
        .eq('event_type', 'connected')
      if (userId) usbQuery = usbQuery.eq('user_id', userId)
      if (date) {
        const { startIso, nextDayStartIso } = localDayRangeIso(date, tz)
        usbQuery = usbQuery.gte('timestamp', startIso).lt('timestamp', nextDayStartIso)
      }

      let appQuery = db.from('application_logs')
        .select('id,user_id,device_id,local_date,window_start,app_name,window_title,url,created_at')
        .eq('organization_id', orgId)
        .not('url', 'is', null)
        .neq('url', '')
      if (userId) appQuery = appQuery.eq('user_id', userId)
      if (date) appQuery = appQuery.eq('local_date', date)

      const [usbRowsRes, appRowsRes] = await Promise.all([
        usbQuery.order('timestamp', { ascending: false }).limit(200),
        appQuery.order('window_start', { ascending: false }).limit(200),
      ])
      const usbRows = checked(usbRowsRes) ?? []
      const appRows = (checked(appRowsRes) ?? []) as Array<{
        id: string; user_id: string; device_id: string; local_date: string;
        window_start: string; app_name: string; window_title: string | null;
        url: string | null; created_at: string;
      }>

      const seen = new Set<string>()
      const alerts = [
        ...usbRows.map((row: {
          id: string; timestamp: string; user_id: string; device_id: string;
          device_name: string | null; drive_letter: string | null;
          volume_label: string | null; serial_number: string | null;
        }) => {
          const emp = userMap.get(row.user_id) as { name: string; email: string } | undefined
          const label = row.volume_label || row.device_name || 'USB Drive'
          const parts = [row.drive_letter ? `Drive ${row.drive_letter}` : '', row.device_name && row.device_name !== label ? row.device_name : '', row.serial_number ? `SN: ${row.serial_number}` : ''].filter(Boolean)
          return {
            dedupeKey: `${row.user_id}:usb:${(row.serial_number || row.device_id || row.device_name || label).toLowerCase()}`,
            id: `usb_${row.id}`,
            type: 'usb_connected' as const,
            timestamp: row.timestamp,
            userId: row.user_id,
            employeeName: emp?.name || row.user_id,
            employeeEmail: emp?.email || '',
            title: `USB Connected: ${label}`,
            detail: parts.join(' • ') || 'USB storage device connected',
            appName: null as string | null,
            url: null as string | null,
            driveLetter: row.drive_letter,
            deviceName: row.device_name,
          }
        }),
        ...appRows.map(row => {
          const emp = userMap.get(row.user_id) as { name: string; email: string } | undefined
          let host = row.url || ''
          try {
            host = new URL(row.url!.startsWith('http') ? row.url! : `https://${row.url}`).hostname.replace(/^www\./, '')
          } catch { /* keep raw url */ }
          return {
            dedupeKey: `${row.user_id}:web:${host.toLowerCase()}`,
            id: `web_${row.id}`,
            type: 'new_website' as const,
            timestamp: row.window_start || row.created_at,
            userId: row.user_id,
            employeeName: emp?.name || row.user_id,
            employeeEmail: emp?.email || '',
            title: `Website Opened: ${host}`,
            detail: row.window_title ? `${row.app_name} — ${row.window_title}` : row.app_name,
            appName: row.app_name,
            url: row.url,
            driveLetter: null as string | null,
            deviceName: null as string | null,
          }
        }),
      ]
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .filter(item => {
          if (seen.has(item.dedupeKey)) return false
          seen.add(item.dedupeKey)
          return true
        })
        .map(({ dedupeKey: _dedupeKey, ...rest }) => rest)
        .slice(0, 300)

      return { alerts }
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
