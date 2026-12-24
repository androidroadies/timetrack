import { cleanupUserCalls, handleDesktopChatCall, loadActiveCallsForUser } from './chatCalls.ts'
import {
  assertFileSharingAllowed,
  CHAT_BUCKET,
  handleChatFileOperation,
  removeMessageAttachments,
  removeStoredFiles,
} from './chatFiles.ts'
import {
  ALLOWED_MIME_BY_EXT,
  BLOCKED_EXTS,
  checkDeclaredFile,
  DEFAULT_ALLOWED_EXTS,
  sanitizeFileName,
  validateFileContent,
} from './chatFileValidation.ts'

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
  /** Injectable for tests; reads uploaded objects back in ranges for verification. */
  fetchImpl?: typeof fetch
  /** Resolves the employee's scheduled hours; only called when the organisation restricts chat to them. */
  isWithinWorkingHours?: (actor: ChatActor, orgId: string) => Promise<boolean>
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

function decodeBase64(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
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

/** Only employees use the desktop app, so managers and administrators could never read a message sent to them. */
function canReceiveChat(user: { email: string; role: string; status: string } | undefined, disabled: Set<string>): boolean {
  return Boolean(user && user.role === 'employee' && user.status === 'active' && !disabled.has(user.email))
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

/** Group members see history from the moment they (re)joined; owners and direct messages see everything. */
function historyCutoff(conv: Record<string, unknown>, member: Record<string, unknown> | undefined): string | null {
  return conv.type === 'group' && member?.role !== 'owner' && member?.joined_at ? String(member.joined_at) : null
}

/** Loads a message only if the employee may currently see it: same organisation, active member, after their join date. */
async function requireVisibleMessage(ctx: ChatHelpers, orgId: string, actorEmail: string, messageId: unknown) {
  const id = String(messageId ?? '')
  if (!UUID_RE.test(id)) ctx.fail(400, 'Invalid message ID')
  const msg = ctx.checked(
    await ctx.db.from('chat_messages').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle(),
  ) as Record<string, unknown> | null
  if (!msg) return ctx.fail(404, 'Message not found')
  const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, String(msg.conversation_id))
  const cutoff = historyCutoff(conv, member)
  if (cutoff && compareIsoTimestamps(String(msg.created_at), cutoff) < 0) ctx.fail(404, 'Message not found')
  return { msg, conv, member }
}

/** Per-employee write limits, shared across devices through the existing database rate limiter. */
const OPS_PER_MINUTE: Record<string, number> = {
  create_direct_conversation: 30,
  create_group_conversation: 10,
  update_group: 30,
  manage_group_member: 120,
  edit_message: 40,
  delete_message: 60,
  toggle_reaction: 90,
  toggle_pin_message: 40,
  forward_message: 30,
  report_message: 10,
  search_messages: 60,
  list_shared_files: 60,
  get_attachment_url: 120,
  create_upload: 60,
}

async function enforceOperationLimit(ctx: ChatHelpers, operation: string, actorEmail: string): Promise<void> {
  const max = OPS_PER_MINUTE[operation]
  if (!max || typeof ctx.db.rpc !== 'function') return
  const allowed = ctx.checked(await ctx.db.rpc('consume_rate_limit', {
    p_key: `chat:${operation}:${actorEmail}`, p_max_attempts: max, p_window_minutes: 1,
  }))
  if (!allowed) ctx.fail(429, 'Too many requests. Please wait a moment.')
}

/** Security-relevant employee actions. Records who did what to which record, never message text. */
async function recordChatAudit(
  ctx: ChatHelpers, orgId: string, actorEmail: string, action: string, targetType: string, targetId: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await ctx.db.from('chat_audit_events').insert({
    organization_id: orgId, actor_email: actorEmail, action, target_type: targetType, target_id: targetId, metadata,
  })
}

async function loadChatDisabledEmails(ctx: ChatHelpers, orgId: string): Promise<Set<string>> {
  const rows = (ctx.checked(
    await ctx.db.from('chat_employee_permissions').select('employee_email')
      .eq('organization_id', orgId).eq('chat_enabled', false),
  ) ?? []) as Array<{ employee_email: string }>
  return new Set(rows.map((r) => normEmail(r.employee_email)))
}

/** Rebuilds the list preview after the newest message was edited, deleted or moderated. */
export async function refreshConversationPreview(ctx: ChatHelpers, orgId: string, conversationId: string): Promise<void> {
  const rows = (ctx.checked(
    await ctx.db.from('chat_messages').select('content,message_type,created_at')
      .eq('conversation_id', conversationId).eq('organization_id', orgId)
      .is('deleted_at', null).order('created_at', { ascending: false }).limit(1),
  ) ?? []) as Array<{ content: string; message_type: string; created_at: string }>
  const latest = rows[0]
  ctx.checked(
    await ctx.db.from('chat_conversations').update({
      last_message_at: latest?.created_at ?? null,
      last_message_preview: latest ? formatMessagePreview(latest.content, latest.message_type) : null,
    }).eq('id', conversationId).eq('organization_id', orgId),
  )
}

/** Never exposes storage paths: uploaded group images are referenced by an opaque key and signed on request. */
function publicConversation(conv: Record<string, unknown>): Record<string, unknown> {
  const avatar = String(conv.avatar_url ?? '')
  if (!avatar.startsWith('storage:')) return { ...conv, avatar_key: null }
  return { ...conv, avatar_url: null, avatar_key: avatar.split('/').pop()!.slice(0, 36) }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, '_')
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
        await ctx.db.storage.from(CHAT_BUCKET).remove(paths)
      }
      if (atts.length < 100) break
      offset += 100
    }
    const [conv, pending] = await Promise.all([
      ctx.db.from('chat_conversations').select('avatar_url').eq('id', conversationId).eq('organization_id', orgId).maybeSingle(),
      ctx.db.from('chat_pending_uploads').select('storage_path').eq('conversation_id', conversationId).eq('organization_id', orgId),
    ])
    const avatar = String(conv.data?.avatar_url ?? '')
    await removeStoredFiles(ctx, [
      ...(avatar.startsWith('storage:') ? [avatar.slice(8)] : []),
      ...((pending.data ?? []) as Array<{ storage_path: string }>).map((u) => u.storage_path),
    ])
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

