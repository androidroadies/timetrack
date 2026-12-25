#!/usr/bin/env node
/**
 * Read-only export of all 54 `public` tables from Supabase into a MariaDB-ready
 * `.sql` file (`database/mariadb/supabase_data.sql`) for phpMyAdmin / Plesk Import dump.
 *
 * Uses Supabase's PostgREST API with built-in `fetch()` — zero extra npm packages
 * and no Postgres password needed (reuses the same SUPABASE_SERVICE_ROLE_KEY as
 * `migrate-supabase-storage-to-s3.mjs`).
 *
 * Never modifies or deletes anything in Supabase.
 * Never logs any secret keys.
 *
 * Required env vars:
 *   SUPABASE_URL                e.g. https://kiwiwaulrwquokzukdsn.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY   Supabase service_role / secret key
 *
 * Optional flags:
 *   --out=path/to/file.sql      Output file (default: database/mariadb/supabase_data.sql)
 *   --replace                   Use REPLACE INTO instead of INSERT IGNORE (overwrites matching PKs)
 *   --tables=a,b,c              Export only specific comma-separated tables
 */

import fs from 'node:fs';
import path from 'node:path';

function loadLocalEnv() {
  for (const candidate of [path.resolve('.env'), path.resolve('.env.local')]) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (process.env[key] !== undefined && process.env[key].trim() !== '') continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val !== '') process.env[key] = val;
    }
  }
}

loadLocalEnv();

const args = process.argv.slice(2);
const useReplace = args.includes('--replace');
const outArg = args.find((a) => a.startsWith('--out='))?.slice(6)?.trim();
const tablesArg = args.find((a) => a.startsWith('--tables='))?.slice(9)?.trim();

const supabaseUrl = (process.env.SUPABASE_URL || 'https://kiwiwaulrwquokzukdsn.supabase.co').replace(/\/+$/, '');
const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const outPath = path.resolve(outArg || path.join('database', 'mariadb', 'supabase_data.sql'));

if (!supabaseKey) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable.');
  process.exit(1);
}

// Parse table metadata directly from server/schemaMeta.ts (single source of truth)
function loadSchemaMeta() {
  const raw = fs.readFileSync(path.resolve('server', 'schemaMeta.ts'), 'utf8');
  const start = raw.indexOf('export const SCHEMA_META: Record<string, TableMeta> = ');
  if (start < 0) throw new Error('Could not parse server/schemaMeta.ts');
  const jsonText = raw
    .slice(start + 'export const SCHEMA_META: Record<string, TableMeta> = '.length)
    .trim()
    .replace(/;\s*$/, '');
  return JSON.parse(jsonText);
}

const schemaMeta = loadSchemaMeta();

// Foreign-key safe insertion order (with FOREIGN_KEY_CHECKS=0 as an extra safety net)
const TABLE_ORDER = [
  'organizations',
  'workspace_settings',
  'approved_users',
  'user_sessions',
  'admin_login_limits',
  'internal_cron_config',
  'admin_access_logs',
  'admin_audit_logs',
  'retention_cleanup_logs',
  'organization_attendance_settings',
  'work_shifts',
  'employee_shift_assignments',
  'organization_holidays',
  'attendance_records',
  'attendance_audit_logs',
  'break_types',
  'break_sessions',
  'leave_types',
  'leave_balances',
  'leave_requests',
  'attendance_sessions',
  'device_status',
  'daily_activities',
  'time_segments',
  'screenshots',
  'employee_audit_logs',
  'usb_events',
  'application_logs',
  'live_screen_sessions',
  'teams',
  'team_members',
  'team_tracking_settings',
  'alert_rules',
  'alert_rule_teams',
  'alert_rule_websites',
  'alert_rule_recipients',
  'alert_rule_exceptions',
  'alert_logs',
  'alert_notification_logs',
  'chat_conversations',
  'chat_conversation_members',
  'chat_messages',
  'chat_message_attachments',
  'chat_message_reactions',
  'chat_message_receipts',
  'chat_user_presence',
  'chat_org_settings',
  'chat_employee_permissions',
  'chat_reported_messages',
  'chat_audit_events',
  'chat_calls',
  'chat_call_participants',
  'chat_call_signals',
  'chat_pending_uploads',
];

const selectedTables = tablesArg
  ? tablesArg.split(',').map((t) => t.trim()).filter(Boolean)
  : TABLE_ORDER.filter((t) => schemaMeta[t]);

for (const t of selectedTables) {
  if (!schemaMeta[t]) {
    console.error(`Unknown table "${t}" (not in server/schemaMeta.ts).`);
    process.exit(1);
  }
}

