import { cleanupUserCalls, handleDesktopChatCall, loadActiveCallsForUser } from './chatCalls.ts'

export interface ChatActor {
  user_id: string
  email: string
  name?: string
  role: string
  status: string
  organization_id: string | null
}

// Minimal structural type compatible with @supabase/supabase-js in Deno & mocks in Vitest
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ChatDbClient = any

export interface ChatHelpers {
  db: ChatDbClient
  fail: (status: number, message: string) => never
  checked: <T>(result: { data: T; error: unknown }) => T
  getIceServers?: () => Array<{ urls: string | string[]; username?: string; credential?: string }>
  adminAudit?: (entry: {
    actor_user_id: string
    actor_email: string
    actor_role: string
    organization_id?: string | null
    action: string
    target_id?: string | null
    details?: string | null
    metadata?: Record<string, unknown>
  }) => Promise<void>
}

const DEFAULT_ALLOWED_EXTS = [
  'jpg', 'jpeg', 'png', 'webp',
  'pdf', 'doc', 'docx', 'txt',
  'xls', 'xlsx', 'csv',
  'ppt', 'pptx',
  'zip',
  'mp3', 'wav', 'mp4',
]

const BLOCKED_EXTS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'msi', 'dll', 'scr', 'com', 'pif', 'jar', 'app', 'dmg',
  'svg', 'html', 'htm', 'xhtml', 'xml', 'php', 'phtml', 'shtml', 'hta',
])

const ALLOWED_MIME_BY_EXT: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  txt: ['text/plain'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  csv: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  zip: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
  mp3: ['audio/mpeg'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp4: ['video/mp4'],
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function sanitizeChatContent(input: string): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'))
    .trim()
}

function normEmail(email: string): string {
  return email.trim().toLowerCase()
}

function extractSubMsMicros(iso: string): number {
  const match = /\.(\d+)/.exec(iso)
  if (!match) return 0
  const padded = match[1].padEnd(6, '0').slice(0, 6)
  return Number.parseInt(padded.slice(3, 6), 10) || 0
}

function compareIsoTimestamps(a: string | null | undefined, b: string | null | undefined): number {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  const msA = Date.parse(a)
  const msB = Date.parse(b)
  if (Number.isFinite(msA) && Number.isFinite(msB)) {
    if (msA !== msB) return msA < msB ? -1 : 1
    const subA = extractSubMsMicros(a)
    const subB = extractSubMsMicros(b)
    if (subA !== subB) return subA < subB ? -1 : 1
    return 0
  }
  return a < b ? -1 : a > b ? 1 : 0
}

function formatMessagePreview(content: string | null | undefined, messageType?: string | null): string {
  const clean = typeof content === 'string' ? content.trim() : ''
  if (messageType === 'file') {
    return (clean ? `Shared file: ${clean}` : 'Shared a file').slice(0, 120)
  }
  return clean.slice(0, 120)
}

function extractMentionsFromContent(
  content: string,
  members: Array<{ email: string; name: string }>,
  actorEmail: string,
  isGroup: boolean,
  explicitMentions: string[],
): string[] {
  const found = new Set<string>(explicitMentions.map(normEmail).filter(Boolean))
  if (!content.includes('@')) return [...found].slice(0, 50)

  const others = members.filter((m) => normEmail(m.email) !== actorEmail)
  if (isGroup && /(^|[\s(])@(all|everyone)\b/i.test(content)) {
    for (const m of others) found.add(normEmail(m.email))
  }

  const lowerContent = content.toLowerCase()
  const tokenRegex = /(^|[\s(])@([a-zA-Z0-9._+-]+(?:@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})?)/g
  const tokens = new Set<string>()
  let match: RegExpExecArray | null
  while ((match = tokenRegex.exec(content)) !== null) {
    tokens.add(match[2].toLowerCase())
  }

  for (const m of others) {
    const email = normEmail(m.email)
    const localPart = email.split('@')[0] ?? ''
    const fullName = (m.name || '').trim().toLowerCase()
    const firstName = fullName.split(/\s+/)[0] ?? ''
    const compactName = fullName.replace(/\s+/g, '')

    if (
      tokens.has(email) ||
      (localPart && tokens.has(localPart)) ||
      (firstName && tokens.has(firstName)) ||
      (compactName && tokens.has(compactName)) ||
      (fullName.includes(' ') && lowerContent.includes(`@${fullName}`))
    ) {
      found.add(email)
    }
  }

  return [...found].slice(0, 50)
}

function directPairKey(emailA: string, emailB: string): string {
  const a = normEmail(emailA)
  const b = normEmail(emailB)
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function extractExt(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  if (idx <= 0 || idx === fileName.length - 1) return ''
  return fileName.slice(idx + 1).toLowerCase().trim()
}

function sanitizeFileName(fileName: string): string {
  return fileName
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120) || 'attachment'
}

function decodeBase64(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function validateMagicBytes(ext: string, bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null
  if (ext === 'png' && !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
    return 'File content does not match PNG signature'
  }
  if ((ext === 'jpg' || ext === 'jpeg') && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    return 'File content does not match JPEG signature'
  }
  if (ext === 'webp' && !(bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) {
    return 'File content does not match WEBP signature'
  }
  if (ext === 'pdf' && !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    return 'File content does not match PDF signature'
  }
  if ((ext === 'zip' || ext === 'docx' || ext === 'xlsx' || ext === 'pptx') && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    return `File content does not match ${ext.toUpperCase()} archive signature`
  }
  // Reject Windows PE executables disguised as any other extension
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return 'Executable binary content is not allowed'
  }
  return null
}

function derivePresenceStatus(row: { status?: string; last_seen_at?: string | null } | undefined): 'online' | 'away' | 'offline' {
  if (!row || !row.last_seen_at) return 'offline'
  const ageMs = Date.now() - Date.parse(row.last_seen_at)
  if (!Number.isFinite(ageMs) || ageMs > 90_000) return 'offline'
  if (row.status === 'online') return 'online'
  if (row.status === 'away') return 'away'
  return 'offline'
}

async function getOrgChatSettings(ctx: ChatHelpers, orgId: string) {
  const existing = ctx.checked(
    await ctx.db.from('chat_org_settings').select('*').eq('organization_id', orgId).maybeSingle(),
  )
  if (existing) {
    return {
      ...existing,
      allow_calls: existing.allow_calls !== false,
      allow_video_calls: existing.allow_video_calls !== false,
    }
  }
  const defaults = {
    organization_id: orgId,
    chat_enabled: true,
    allow_group_creation: true,
    allow_file_sharing: true,
    allow_calls: true,
    allow_video_calls: true,
    max_file_size_bytes: 26214400,
    allowed_file_types: DEFAULT_ALLOWED_EXTS,
    message_retention_days: 365,
    allow_after_hours: true,
    notification_policy: 'all',
    moderation_enabled: false,
  }
  const inserted = await ctx.db.from('chat_org_settings').upsert(defaults).select('*').maybeSingle()
  return {
    ...(inserted.data ?? defaults),
    allow_calls: (inserted.data ?? defaults).allow_calls !== false,
    allow_video_calls: (inserted.data ?? defaults).allow_video_calls !== false,
  }
}

async function getEmployeeChatPerms(ctx: ChatHelpers, orgId: string, email: string) {
  const existing = ctx.checked(
    await ctx.db
      .from('chat_employee_permissions')
      .select('*')
      .eq('employee_email', email)
      .eq('organization_id', orgId)
      .maybeSingle(),
  )
  if (existing) {
    return {
      ...existing,
      can_make_calls: existing.can_make_calls !== false,
    }
  }
  return {
    employee_email: email,
    organization_id: orgId,
    chat_enabled: true,
    can_create_groups: true,
    can_share_files: true,
    can_make_calls: true,
    dnd_enabled: false,
    show_previews: true,
    sound_enabled: true,
  }
}

async function loadOrgUsersMap(ctx: ChatHelpers, orgId: string) {
  const [usersRes, presencesRes] = await Promise.all([
    ctx.db
      .from('approved_users')
      .select('user_id,name,email,role,organization_id,status')
      .eq('organization_id', orgId)
      .neq('role', 'super_admin')
      .order('name', { ascending: true }),
    ctx.db
      .from('chat_user_presence')
      .select('employee_email,status,last_seen_at,typing_conversation_id,typing_at')
      .eq('organization_id', orgId),
  ])

  const users = (ctx.checked(usersRes) ?? []) as Array<{
    user_id: string
    name: string
    email: string
    role: string
    organization_id: string
    status: string
  }>

  const presences = (ctx.checked(presencesRes) ?? []) as Array<{
    employee_email: string
    status: string
    last_seen_at: string | null
    typing_conversation_id: string | null
    typing_at: string | null
  }>

  const presenceByEmail = new Map(presences.map((p) => [normEmail(p.employee_email), p]))
  const byEmail = new Map<string, {
    id: string
    user_id: string
    name: string
    email: string
    role: string
    organization_id: string
    status: string
    presence: 'online' | 'away' | 'offline'
    last_seen_at: string | null
  }>()

  for (const u of users) {
    const email = normEmail(u.email)
    const p = presenceByEmail.get(email)
    byEmail.set(email, {
      id: email,
      user_id: u.user_id,
      name: u.name,
      email,
      role: u.role,
      organization_id: u.organization_id,
      status: u.status,
      presence: derivePresenceStatus(p),
      last_seen_at: p?.last_seen_at ?? null,
    })
  }

  return { byEmail, presenceByEmail, presences }
}

async function requireActiveMembership(
  ctx: ChatHelpers,
  orgId: string,
  actorEmail: string,
  conversationId: string,
) {
  if (!UUID_RE.test(conversationId)) ctx.fail(400, 'Invalid conversation ID')
  const conv = ctx.checked(
    await ctx.db
      .from('chat_conversations')
      .select('*')
      .eq('id', conversationId)
      .eq('organization_id', orgId)
      .maybeSingle(),
  )
  if (!conv) ctx.fail(403, 'Conversation not found in your organisation')

  const member = ctx.checked(
    await ctx.db
      .from('chat_conversation_members')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('organization_id', orgId)
      .eq('employee_email', actorEmail)
      .is('removed_at', null)
      .maybeSingle(),
  )
  if (!member) ctx.fail(403, 'You are not a member of this conversation')
  if (conv.type === 'direct' && String(conv.direct_pair_key ?? '').startsWith(`deleted:${actorEmail}:`)) {
    ctx.fail(403, 'You are not a member of this conversation')
  }
  return { conv, member }
}

function sanitizeHttpsUrl(value: unknown, maxLen = 500): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLen) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return null
    return parsed.toString().slice(0, maxLen)
  } catch {
    return null
  }
}

