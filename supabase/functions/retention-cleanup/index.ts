import { createClient } from 'npm:@supabase/supabase-js@2'
import { deleteDriveFile } from '../_shared/googleDrive.ts'

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)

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

Deno.serve(async req => {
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

    for (const settings of (allSettings ?? [])) {
      const orgId = settings.organization_id
      const days = settings.retention_days
      if (!orgId || !Number.isInteger(days) || days < 1 || days > 3650) continue
      const cutoff = new Date(Date.now() - days * 86400000).toISOString()
      let storageCount = 0
      let dbCount = 0
      let orgError: string | null = null
      try {
        for (let batch = 0; batch < 10; batch++) {
          const rows = checked(await db.from('screenshots').select('id,storage_bucket,storage_path')
            .eq('organization_id', orgId)
            .eq('is_flagged', false)
            .lt('captured_at', cutoff).order('captured_at').limit(100))
          if (!rows.length) break
          const supaPaths = rows.filter(r => r.storage_bucket === 'screenshots').map(r => r.storage_path)
          if (supaPaths.length) {
            const removed = await db.storage.from('screenshots').remove(supaPaths)
            if (removed.error) throw new Error('Screenshot storage deletion failed')
          }
          const driveIds = rows.filter(r => r.storage_bucket === 'google_drive').map(r => r.storage_path)
          for (const fileId of driveIds) {
            await deleteDriveFile(fileId)
          }
          storageCount += rows.length
          checked(await db.from('screenshots').delete().in('id', rows.map(row => row.id)))
          dbCount += rows.length
        }
      } catch (err) {
        orgError = err instanceof Error ? err.message : 'Screenshot cleanup failed'
      }
      checked(await db.from('retention_cleanup_logs').insert({
        organization_id: orgId, triggered_by: 'cron', retention_days: days, cutoff_at: cutoff,
        deleted_storage_count: storageCount, deleted_db_count: dbCount, error_message: orgError,
      }))
      totalStorageCount += storageCount
      totalDbCount += dbCount
      if (orgError) errorMessage = errorMessage ? `${errorMessage}; ${orgId}: ${orgError}` : `${orgId}: ${orgError}`
    }

    // Global history cleanup using minimum retention_days across orgs
    const minDays = Math.min(...(allSettings ?? []).map(s => s.retention_days).filter(d => Number.isInteger(d) && d >= 1), 90)
    const globalCutoff = new Date(Date.now() - minDays * 86400000).toISOString()
    try {
      totalDbCount += checked(await db.rpc('cleanup_employee_history', { p_cutoff: globalCutoff }))
    } catch {
      errorMessage = errorMessage ? errorMessage + '; Activity cleanup failed' : 'Activity cleanup failed'
    }

    return Response.json({ deleted_storage_count: totalStorageCount, deleted_db_count: totalDbCount, error: errorMessage },
      { status: errorMessage ? 500 : 200 })
  } catch {
    console.error('Retention cleanup failed')
    return new Response('Cleanup failed', { status: 500 })
  }
})
