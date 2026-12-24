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
      const allSettings = checked(await db.from('workspace_settings').select('organization_id,retention_days'))
      let totalStorageCount = 0
      let totalDbCount = 0
      let errorMessage: string | null = null
      const perOrgResults: Array<{ organization_id: string; deleted_storage_count: number; deleted_db_count: number; error: string | null }> = []

      for (const settings of (allSettings ?? [])) {
        const orgId = settings.organization_id
        const days = settings.retention_days
        if (!orgId || !Number.isInteger(days) || days < 1 || days > 3650) continue
        const cutoff = new Date(nowFn() - days * 86400000).toISOString()
        let storageCount = 0
        let dbCount = 0
        let orgError: string | null = null
        try {
          for (let batch = 0; batch < 10; batch++) {
            const rows = checked(await db.from('screenshots').select('id,storage_bucket,storage_path')
              .eq('organization_id', orgId)
              .eq('is_flagged', false)
              .lt('captured_at', cutoff).order('captured_at').limit(100))
            if (!rows || !rows.length) break
            const supaPaths = rows.filter((r: { storage_bucket: string }) => r.storage_bucket === 'screenshots').map((r: { storage_path: string }) => r.storage_path)
            if (supaPaths.length) {
              const removed = await db.storage.from('screenshots').remove(supaPaths)
              if (removed.error) throw new Error('Screenshot storage deletion failed')
            }
            const driveIds = rows.filter((r: { storage_bucket: string }) => r.storage_bucket === 'google_drive').map((r: { storage_path: string }) => r.storage_path)
            for (const fileId of driveIds) {
              await removeDriveFile(fileId)
            }
            storageCount += rows.length
            checked(await db.from('screenshots').delete().eq('organization_id', orgId).in('id', rows.map((row: { id: string }) => row.id)))
            dbCount += rows.length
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

        checked(await db.from('retention_cleanup_logs').insert({
          organization_id: orgId, triggered_by: 'cron', retention_days: days, cutoff_at: cutoff,
          deleted_storage_count: storageCount, deleted_db_count: dbCount, error_message: orgError,
        }))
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