function escapeSqlString(str) {
  return (
    "'" +
    String(str)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\0/g, '\\0')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\x1a/g, '\\Z') +
    "'"
  );
}

function toMariaDatetime(value) {
  if (value === null || value === undefined || value === '') return null;
  const str = String(value).trim();
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return str;
  const iso = new Date(ms).toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}000`;
}

function formatSqlValue(meta, col, value) {
  if (value === null || value === undefined) return 'NULL';
  if (meta.booleans.includes(col)) {
    return value === true || value === 1 || value === '1' || value === 't' ? '1' : '0';
  }
  if (meta.jsons.includes(col)) {
    return escapeSqlString(typeof value === 'string' ? value : JSON.stringify(value));
  }
  if (meta.datetimes.includes(col)) {
    const dt = toMariaDatetime(value);
    return dt === null ? 'NULL' : escapeSqlString(dt);
  }
  if (meta.dates.includes(col)) {
    return escapeSqlString(String(value).slice(0, 10));
  }
  if (meta.numbers.includes(col)) {
    const n = Number(value);
    return Number.isFinite(n) ? String(n) : 'NULL';
  }
  return escapeSqlString(String(value));
}

async function fetchAllRows(table, meta) {
  const rows = [];
  const pageSize = 1000;
  let offset = 0;
  const orderParam = meta.pk.map((k) => `${k}.asc`).join(',');

  while (true) {
    const url = new URL(`${supabaseUrl}/rest/v1/${encodeURIComponent(table)}`);
    url.searchParams.set('select', '*');
    if (orderParam) url.searchParams.set('order', orderParam);
    url.searchParams.set('limit', String(pageSize));
    url.searchParams.set('offset', String(offset));

    const res = await fetch(url, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 404) {
      return { rows: [], skipped: true };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Failed reading "${table}" (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }

    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += batch.length;
  }

  return { rows, skipped: false };
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ws = fs.createWriteStream(outPath, { encoding: 'utf8' });
  const write = (line) => ws.write(line + '\n');

  const insertVerb = useReplace ? 'REPLACE INTO' : 'INSERT IGNORE INTO';
  write('-- Sky Track / Employee Monitor — Supabase -> MariaDB Data Export');
  write(`-- Generated: ${new Date().toISOString()}`);
  write(`-- Source: ${supabaseUrl}`);
  write(`-- Mode: ${insertVerb}`);
  write('SET NAMES utf8mb4;');
  write("SET TIME_ZONE = '+00:00';");
  write('SET FOREIGN_KEY_CHECKS = 0;');
  write('SET UNIQUE_CHECKS = 0;');
  write('');

  console.log(`Exporting ${selectedTables.length} table(s) from ${supabaseUrl} -> ${outPath}`);
  console.log(`Write mode: ${insertVerb}`);

  let totalRows = 0;
  let tablesWithData = 0;

  for (const table of selectedTables) {
    const meta = schemaMeta[table];
    const { rows, skipped } = await fetchAllRows(table, meta);
    if (skipped) {
      console.log(`  ${table.padEnd(34)} SKIPPED (not found in Supabase)`);
      continue;
    }
    if (rows.length === 0) {
      console.log(`  ${table.padEnd(34)} 0 rows`);
      continue;
    }

    // Export only columns that exist in MariaDB schema (skips virtual/dropped columns)
    const validCols = meta.cols.filter((c) => Object.prototype.hasOwnProperty.call(rows[0], c));
    const colSql = validCols.map((c) => `\`${c}\``).join(', ');

    write(`-- Table: ${table} (${rows.length} rows)`);
    const chunkSize = 100;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const tuples = chunk.map(
        (row) => '(' + validCols.map((c) => formatSqlValue(meta, c, row[c])).join(', ') + ')',
      );
      write(`${insertVerb} \`${table}\` (${colSql}) VALUES\n${tuples.join(',\n')};`);
    }
    write('');

    totalRows += rows.length;
    tablesWithData++;
    console.log(`  ${table.padEnd(34)} ${rows.length} rows`);
  }

  write('SET UNIQUE_CHECKS = 1;');
  write('SET FOREIGN_KEY_CHECKS = 1;');

  await new Promise((resolve, reject) => {
    ws.end(() => resolve());
    ws.on('error', reject);
  });

  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log('--- Summary ---');
  console.log(`Tables with data: ${tablesWithData}/${selectedTables.length}`);
  console.log(`Total rows      : ${totalRows}`);
  console.log(`Output file     : ${outPath} (${sizeMb} MB)`);
}

main().catch((err) => {
  console.error('Export failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