async function signAttachmentUrl(ctx: ChatHelpers, storagePath: string): Promise<string | null> {
  try {
    const res = await ctx.db.storage.from('chat-attachments').createSignedUrl(storagePath, 3600)
    return res?.data?.signedUrl ?? null
  } catch {
    return null
  }
}

async function signAttachmentUrlsBatch(ctx: ChatHelpers, storagePaths: string[]): Promise<Map<string, string | null>> {
  const uniquePaths = [...new Set(storagePaths.filter(Boolean))]
  const result = new Map<string, string | null>()
  if (uniquePaths.length === 0) return result
  const bucket = ctx.db.storage.from('chat-attachments')
  if (typeof bucket.createSignedUrls === 'function') {
    try {
      const batchRes = await bucket.createSignedUrls(uniquePaths, 3600)
      if (Array.isArray(batchRes?.data)) {
        for (const item of batchRes.data) {
          if (item?.path) result.set(String(item.path), item.signedUrl ?? null)
        }
        return result
      }
    } catch {
      // Fall back to individual signing
    }
  }
  await Promise.all(
    uniquePaths.map(async (p) => {
      result.set(p, await signAttachmentUrl(ctx, p))
    }),
  )
  return result
}

async function deleteConversationStorageFiles(ctx: ChatHelpers, orgId: string, conversationId: string): Promise<void> {
  try {
    for (let offset = 0; ;) {
      const atts = (ctx.checked(
        await ctx.db
          .from('chat_message_attachments')
          .select('storage_path')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .order('id')
          .range(offset, offset + 99),
      ) ?? []) as Array<{ storage_path: string }>
      if (!atts.length) break
      const paths = atts.map((a) => a.storage_path).filter(Boolean)
      if (paths.length) {
        await ctx.db.storage.from('chat-attachments').remove(paths)
      }
      if (atts.length < 100) break
      offset += 100
    }
  } catch {
    // Best-effort storage cleanup when storage bucket is unavailable in minimal test mocks
  }
}

async function resolveVerifiedTypingConversationId(
  ctx: ChatHelpers,
  orgId: string,
  actorEmail: string,
  rawConversationId: unknown,
  knownMemberConvIds?: Set<string>,
): Promise<string | null> {
  if (typeof rawConversationId !== 'string' || !UUID_RE.test(rawConversationId)) return null
  if (knownMemberConvIds) {
    return knownMemberConvIds.has(rawConversationId) ? rawConversationId : null
  }
  const membership = ctx.checked(
    await ctx.db
      .from('chat_conversation_members')
      .select('conversation_id')
      .eq('conversation_id', rawConversationId)
      .eq('organization_id', orgId)
      .eq('employee_email', actorEmail)
      .is('removed_at', null)
      .maybeSingle(),
  )
  return membership ? rawConversationId : null
}

