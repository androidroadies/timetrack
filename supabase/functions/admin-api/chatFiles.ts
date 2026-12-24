import type { ChatHelpers } from './chat.ts'
import {
  ALLOWED_MIME_BY_EXT,
  AVATAR_EXTS,
  checkDeclaredFile,
  sanitizeFileName,
  validateFileContent,
} from './chatFileValidation.ts'

export const CHAT_BUCKET = 'chat-attachments'
const MAX_AVATAR_BYTES = 5 * 1024 * 1024
const UPLOADS_PER_MINUTE = 30
const MAX_OPEN_UPLOADS = 40
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Row = Record<string, unknown>

export interface ChatFileContext {
  ctx: ChatHelpers
  orgId: string
  actorEmail: string
  orgSettings: Row
  myPerms: Row
  requireActiveMembership: (
    ctx: ChatHelpers, orgId: string, actorEmail: string, conversationId: string,
  ) => Promise<{ conv: Row; member: Row }>
  sanitizeContent: (input: string) => string
  signUrl: (ctx: ChatHelpers, path: string) => Promise<string | null>
  /** Moves the conversation's preview/order and the sender's own read marker to a newly created message. */
  touchConversation: (conversationId: string, createdAt: string, preview: string) => Promise<void>
}

export function assertFileSharingAllowed(ctx: ChatHelpers, orgSettings: Row, myPerms: Row): void {
  if (!orgSettings.allow_file_sharing || !myPerms.can_share_files) {
    ctx.fail(403, 'File sharing is disabled by your organisation policy')
  }
}

export async function removeStoredFiles(ctx: ChatHelpers, paths: string[]): Promise<void> {
  const unique = [...new Set(paths.filter(Boolean))]
  for (let i = 0; i < unique.length; i += 100) {
    try {
      await ctx.db.storage.from(CHAT_BUCKET).remove(unique.slice(i, i + 100))
    } catch {
      // Unreachable objects are private and unreferenced; never block the user's action on them
    }
  }
}

/** Deletes a message's files (objects first, then rows) once the message itself is deleted or moderated. */
export async function removeMessageAttachments(ctx: ChatHelpers, orgId: string, messageId: string): Promise<void> {
  const rows = (ctx.checked(
    await ctx.db.from('chat_message_attachments').select('id,storage_path').eq('message_id', messageId).eq('organization_id', orgId),
  ) ?? []) as Array<{ storage_path: string }>
  if (!rows.length) return
  await removeStoredFiles(ctx, rows.map((r) => r.storage_path))
  ctx.checked(await ctx.db.from('chat_message_attachments').delete().eq('message_id', messageId).eq('organization_id', orgId))
}

class StorageReadError extends Error {}

/** Reads a stored object in ranges through a short-lived signed URL; never loads the whole file. */
async function openStoredObject(ctx: ChatHelpers, path: string) {
  const signed = await ctx.db.storage.from(CHAT_BUCKET).createSignedUrl(path, 60)
  const url = signed?.data?.signedUrl as string | undefined
  if (!url) return null
  const doFetch = ctx.fetchImpl ?? fetch
  const readRange = async (start: number, end: number) => {
    if (end <= start) return { bytes: new Uint8Array(0), total: null as number | null, contentType: '' }
    const res = await doFetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } })
    if (res.status === 404 || res.status === 400) return null
    if (res.status !== 206) {
      await res.body?.cancel()
      throw new StorageReadError('Storage did not honour a range request')
    }
    const total = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? NaN)
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      total: Number.isFinite(total) ? total : null,
      contentType: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(),
    }
  }
  const first = await readRange(0, 1)
  if (!first || first.total === null) return null
  return {
    size: first.total,
    contentType: first.contentType,
    read: async (start: number, end: number) => {
      const part = await readRange(start, end)
      if (!part) throw new StorageReadError('Stored file disappeared while it was being checked')
      return part.bytes
    },
  }
}