/** Adds sender, attachments (signed), reactions, receipts and the quoted message to raw message rows. */
async function enrichMessages(ctx: ChatHelpers, orgId: string, rows: Array<Record<string, unknown>>, cutoff: string | null) {
  const msgIds = rows.map((m) => String(m.id))
  // Never fetch or sign attachments/reactions for soft-deleted / admin-moderated messages
  const activeMsgIds = rows.filter((m) => !m.deleted_at).map((m) => String(m.id))
  const inPage = new Map(rows.map((m) => [String(m.id), m]))
  const missingReplyIds = [...new Set(
    rows.filter((m) => m.reply_to_id && !m.deleted_at && !inPage.has(String(m.reply_to_id))).map((m) => String(m.reply_to_id)),
  )]
  const none = Promise.resolve({ data: [], error: null })
  const related = (table: string, ids: string[]) => ids.length > 0
    ? ctx.db.from(table).select('*').in('message_id', ids).eq('organization_id', orgId)
    : none
  const [{ byEmail }, attRes, reactRes, recRes, replyRes] = await Promise.all([
    loadOrgUsersMap(ctx, orgId),
    related('chat_message_attachments', activeMsgIds),
    related('chat_message_reactions', activeMsgIds),
    related('chat_message_receipts', msgIds),
    missingReplyIds.length > 0
      ? ctx.db.from('chat_messages').select('id,conversation_id,sender_email,content,message_type,created_at,deleted_at')
        .in('id', missingReplyIds).eq('organization_id', orgId)
      : none,
  ])
  const attachments = (ctx.checked(attRes) ?? []) as Array<Record<string, unknown>>
  const signedByPath = await signAttachmentUrlsBatch(ctx, attachments.map((att) => String(att.storage_path)))
  const group = (items: Array<Record<string, unknown>>, map: (r: Record<string, unknown>) => Record<string, unknown>) => {
    const grouped = new Map<string, Array<Record<string, unknown>>>()
    for (const r of items) {
      const mid = String(r.message_id)
      const list = grouped.get(mid)
      if (list) list.push(map(r))
      else grouped.set(mid, [map(r)])
    }
    return grouped
  }
  const attachmentsByMsg = group(attachments, (a) => ({
    ...a,
    uploader_id: normEmail(String(a.uploader_email)),
    signed_url: signedByPath.get(String(a.storage_path)) ?? null,
  }))
  const byEmployee = (r: Record<string, unknown>) => ({ ...r, employee_id: normEmail(String(r.employee_email)) })
  const reactionsByMsg = group((ctx.checked(reactRes) ?? []) as Array<Record<string, unknown>>, byEmployee)
  const receiptsByMsg = group((ctx.checked(recRes) ?? []) as Array<Record<string, unknown>>, byEmployee)
  for (const r of (ctx.checked(replyRes) ?? []) as Array<Record<string, unknown>>) inPage.set(String(r.id), r)

  return rows.map((m) => {
    const mid = String(m.id)
    const senderEm = normEmail(String(m.sender_email))
    const quoted = m.reply_to_id ? inPage.get(String(m.reply_to_id)) : undefined
    const quotedVisible = quoted && quoted.conversation_id === m.conversation_id && !quoted.deleted_at &&
      (!cutoff || compareIsoTimestamps(String(quoted.created_at), cutoff) >= 0)
    const quotedSender = quoted ? normEmail(String(quoted.sender_email)) : ''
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
      reply_to: !m.reply_to_id ? null : quotedVisible
        ? {
          id: String(quoted.id),
          sender_name: byEmail.get(quotedSender)?.name ?? quotedSender,
          preview: formatMessagePreview(String(quoted.content ?? ''), String(quoted.message_type)),
        }
        : { id: String(m.reply_to_id), sender_name: null, preview: null },
      attachments: attachmentsByMsg.get(mid) ?? [],
      reactions: reactionsByMsg.get(mid) ?? [],
      receipts: receiptsByMsg.get(mid) ?? [],
    }
  })
}