export async function handleDesktopChat(
  ctx: ChatHelpers,
  actor: ChatActor,
  orgId: string,
  body: Record<string, unknown>,
) {
  const actorEmail = normEmail(actor.email)
  const operation = typeof body.operation === 'string' ? body.operation.trim() : ''
  const orgSettings = await getOrgChatSettings(ctx, orgId)
  const myPerms = await getEmployeeChatPerms(ctx, orgId, actorEmail)

  if (operation.startsWith('call_')) {
    return handleDesktopChatCall(
      {
        ctx,
        actor,
        orgId,
        orgSettings,
        myPerms,
        requireActiveMembership,
        loadUserNames: async (c, o) => {
          const { byEmail } = await loadOrgUsersMap(c, o)
          const map = new Map<string, string>()
          for (const [email, user] of byEmail.entries()) {
            if (user.status === 'active') map.set(email, user.name)
          }
          return map
        },
        getIceServers: () => ctx.getIceServers?.() ?? [{ urls: 'stun:stun.cloudflare.com:3478' }],
      },
      operation,
      body,
    )
  }

  if (operation === 'bootstrap' || operation === 'sync') {
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
      return {
        me: {
          id: actorEmail,
          user_id: actor.user_id,
          name: actor.name ?? actorEmail,
          email: actorEmail,
          role: actor.role,
          organization_id: orgId,
          status: actor.status,
          presence: 'offline',
        },
        orgSettings,
        myPermissions: myPerms,
        employees: [],
        conversations: [],
        totalUnread: 0,
        typingByConv: {},
        activeCallsByConv: {},
        incomingCalls: [],
      }
    }

    const myMemberships = (ctx.checked(
      await ctx.db
        .from('chat_conversation_members')
        .select('*')
        .eq('employee_email', actorEmail)
        .eq('organization_id', orgId)
        .is('removed_at', null),
    ) ?? []) as Array<Record<string, unknown>>

    const convIds = myMemberships.map((m) => String(m.conversation_id))
    const myConvIdSet = new Set(convIds)

    // Heartbeat presence passively on sync unless explicitly skipped; validate typingConversationId against active memberships
    const presencePromise = body.skipPresence !== true
      ? (async () => {
        const verifiedTypingConv = await resolveVerifiedTypingConversationId(
          ctx,
          orgId,
          actorEmail,
          body.typingConversationId,
          myConvIdSet,
        )
        await ctx.db.from('chat_user_presence').upsert({
          employee_email: actorEmail,
          organization_id: orgId,
          status: 'online',
          last_seen_at: new Date().toISOString(),
          typing_conversation_id: verifiedTypingConv,
          typing_at: verifiedTypingConv ? new Date().toISOString() : null,
        })
      })()
      : Promise.resolve()

    const [, { byEmail, presences }, convData] = await Promise.all([
      presencePromise,
      loadOrgUsersMap(ctx, orgId),
      convIds.length > 0
        ? Promise.all([
          ctx.db
            .from('chat_conversations')
            .select('*')
            .in('id', convIds)
            .eq('organization_id', orgId),
          ctx.db
            .from('chat_conversation_members')
            .select('*')
            .in('conversation_id', convIds)
            .eq('organization_id', orgId)
            .is('removed_at', null),
          ctx.db
            .from('chat_messages')
            .select('id,conversation_id,sender_email,content,message_type,mentions,created_at,deleted_at')
            .in('conversation_id', convIds)
            .eq('organization_id', orgId)
            .is('deleted_at', null)
            .order('created_at', { ascending: false })
            .limit(1000),
        ])
        : Promise.resolve(null),
    ])

    const employees = [...byEmail.values()].filter((u) => u.status === 'active' && u.email !== actorEmail)

    let conversations: Array<Record<string, unknown>> = []
    let totalUnread = 0
    const convMemberEmails = new Map<string, Set<string>>()

    if (convData) {
      const rawConvRows = (ctx.checked(convData[0]) ?? []) as Array<Record<string, unknown>>
      // Exclude direct conversations tombstoned when a previous user with this recycled email was deleted
      const convRows = rawConvRows.filter(
        (c) => !(c.type === 'direct' && String(c.direct_pair_key ?? '').startsWith(`deleted:${actorEmail}:`)),
      )
      const visibleConvIds = new Set(convRows.map((c) => String(c.id)))
      const allMembers = ((ctx.checked(convData[1]) ?? []) as Array<Record<string, unknown>>).filter((m) =>
        visibleConvIds.has(String(m.conversation_id)),
      )
      const recentMsgs = ((ctx.checked(convData[2]) ?? []) as Array<{
        id: string
        conversation_id: string
        sender_email: string
        content?: string | null
        message_type?: string | null
        mentions?: string[] | null
        created_at: string
      }>).filter((m) => visibleConvIds.has(m.conversation_id))

      const myMemMap = new Map(myMemberships.map((m) => [String(m.conversation_id), m]))
      const membersByConv = new Map<string, Array<Record<string, unknown>>>()
      for (const m of allMembers) {
        const cid = String(m.conversation_id)
        const list = membersByConv.get(cid)
        if (list) list.push(m)
        else membersByConv.set(cid, [m])
        let emailSet = convMemberEmails.get(cid)
        if (!emailSet) {
          emailSet = new Set<string>()
          convMemberEmails.set(cid, emailSet)
        }
        emailSet.add(normEmail(String(m.employee_email)))
      }
      const msgsByConv = new Map<string, typeof recentMsgs>()
      for (const msg of recentMsgs) {
        const list = msgsByConv.get(msg.conversation_id)
        if (list) list.push(msg)
        else msgsByConv.set(msg.conversation_id, [msg])
      }
      const nowMs = Date.now()

      conversations = convRows
        .map((c) => {
          const cid = String(c.id)
          const myMem = myMemMap.get(cid)
          const lastReadAt = myMem?.last_read_at ? String(myMem.last_read_at) : null
          const joinedAt = myMem?.joined_at ? String(myMem.joined_at) : null
          const convMsgs = msgsByConv.get(cid) ?? []
          const latestMsg = convMsgs[0] ?? null
          let unreadFromMsgs = 0
          let latestUnreadMsg: (typeof recentMsgs)[number] | null = null
          let latestMentionMsg: (typeof recentMsgs)[number] | null = null

          for (const msg of convMsgs) {
            if (normEmail(msg.sender_email) === actorEmail) continue
            if (c.type === 'group' && myMem?.role !== 'owner' && joinedAt && compareIsoTimestamps(msg.created_at, joinedAt) < 0) {
              continue
            }
            if (!lastReadAt || compareIsoTimestamps(msg.created_at, lastReadAt) > 0) {
              unreadFromMsgs += 1
              if (!latestUnreadMsg) latestUnreadMsg = msg
              const msgMentions = Array.isArray(msg.mentions) ? msg.mentions.map((x) => normEmail(String(x))) : []
              if (!latestMentionMsg && msgMentions.includes(actorEmail)) {
                latestMentionMsg = msg
              }
            }
          }

          // Fallback when a quieter conversation has an unread message older than the global recent-messages window
          if (
            convMsgs.length === 0 &&
            c.last_message_at &&
            (!lastReadAt || compareIsoTimestamps(String(c.last_message_at), lastReadAt) > 0) &&
            (c.type !== 'group' || myMem?.role === 'owner' || !joinedAt || compareIsoTimestamps(String(c.last_message_at), joinedAt) >= 0)
          ) {
            unreadFromMsgs = 1
          }

          const unreadCount = myMem?.mark_unread ? Math.max(1, unreadFromMsgs) : unreadFromMsgs
          totalUnread += unreadCount

          const members = (membersByConv.get(cid) ?? [])
            .map((m) => {
              const em = normEmail(String(m.employee_email))
              return {
                id: String(m.id),
                conversation_id: cid,
                organization_id: orgId,
                employee_id: em,
                role: String(m.role),
                joined_at: String(m.joined_at),
                removed_at: m.removed_at ? String(m.removed_at) : null,
                muted_until: m.muted_until ? String(m.muted_until) : null,
                pinned_at: m.pinned_at ? String(m.pinned_at) : null,
                last_read_at: m.last_read_at ? String(m.last_read_at) : null,
                mark_unread: Boolean(m.mark_unread),
                notification_pref: String(m.notification_pref ?? 'all'),
                employee: byEmail.get(em) ?? {
                  id: em,
                  name: em,
                  email: em,
                  role: 'employee',
                  organization_id: orgId,
                  status: 'active',
                  presence: 'offline',
                },
              }
            })

          const isMuted = Boolean(myMem?.muted_until && Date.parse(String(myMem.muted_until)) > nowMs)
          const latestSenderEmail = latestMsg ? normEmail(latestMsg.sender_email) : null
          const latestUnreadSenderEmail = latestUnreadMsg ? normEmail(latestUnreadMsg.sender_email) : null
          const latestMentionSenderEmail = latestMentionMsg ? normEmail(latestMentionMsg.sender_email) : null
          const latestUnreadMentions = Array.isArray(latestUnreadMsg?.mentions)
            ? latestUnreadMsg.mentions.map((x) => normEmail(String(x)))
            : []

          return {
            ...c,
            unread_count: unreadCount,
            is_muted: isMuted,
            is_pinned: Boolean(myMem?.pinned_at),
            mark_unread: Boolean(myMem?.mark_unread),
            my_role: String(myMem?.role ?? 'member'),
            my_notification_pref: String(myMem?.notification_pref ?? 'all'),
            last_message_id: latestMsg?.id ?? null,
            last_message_sender_email: latestSenderEmail,
            last_message_sender_name: latestSenderEmail ? (byEmail.get(latestSenderEmail)?.name ?? latestSenderEmail) : null,
            latest_unread_message_id: latestUnreadMsg?.id ?? null,
            latest_unread_at: latestUnreadMsg?.created_at ?? null,
            latest_unread_sender_email: latestUnreadSenderEmail,
            latest_unread_sender_name: latestUnreadSenderEmail
              ? (byEmail.get(latestUnreadSenderEmail)?.name ?? latestUnreadSenderEmail)
              : null,
            latest_unread_preview: latestUnreadMsg
              ? formatMessagePreview(latestUnreadMsg.content, latestUnreadMsg.message_type)
              : null,
            latest_unread_mentioned_me: latestUnreadMentions.includes(actorEmail),
            latest_mention_message_id: latestMentionMsg?.id ?? null,
            latest_mention_at: latestMentionMsg?.created_at ?? null,
            latest_mention_sender_name: latestMentionSenderEmail
              ? (byEmail.get(latestMentionSenderEmail)?.name ?? latestMentionSenderEmail)
              : null,
            latest_mention_preview: latestMentionMsg
              ? formatMessagePreview(latestMentionMsg.content, latestMentionMsg.message_type)
              : null,
            members,
          }
        })
        .sort((a, b) => {
          if (Boolean(a.is_pinned) !== Boolean(b.is_pinned)) return a.is_pinned ? -1 : 1
          const ta = a.last_message_at ? Date.parse(String(a.last_message_at)) : Date.parse(String(a.created_at))
          const tb = b.last_message_at ? Date.parse(String(b.last_message_at)) : Date.parse(String(b.created_at))
          return tb - ta
        })
    }

    // Active typing indicators per conversation (strictly scoped to the actor's conversations and verified members)
    const typingByConv: Record<string, string[]> = {}
    const nowMs = Date.now()
    for (const p of presences) {
      const em = normEmail(p.employee_email)
      if (em === actorEmail || !p.typing_conversation_id || !p.typing_at) continue
      if (!myConvIdSet.has(p.typing_conversation_id)) continue
      if (!convMemberEmails.get(p.typing_conversation_id)?.has(em)) continue
      if (nowMs - Date.parse(p.typing_at) <= 6000) {
        const displayName = byEmail.get(em)?.name ?? em
        typingByConv[p.typing_conversation_id] ??= []
        typingByConv[p.typing_conversation_id].push(displayName)
      }
    }

    // Active & incoming calls across the user's conversations (best-effort for rolling migrations)
    let activeCallsByConv: Record<string, Record<string, unknown>> = {}
    let incomingCalls: Array<Record<string, unknown>> = []
    try {
      const nameMap = new Map<string, string>()
      for (const [email, user] of byEmail.entries()) nameMap.set(email, user.name)
      const convNameMap = new Map<string, string | null>(
        conversations.map((c) => [String(c.id), c.name ? String(c.name) : null]),
      )
      const callState = await loadActiveCallsForUser(ctx, orgId, actorEmail, convIds, nameMap, convNameMap)
      activeCallsByConv = callState.activeCallsByConv
      incomingCalls = callState.incomingCalls
    } catch {
      // Ignore if chat_calls tables are not yet migrated
    }

    return {
      me: byEmail.get(actorEmail) ?? {
        id: actorEmail,
        user_id: actor.user_id,
        name: actor.name ?? actorEmail,
        email: actorEmail,
        role: actor.role,
        organization_id: orgId,
        status: actor.status,
        presence: 'online',
      },
      orgSettings,
      myPermissions: myPerms,
      employees,
      conversations,
      totalUnread,
      typingByConv,
      activeCallsByConv,
      incomingCalls,
    }
  }

  if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
    if (operation !== 'update_notification_prefs') {
      ctx.fail(403, 'Chat access is disabled by your organisation administrator')
    }
  }

  if (operation === 'list_org_employees') {
    const query = typeof body.query === 'string' ? body.query.trim().toLowerCase() : ''
    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const employees = [...byEmail.values()].filter((u) => {
      if (u.status !== 'active' || u.email === actorEmail) return false
      if (!query) return true
      return u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query)
    })
    return { employees }
  }

  if (operation === 'create_direct_conversation') {
    const rawTarget = String(body.targetEmail ?? body.targetEmployeeId ?? '').trim()
    if (!rawTarget) ctx.fail(400, 'Target employee is required')

    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const target =
      byEmail.get(normEmail(rawTarget)) ??
      [...byEmail.values()].find((u) => u.user_id === rawTarget)

    if (!target || target.status !== 'active') {
      ctx.fail(403, 'Employee not found in your organisation')
    }
    if (target.email === actorEmail) {
      ctx.fail(400, 'Cannot create a direct conversation with yourself')
    }

    const pairKey = directPairKey(actorEmail, target.email)
    const existing = ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .select('*')
        .eq('organization_id', orgId)
        .eq('type', 'direct')
        .eq('direct_pair_key', pairKey)
        .maybeSingle(),
    )

    if (existing) {
      return { conversation: existing }
    }

    const insertRes = await ctx.db
      .from('chat_conversations')
      .insert({
        organization_id: orgId,
        type: 'direct',
        direct_pair_key: pairKey,
        created_by: actorEmail,
      })
      .select('*')
      .single()

    if (insertRes.error?.code === '23505') {
      const raced = ctx.checked(
        await ctx.db
          .from('chat_conversations')
          .select('*')
          .eq('organization_id', orgId)
          .eq('type', 'direct')
          .eq('direct_pair_key', pairKey)
          .maybeSingle(),
      )
      if (raced) return { conversation: raced }
    }
    const created = ctx.checked(insertRes)

    ctx.checked(
      await ctx.db.from('chat_conversation_members').upsert(
        [
          { conversation_id: created.id, organization_id: orgId, employee_email: actorEmail, role: 'member' },
          { conversation_id: created.id, organization_id: orgId, employee_email: target.email, role: 'member' },
        ],
        { onConflict: 'conversation_id,employee_email', ignoreDuplicates: true },
      ),
    )

    return { conversation: created }
  }

  if (operation === 'create_group_conversation') {
    if (!orgSettings.allow_group_creation || !myPerms.can_create_groups) {
      ctx.fail(403, 'Group creation is disabled by your organisation policy')
    }
    const name = sanitizeChatContent(String(body.name ?? '')).slice(0, 100)
    const description = sanitizeChatContent(String(body.description ?? '')).slice(0, 400)
    const rawMembers = Array.isArray(body.memberIds) ? body.memberIds.map(String) : []
    if (!name) ctx.fail(400, 'Group name is required')
    if (rawMembers.length > 200) ctx.fail(400, 'A group can include at most 200 members at creation')

    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const validEmails = new Set<string>()
    for (const ref of rawMembers) {
      const found = byEmail.get(normEmail(ref)) ?? [...byEmail.values()].find((u) => u.user_id === ref)
      if (!found || found.status !== 'active') {
        ctx.fail(403, 'All group members must be active employees in your organisation')
      }
      if (found.email !== actorEmail) validEmails.add(found.email)
    }

    const safeAvatar = body.avatarUrl !== undefined && body.avatarUrl !== null && String(body.avatarUrl).trim() !== ''
      ? sanitizeHttpsUrl(body.avatarUrl, 500)
      : null
    if (body.avatarUrl !== undefined && body.avatarUrl !== null && String(body.avatarUrl).trim() !== '' && !safeAvatar) {
      ctx.fail(400, 'Group avatar URL must be a valid HTTPS URL')
    }

    const created = ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .insert({
          organization_id: orgId,
          type: 'group',
          name,
          description: description || null,
          avatar_url: safeAvatar,
          created_by: actorEmail,
        })
        .select('*')
        .single(),
    )

    const memberRows = [
      { conversation_id: created.id, organization_id: orgId, employee_email: actorEmail, role: 'owner' },
      ...[...validEmails].map((em) => ({
        conversation_id: created.id,
        organization_id: orgId,
        employee_email: em,
        role: 'member',
      })),
    ]
    ctx.checked(await ctx.db.from('chat_conversation_members').insert(memberRows))

    return { conversation: created }
  }

  if (operation === 'update_group') {
    const conversationId = String(body.conversationId ?? '')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.type !== 'group') ctx.fail(400, 'Not a group conversation')
    if (member.role !== 'owner' && member.role !== 'admin') ctx.fail(403, 'Only group admins can update group info')

    if (body.deleteGroup === true) {
      if (member.role !== 'owner') ctx.fail(403, 'Only the group owner can delete the group')
      await deleteConversationStorageFiles(ctx, orgId, conversationId)
      ctx.checked(await ctx.db.from('chat_conversations').delete().eq('id', conversationId).eq('organization_id', orgId))
      return { ok: true, deleted: true }
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof body.name === 'string') {
      const clean = sanitizeChatContent(body.name).slice(0, 100)
      if (!clean) ctx.fail(400, 'Group name cannot be empty')
      patch.name = clean
    }
    if (typeof body.description === 'string') {
      patch.description = sanitizeChatContent(body.description).slice(0, 400) || null
    }
    if (typeof body.archived === 'boolean') {
      patch.archived_at = body.archived ? new Date().toISOString() : null
    }

    const updated = ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .update(patch)
        .eq('id', conversationId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    return { conversation: updated }
  }

  if (operation === 'manage_group_member') {
    const conversationId = String(body.conversationId ?? '')
    const actionType = String(body.memberAction ?? '')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.type !== 'group') ctx.fail(400, 'Not a group conversation')

    if (actionType === 'leave') {
      if (member.role === 'owner') {
        const others = (ctx.checked(
          await ctx.db
            .from('chat_conversation_members')
            .select('employee_email')
            .eq('conversation_id', conversationId)
            .eq('organization_id', orgId)
            .neq('employee_email', actorEmail)
            .is('removed_at', null)
            .limit(1),
        ) ?? []) as Array<{ employee_email: string }>
        if (others.length > 0) {
          ctx.fail(400, 'Transfer group ownership before leaving')
        }
      }
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ removed_at: new Date().toISOString() })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', actorEmail),
      )
      await cleanupUserCalls(ctx, orgId, actorEmail, conversationId)
      return { ok: true }
    }

    if (member.role !== 'owner' && member.role !== 'admin') {
      ctx.fail(403, 'Only group admins can manage members')
    }

    const rawTarget = String(body.targetEmail ?? body.targetEmployeeId ?? '').trim()
    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const target = byEmail.get(normEmail(rawTarget)) ?? [...byEmail.values()].find((u) => u.user_id === rawTarget)
    if (!target || target.status !== 'active') {
      ctx.fail(403, 'Target employee not found in your organisation')
    }

    if (actionType === 'add') {
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .upsert(
            {
              conversation_id: conversationId,
              organization_id: orgId,
              employee_email: target.email,
              role: 'member',
              joined_at: new Date().toISOString(),
              removed_at: null,
            },
            { onConflict: 'conversation_id,employee_email' },
          ),
      )
      return { ok: true }
    }

    if (actionType === 'remove') {
      const targetMem = ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .select('role')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', target.email)
          .maybeSingle(),
      )
      if (targetMem?.role === 'owner') ctx.fail(403, 'Cannot remove the group owner')
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ removed_at: new Date().toISOString() })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', target.email),
      )
      await cleanupUserCalls(ctx, orgId, target.email, conversationId)
      return { ok: true }
    }

    if (actionType === 'set_role') {
      const nextRole = body.role === 'admin' ? 'admin' : 'member'
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ role: nextRole })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', target.email)
          .is('removed_at', null)
          .neq('role', 'owner'),
      )
      return { ok: true }
    }

    if (actionType === 'transfer_owner') {
      if (member.role !== 'owner') ctx.fail(403, 'Only the group owner can transfer ownership')
      const targetMem = ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .select('id')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', target.email)
          .is('removed_at', null)
          .maybeSingle(),
      )
      if (!targetMem) ctx.fail(400, 'Target employee must be an active member of the group')
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ role: 'owner' })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', target.email)
          .is('removed_at', null),
      )
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ role: 'admin' })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', actorEmail),
      )
      return { ok: true }
    }

    ctx.fail(400, 'Invalid member action')
  }

  if (operation === 'list_messages') {
    const conversationId = String(body.conversationId ?? '')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 100)
    const before = typeof body.before === 'string' && body.before ? body.before : null

    let q = ctx.db
      .from('chat_messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(limit)

    // Newly added group members only see history from their join time onward
    if (conv.type === 'group' && member.role !== 'owner' && member.joined_at) {
      q = q.gte('created_at', String(member.joined_at))
    }
    if (before) q = q.lt('created_at', before)

    const rawMessages = ((ctx.checked(await q) ?? []) as Array<Record<string, unknown>>).reverse()
    const msgIds = rawMessages.map((m) => String(m.id))
    // Never fetch or sign attachments/reactions for soft-deleted / admin-moderated messages
    const activeMsgIds = rawMessages.filter((m) => !m.deleted_at).map((m) => String(m.id))

    const [{ byEmail }, attRes, reactRes, recRes] = await Promise.all([
      loadOrgUsersMap(ctx, orgId),
      activeMsgIds.length > 0
        ? ctx.db
          .from('chat_message_attachments')
          .select('*')
          .in('message_id', activeMsgIds)
          .eq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
      activeMsgIds.length > 0
        ? ctx.db
          .from('chat_message_reactions')
          .select('*')
          .in('message_id', activeMsgIds)
          .eq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
      msgIds.length > 0
        ? ctx.db
          .from('chat_message_receipts')
          .select('*')
          .in('message_id', msgIds)
          .eq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
    ])

    const attachments = (ctx.checked(attRes) ?? []) as Array<Record<string, unknown>>
    const reactions = (ctx.checked(reactRes) ?? []) as Array<Record<string, unknown>>
    const receipts = (ctx.checked(recRes) ?? []) as Array<Record<string, unknown>>

    if (msgIds.length > 0) {
      // Record delivery receipts for messages from other employees
      const deliveryRows = rawMessages
        .filter((m) => normEmail(String(m.sender_email)) !== actorEmail)
        .filter(
          (m) =>
            !receipts.some(
              (r) => String(r.message_id) === String(m.id) && normEmail(String(r.employee_email)) === actorEmail,
            ),
        )
        .map((m) => ({
          message_id: String(m.id),
          organization_id: orgId,
          employee_email: actorEmail,
          delivered_at: new Date().toISOString(),
        }))
      if (deliveryRows.length > 0) {
        await ctx.db
          .from('chat_message_receipts')
          .upsert(deliveryRows, { onConflict: 'message_id,employee_email' })
      }
    }

    // Batch-generate signed download URLs for attachments (avoids N+1 Storage calls)
    const signedByPath = await signAttachmentUrlsBatch(
      ctx,
      attachments.map((att) => String(att.storage_path)),
    )
    const attachmentsByMsg = new Map<string, Array<Record<string, unknown>>>()
    for (const a of attachments) {
      const mid = String(a.message_id)
      const list = attachmentsByMsg.get(mid) ?? []
      list.push({
        ...a,
        uploader_id: normEmail(String(a.uploader_email)),
        signed_url: signedByPath.get(String(a.storage_path)) ?? null,
      })
      attachmentsByMsg.set(mid, list)
    }
    const reactionsByMsg = new Map<string, Array<Record<string, unknown>>>()
    for (const r of reactions) {
      const mid = String(r.message_id)
      const list = reactionsByMsg.get(mid) ?? []
      list.push({ ...r, employee_id: normEmail(String(r.employee_email)) })
      reactionsByMsg.set(mid, list)
    }
    const receiptsByMsg = new Map<string, Array<Record<string, unknown>>>()
    for (const r of receipts) {
      const mid = String(r.message_id)
      const list = receiptsByMsg.get(mid) ?? []
      list.push({ ...r, employee_id: normEmail(String(r.employee_email)) })
      receiptsByMsg.set(mid, list)
    }

    const enriched = rawMessages.map((m) => {
      const mid = String(m.id)
      const senderEm = normEmail(String(m.sender_email))
      return {
        ...m,
        sender_id: senderEm,
        sender: byEmail.get(senderEm) ?? {
          id: senderEm,
          name: senderEm,
          email: senderEm,
          role: 'employee',
          organization_id: orgId,
          status: 'active',
        },
        attachments: attachmentsByMsg.get(mid) ?? [],
        reactions: reactionsByMsg.get(mid) ?? [],
        receipts: receiptsByMsg.get(mid) ?? [],
      }
    })

    return { messages: enriched }
  }

  if (operation === 'send_message') {
    const conversationId = String(body.conversationId ?? '')
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')

    // Per-user rate limit: max 40 messages per minute
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString()
    const recentCountRes = await ctx.db
      .from('chat_messages')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .eq('sender_email', actorEmail)
      .gte('created_at', oneMinuteAgo)
    if ((recentCountRes.count ?? 0) >= 40) {
      ctx.fail(429, 'Too many messages sent. Please wait a moment.')
    }

    const clientMessageId =
      typeof body.clientMessageId === 'string' && body.clientMessageId.trim()
        ? body.clientMessageId.trim().slice(0, 128)
        : crypto.randomUUID()
    const content = sanitizeChatContent(String(body.content ?? '')).slice(0, 4000)
    if (!content) ctx.fail(400, 'Message cannot be empty')

    const messageType =
      body.messageType === 'announcement' && conv.type === 'group' ? 'announcement' : 'text'

    let replyToId: string | null = null
    if (typeof body.replyToId === 'string' && UUID_RE.test(body.replyToId)) {
      const replyTarget = ctx.checked(
        await ctx.db
          .from('chat_messages')
          .select('id')
          .eq('id', body.replyToId)
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      )
      if (replyTarget) replyToId = replyTarget.id
    }

    let forwardedFromId: string | null = null
    if (typeof body.forwardedFromId === 'string' && UUID_RE.test(body.forwardedFromId)) {
      const srcMsg = ctx.checked(
        await ctx.db
          .from('chat_messages')
          .select('id,conversation_id')
          .eq('id', body.forwardedFromId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      )
      if (!srcMsg) ctx.fail(403, 'Cannot forward messages outside your organisation')
      await requireActiveMembership(ctx, orgId, actorEmail, String(srcMsg.conversation_id))
      forwardedFromId = srcMsg.id
    }

    const explicitMentions = Array.isArray(body.mentions)
      ? body.mentions.map((x) => normEmail(String(x))).slice(0, 50)
      : []

    let mentions = explicitMentions
    if (content.includes('@')) {
      const [convMembersRows, { byEmail }] = await Promise.all([
        ctx.db
          .from('chat_conversation_members')
          .select('employee_email')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .is('removed_at', null),
        loadOrgUsersMap(ctx, orgId),
      ])
      const convMembers = ((ctx.checked(convMembersRows) ?? []) as Array<{ employee_email: string }>).map((m) => {
        const em = normEmail(m.employee_email)
        return { email: em, name: byEmail.get(em)?.name ?? em }
      })
      mentions = extractMentionsFromContent(
        content,
        convMembers,
        actorEmail,
        conv.type === 'group',
        explicitMentions,
      )
    }

    // Strictly idempotent insert: check existing first + handle 23505 race, never overwrite existing messages
    const existingByClientId = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .eq('organization_id', orgId)
        .eq('sender_email', actorEmail)
        .eq('client_message_id', clientMessageId)
        .maybeSingle(),
    )
    if (existingByClientId) {
      return {
        idempotent: true,
        message: { ...existingByClientId, sender_id: actorEmail, attachments: [], reactions: [], receipts: [] },
      }
    }

    const insertRes = await ctx.db
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        organization_id: orgId,
        sender_email: actorEmail,
        client_message_id: clientMessageId,
        content,
        message_type: messageType,
        reply_to_id: replyToId,
        forwarded_from_id: forwardedFromId,
        mentions,
        is_announcement: messageType === 'announcement',
      })
      .select('*')
      .single()

    if (insertRes.error?.code === '23505') {
      const existing = ctx.checked(
        await ctx.db
          .from('chat_messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('sender_email', actorEmail)
          .eq('client_message_id', clientMessageId)
          .maybeSingle(),
      )
      if (existing) {
        return {
          idempotent: true,
          message: { ...existing, sender_id: actorEmail, attachments: [], reactions: [], receipts: [] },
        }
      }
    }
    const inserted = ctx.checked(insertRes)

    const nowIso = new Date().toISOString()
    const messageCreatedAt = String(inserted.created_at ?? nowIso)
    ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .update({
          last_message_at: messageCreatedAt,
          last_message_preview: content.slice(0, 120),
          updated_at: nowIso,
        })
        .eq('id', conversationId)
        .eq('organization_id', orgId),
    )

    // Clear typing indicator after sending & advance sender's own last_read_at using the DB message timestamp
    await Promise.all([
      ctx.db
        .from('chat_conversation_members')
        .update({ last_read_at: messageCreatedAt, mark_unread: false })
        .eq('conversation_id', conversationId)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail),
      ctx.db.from('chat_user_presence').upsert({
        employee_email: actorEmail,
        organization_id: orgId,
        status: 'online',
        last_seen_at: nowIso,
        typing_conversation_id: null,
        typing_at: null,
      }),
    ])

    return {
      message: {
        ...inserted,
        sender_id: actorEmail,
        attachments: [],
        reactions: [],
        receipts: [],
      },
    }
  }

  if (operation === 'edit_message') {
    const messageId = String(body.messageId ?? '')
    if (!UUID_RE.test(messageId)) ctx.fail(400, 'Invalid message ID')
    const content = sanitizeChatContent(String(body.content ?? '')).slice(0, 4000)
    if (!content) ctx.fail(400, 'Message cannot be empty')

    const existing = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,conversation_id,sender_email,deleted_at')
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!existing || normEmail(String(existing.sender_email)) !== actorEmail) {
      ctx.fail(403, 'You can only edit your own messages')
    }
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, String(existing.conversation_id))
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
    if (existing.deleted_at) ctx.fail(400, 'Cannot edit a deleted message')

    const updated = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .update({ content, edited_at: new Date().toISOString() })
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    return { message: { ...updated, sender_id: actorEmail } }
  }

  if (operation === 'delete_message') {
    const messageId = String(body.messageId ?? '')
    if (!UUID_RE.test(messageId)) ctx.fail(400, 'Invalid message ID')

    const existing = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,conversation_id,sender_email')
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!existing) ctx.fail(404, 'Message not found')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, String(existing.conversation_id))
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
    const isOwnerOrAdmin = member.role === 'owner' || member.role === 'admin'
    if (normEmail(String(existing.sender_email)) !== actorEmail && !isOwnerOrAdmin) {
      ctx.fail(403, 'You do not have permission to delete this message')
    }

    const updated = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .update({ deleted_at: new Date().toISOString(), content: '' })
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    return { message: updated }
  }

  if (operation === 'toggle_reaction') {
    const messageId = String(body.messageId ?? '')
    const emoji = String(body.emoji ?? '').trim().slice(0, 16)
    if (!UUID_RE.test(messageId) || !emoji) ctx.fail(400, 'Invalid reaction')

    const msg = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,conversation_id')
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!msg) ctx.fail(404, 'Message not found')
    await requireActiveMembership(ctx, orgId, actorEmail, String(msg.conversation_id))

    const existing = ctx.checked(
      await ctx.db
        .from('chat_message_reactions')
        .select('id')
        .eq('message_id', messageId)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
        .eq('emoji', emoji)
        .maybeSingle(),
    )
    if (existing) {
      ctx.checked(
        await ctx.db.from('chat_message_reactions').delete().eq('id', existing.id).eq('organization_id', orgId),
      )
      return { added: false }
    }
    ctx.checked(
      await ctx.db.from('chat_message_reactions').insert({
        message_id: messageId,
        organization_id: orgId,
        employee_email: actorEmail,
        emoji,
      }),
    )
    return { added: true }
  }

  if (operation === 'toggle_pin_message') {
    const messageId = String(body.messageId ?? '')
    if (!UUID_RE.test(messageId)) ctx.fail(400, 'Invalid message ID')
    const msg = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,conversation_id,is_pinned')
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!msg) ctx.fail(404, 'Message not found')
    await requireActiveMembership(ctx, orgId, actorEmail, String(msg.conversation_id))
    const updated = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .update({ is_pinned: !msg.is_pinned })
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    return { message: updated }
  }

  if (operation === 'mark_read') {
    const conversationId = String(body.conversationId ?? '')
    const { member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    const nowIso = new Date().toISOString()

    const recentMsgs = (ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,sender_email,created_at')
        .eq('conversation_id', conversationId)
        .eq('organization_id', orgId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(50),
    ) ?? []) as Array<{ id: string; sender_email: string; created_at: string }>

    const latestDbAt = recentMsgs[0]?.created_at ?? null
    const requestedUpTo =
      typeof body.upToCreatedAt === 'string' && Number.isFinite(Date.parse(body.upToCreatedAt))
        ? body.upToCreatedAt
        : null

    // Anchor last_read_at to Postgres's own message timestamps so Deno/Postgres clock skew
    // can never swallow new unread messages or leave already-read messages stuck unread.
    let candidateReadAt: string
    if (requestedUpTo) {
      candidateReadAt =
        latestDbAt && compareIsoTimestamps(requestedUpTo, latestDbAt) > 0
          ? latestDbAt
          : requestedUpTo
    } else {
      candidateReadAt = latestDbAt ?? nowIso
    }

    const existingReadAt = member.last_read_at ? String(member.last_read_at) : null
    const finalReadAt =
      existingReadAt && compareIsoTimestamps(existingReadAt, candidateReadAt) > 0
        ? existingReadAt
        : candidateReadAt

    ctx.checked(
      await ctx.db
        .from('chat_conversation_members')
        .update({ last_read_at: finalReadAt, mark_unread: false })
        .eq('conversation_id', conversationId)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail),
    )

    const receiptRows = recentMsgs
      .filter((m) => normEmail(m.sender_email) !== actorEmail)
      .filter((m) => compareIsoTimestamps(m.created_at, finalReadAt) <= 0)
      .map((m) => ({
        message_id: m.id,
        organization_id: orgId,
        employee_email: actorEmail,
        delivered_at: nowIso,
        read_at: nowIso,
      }))

    if (receiptRows.length > 0) {
      await ctx.db.from('chat_message_receipts').upsert(receiptRows, { onConflict: 'message_id,employee_email' })
    }
    return { ok: true, last_read_at: finalReadAt }
  }

  if (operation === 'update_conversation_prefs') {
    const conversationId = String(body.conversationId ?? '')
    await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    const patch: Record<string, unknown> = {}
    if (typeof body.muted === 'boolean') {
      patch.muted_until = body.muted ? new Date(Date.now() + 365 * 86400_000).toISOString() : null
    }
    if (typeof body.pinned === 'boolean') {
      patch.pinned_at = body.pinned ? new Date().toISOString() : null
    }
    if (typeof body.markUnread === 'boolean') {
      patch.mark_unread = body.markUnread
    }
    if (body.notificationPref === 'all' || body.notificationPref === 'mentions' || body.notificationPref === 'none') {
      patch.notification_pref = body.notificationPref
    }
    if (Object.keys(patch).length > 0) {
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update(patch)
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', actorEmail),
      )
    }
    return { ok: true }
  }

  if (operation === 'update_presence') {
    const status = body.status === 'online' || body.status === 'away' ? body.status : 'offline'
    const typingConv = await resolveVerifiedTypingConversationId(
      ctx,
      orgId,
      actorEmail,
      body.typingConversationId,
    )
    await ctx.db.from('chat_user_presence').upsert({
      employee_email: actorEmail,
      organization_id: orgId,
      status,
      last_seen_at: new Date().toISOString(),
      typing_conversation_id: typingConv,
      typing_at: typingConv ? new Date().toISOString() : null,
    })
    return { ok: true }
  }

  if (operation === 'update_notification_prefs') {
    const next = {
      employee_email: actorEmail,
      organization_id: orgId,
      chat_enabled: myPerms.chat_enabled,
      can_create_groups: myPerms.can_create_groups,
      can_share_files: myPerms.can_share_files,
      can_make_calls: myPerms.can_make_calls !== false,
      dnd_enabled: typeof body.dnd_enabled === 'boolean' ? body.dnd_enabled : myPerms.dnd_enabled,
      show_previews: typeof body.show_previews === 'boolean' ? body.show_previews : myPerms.show_previews,
      sound_enabled: typeof body.sound_enabled === 'boolean' ? body.sound_enabled : myPerms.sound_enabled,
      updated_at: new Date().toISOString(),
    }
    ctx.checked(await ctx.db.from('chat_employee_permissions').upsert(next))
    return { permissions: next }
  }

  if (operation === 'upload_attachment') {
    if (!orgSettings.allow_file_sharing || !myPerms.can_share_files) {
      ctx.fail(403, 'File sharing is disabled by your organisation policy')
    }
    const conversationId = String(body.conversationId ?? '')
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')

    // Per-user attachment rate limit: max 15 uploads per minute
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString()
    const recentUploadRes = await ctx.db
      .from('chat_message_attachments')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .eq('uploader_email', actorEmail)
      .gte('created_at', oneMinuteAgo)
    if ((recentUploadRes.count ?? 0) >= 15) {
      ctx.fail(429, 'Too many files uploaded. Please wait a moment.')
    }

    const rawFileName = String(body.fileName ?? '').trim()
    const mimeType = String(body.mimeType ?? 'application/octet-stream').trim().toLowerCase()
    const base64 = typeof body.fileBase64 === 'string' ? body.fileBase64 : ''
    if (!rawFileName || !base64) ctx.fail(400, 'File name and content are required')

    const ext = extractExt(rawFileName)
    if (!ext || BLOCKED_EXTS.has(ext) || !Object.hasOwn(ALLOWED_MIME_BY_EXT, ext)) {
      ctx.fail(400, `File type ".${ext || 'unknown'}" is blocked for security`)
    }
    const allowedExts: string[] = Array.isArray(orgSettings.allowed_file_types)
      ? orgSettings.allowed_file_types.map((e: string) => e.toLowerCase().trim())
      : DEFAULT_ALLOWED_EXTS
    if (!allowedExts.includes(ext)) {
      ctx.fail(400, `File extension ".${ext}" is not allowed by organisation policy`)
    }

    const expectedMimes = ALLOWED_MIME_BY_EXT[ext]
    if (!expectedMimes || !mimeType || !expectedMimes.includes(mimeType)) {
      ctx.fail(400, `MIME type "${mimeType}" does not match ".${ext}"`)
    }

    let bytes: Uint8Array
    try {
      bytes = decodeBase64(base64)
    } catch {
      ctx.fail(400, 'Invalid file encoding')
    }

    const maxBytes = Number(orgSettings.max_file_size_bytes ?? 26214400)
    if (bytes.length <= 0 || bytes.length > maxBytes) {
      ctx.fail(413, `File exceeds organisation size limit (${Math.round(maxBytes / (1024 * 1024))} MB)`)
    }

    const magicErr = validateMagicBytes(ext, bytes)
    if (magicErr) ctx.fail(400, magicErr)

    const safeName = sanitizeFileName(rawFileName)
    const clientMessageId =
      typeof body.clientMessageId === 'string' && body.clientMessageId.trim()
        ? body.clientMessageId.trim().slice(0, 128)
        : crypto.randomUUID()
    const caption = sanitizeChatContent(String(body.caption ?? '')).slice(0, 1000)

    const returnExistingIdempotent = async (existingMsg: Record<string, unknown>) => {
      const existingAtts = (ctx.checked(
        await ctx.db
          .from('chat_message_attachments')
          .select('*')
          .eq('message_id', existingMsg.id)
          .eq('organization_id', orgId),
      ) ?? []) as Array<Record<string, unknown>>
      const signedMap = await signAttachmentUrlsBatch(
        ctx,
        existingAtts.map((a) => String(a.storage_path)),
      )
      return {
        idempotent: true,
        message: {
          ...existingMsg,
          sender_id: actorEmail,
          attachments: existingAtts.map((a) => ({
            ...a,
            uploader_id: normEmail(String(a.uploader_email)),
            signed_url: signedMap.get(String(a.storage_path)) ?? null,
          })),
          reactions: [],
          receipts: [],
        },
      }
    }

    // Reserve message row atomically BEFORE uploading to Storage to eliminate race duplicate blobs & rows
    const msgInsertRes = await ctx.db
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        organization_id: orgId,
        sender_email: actorEmail,
        client_message_id: clientMessageId,
        content: caption || safeName,
        message_type: 'file',
      })
      .select('*')
      .single()

    if (msgInsertRes.error?.code === '23505') {
      const existingUploadMsg = ctx.checked(
        await ctx.db
          .from('chat_messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('sender_email', actorEmail)
          .eq('client_message_id', clientMessageId)
          .maybeSingle(),
      ) as Record<string, unknown> | null
      if (existingUploadMsg) return returnExistingIdempotent(existingUploadMsg)
    }
    const msg = ctx.checked(msgInsertRes)

    const storagePath = `organizations/${encodeURIComponent(orgId)}/conversations/${conversationId}/${crypto.randomUUID()}_${safeName}`

    const upload = await ctx.db.storage.from('chat-attachments').upload(storagePath, bytes, {
      contentType: mimeType,
      upsert: false,
    })
    if (upload.error) {
      await ctx.db.from('chat_messages').delete().eq('id', msg.id).eq('organization_id', orgId)
      ctx.fail(500, 'Attachment storage upload failed')
    }

    let attachment: Record<string, unknown>
    try {
      attachment = ctx.checked(
        await ctx.db
          .from('chat_message_attachments')
          .insert({
            message_id: msg.id,
            conversation_id: conversationId,
            organization_id: orgId,
            uploader_email: actorEmail,
            file_name: safeName,
            file_size: bytes.length,
            mime_type: mimeType,
            file_ext: ext,
            storage_path: storagePath,
          })
          .select('*')
          .single(),
      )
    } catch (err) {
      await ctx.db.storage.from('chat-attachments').remove([storagePath]).catch(() => undefined)
      await ctx.db.from('chat_messages').delete().eq('id', msg.id).eq('organization_id', orgId)
      throw err
    }

    const nowIso = new Date().toISOString()
    const msgCreatedAt = String(msg.created_at ?? nowIso)
    ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .update({
          last_message_at: msgCreatedAt,
          last_message_preview: `Shared file: ${safeName}`.slice(0, 120),
          updated_at: nowIso,
        })
        .eq('id', conversationId)
        .eq('organization_id', orgId),
    )

    // Advance sender's own last_read_at using the DB timestamp and clear mark_unread
    await ctx.db
      .from('chat_conversation_members')
      .update({ last_read_at: msgCreatedAt, mark_unread: false })
      .eq('conversation_id', conversationId)
      .eq('organization_id', orgId)
      .eq('employee_email', actorEmail)

    const signedUrl = await signAttachmentUrl(ctx, storagePath)
    return {
      message: {
        ...msg,
        sender_id: actorEmail,
        attachments: [{ ...attachment, uploader_id: actorEmail, signed_url: signedUrl }],
        reactions: [],
        receipts: [],
      },
    }
  }

  if (operation === 'get_attachment_url') {
    const attachmentId = String(body.attachmentId ?? '')
    if (!UUID_RE.test(attachmentId)) ctx.fail(400, 'Invalid attachment ID')
    const att = ctx.checked(
      await ctx.db
        .from('chat_message_attachments')
        .select('*')
        .eq('id', attachmentId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!att) ctx.fail(403, 'Attachment not found in your organisation')
    await requireActiveMembership(ctx, orgId, actorEmail, String(att.conversation_id))
    const parentMsg = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,deleted_at')
        .eq('id', String(att.message_id))
        .eq('organization_id', orgId)
        .maybeSingle(),
    ) as { id: string; deleted_at: string | null } | null
    if (parentMsg?.deleted_at) ctx.fail(404, 'Attachment is no longer available')
    const signedUrl = await signAttachmentUrl(ctx, String(att.storage_path))
    if (!signedUrl) ctx.fail(500, 'Could not generate download link')
    return { signedUrl, fileName: att.file_name, mimeType: att.mime_type }
  }

  if (operation === 'report_message') {
    const messageId = String(body.messageId ?? '')
    const reason = sanitizeChatContent(String(body.reason ?? '')).slice(0, 500)
    if (!UUID_RE.test(messageId) || !reason) ctx.fail(400, 'Message ID and reason are required')
    const msg = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .select('id,conversation_id')
        .eq('id', messageId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!msg) ctx.fail(404, 'Message not found')
    await requireActiveMembership(ctx, orgId, actorEmail, String(msg.conversation_id))
    ctx.checked(
      await ctx.db.from('chat_reported_messages').insert({
        message_id: messageId,
        conversation_id: msg.conversation_id,
        organization_id: orgId,
        reported_by: actorEmail,
        reason,
      }),
    )
    return { ok: true }
  }

  ctx.fail(400, `Unknown chat operation: ${operation}`)
}