export async function handleChatFileOperation(fc: ChatFileContext, operation: string, body: Row) {
  const { ctx, orgId, actorEmail, orgSettings, myPerms } = fc

  async function messageForClientId(conversationId: string, clientMessageId: string): Promise<Row | null> {
    return ctx.checked(
      await ctx.db.from('chat_messages').select('*')
        .eq('conversation_id', conversationId).eq('organization_id', orgId)
        .eq('sender_email', actorEmail).eq('client_message_id', clientMessageId).maybeSingle(),
    ) as Row | null
  }

  async function withAttachments(message: Row) {
    const rows = (ctx.checked(
      await ctx.db.from('chat_message_attachments').select('*').eq('message_id', message.id).eq('organization_id', orgId),
    ) ?? []) as Row[]
    const attachments = await Promise.all(rows.map(async (a) => ({
      ...a, uploader_id: a.uploader_email, signed_url: await fc.signUrl(ctx, String(a.storage_path)),
    })))
    return { ...message, sender_id: actorEmail, attachments, reactions: [], receipts: [] }
  }

  async function requirePurposeAccess(conversationId: string, purpose: string) {
    const { conv, member } = await fc.requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.archived_at) ctx.fail(403, 'This conversation is archived')
    if (purpose === 'group_avatar') {
      if (conv.type !== 'group') ctx.fail(400, 'Not a group conversation')
      if (member.role !== 'owner' && member.role !== 'admin') ctx.fail(403, 'Only group admins can update group info')
    } else {
      assertFileSharingAllowed(ctx, orgSettings, myPerms)
    }
    return conv
  }

  if (operation === 'create_upload') {
    const conversationId = String(body.conversationId ?? '')
    const purpose = body.purpose === 'group_avatar' ? 'group_avatar' : 'attachment'
    await requirePurposeAccess(conversationId, purpose)

    const clientMessageId = typeof body.clientMessageId === 'string' ? body.clientMessageId.trim().slice(0, 128) : ''
    if (!clientMessageId) ctx.fail(400, 'Client message ID is required')
    if (purpose === 'attachment') {
      const existing = await messageForClientId(conversationId, clientMessageId)
      if (existing) return { idempotent: true, message: await withAttachments(existing) }
    }

    const mimeType = String(body.mimeType ?? '').trim().toLowerCase()
    const policyMax = Number(orgSettings.max_file_size_bytes ?? 26214400)
    const check = checkDeclaredFile(
      { fileName: String(body.fileName ?? ''), mimeType, size: Number(body.fileSize) },
      purpose === 'group_avatar'
        ? { allowedTypes: [...AVATAR_EXTS], maxBytes: MAX_AVATAR_BYTES }
        : { allowedTypes: orgSettings.allowed_file_types, maxBytes: policyMax },
    )
    if (!check.ok) return ctx.fail(check.status, check.error)

    const countUploads = (since: string) => ctx.db.from('chat_pending_uploads')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('uploader_email', actorEmail).gte('created_at', since)
    const minuteAgo = new Date(Date.now() - 60_000).toISOString()
    const [recent, open, finished] = await Promise.all([
      countUploads(minuteAgo),
      countUploads(new Date(Date.now() - 2 * 3600_000).toISOString()),
      ctx.db.from('chat_message_attachments').select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId).eq('uploader_email', actorEmail).gte('created_at', minuteAgo),
    ])
    if ((recent.count ?? 0) + (finished.count ?? 0) >= UPLOADS_PER_MINUTE || (open.count ?? 0) >= MAX_OPEN_UPLOADS) {
      ctx.fail(429, 'Too many files uploaded. Please wait a moment.')
    }

    const folder = purpose === 'group_avatar' ? 'avatars' : 'conversations'
    const storagePath = `organizations/${encodeURIComponent(orgId)}/${folder}/${conversationId}/${crypto.randomUUID()}_${sanitizeFileName(check.displayName)}`
    const signed = await ctx.db.storage.from(CHAT_BUCKET).createSignedUploadUrl(storagePath)
    if (signed.error || !signed.data?.signedUrl) ctx.fail(502, 'Could not start the upload. Please try again.')
    const pending = ctx.checked(
      await ctx.db.from('chat_pending_uploads').insert({
        organization_id: orgId,
        conversation_id: conversationId,
        uploader_email: actorEmail,
        purpose,
        client_message_id: clientMessageId,
        file_name: check.displayName,
        file_size: Number(body.fileSize),
        mime_type: mimeType,
        file_ext: check.ext,
        storage_path: storagePath,
        caption: fc.sanitizeContent(String(body.caption ?? '')).slice(0, 1000),
        expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
      }).select('id').single(),
    ) as { id: string }
    return { uploadId: pending.id, uploadUrl: signed.data.signedUrl, contentType: mimeType }
  }

  const uploadId = String(body.uploadId ?? '')
  if (!UUID_RE.test(uploadId)) ctx.fail(400, 'Invalid upload ID')
  const pending = ctx.checked(
    await ctx.db.from('chat_pending_uploads').select('*')
      .eq('id', uploadId).eq('organization_id', orgId).eq('uploader_email', actorEmail).maybeSingle(),
  ) as Row | null
  const discard = async () => {
    await removeStoredFiles(ctx, [String(pending!.storage_path)])
    ctx.checked(await ctx.db.from('chat_pending_uploads').delete().eq('id', uploadId).eq('organization_id', orgId))
  }

  if (operation === 'cancel_upload') {
    if (pending) await discard()
    return { ok: true }
  }

  // complete_upload
  if (!pending) {
    // A retry after a lost response: the first attempt already created the message
    const conversationId = String(body.conversationId ?? '')
    const clientMessageId = typeof body.clientMessageId === 'string' ? body.clientMessageId.trim().slice(0, 128) : ''
    if (UUID_RE.test(conversationId) && clientMessageId) {
      await fc.requireActiveMembership(ctx, orgId, actorEmail, conversationId)
      const existing = await messageForClientId(conversationId, clientMessageId)
      if (existing) return { idempotent: true, message: await withAttachments(existing) }
    }
    return ctx.fail(410, 'This upload has expired. Please send the file again.')
  }
  const conversationId = String(pending.conversation_id)
  const purpose = String(pending.purpose)
  const conv = await requirePurposeAccess(conversationId, purpose)
  if (Date.parse(String(pending.expires_at)) <= Date.now()) {
    await discard()
    ctx.fail(410, 'This upload has expired. Please send the file again.')
  }

  const storagePath = String(pending.storage_path)
  const ext = String(pending.file_ext)
  let rejection: string | null = null
  let size = 0
  try {
    const object = await openStoredObject(ctx, storagePath)
    if (!object) return ctx.fail(409, 'The file has not finished uploading')
    size = object.size
    // The browser-facing type is whatever the uploader declared to storage, so it has to match too
    if (size !== Number(pending.file_size)) rejection = 'Uploaded file size does not match'
    else if (!ALLOWED_MIME_BY_EXT[ext]?.includes(object.contentType)) rejection = 'Uploaded file type does not match'
    else rejection = await validateFileContent(ext, size, object.read)
  } catch (err) {
    if (err instanceof StorageReadError || err instanceof TypeError) ctx.fail(502, 'Could not check the uploaded file. Please try again.')
    throw err
  }
  if (rejection) {
    await discard()
    ctx.fail(400, rejection)
  }

  if (purpose === 'group_avatar') {
    const previous = String(conv.avatar_url ?? '')
    const updated = ctx.checked(
      await ctx.db.from('chat_conversations')
        .update({ avatar_url: `storage:${storagePath}`, updated_at: new Date().toISOString() })
        .eq('id', conversationId).eq('organization_id', orgId).select('id').single(),
    )
    if (updated && previous.startsWith('storage:')) await removeStoredFiles(ctx, [previous.slice(8)])
    ctx.checked(await ctx.db.from('chat_pending_uploads').delete().eq('id', uploadId).eq('organization_id', orgId))
    return { ok: true }
  }

  const clientMessageId = String(pending.client_message_id)
  const fileName = String(pending.file_name)
  const insertRes = await ctx.db.from('chat_messages').insert({
    conversation_id: conversationId,
    organization_id: orgId,
    sender_email: actorEmail,
    client_message_id: clientMessageId,
    content: String(pending.caption || '') || fileName,
    message_type: 'file',
  }).select('*').single()
  let message: Row
  if (insertRes.error?.code === '23505') {
    message = (await messageForClientId(conversationId, clientMessageId))!
    const enriched = await withAttachments(message)
    if (enriched.attachments.length > 0) {
      if (enriched.attachments.every((a) => (a as Row).storage_path !== storagePath)) await removeStoredFiles(ctx, [storagePath])
      ctx.checked(await ctx.db.from('chat_pending_uploads').delete().eq('id', uploadId).eq('organization_id', orgId))
      return { idempotent: true, message: enriched }
    }
  } else {
    message = ctx.checked(insertRes) as Row
  }
  const attachmentRes = await ctx.db.from('chat_message_attachments').insert({
    message_id: message.id,
    conversation_id: conversationId,
    organization_id: orgId,
    uploader_email: actorEmail,
    file_name: fileName,
    file_size: size,
    mime_type: pending.mime_type,
    file_ext: ext,
    storage_path: storagePath,
  })
  if (attachmentRes.error) {
    await ctx.db.from('chat_messages').delete().eq('id', message.id).eq('organization_id', orgId)
    ctx.checked(attachmentRes)
  }
  ctx.checked(await ctx.db.from('chat_pending_uploads').delete().eq('id', uploadId).eq('organization_id', orgId))
  await fc.touchConversation(conversationId, String(message.created_at ?? new Date().toISOString()), `Shared file: ${fileName}`)
  return { message: await withAttachments(message) }
}
