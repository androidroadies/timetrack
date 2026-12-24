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