export async function handleAdminChat(
  ctx: ChatHelpers,
  admin: ChatActor,
  orgId: string,
  body: Record<string, unknown>,
) {
  const adminEmail = normEmail(admin.email)
  const operation = typeof body.operation === 'string' ? body.operation.trim() : 'overview'

  async function recordAudit(action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) {
    await ctx.db.from('chat_audit_events').insert({
      organization_id: orgId,
      actor_email: adminEmail,
      action,
      target_type: targetType,
      target_id: targetId,
      metadata,
    })
    await ctx.adminAudit?.({
      actor_user_id: admin.user_id,
      actor_email: adminEmail,
      actor_role: admin.role,
      organization_id: orgId,
      action: `chat_${action}`,
      target_id: targetId,
      details: `${action} on ${targetType}:${targetId}`,
      metadata,
    })
  }

  if (operation === 'overview') {
    const [settings, { byEmail }, permsRows, groupRows, msgCountRes, attRows, reportsRows, auditRows] =
      await Promise.all([
        getOrgChatSettings(ctx, orgId),
        loadOrgUsersMap(ctx, orgId),
        ctx.db.from('chat_employee_permissions').select('*').eq('organization_id', orgId),
        ctx.db
          .from('chat_conversations')
          .select('id,name,description,created_by,archived_at,last_message_at,created_at')
          .eq('organization_id', orgId)
          .eq('type', 'group')
          .order('created_at', { ascending: false }),
        ctx.db
          .from('chat_messages')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId),
        ctx.db
          .from('chat_message_attachments')
          .select('id,file_name,file_size,file_ext,mime_type,uploader_email,conversation_id,created_at', { count: 'exact' })
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(200),
        ctx.db
          .from('chat_reported_messages')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(100),
        ctx.db
          .from('chat_audit_events')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(50),
      ])

    const permsMap = new Map(
      ((ctx.checked(permsRows) ?? []) as Array<Record<string, unknown>>).map((p) => [
        normEmail(String(p.employee_email)),
        p,
      ]),
    )
    const groups = (ctx.checked(groupRows) ?? []) as Array<Record<string, unknown>>
    const attachments = (ctx.checked(attRows) ?? []) as Array<Record<string, unknown>>
    const reports = (ctx.checked(reportsRows) ?? []) as Array<Record<string, unknown>>
    const auditEvents = (ctx.checked(auditRows) ?? []) as Array<Record<string, unknown>>

    // Count active members per group
    let memberCounts: Record<string, number> = {}
    if (groups.length > 0) {
      const groupIds = groups.map((g) => String(g.id))
      const mems = (ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .select('conversation_id')
          .in('conversation_id', groupIds)
          .eq('organization_id', orgId)
          .is('removed_at', null),
      ) ?? []) as Array<{ conversation_id: string }>
      for (const m of mems) {
        memberCounts[m.conversation_id] = (memberCounts[m.conversation_id] ?? 0) + 1
      }
    }

    const employees = [...byEmail.values()].map((u) => {
      const p = permsMap.get(u.email)
      return {
        ...u,
        chat_enabled: p ? Boolean(p.chat_enabled) : true,
        can_create_groups: p ? Boolean(p.can_create_groups) : true,
        can_share_files: p ? Boolean(p.can_share_files) : true,
        can_make_calls: p ? p.can_make_calls !== false : true,
      }
    })

    let totalCalls = 0
    let activeCalls = 0
    try {
      const [allCallsRes, liveCallsRes] = await Promise.all([
        ctx.db.from('chat_calls').select('id', { count: 'exact', head: true }).eq('organization_id', orgId),
        ctx.db
          .from('chat_calls')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .in('status', ['ringing', 'active']),
      ])
      totalCalls = allCallsRes?.count ?? 0
      activeCalls = liveCallsRes?.count ?? 0
    } catch {
      // Ignore if chat_calls migration is pending
    }

    const totalStorageBytes = attachments.reduce((sum, a) => sum + Number(a.file_size ?? 0), 0)

    return {
      settings,
      stats: {
        totalEmployees: employees.length,
        chatEnabledEmployees: employees.filter((e) => e.chat_enabled && e.status === 'active').length,
        onlineEmployees: employees.filter((e) => e.presence === 'online').length,
        totalGroups: groups.length,
        activeGroups: groups.filter((g) => !g.archived_at).length,
        totalMessages: msgCountRes.count ?? 0,
        totalAttachments: attRows.count ?? attachments.length,
        totalStorageBytes,
        openReports: reports.filter((r) => r.status === 'open').length,
        totalCalls,
        activeCalls,
      },
      employees,
      groups: groups.map((g) => ({
        ...g,
        member_count: memberCounts[String(g.id)] ?? 0,
      })),
      sharedFiles: attachments.map((a) => ({
        ...a,
        uploader_name: byEmail.get(normEmail(String(a.uploader_email)))?.name ?? String(a.uploader_email),
      })),
      reports,
      auditEvents,
    }
  }

  if (operation === 'update_settings') {
    const patch = (body.settings && typeof body.settings === 'object' ? body.settings : {}) as Record<string, unknown>
    const current = await getOrgChatSettings(ctx, orgId)
    const allowedExts = Array.isArray(patch.allowed_file_types)
      ? patch.allowed_file_types
          .map((e) => String(e).toLowerCase().replace(/^\./, '').trim())
          .filter((e) => e && !BLOCKED_EXTS.has(e) && Object.hasOwn(ALLOWED_MIME_BY_EXT, e))
      : current.allowed_file_types

    const maxBytes =
      typeof patch.max_file_size_bytes === 'number' && patch.max_file_size_bytes >= 1024 * 1024 && patch.max_file_size_bytes <= 100 * 1024 * 1024
        ? Math.floor(patch.max_file_size_bytes)
        : current.max_file_size_bytes

    const retentionDays =
      typeof patch.message_retention_days === 'number' && patch.message_retention_days >= 1 && patch.message_retention_days <= 3650
        ? Math.floor(patch.message_retention_days)
        : current.message_retention_days

    const notificationPolicy =
      patch.notification_policy === 'all' || patch.notification_policy === 'mentions_only' || patch.notification_policy === 'disabled'
        ? patch.notification_policy
        : current.notification_policy

    const next = {
      organization_id: orgId,
      chat_enabled: typeof patch.chat_enabled === 'boolean' ? patch.chat_enabled : current.chat_enabled,
      allow_group_creation:
        typeof patch.allow_group_creation === 'boolean' ? patch.allow_group_creation : current.allow_group_creation,
      allow_file_sharing:
        typeof patch.allow_file_sharing === 'boolean' ? patch.allow_file_sharing : current.allow_file_sharing,
      allow_calls: typeof patch.allow_calls === 'boolean' ? patch.allow_calls : current.allow_calls !== false,
      allow_video_calls:
        typeof patch.allow_video_calls === 'boolean' ? patch.allow_video_calls : current.allow_video_calls !== false,
      max_file_size_bytes: maxBytes,
      allowed_file_types: allowedExts,
      message_retention_days: retentionDays,
      allow_after_hours:
        typeof patch.allow_after_hours === 'boolean' ? patch.allow_after_hours : current.allow_after_hours,
      notification_policy: notificationPolicy,
      moderation_enabled:
        typeof patch.moderation_enabled === 'boolean' ? patch.moderation_enabled : current.moderation_enabled,
      updated_at: new Date().toISOString(),
    }

    const updated = ctx.checked(
      await ctx.db.from('chat_org_settings').upsert(next).select('*').single(),
    )
    await recordAudit('update_settings', 'chat_org_settings', orgId, next)
    return { settings: updated }
  }

  if (operation === 'update_employee_permissions') {
    const email = normEmail(String(body.employeeEmail ?? ''))
    if (!email) ctx.fail(400, 'Employee email is required')
    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    if (!byEmail.has(email)) ctx.fail(403, 'Employee does not belong to this organisation')

    const current = await getEmployeeChatPerms(ctx, orgId, email)
    const next = {
      employee_email: email,
      organization_id: orgId,
      chat_enabled: typeof body.chat_enabled === 'boolean' ? body.chat_enabled : current.chat_enabled,
      can_create_groups:
        typeof body.can_create_groups === 'boolean' ? body.can_create_groups : current.can_create_groups,
      can_share_files: typeof body.can_share_files === 'boolean' ? body.can_share_files : current.can_share_files,
      can_make_calls: typeof body.can_make_calls === 'boolean' ? body.can_make_calls : current.can_make_calls !== false,
      dnd_enabled: current.dnd_enabled,
      show_previews: current.show_previews,
      sound_enabled: current.sound_enabled,
      updated_at: new Date().toISOString(),
    }
    ctx.checked(await ctx.db.from('chat_employee_permissions').upsert(next))
    await recordAudit('update_employee_permissions', 'employee', email, {
      chat_enabled: next.chat_enabled,
      can_create_groups: next.can_create_groups,
      can_share_files: next.can_share_files,
      can_make_calls: next.can_make_calls,
    })
    return { permissions: next }
  }

  if (operation === 'manage_group') {
    const groupId = String(body.groupId ?? '')
    const groupAction = String(body.groupAction ?? '')
    if (!UUID_RE.test(groupId)) ctx.fail(400, 'Invalid group ID')
    const existing = ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .select('id,name,type')
        .eq('id', groupId)
        .eq('organization_id', orgId)
        .eq('type', 'group')
        .maybeSingle(),
    )
    if (!existing) ctx.fail(404, 'Group not found in this organisation')

    if (groupAction === 'archive') {
      ctx.checked(
        await ctx.db
          .from('chat_conversations')
          .update({ archived_at: new Date().toISOString() })
          .eq('id', groupId)
          .eq('organization_id', orgId),
      )
      await recordAudit('archive_group', 'chat_conversation', groupId, { name: existing.name })
      return { ok: true }
    }
    if (groupAction === 'unarchive') {
      ctx.checked(
        await ctx.db
          .from('chat_conversations')
          .update({ archived_at: null })
          .eq('id', groupId)
          .eq('organization_id', orgId),
      )
      await recordAudit('unarchive_group', 'chat_conversation', groupId, { name: existing.name })
      return { ok: true }
    }
    if (groupAction === 'delete') {
      await deleteConversationStorageFiles(ctx, orgId, groupId)
      ctx.checked(
        await ctx.db.from('chat_conversations').delete().eq('id', groupId).eq('organization_id', orgId),
      )
      await recordAudit('delete_group', 'chat_conversation', groupId, { name: existing.name })
      return { ok: true }
    }
    ctx.fail(400, 'Invalid group action')
  }

  if (operation === 'review_report') {
    const reportId = String(body.reportId ?? '')
    const nextStatus =
      body.status === 'reviewed' || body.status === 'dismissed' || body.status === 'action_taken'
        ? body.status
        : null
    if (!UUID_RE.test(reportId) || !nextStatus) ctx.fail(400, 'Invalid report review request')

    const report = ctx.checked(
      await ctx.db
        .from('chat_reported_messages')
        .select('*')
        .eq('id', reportId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    if (!report) ctx.fail(404, 'Report not found')

    ctx.checked(
      await ctx.db
        .from('chat_reported_messages')
        .update({
          status: nextStatus,
          reviewed_by: adminEmail,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', reportId)
        .eq('organization_id', orgId),
    )

    if (nextStatus === 'action_taken' && body.deleteMessage === true) {
      ctx.checked(
        await ctx.db
          .from('chat_messages')
          .update({ deleted_at: new Date().toISOString(), content: '' })
          .eq('id', report.message_id)
          .eq('organization_id', orgId),
      )
    }

    await recordAudit('review_reported_message', 'chat_reported_message', reportId, {
      status: nextStatus,
      deleteMessage: Boolean(body.deleteMessage),
    })
    return { ok: true }
  }

  ctx.fail(400, `Unknown admin chat operation: ${operation}`)
}
