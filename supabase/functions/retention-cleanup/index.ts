import { createClient } from 'npm:@supabase/supabase-js@2'
import { deleteDriveFile } from '../_shared/googleDrive.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CleanupDbClient = any

function checked<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error('Cleanup operation failed')
  return result.data
}

async function equalSecret(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const hash = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
  const [left, right] = await Promise.all([hash(a), hash(b)])
  let difference = 0
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i]
  return difference === 0
}

const CHAT_BUCKET = 'chat-attachments'
const CHAT_BATCH = 200

async function removeChatFiles(db: CleanupDbClient, paths: string[]): Promise<number> {
  const unique = [...new Set(paths.filter(Boolean))]
  for (let i = 0; i < unique.length; i += 100) {
    const removed = await db.storage.from(CHAT_BUCKET).remove(unique.slice(i, i + 100))
    if (removed.error) throw new Error('Chat file deletion failed')
  }
  return unique.length
}

/** Applies each organisation's own chat retention period. Messages with an open report are kept until it is reviewed. */
async function cleanupChatMessages(db: CleanupDbClient, orgId: string, cutoff: string): Promise<{ files: number; messages: number }> {
  let files = 0
  let messages = 0
  const reported = new Set(((checked(await db.from('chat_reported_messages').select('message_id')
    .eq('organization_id', orgId).eq('status', 'open').limit(1000)) ?? []) as Array<{ message_id: string }>).map((r) => r.message_id))
  const touched = new Set<string>()
  let after = ''
  for (let batch = 0; batch < 20; batch++) {
    let query = db.from('chat_messages').select('id,conversation_id,created_at')
      .eq('organization_id', orgId).lt('created_at', cutoff).order('created_at').limit(CHAT_BATCH)
    if (after) query = query.gte('created_at', after)
    const rows = (checked(await query) ?? []) as Array<{ id: string; conversation_id: string; created_at: string }>
    const expired = rows.filter((r) => !reported.has(r.id))
    if (expired.length) {
      const ids = expired.map((r) => r.id)
      const attachments = (checked(await db.from('chat_message_attachments').select('storage_path')
        .eq('organization_id', orgId).in('message_id', ids)) ?? []) as Array<{ storage_path: string }>
      files += await removeChatFiles(db, attachments.map((a) => a.storage_path))
      checked(await db.from('chat_message_attachments').delete().eq('organization_id', orgId).in('message_id', ids))
      checked(await db.from('chat_messages').delete().eq('organization_id', orgId).in('id', ids))
      messages += ids.length
      for (const r of expired) touched.add(r.conversation_id)
    }
    if (rows.length < CHAT_BATCH) break
    const last = rows[rows.length - 1].created_at
    if (!expired.length && last === after) break
    after = last
  }
  // The conversation list must not keep showing a message that has expired
  for (const conversationId of touched) {
    checked(await db.from('chat_conversations').update({ last_message_preview: null })
      .eq('id', conversationId).eq('organization_id', orgId).lt('last_message_at', cutoff))
  }
  return { files, messages }
}

async function cleanupAbandonedUploads(db: CleanupDbClient, nowIso: string): Promise<number> {
  const rows = (checked(await db.from('chat_pending_uploads').select('id,storage_path')
    .lt('expires_at', nowIso).order('expires_at').limit(500)) ?? []) as Array<{ id: string; storage_path: string }>
  if (!rows.length) return 0
  await removeChatFiles(db, rows.map((r) => r.storage_path))
  checked(await db.from('chat_pending_uploads').delete().in('id', rows.map((r) => r.id)))
  return rows.length
}