const AFTER_HOURS_BLOCKED = new Set([
  'create_direct_conversation', 'create_group_conversation', 'send_message', 'forward_message', 'edit_message',
  'toggle_reaction', 'create_upload', 'upload_attachment', 'call_start',
])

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

  // Chat hours are separate from attendance: outside them people can still read, but not send or call
  const availability = { canSend: true, reason: null as string | null }
  if (orgSettings.allow_after_hours === false && ctx.isWithinWorkingHours) {
    const needsCheck = operation === 'bootstrap' || operation === 'sync' || AFTER_HOURS_BLOCKED.has(operation)
    if (needsCheck && !(await ctx.isWithinWorkingHours(actor, orgId))) {
      availability.canSend = false
      availability.reason = 'Your organisation allows chat only during working hours. You can still read messages.'
      if (AFTER_HOURS_BLOCKED.has(operation)) ctx.fail(403, availability.reason)
    }
  }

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
        availability,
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

    const [, { byEmail, presences }, disabledEmails, convData] = await Promise.all([
      presencePromise,
      loadOrgUsersMap(ctx, orgId),
      loadChatDisabledEmails(ctx, orgId),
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

    const employees = [...byEmail.values()].filter((u) => canReceiveChat(u, disabledEmails) && u.email !== actorEmail)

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
          const joinedAt = historyCutoff(c, myMem)
          const allConvMsgs = msgsByConv.get(cid) ?? []
          const convMsgs = joinedAt
            ? allConvMsgs.filter((m) => compareIsoTimestamps(m.created_at, joinedAt) >= 0)
            : allConvMsgs
          const latestMsg = convMsgs[0] ?? null
          let unreadFromMsgs = 0
          let latestUnreadMsg: (typeof recentMsgs)[number] | null = null
          let latestMentionMsg: (typeof recentMsgs)[number] | null = null

          for (const msg of convMsgs) {
            if (normEmail(msg.sender_email) === actorEmail) continue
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
            (!joinedAt || compareIsoTimestamps(String(c.last_message_at), joinedAt) >= 0)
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

          const beforeJoin = Boolean(joinedAt && c.last_message_at && compareIsoTimestamps(String(c.last_message_at), joinedAt) < 0)
          return {
            ...publicConversation(c),
            created_at: c.created_at,
            ...(beforeJoin ? { last_message_at: joinedAt, last_message_preview: null } : {}),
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
      availability,
    }
  }

  if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
    if (operation !== 'update_notification_prefs') {
      ctx.fail(403, 'Chat access is disabled by your organisation administrator')
    }
  }

  await enforceOperationLimit(ctx, operation, actorEmail)

  if (operation === 'list_org_employees') {
    const query = typeof body.query === 'string' ? body.query.trim().toLowerCase() : ''
    const [{ byEmail }, disabled] = await Promise.all([loadOrgUsersMap(ctx, orgId), loadChatDisabledEmails(ctx, orgId)])
    const employees = [...byEmail.values()].filter((u) => {
      if (!canReceiveChat(u, disabled) || u.email === actorEmail) return false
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
    if (!canReceiveChat(target, await loadChatDisabledEmails(ctx, orgId))) {
      ctx.fail(403, 'This employee does not have chat access')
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

    const [{ byEmail }, disabled] = await Promise.all([loadOrgUsersMap(ctx, orgId), loadChatDisabledEmails(ctx, orgId)])
    const validEmails = new Set<string>()
    for (const ref of rawMembers) {
      const found = byEmail.get(normEmail(ref)) ?? [...byEmail.values()].find((u) => u.user_id === ref)
      if (!found || found.status !== 'active') {
        ctx.fail(403, 'All group members must be active employees in your organisation')
      }
      if (!canReceiveChat(found, disabled)) ctx.fail(403, `${found.name} does not have chat access`)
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
    await recordChatAudit(ctx, orgId, actorEmail, 'group_created', 'chat_conversation', created.id, { members: memberRows.length })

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
      await recordChatAudit(ctx, orgId, actorEmail, 'group_deleted', 'chat_conversation', conversationId, { name: conv.name })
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
    const oldAvatar = String(conv.avatar_url ?? '')
    if (body.removeAvatar === true) patch.avatar_url = null

    const updated = ctx.checked(
      await ctx.db
        .from('chat_conversations')
        .update(patch)
        .eq('id', conversationId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    if (body.removeAvatar === true && oldAvatar.startsWith('storage:')) await removeStoredFiles(ctx, [oldAvatar.slice(8)])
    if (typeof body.archived === 'boolean') {
      await recordChatAudit(ctx, orgId, actorEmail, body.archived ? 'group_archived' : 'group_unarchived', 'chat_conversation', conversationId)
    }
    return { conversation: publicConversation(updated) }
  }

  if (operation === 'get_group_avatars') {
    const ids = [...new Set((Array.isArray(body.conversationIds) ? body.conversationIds : []).map(String))]
      .filter((id) => UUID_RE.test(id)).slice(0, 50)
    if (!ids.length) return { avatars: {} }
    const mine = (ctx.checked(
      await ctx.db.from('chat_conversation_members').select('conversation_id')
        .in('conversation_id', ids).eq('organization_id', orgId).eq('employee_email', actorEmail).is('removed_at', null),
    ) ?? []) as Array<{ conversation_id: string }>
    if (!mine.length) return { avatars: {} }
    const convs = (ctx.checked(
      await ctx.db.from('chat_conversations').select('id,avatar_url')
        .in('id', mine.map((m) => m.conversation_id)).eq('organization_id', orgId),
    ) ?? []) as Array<{ id: string; avatar_url: string | null }>
    const stored = convs.filter((c) => c.avatar_url?.startsWith('storage:'))
    const signed = await signAttachmentUrlsBatch(ctx, stored.map((c) => c.avatar_url!.slice(8)))
    return { avatars: Object.fromEntries(stored.map((c) => [c.id, signed.get(c.avatar_url!.slice(8)) ?? null])) }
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

    const auditMember = (action: string, metadata: Record<string, unknown> = {}) =>
      recordChatAudit(ctx, orgId, actorEmail, action, 'chat_conversation', conversationId, { employee: target.email, ...metadata })

    if (actionType === 'add') {
      if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
      if (!canReceiveChat(target, await loadChatDisabledEmails(ctx, orgId))) {
        ctx.fail(403, 'This employee does not have chat access')
      }
      const current = ctx.checked(
        await ctx.db.from('chat_conversation_members').select('id')
          .eq('conversation_id', conversationId).eq('organization_id', orgId)
          .eq('employee_email', target.email).is('removed_at', null).maybeSingle(),
      )
      // Re-adding a current member must not reset their role or hide history they can already see
      if (current) return { ok: true }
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
              last_read_at: null,
              mark_unread: false,
            },
            { onConflict: 'conversation_id,employee_email' },
          ),
      )
      await auditMember('group_member_added')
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
      await auditMember('group_member_removed')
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
      await auditMember('group_role_changed', { role: nextRole })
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
      if (target.email === actorEmail) ctx.fail(400, 'You already own this group')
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
      await auditMember('group_ownership_transferred')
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
    return {
      messages: await enrichMessages(ctx, orgId, rawMessages, historyCutoff(conv, member)),
      hasMore: rawMessages.length === limit,
    }
  }

  if (operation === 'list_pinned_messages') {
    const conversationId = String(body.conversationId ?? '')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    const cutoff = historyCutoff(conv, member)
    let q = ctx.db.from('chat_messages').select('*')
      .eq('conversation_id', conversationId).eq('organization_id', orgId)
      .eq('is_pinned', true).is('deleted_at', null)
      .order('created_at', { ascending: false }).limit(50)
    if (cutoff) q = q.gte('created_at', cutoff)
    const rows = (ctx.checked(await q) ?? []) as Array<Record<string, unknown>>
    return { messages: await enrichMessages(ctx, orgId, rows, cutoff) }
  }

  if (operation === 'search_messages' || operation === 'list_shared_files') {
    const query = String(body.query ?? '').trim().slice(0, 100)
    if (operation === 'search_messages' && query.length < 2) ctx.fail(400, 'Type at least 2 characters to search')
    const limit = Math.min(Math.max(Math.floor(Number(body.limit ?? 40)) || 40, 1), 100)

    // Search only conversations the employee belongs to right now
    let memberQuery = ctx.db.from('chat_conversation_members').select('*')
      .eq('employee_email', actorEmail).eq('organization_id', orgId).is('removed_at', null)
    if (body.conversationId !== undefined) {
      await requireActiveMembership(ctx, orgId, actorEmail, String(body.conversationId))
      memberQuery = memberQuery.eq('conversation_id', String(body.conversationId))
    }
    const memberships = (ctx.checked(await memberQuery) ?? []) as Array<Record<string, unknown>>
    if (!memberships.length) return { results: [], hasMore: false }
    const convs = ((ctx.checked(
      await ctx.db.from('chat_conversations').select('id,type,name,direct_pair_key')
        .in('id', memberships.map((m) => String(m.conversation_id))).eq('organization_id', orgId),
    ) ?? []) as Array<Record<string, unknown>>)
      .filter((c) => !(c.type === 'direct' && String(c.direct_pair_key ?? '').startsWith(`deleted:${actorEmail}:`)))
    if (!convs.length) return { results: [], hasMore: false }
    const memberByConv = new Map(memberships.map((m) => [String(m.conversation_id), m]))
    const convById = new Map(convs.map((c) => [String(c.id), c]))
    const visible = (conversationId: string, createdAt: string) => {
      const conv = convById.get(conversationId)
      if (!conv) return false
      const cutoff = historyCutoff(conv, memberByConv.get(conversationId))
      return !cutoff || compareIsoTimestamps(createdAt, cutoff) >= 0
    }

    const files = operation === 'list_shared_files'
    const table = files ? 'chat_message_attachments' : 'chat_messages'
    const found: Array<Record<string, unknown>> = []
    let before = typeof body.before === 'string' && Number.isFinite(Date.parse(body.before)) ? body.before : null
    let exhausted = false
    // Rows from before someone joined a group are dropped after the query, so keep reading until the page is full
    for (let page = 0; page < 6 && found.length < limit && !exhausted; page++) {
      let q = ctx.db.from(table).select('*')
        .in('conversation_id', [...convById.keys()]).eq('organization_id', orgId)
        .order('created_at', { ascending: false }).limit(100)
      if (!files) q = q.is('deleted_at', null).ilike('content', `%${escapeLike(sanitizeChatContent(query))}%`)
      else if (query) q = q.ilike('file_name', `%${escapeLike(query)}%`)
      if (before) q = q.lt('created_at', before)
      const rows = (ctx.checked(await q) ?? []) as Array<Record<string, unknown>>
      exhausted = rows.length < 100
      if (rows.length) before = String(rows[rows.length - 1].created_at)
      found.push(...rows.filter((r) => visible(String(r.conversation_id), String(r.created_at))))
    }
    const hasMore = found.length > limit || !exhausted
    let results = found.slice(0, limit)
    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const nameOf = (email: unknown) => byEmail.get(normEmail(String(email)))?.name ?? String(email)
    if (!files) {
      return {
        hasMore,
        results: results.map((m) => ({
          id: m.id,
          conversation_id: m.conversation_id,
          content: m.content,
          message_type: m.message_type,
          created_at: m.created_at,
          sender_id: normEmail(String(m.sender_email)),
          sender_name: nameOf(m.sender_email),
        })),
      }
    }
    const parentIds = [...new Set(results.map((a) => String(a.message_id)))]
    const live = new Set(parentIds.length === 0 ? [] : ((ctx.checked(
      await ctx.db.from('chat_messages').select('id').in('id', parentIds).eq('organization_id', orgId).is('deleted_at', null),
    ) ?? []) as Array<{ id: string }>).map((m) => m.id))
    results = results.filter((a) => live.has(String(a.message_id)))
    const signed = await signAttachmentUrlsBatch(
      ctx, results.filter((a) => String(a.mime_type).startsWith('image/')).map((a) => String(a.storage_path)),
    )
    return {
      hasMore,
      results: results.map((a) => ({
        ...a,
        uploader_id: normEmail(String(a.uploader_email)),
        uploader_name: nameOf(a.uploader_email),
        signed_url: signed.get(String(a.storage_path)) ?? null,
      })),
    }
  }

  // Moves preview/ordering forward for a new message and marks it read for its own sender
  async function touchConversation(conversationId: string, createdAt: string, preview: string) {
    const nowIso = new Date().toISOString()
    ctx.checked(
      await ctx.db.from('chat_conversations')
        .update({ last_message_at: createdAt, last_message_preview: preview.slice(0, 120), updated_at: nowIso })
        .eq('id', conversationId).eq('organization_id', orgId),
    )
    // Clear typing indicator after sending & advance sender's own last_read_at using the DB message timestamp
    await Promise.all([
      ctx.db.from('chat_conversation_members').update({ last_read_at: createdAt, mark_unread: false })
        .eq('conversation_id', conversationId).eq('organization_id', orgId).eq('employee_email', actorEmail),
      ctx.db.from('chat_user_presence').upsert({
        employee_email: actorEmail,
        organization_id: orgId,
        status: 'online',
        last_seen_at: nowIso,
        typing_conversation_id: null,
        typing_at: null,
      }),
    ])
  }

  async function assertMessageRate() {
    const recent = await ctx.db.from('chat_messages').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('sender_email', actorEmail)
      .gte('created_at', new Date(Date.now() - 60_000).toISOString())
    if ((recent.count ?? 0) >= 40) ctx.fail(429, 'Too many messages sent. Please wait a moment.')
  }

  if (operation === 'forward_message') {
    // The server copies the original, so forwarded text and files cannot be altered by the sender's app
    const { msg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId)
    if (msg.deleted_at) ctx.fail(404, 'Message not found')
    const targetId = String(body.conversationId ?? '')
    const { conv: target } = await requireActiveMembership(ctx, orgId, actorEmail, targetId)
    if (target.archived_at) ctx.fail(403, 'This conversation is archived')
    const clientMessageId = String(body.clientMessageId ?? '').trim().slice(0, 128) || crypto.randomUUID()
    const findExisting = async () => ctx.checked(
      await ctx.db.from('chat_messages').select('*').eq('conversation_id', targetId).eq('organization_id', orgId)
        .eq('sender_email', actorEmail).eq('client_message_id', clientMessageId).maybeSingle(),
    ) as Record<string, unknown> | null
    const already = await findExisting()
    if (already) return { idempotent: true, message: (await enrichMessages(ctx, orgId, [already], null))[0] }
    await assertMessageRate()

    const sources = (ctx.checked(
      await ctx.db.from('chat_message_attachments').select('*').eq('message_id', msg.id).eq('organization_id', orgId),
    ) ?? []) as Array<Record<string, unknown>>
    const copies: Array<Record<string, unknown>> = []
    if (sources.length) {
      assertFileSharingAllowed(ctx, orgSettings, myPerms)
      for (const a of sources) {
        const path = `organizations/${encodeURIComponent(orgId)}/conversations/${targetId}/${crypto.randomUUID()}_${sanitizeFileName(String(a.file_name))}`
        const copied = await ctx.db.storage.from(CHAT_BUCKET).copy(String(a.storage_path), path)
        if (copied.error) {
          await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)))
          ctx.fail(502, 'Could not copy the attached file. Please try again.')
        }
        copies.push({
          conversation_id: targetId, organization_id: orgId, uploader_email: actorEmail,
          file_name: a.file_name, file_size: a.file_size, mime_type: a.mime_type, file_ext: a.file_ext, storage_path: path,
        })
      }
    }
    const res = await ctx.db.from('chat_messages').insert({
      conversation_id: targetId,
      organization_id: orgId,
      sender_email: actorEmail,
      client_message_id: clientMessageId,
      content: msg.content,
      message_type: copies.length ? 'file' : 'text',
      forwarded_from_id: msg.id,
    }).select('*').single()
    if (res.error) {
      await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)))
      const raced = res.error.code === '23505' ? await findExisting() : null
      if (raced) return { idempotent: true, message: (await enrichMessages(ctx, orgId, [raced], null))[0] }
    }
    const created = ctx.checked(res) as Record<string, unknown>
    if (copies.length) {
      const attached = await ctx.db.from('chat_message_attachments').insert(copies.map((c) => ({ ...c, message_id: created.id })))
      if (attached.error) {
        await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)))
        await ctx.db.from('chat_messages').delete().eq('id', created.id).eq('organization_id', orgId)
        ctx.checked(attached)
      }
    }
    await touchConversation(targetId, String(created.created_at), formatMessagePreview(String(msg.content), String(created.message_type)))
    return { message: (await enrichMessages(ctx, orgId, [created], null))[0] }
  }

  if (operation === 'send_message') {
    const conversationId = String(body.conversationId ?? '')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')

    const clientMessageId =
      typeof body.clientMessageId === 'string' && body.clientMessageId.trim()
        ? body.clientMessageId.trim().slice(0, 128)
        : crypto.randomUUID()
    const content = sanitizeChatContent(String(body.content ?? '')).slice(0, 4000)
    if (!content) ctx.fail(400, 'Message cannot be empty')

    const messageType =
      body.messageType === 'announcement' && conv.type === 'group' ? 'announcement' : 'text'
    if (messageType === 'announcement' && member.role !== 'owner' && member.role !== 'admin') {
      ctx.fail(403, 'Only group admins can post announcements')
    }

    // Strictly idempotent: a retry returns the stored message before any limit applies, and never overwrites it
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
    await assertMessageRate()

    let replyToId: string | null = null
    if (typeof body.replyToId === 'string' && UUID_RE.test(body.replyToId)) {
      const replyTarget = ctx.checked(
        await ctx.db
          .from('chat_messages')
          .select('id,created_at')
          .eq('id', body.replyToId)
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      )
      const cutoff = historyCutoff(conv, member)
      if (replyTarget && (!cutoff || compareIsoTimestamps(String(replyTarget.created_at), cutoff) >= 0)) replyToId = replyTarget.id
    }

    let forwardedFromId: string | null = null
    if (typeof body.forwardedFromId === 'string' && UUID_RE.test(body.forwardedFromId)) {
      const { msg: srcMsg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.forwardedFromId)
      forwardedFromId = String(srcMsg.id)
    }

    const explicitMentions = Array.isArray(body.mentions)
      ? body.mentions.map((x) => normEmail(String(x))).slice(0, 50)
      : []

    let mentions = explicitMentions
    if (content.includes('@') || explicitMentions.length > 0) {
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
      const memberEmails = new Set(convMembers.map((m) => m.email))
      mentions = extractMentionsFromContent(
        content,
        convMembers,
        actorEmail,
        conv.type === 'group',
        explicitMentions.filter((em) => memberEmails.has(em)),
      )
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

    await touchConversation(conversationId, String(inserted.created_at ?? new Date().toISOString()), content)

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
    await refreshConversationPreview(ctx, orgId, String(existing.conversation_id))
    return { message: { ...updated, sender_id: actorEmail } }
  }

  if (operation === 'delete_message') {
    const { msg, conv, member } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId)
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
    const isOwn = normEmail(String(msg.sender_email)) === actorEmail
    if (!isOwn && member.role !== 'owner' && member.role !== 'admin') {
      ctx.fail(403, 'You do not have permission to delete this message')
    }
    if (msg.deleted_at) return { message: msg }

    const updated = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .update({ deleted_at: new Date().toISOString(), content: '', is_pinned: false })
        .eq('id', msg.id)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    await removeMessageAttachments(ctx, orgId, String(msg.id))
    await refreshConversationPreview(ctx, orgId, String(msg.conversation_id))
    if (!isOwn) {
      await recordChatAudit(ctx, orgId, actorEmail, 'group_message_deleted_by_admin', 'chat_message', String(msg.id), {
        conversation_id: msg.conversation_id, sender: msg.sender_email,
      })
    }
    return { message: updated }
  }

  if (operation === 'toggle_reaction') {
    const messageId = String(body.messageId ?? '')
    const emoji = String(body.emoji ?? '').trim()
    // Emoji only: no letters or markup can be stored as a "reaction"
    if (!emoji || emoji.length > 16 || !/^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f]+$/u.test(emoji) || /^[0-9#*]+$/.test(emoji)) {
      ctx.fail(400, 'Invalid reaction')
    }
    const { msg, conv } = await requireVisibleMessage(ctx, orgId, actorEmail, messageId)
    if (msg.deleted_at) ctx.fail(404, 'Message not found')
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')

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
    const inserted = await ctx.db.from('chat_message_reactions').insert({
      message_id: messageId,
      organization_id: orgId,
      employee_email: actorEmail,
      emoji,
    })
    // A second device adding the same reaction at the same moment is already the desired state
    if (inserted.error?.code !== '23505') ctx.checked(inserted)
    return { added: true }
  }

  if (operation === 'toggle_pin_message') {
    const { msg, conv } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId)
    if (msg.deleted_at) ctx.fail(404, 'Message not found')
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
    const updated = ctx.checked(
      await ctx.db
        .from('chat_messages')
        .update({ is_pinned: typeof body.pinned === 'boolean' ? body.pinned : !msg.is_pinned })
        .eq('id', msg.id)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )
    return { message: updated }
  }

  /** Writes only missing receipts and keeps the first delivered/read time of each message. */
  async function writeReceipts(messages: Array<{ id: string }>, read: boolean) {
    if (!messages.length) return
    const existing = (ctx.checked(
      await ctx.db.from('chat_message_receipts').select('message_id,delivered_at,read_at')
        .in('message_id', messages.map((m) => m.id)).eq('organization_id', orgId).eq('employee_email', actorEmail),
    ) ?? []) as Array<{ message_id: string; delivered_at: string | null; read_at: string | null }>
    const known = new Map(existing.map((r) => [r.message_id, r]))
    const nowIso = new Date().toISOString()
    const rows = messages
      .filter((m) => (read ? !known.get(m.id)?.read_at : !known.has(m.id)))
      .map((m) => ({
        message_id: m.id,
        organization_id: orgId,
        employee_email: actorEmail,
        delivered_at: known.get(m.id)?.delivered_at ?? nowIso,
        ...(read ? { read_at: nowIso } : {}),
      }))
    if (rows.length) {
      ctx.checked(await ctx.db.from('chat_message_receipts')
        .upsert(rows, { onConflict: 'message_id,employee_email', ignoreDuplicates: !read }))
    }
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
        .limit(100),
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

    // The app polls while a conversation is open: write only when something actually changed
    if (finalReadAt !== existingReadAt || member.mark_unread) {
      ctx.checked(
        await ctx.db
          .from('chat_conversation_members')
          .update({ last_read_at: finalReadAt, mark_unread: false })
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .eq('employee_email', actorEmail),
      )
    }

    await writeReceipts(
      recentMsgs.filter((m) =>
        normEmail(m.sender_email) !== actorEmail && compareIsoTimestamps(m.created_at, finalReadAt) <= 0),
      true,
    )
    return { ok: true, last_read_at: finalReadAt }
  }

  if (operation === 'mark_delivered') {
    // Sent by the app after it has actually received the messages; fetching alone never counts as delivery
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 30) as Array<Record<string, unknown>>
    for (const item of items) {
      const conversationId = String(item?.conversationId ?? '')
      const upTo = String(item?.upToCreatedAt ?? '')
      if (!UUID_RE.test(conversationId) || !Number.isFinite(Date.parse(upTo))) continue
      const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
      const cutoff = historyCutoff(conv, member)
      const rows = (ctx.checked(
        await ctx.db.from('chat_messages').select('id,sender_email,created_at')
          .eq('conversation_id', conversationId).eq('organization_id', orgId)
          .is('deleted_at', null).order('created_at', { ascending: false }).limit(100),
      ) ?? []) as Array<{ id: string; sender_email: string; created_at: string }>
      await writeReceipts(rows.filter((m) =>
        normEmail(m.sender_email) !== actorEmail && compareIsoTimestamps(m.created_at, upTo) <= 0 &&
        (!cutoff || compareIsoTimestamps(m.created_at, cutoff) >= 0)), false)
    }
    return { ok: true }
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

  if (operation === 'create_upload' || operation === 'complete_upload' || operation === 'cancel_upload') {
    return handleChatFileOperation(
      {
        ctx, orgId, actorEmail, orgSettings, myPerms, requireActiveMembership, touchConversation,
        sanitizeContent: sanitizeChatContent, signUrl: signAttachmentUrl,
      },
      operation,
      body,
    )
  }

  // Kept for desktop apps released before direct uploads (limited to about 10 MB by the request size)
  if (operation === 'upload_attachment') {
    assertFileSharingAllowed(ctx, orgSettings, myPerms)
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

    let bytes: Uint8Array
    try {
      bytes = decodeBase64(base64)
    } catch {
      return ctx.fail(400, 'Invalid file encoding')
    }
    const declared = checkDeclaredFile(
      { fileName: rawFileName, mimeType, size: bytes.length },
      { allowedTypes: orgSettings.allowed_file_types, maxBytes: Number(orgSettings.max_file_size_bytes ?? 26214400) },
    )
    if (!declared.ok) return ctx.fail(declared.status, declared.error)
    const { ext, displayName: safeName } = declared
    const contentErr = await validateFileContent(ext, bytes.length, async (start, end) => bytes.subarray(start, end))
    if (contentErr) ctx.fail(400, contentErr)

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

    const storagePath = `organizations/${encodeURIComponent(orgId)}/conversations/${conversationId}/${crypto.randomUUID()}_${sanitizeFileName(safeName)}`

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

    await touchConversation(conversationId, String(msg.created_at ?? new Date().toISOString()), `Shared file: ${safeName}`)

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
    const { msg: parentMsg } = await requireVisibleMessage(ctx, orgId, actorEmail, att.message_id)
    if (parentMsg.deleted_at) ctx.fail(404, 'Attachment is no longer available')
    const signedUrl = await signAttachmentUrl(ctx, String(att.storage_path))
    if (!signedUrl) ctx.fail(500, 'Could not generate download link')
    return { signedUrl, fileName: att.file_name, mimeType: att.mime_type, fileSize: Number(att.file_size) }
  }

  if (operation === 'report_message') {
    const reason = sanitizeChatContent(String(body.reason ?? '')).slice(0, 500)
    if (!reason) ctx.fail(400, 'Message ID and reason are required')
    const { msg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId)
    if (msg.deleted_at) ctx.fail(404, 'Message not found')
    if (normEmail(String(msg.sender_email)) === actorEmail) ctx.fail(400, 'You cannot report your own message')
    const open = ctx.checked(
      await ctx.db.from('chat_reported_messages').select('id')
        .eq('message_id', msg.id).eq('organization_id', orgId).eq('reported_by', actorEmail).eq('status', 'open').maybeSingle(),
    )
    if (open) return { ok: true }
    const report = ctx.checked(
      await ctx.db.from('chat_reported_messages').insert({
        message_id: msg.id,
        conversation_id: msg.conversation_id,
        organization_id: orgId,
        reported_by: actorEmail,
        status: 'open',
        reason,
        message_sender_email: msg.sender_email,
        // The text is shared with administrators only while the organisation has message review switched on
        message_snapshot: orgSettings.moderation_enabled ? msg.content : null,
      }).select('id').single(),
    )
    await recordChatAudit(ctx, orgId, actorEmail, 'message_reported', 'chat_reported_message', report.id)
    return { ok: true, contentShared: Boolean(orgSettings.moderation_enabled) }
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

  async function recordAudit(
    action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}, required = false,
  ) {
    const written = await ctx.db.from('chat_audit_events').insert({
      organization_id: orgId,
      actor_email: adminEmail,
      action,
      target_type: targetType,
      target_id: targetId,
      metadata,
    })
    if (required) ctx.checked(written)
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

    // The file list above is capped, so the total has to come from the database
    let totalStorageBytes = attachments.reduce((sum, a) => sum + Number(a.file_size ?? 0), 0)
    if (typeof ctx.db.rpc === 'function') {
      const usage = await ctx.db.rpc('chat_storage_usage', { p_organization_id: orgId })
      const row = (Array.isArray(usage.data) ? usage.data[0] : usage.data) as { total_bytes?: number | string } | null
      if (!usage.error && row) totalStorageBytes = Number(row.total_bytes ?? 0)
    }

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
        created_by_name: byEmail.get(normEmail(String(g.created_by ?? '')))?.name ?? g.created_by,
        member_count: memberCounts[String(g.id)] ?? 0,
      })),
      sharedFiles: attachments.map((a) => ({
        ...a,
        uploader_name: byEmail.get(normEmail(String(a.uploader_email)))?.name ?? String(a.uploader_email),
      })),
      // Message text never travels with the list; opening one report is a separate, audited action
      reports: reports.map(({ message_snapshot, ...r }) => ({
        ...r,
        reporter_name: byEmail.get(normEmail(String(r.reported_by)))?.name ?? r.reported_by,
        has_content: Boolean(settings.moderation_enabled && message_snapshot),
      })),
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

  if (operation === 'view_reported_message') {
    const settings = await getOrgChatSettings(ctx, orgId)
    if (!settings.moderation_enabled) ctx.fail(403, 'Reported message review is switched off in Chat Settings')
    const reportId = String(body.reportId ?? '')
    if (!UUID_RE.test(reportId)) ctx.fail(400, 'Invalid report ID')
    const report = ctx.checked(
      await ctx.db.from('chat_reported_messages').select('*').eq('id', reportId).eq('organization_id', orgId).maybeSingle(),
    )
    if (!report) ctx.fail(404, 'Report not found')
    if (!report.message_snapshot) ctx.fail(404, 'The text of this message was not shared, because review was off when it was reported')
    // Written before the text is returned: no unlogged access
    await recordAudit('view_reported_message', 'chat_reported_message', reportId, { message_id: report.message_id }, true)
    const { byEmail } = await loadOrgUsersMap(ctx, orgId)
    const sender = normEmail(String(report.message_sender_email ?? ''))
    return { content: report.message_snapshot, senderName: byEmail.get(sender)?.name ?? sender, reportedAt: report.created_at }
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
          .update({ deleted_at: new Date().toISOString(), content: '', is_pinned: false })
          .eq('id', report.message_id)
          .eq('organization_id', orgId),
      )
      await removeMessageAttachments(ctx, orgId, String(report.message_id))
      await refreshConversationPreview(ctx, orgId, String(report.conversation_id))
    }

    await recordAudit('review_reported_message', 'chat_reported_message', reportId, {
      status: nextStatus,
      deleteMessage: Boolean(body.deleteMessage),
    })
    return { ok: true }
  }

  ctx.fail(400, `Unknown admin chat operation: ${operation}`)
}
