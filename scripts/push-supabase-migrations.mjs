import { spawnSync } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

const ref = process.env.SUPABASE_PROJECT_REF
const token = process.env.SUPABASE_ACCESS_TOKEN
if (ref !== 'kiwiwaulrwquokzukdsn' || !token) throw new Error('Expected the timetrack project and a Supabase access token.')

// The session pooler supports IPv4 and preserves the role across statements.
const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/cli/login-role`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ read_only: false }),
})
if (!response.ok) throw new Error(`Could not create temporary database login (HTTP ${response.status}).`)
const { role, password } = await response.json()
if (typeof role !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(role) || typeof password !== 'string' || !password) {
  throw new Error('Invalid temporary database login response.')
}
const env = {
  ...process.env,
  PGHOST: 'aws-0-eu-west-1.pooler.supabase.com',
  PGPORT: '5432',
  PGDATABASE: 'postgres',
  PGUSER: `${role}.${ref}`,
  PGPASSWORD: password,
  PGSSLMODE: 'require',
  PGCONNECT_TIMEOUT: '20',
}
delete env.SUPABASE_ACCESS_TOKEN

function psql(args) {
  const result = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], {
    env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.error?.message || 'psql failed').replaceAll(password, '[redacted]')
    throw new Error(detail.trim())
  }
  return result.stdout.trim()
}

const directory = 'supabase/migrations'
const files = (await readdir(directory)).filter(file => file.endsWith('.sql')).sort().map(file => {
  const match = /^(\d+)_(\w+)\.sql$/.exec(file)
  if (!match) throw new Error(`Invalid migration filename: ${file}`)
  return { file, version: match[1], name: match[2] }
})
if (new Set(files.map(file => file.version)).size !== files.length) throw new Error('Duplicate migration versions.')

psql(['-c', 'SET ROLE postgres', '-c', `CREATE SCHEMA IF NOT EXISTS supabase_migrations;
  CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);`])
const history = psql(['-A', '-t', '-c', 'SET ROLE postgres', '-c', 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version'])
const applied = new Set(history ? history.split('\n') : [])
const localVersions = new Set(files.map(file => file.version))
for (const version of applied) {
  if (!localVersions.has(version)) throw new Error(`Remote migration ${version} is missing locally. Reconcile migration history before deploying.`)
}
const latestApplied = [...applied].sort().at(-1)
// These two migrations were added after the desktop session migration was applied.
const outOfOrderAllowed = new Set(['202612160004', '202612160005'])
for (const migration of files) {
  if (applied.has(migration.version)) continue
  if (latestApplied && migration.version < latestApplied && !outOfOrderAllowed.has(migration.version)) {
    throw new Error(`Migration ${migration.version} precedes the latest applied migration.`)
  }
}
for (const migration of files) {
  if (applied.has(migration.version)) continue
  console.log(`Applying ${migration.file}`)
  psql(['--single-transaction', '-c', 'SET ROLE postgres', '-f', join(directory, migration.file),
    '-c', `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${migration.version}', '${migration.name}')`])
}
console.log('Database migrations are up to date.')