export function createRetentionCleanupHandler(deps: {
  db: CleanupDbClient
  deleteDriveFileFn?: (fileId: string) => Promise<void>
  now?: () => number
}) {
  const { db } = deps
  const removeDriveFile = deps.deleteDriveFileFn ?? deleteDriveFile
  const nowFn = deps.now ?? (() => Date.now())

  return async function handleRetentionCleanup(req: Request): Promise<Response> {
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
    try {
      const config = checked(await db.from('internal_cron_config').select('secret_value')
        .eq('key', 'retention_cleanup').single())
      if (!config?.secret_value || !await equalSecret(req.headers.get('x-cron-secret') ?? '', config.secret_value)) {
        return new Response('Unauthorized', { status: 401 })
      }
      const allSettings: Array<{ organization_id: string; retention_days: number }> = []
      for (let offset = 0; ; ) {
        const page = (checked(
          await db.from('workspace_settings')
            .select('organization_id,retention_days')
            .order('organization_id')
            .range(offset, offset + 499),
        ) ?? []) as Array<{ organization_id: string; retention_days: number }>
        if (!page.length) break
        allSettings.push(...page)
        if (page.length < 500) break
        offset += page.length
      }
      let totalStorageCount = 0
      let totalDbCount = 0
      let errorMessage: string | null = null
      const perOrgResults: Array<{ organization_id: string; deleted_storage_count: number; deleted_db_count: number; error: string | null }> = []

      const chatRetention = new Map<string, number>()
      for (let offset = 0; ; offset += 500) {
        const page = (checked(await db.from('chat_org_settings').select('organization_id,message_retention_days')
          .order('organization_id').range(offset, offset + 499)) ?? []) as Array<{ organization_id: string; message_retention_days: number }>
        for (const row of page) chatRetention.set(row.organization_id, row.message_retention_days)
        if (page.length < 500) break
      }

      for (const settings of allSettings) {
        const orgId = settings.organization_id
        const days = settings.retention_days
        if (!orgId || !Number.isInteger(days) || days < 1 || days > 3650) continue
        const cutoff = new Date(nowFn() - days * 86400000).toISOString()
        let storageCount = 0
        let dbCount = 0
        let orgError: string | null = null
        try {
          for (let batch = 0; batch < 10; batch++) {
            const rows = (checked(await db.from('screenshots').select('id,storage_bucket,storage_path')
              .eq('organization_id', orgId)
              .eq('is_flagged', false)
              .lt('captured_at', cutoff).order('captured_at').limit(100)) ?? []) as Array<{ id: string; storage_bucket: string; storage_path: string }>
            if (!rows.length) break
            const deletedIds: string[] = []
            const supaRows = rows.filter((r) => r.storage_bucket === 'screenshots')
            const supaPaths = supaRows.map((r) => r.storage_path).filter(Boolean)
            if (supaPaths.length) {
              const removed = await db.storage.from('screenshots').remove(supaPaths)
              if (removed.error) throw new Error('Screenshot storage deletion failed')
            }
            for (const r of supaRows) deletedIds.push(r.id)

            const driveRows = rows.filter((r) => r.storage_bucket === 'google_drive')
            let driveFailure: Error | null = null
            const DRIVE_CONCURRENCY = 10
            for (let i = 0; i < driveRows.length; i += DRIVE_CONCURRENCY) {
              const chunk = driveRows.slice(i, i + DRIVE_CONCURRENCY)
              const settled = await Promise.allSettled(
                chunk.map(async (r) => {
                  if (r.storage_path) await removeDriveFile(r.storage_path)
                  return r.id
                }),
              )
              for (const res of settled) {
                if (res.status === 'fulfilled') deletedIds.push(res.value)
                else if (!driveFailure) driveFailure = res.reason instanceof Error ? res.reason : new Error('Google Drive delete failed')
              }
            }
            // Delete DB rows for every item whose backing storage was removed (partial-failure safe)
            if (deletedIds.length > 0) {
              storageCount += deletedIds.length
              checked(await db.from('screenshots').delete().eq('organization_id', orgId).in('id', deletedIds))
              dbCount += deletedIds.length
            }
            if (driveFailure) throw driveFailure
          }
        } catch (err) {
          orgError = err instanceof Error ? err.message : 'Screenshot cleanup failed'
        }

        // Clean up this organization's historical records STRICTLY using its own retention_days & cutoff
        try {
          const historyDeleted = checked(await db.rpc('cleanup_organization_history', {
            p_organization_id: orgId,
            p_cutoff: cutoff,
          }))
          dbCount += Number(historyDeleted ?? 0)
        } catch {
          orgError = orgError ? `${orgError}; Activity cleanup failed` : 'Activity cleanup failed'
        }

        const chatDays = chatRetention.get(orgId)
        if (chatDays !== undefined && Number.isInteger(chatDays) && chatDays >= 1 && chatDays <= 3650) {
          try {
            const chat = await cleanupChatMessages(db, orgId, new Date(nowFn() - chatDays * 86400000).toISOString())
            storageCount += chat.files
            dbCount += chat.messages
          } catch {
            orgError = orgError ? `${orgError}; Chat cleanup failed` : 'Chat cleanup failed'
          }
        }

        try {
          checked(await db.from('retention_cleanup_logs').insert({
            organization_id: orgId, triggered_by: 'cron', retention_days: days, cutoff_at: cutoff,
            deleted_storage_count: storageCount, deleted_db_count: dbCount, error_message: orgError,
          }))
        } catch {
          orgError = orgError ? `${orgError}; Failed to write cleanup log` : 'Failed to write cleanup log'
        }
        totalStorageCount += storageCount
        totalDbCount += dbCount
        perOrgResults.push({ organization_id: orgId, deleted_storage_count: storageCount, deleted_db_count: dbCount, error: orgError })
        if (orgError) errorMessage = errorMessage ? `${errorMessage}; ${orgId}: ${orgError}` : `${orgId}: ${orgError}`
      }

      try {
        totalStorageCount += await cleanupAbandonedUploads(db, new Date(nowFn()).toISOString())
      } catch {
        errorMessage = errorMessage ? `${errorMessage}; Unfinished upload cleanup failed` : 'Unfinished upload cleanup failed'
      }

      return Response.json(
        { deleted_storage_count: totalStorageCount, deleted_db_count: totalDbCount, organizations: perOrgResults, error: errorMessage },
        { status: errorMessage ? 500 : 200 },
      )
    } catch {
      console.error('Retention cleanup failed')
      return new Response('Cleanup failed', { status: 500 })
    }
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
  Deno.serve(createRetentionCleanupHandler({ db }))
}
