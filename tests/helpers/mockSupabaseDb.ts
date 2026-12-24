import crypto from 'node:crypto';

export type Row = Record<string, unknown>;

interface UniqueSpec {
  cols: string[];
  where?: (row: Row) => boolean;
}

const TABLE_UNIQUES: Record<string, UniqueSpec[]> = {
  organizations: [{ cols: ['id'] }, { cols: ['slug'] }],
  workspace_settings: [{ cols: ['organization_id'] }],
  organization_attendance_settings: [{ cols: ['organization_id'] }],
  approved_users: [{ cols: ['user_id'] }, { cols: ['email'] }],
  user_sessions: [{ cols: ['token_hash'] }],
  attendance_records: [
    { cols: ['organization_id', 'user_id', 'attendance_date'] },
    { cols: ['organization_id', 'user_id', 'idempotency_key'], where: (r) => r.idempotency_key != null },
  ],
  break_sessions: [
    { cols: ['organization_id', 'user_id'], where: (r) => r.end_at == null },
  ],
  break_types: [{ cols: ['organization_id', 'code'] }],
  leave_types: [{ cols: ['organization_id', 'code'] }],
  leave_balances: [{ cols: ['organization_id', 'user_id', 'leave_type_id', 'year'] }],
  organization_holidays: [{ cols: ['organization_id', 'holiday_date'] }],
  live_screen_sessions: [
    { cols: ['organization_id', 'employee_id', 'device_id'], where: (r) => r.status === 'pending' || r.status === 'approved' },
  ],
  daily_activities: [{ cols: ['user_id', 'device_id', 'local_date'] }],
  device_status: [{ cols: ['user_id', 'device_id'] }],
  time_segments: [{ cols: ['id'] }],
  screenshots: [{ cols: ['id'] }, { cols: ['storage_path'] }],
  employee_audit_logs: [{ cols: ['id'] }],
  usb_events: [{ cols: ['id'] }],
  application_logs: [{ cols: ['id'] }],
  chat_org_settings: [{ cols: ['organization_id'] }],
  chat_user_presence: [{ cols: ['employee_email'] }],
  chat_employee_permissions: [{ cols: ['employee_email'] }],
  chat_conversations: [
    { cols: ['organization_id', 'direct_pair_key'], where: (r) => r.type === 'direct' && r.direct_pair_key != null },
  ],
  chat_conversation_members: [{ cols: ['conversation_id', 'employee_email'] }],
  chat_messages: [{ cols: ['conversation_id', 'sender_email', 'client_message_id'] }],
  chat_calls: [
    { cols: ['conversation_id'], where: (r) => r.status === 'ringing' || r.status === 'active' },
  ],
  chat_call_participants: [{ cols: ['call_id', 'employee_email'] }],
  chat_message_reactions: [{ cols: ['message_id', 'employee_email', 'emoji'] }],
  chat_message_receipts: [{ cols: ['message_id', 'employee_email'] }],
  chat_pending_uploads: [{ cols: ['storage_path'] }],
  teams: [
    { cols: ['organization_id', 'parent_team_id', 'name'] },
    { cols: ['organization_id', 'code'], where: (r) => r.code != null && String(r.code).trim() !== '' },
  ],
  team_members: [{ cols: ['organization_id', 'user_id'] }],
  team_tracking_settings: [{ cols: ['team_id'] }],
  alert_rule_teams: [{ cols: ['rule_id', 'team_id'] }],
  alert_rule_websites: [{ cols: ['rule_id', 'url_pattern', 'match_type'] }],
  alert_rule_exceptions: [{ cols: ['rule_id', 'user_id'] }],
  alert_logs: [{ cols: ['organization_id', 'session_key'] }],
  alert_notification_logs: [{ cols: ['alert_log_id', 'channel', 'recipient_email'] }],
};

const DEFAULT_PK: Record<string, string[]> = {
  organizations: ['id'],
  workspace_settings: ['organization_id'],
  organization_attendance_settings: ['organization_id'],
  approved_users: ['user_id'],
  user_sessions: ['token_hash'],
  daily_activities: ['user_id', 'device_id', 'local_date'],
  device_status: ['user_id', 'device_id'],
  chat_org_settings: ['organization_id'],
  chat_user_presence: ['employee_email'],
  chat_employee_permissions: ['employee_email'],
  internal_cron_config: ['key'],
  admin_login_limits: ['key_hash'],
  team_tracking_settings: ['team_id'],
  team_members: ['organization_id', 'user_id'],
};

function matchesOrClause(row: Row, expr: string): boolean {
  // Split top-level commas (outside parentheses)
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of expr) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  return parts.some((part) => {
    if (part.startsWith('and(') && part.endsWith(')')) {
      const inner = part.slice(4, -1).split(',').map((s) => s.trim());
      return inner.every((cond) => evalSingleCond(row, cond));
    }
    return evalSingleCond(row, part);
  });
}

function evalSingleCond(row: Row, cond: string): boolean {
  const m = /^([^.]+)\.([a-z]+)\.(.*)$/.exec(cond);
  if (!m) return true;
  const [, col, op, val] = m;
  const rv = row[col];
  if (op === 'is' && val === 'null') return rv === null || rv === undefined;
  if (op === 'eq') return String(rv ?? '') === val;
  if (op === 'neq') return String(rv ?? '') !== val;
  if (op === 'gte') return rv != null && String(rv) >= val;
  if (op === 'lte') return rv != null && String(rv) <= val;
  if (op === 'gt') return rv != null && String(rv) > val;
  if (op === 'lt') return rv != null && String(rv) < val;
  return true;
}

export function createMockFullSupabase() {
  const tables: Record<string, Row[]> = {
    organizations: [],
    workspace_settings: [],
    organization_attendance_settings: [],
    approved_users: [],
    user_sessions: [],
    admin_login_limits: [],
    internal_cron_config: [{ key: 'retention_cleanup', secret_value: 'test-cron-secret-0123456789abcdef' }],
    work_shifts: [],
    employee_shift_assignments: [],
    organization_holidays: [],
    attendance_records: [],
    attendance_audit_logs: [],
    attendance_sessions: [],
    break_types: [],
    break_sessions: [],
    leave_types: [],
    leave_balances: [],
    leave_requests: [],
    device_status: [],
    daily_activities: [],
    time_segments: [],
    screenshots: [],
    employee_audit_logs: [],
    admin_audit_logs: [],
    retention_cleanup_logs: [],
    usb_events: [],
    application_logs: [],
    live_screen_sessions: [],
    chat_conversations: [],
    chat_conversation_members: [],
    chat_messages: [],
    chat_message_attachments: [],
    chat_message_reactions: [],
    chat_message_receipts: [],
    chat_user_presence: [],
    chat_org_settings: [],
    chat_employee_permissions: [],
    chat_reported_messages: [],
    chat_audit_events: [],
    chat_pending_uploads: [],
    chat_calls: [],
    chat_call_participants: [],
    chat_call_signals: [],
    teams: [],
    team_members: [],
    team_tracking_settings: [],
    alert_rules: [],
    alert_rule_teams: [],
    alert_rule_websites: [],
    alert_rule_recipients: [],
    alert_rule_exceptions: [],
    alert_logs: [],
    alert_notification_logs: [],
  };

  const storageFiles = new Map<string, { bucket: string; path: string; bytes: Uint8Array; contentType: string }>();
  const queryCounts: Record<string, number> = {};

  function ensureTable(name: string): Row[] {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }

  function checkUniqueViolation(table: string, candidate: Row, skipIndex = -1): boolean {
    const specs = TABLE_UNIQUES[table] ?? [];
    const list = ensureTable(table);
    for (const spec of specs) {
      if (spec.where && !spec.where(candidate)) continue;
      for (let i = 0; i < list.length; i++) {
        if (i === skipIndex) continue;
        const row = list[i];
        if (spec.where && !spec.where(row)) continue;
        const allSame = spec.cols.every((c) => {
          const a = row[c];
          const b = candidate[c];
          if (c === 'email' || c === 'slug' || c === 'recipient_email' || c === 'code' || (table === 'teams' && c === 'name')) {
            return String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
          }
          return (a ?? null) === (b ?? null);
        });
        if (allSame) return true;
      }
    }
    return false;
  }

  function projectColumns(row: Row, selectExpr: string): Row {
    const trimmed = selectExpr.trim();
    if (!trimmed || trimmed === '*' || trimmed.startsWith('*,') || trimmed.includes('*, ')) {
      return { ...row };
    }
    // Parse top-level comma-separated field names (ignoring nested join expressions with parens)
    const cols: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of trimmed) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        if (cur.trim()) cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) cols.push(cur.trim());
    if (cols.includes('*')) return { ...row };
    const projected: Row = {};
    for (const col of cols) {
      if (col.includes(':') || col.includes('(')) continue;
      if (Object.prototype.hasOwnProperty.call(row, col)) {
        projected[col] = row[col];
      }
    }
    return projected;
  }

  function hydrateSelect(table: string, row: Row, selectExpr: string): Row {
    const copy: Row = projectColumns(row, selectExpr);
    if (table === 'user_sessions' && selectExpr.includes('user:approved_users')) {
      const user = ensureTable('approved_users').find((u) => u.user_id === row.user_id) ?? null;
      if (user) {
        const org = user.organization_id
          ? ensureTable('organizations').find((o) => o.id === user.organization_id) ?? null
          : null;
        copy.user = { ...user, org: org ? { status: org.status } : null };
      } else {
        copy.user = null;
      }
    }
    if (table === 'live_screen_sessions' && selectExpr.includes('admin:user_sessions')) {
      const sess = ensureTable('user_sessions').find((s) => s.token_hash === row.admin_session) ?? null;
      copy.admin = sess ? { user_id: sess.user_id, revoked_at: sess.revoked_at ?? null } : null;
    }
    if (table === 'employee_shift_assignments') {
      if (selectExpr.includes('shift:work_shifts')) {
        copy.shift = ensureTable('work_shifts').find((s) => s.id === row.shift_id) ?? null;
      }
      if (selectExpr.includes('user:approved_users')) {
        const u = ensureTable('approved_users').find((x) => x.user_id === row.user_id) ?? null;
        copy.user = u ? { user_id: u.user_id, name: u.name, email: u.email, department: u.department ?? null } : null;
      }
    }
    if ((table === 'leave_balances' || table === 'leave_requests' || table === 'break_sessions') && selectExpr.includes('user:approved_users')) {
      const u = ensureTable('approved_users').find((x) => x.user_id === row.user_id) ?? null;
      copy.user = u ? { name: u.name, email: u.email, department: u.department ?? null } : null;
    }
    if (table === 'leave_balances' && selectExpr.includes('leave_type:leave_types')) {
      copy.leave_type = ensureTable('leave_types').find((l) => l.id === row.leave_type_id) ?? null;
    }
    if (table === 'daily_activities' && selectExpr.includes('employee:approved_users')) {
      const u = ensureTable('approved_users').find((x) => x.user_id === row.user_id) ?? null;
      copy.employee = u ? { name: u.name, email: u.email } : null;
    }
    return copy;
  }

  function cascadeDeleteOrg(orgId: string) {
    const orgScoped = [
      'workspace_settings', 'organization_attendance_settings', 'approved_users', 'user_sessions',
      'work_shifts', 'employee_shift_assignments', 'organization_holidays', 'attendance_records',
      'attendance_audit_logs', 'attendance_sessions', 'break_types', 'break_sessions', 'leave_types',
      'leave_balances', 'leave_requests', 'device_status', 'daily_activities', 'time_segments',
      'screenshots', 'employee_audit_logs', 'usb_events', 'application_logs', 'live_screen_sessions',
      'chat_conversations', 'chat_conversation_members', 'chat_messages', 'chat_message_attachments',
      'chat_message_reactions', 'chat_message_receipts', 'chat_user_presence', 'chat_org_settings',
      'chat_employee_permissions', 'chat_reported_messages', 'chat_audit_events',
      'chat_calls', 'chat_call_participants', 'chat_call_signals',
      'teams', 'team_members', 'team_tracking_settings',
      'alert_rules', 'alert_rule_teams', 'alert_rule_websites',
      'alert_rule_recipients', 'alert_rule_exceptions',
      'alert_logs', 'alert_notification_logs',
    ];
    for (const t of orgScoped) {
      tables[t] = ensureTable(t).filter((r) => r.organization_id !== orgId);
    }
    for (const log of ensureTable('admin_audit_logs')) {
      if (log.organization_id === orgId) log.organization_id = null;
    }
  }

  function cascadeDeleteUser(userId: string) {
    const removedAttendanceIds = new Set(
      ensureTable('attendance_records')
        .filter((r) => r.user_id === userId)
        .map((r) => String(r.id)),
    );
    const userScoped = [
      'user_sessions', 'attendance_sessions', 'device_status', 'daily_activities',
      'time_segments', 'screenshots', 'employee_audit_logs', 'usb_events',
      'application_logs', 'employee_shift_assignments', 'attendance_records',
      'break_sessions', 'leave_balances', 'leave_requests',
      'team_members', 'alert_rule_exceptions', 'alert_rule_recipients', 'alert_logs',
    ];
    for (const t of userScoped) {
      tables[t] = ensureTable(t).filter((r) => r.user_id !== userId);
    }
    for (const team of ensureTable('teams')) {
      if (team.manager_user_id === userId) team.manager_user_id = null;
    }
    tables.live_screen_sessions = ensureTable('live_screen_sessions').filter(
      (r) => r.employee_id !== userId,
    );
    tables.admin_audit_logs = ensureTable('admin_audit_logs').filter(
      (r) => r.actor_user_id !== userId,
    );
    if (removedAttendanceIds.size > 0) {
      tables.attendance_audit_logs = ensureTable('attendance_audit_logs').filter(
        (r) => !removedAttendanceIds.has(String(r.attendance_record_id)),
      );
    }
  }

  function makeQuery(table: string) {
    let mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: unknown = null;
    let onConflict: string | undefined;
    let ignoreDuplicates = false;
    let selectExpr = '*';
    let selectOpts: { count?: string; head?: boolean } = {};
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limitN: number | null = null;
    let rangeBounds: [number, number] | null = null;
    let expectSingle = false;
    let expectMaybeSingle = false;

    const api: Record<string, unknown> = {
      select(cols = '*', opts?: { count?: string; head?: boolean }) {
        selectExpr = cols;
        if (opts) selectOpts = opts;
        return api;
      },
      insert(data: Row | Row[]) {
        mode = 'insert';
        payload = data;
        return api;
      },
      update(data: Row) {
        mode = 'update';
        payload = data;
        return api;
      },
      upsert(data: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
        mode = 'upsert';
        payload = data;
        onConflict = opts?.onConflict;
        ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
        return api;
      },
      delete() {
        mode = 'delete';
        return api;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => {
          if (table === 'approved_users' && col === 'email') {
            return String(r[col] ?? '').toLowerCase() === String(val ?? '').toLowerCase();
          }
          return r[col] === val;
        });
        return api;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return api;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return api;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) === val);
        return api;
      },
      not(col: string, op: string, val: unknown) {
        if (op === 'is' && val === null) {
          filters.push((r) => r[col] !== null && r[col] !== undefined);
        } else {
          filters.push((r) => r[col] !== val);
        }
        return api;
      },
      gt(col: string, val: string) {
        filters.push((r) => r[col] != null && String(r[col]) > val);
        return api;
      },
      gte(col: string, val: string) {
        filters.push((r) => r[col] != null && String(r[col]) >= val);
        return api;
      },
      lt(col: string, val: string) {
        filters.push((r) => r[col] != null && String(r[col]) < val);
        return api;
      },
      lte(col: string, val: string) {
        filters.push((r) => r[col] != null && String(r[col]) <= val);
        return api;
      },
      ilike(col: string, pattern: string) {
        let source = '';
        for (let i = 0; i < pattern.length; i++) {
          const ch = pattern[i];
          if (ch === '\\') source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          else if (ch === '%') source += '[\\s\\S]*';
          else if (ch === '_') source += '[\\s\\S]';
          else source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        const re = new RegExp(`^${source}$`, 'iu');
        filters.push((r) => r[col] != null && re.test(String(r[col])));
        return api;
      },
      or(expr: string) {
        filters.push((r) => matchesOrClause(r, expr));
        return api;
      },
      match(obj: Record<string, unknown>) {
        for (const [k, v] of Object.entries(obj)) {
          filters.push((r) => r[k] === v);
        }
        return api;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orders.push({ col, asc: opts?.ascending !== false });
        return api;
      },
      limit(n: number) {
        limitN = n;
        return api;
      },
      range(from: number, to: number) {
        rangeBounds = [from, to];
        return api;
      },
      single() {
        expectSingle = true;
        return api;
      },
      maybeSingle() {
        expectMaybeSingle = true;
        return api;
      },
      overrideTypes() {
        return api;
      },
      then(resolve: (val: unknown) => void, reject?: (err: unknown) => void) {
        try {
          queryCounts[table] = (queryCounts[table] ?? 0) + 1;
          const list = ensureTable(table);
          let resultRows: Row[] = [];
          const now = new Date().toISOString();

          if (mode === 'select') {
            resultRows = list
              .filter((r) => filters.every((fn) => fn(r)))
              .map((r) => hydrateSelect(table, r, selectExpr));
          } else if (mode === 'insert') {
            const items = Array.isArray(payload) ? payload : [payload as Row];
            for (const item of items) {
              const row: Row = {
                id: item.id ?? crypto.randomUUID(),
                created_at: item.created_at ?? now,
                updated_at: item.updated_at ?? now,
                ...(table === 'screenshots' ? { is_flagged: item.is_flagged ?? false } : {}),
                ...(table === 'attendance_records' ? { check_out_at: item.check_out_at ?? null } : {}),
                ...(table === 'work_shifts' ? { is_active: item.is_active ?? true } : {}),
                ...(table === 'break_types' ? { is_active: item.is_active ?? true } : {}),
                ...(table === 'leave_types' ? { is_active: item.is_active ?? true } : {}),
                ...(table === 'live_screen_sessions' ? {
                  status: item.status ?? 'pending',
                  expires_at: item.expires_at ?? new Date(Date.now() + 120000).toISOString(),
                } : {}),
                ...(table === 'chat_conversation_members' ? { joined_at: item.joined_at ?? now, removed_at: item.removed_at ?? null } : {}),
                ...item,
              };
              if (checkUniqueViolation(table, row)) {
                resolve({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } });
                return;
              }
              list.push(row);
              resultRows.push(hydrateSelect(table, row, selectExpr));
            }
          } else if (mode === 'upsert') {
            const items = Array.isArray(payload) ? payload : [payload as Row];
            const conflictCols = onConflict
              ? onConflict.split(',').map((s) => s.trim())
              : (DEFAULT_PK[table] ?? ['id']);
            for (const item of items) {
              const existingIdx = list.findIndex((r) => conflictCols.every((c) => r[c] === item[c]));
              if (existingIdx >= 0) {
                if (!ignoreDuplicates) {
                  list[existingIdx] = { ...list[existingIdx], ...item };
                }
                resultRows.push(hydrateSelect(table, list[existingIdx], selectExpr));
              } else {
                const row: Row = {
                  id: item.id ?? crypto.randomUUID(),
                  created_at: item.created_at ?? now,
                  updated_at: item.updated_at ?? now,
                  ...(table === 'screenshots' ? { is_flagged: item.is_flagged ?? false } : {}),
                ...(table === 'attendance_records' ? { check_out_at: item.check_out_at ?? null } : {}),
                  ...(table === 'chat_conversation_members' ? { joined_at: item.joined_at ?? now, removed_at: item.removed_at ?? null } : {}),
                  ...(table === 'workspace_settings' ? {
                    timezone: 'Asia/Kolkata',
                    screenshot_interval_seconds: 300,
                    screenshot_quality: 75,
                    screenshot_max_width: 1920,
                    sync_interval_seconds: 60,
                    retention_days: 7,
                    idle_timeout_seconds: 60,
                    working_hours_start: '09:00',
                    working_hours_end: '18:00',
                    working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
                    enforce_working_hours: false,
                    blocked_urls: [],
                  } : {}),
                  ...(table === 'organization_attendance_settings' ? {
                    timezone: 'Asia/Kolkata',
                    weekly_offs: ['sun'],
                    late_grace_minutes: 15,
                    early_departure_grace_minutes: 15,
                    overtime_enabled: true,
                    overtime_min_minutes: 30,
                    half_day_threshold_minutes: 240,
                    auto_mark_missing_checkout_hours: 16,
                  } : {}),
                  ...(table === 'chat_org_settings' ? {
                    chat_enabled: true,
                    allow_group_creation: true,
                    allow_file_sharing: true,
                    allow_calls: true,
                    allow_video_calls: true,
                    max_file_size_bytes: 26214400,
                    allowed_file_types: ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'doc', 'docx', 'txt', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'zip', 'mp3', 'wav', 'mp4'],
                    message_retention_days: 365,
                    allow_after_hours: true,
                    notification_policy: 'all',
                    moderation_enabled: false,
                  } : {}),
                  ...item,
                };
                if (checkUniqueViolation(table, row)) {
                  resolve({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } });
                  return;
                }
                list.push(row);
                resultRows.push(hydrateSelect(table, row, selectExpr));
              }
            }
          } else if (mode === 'update') {
            if (table === 'admin_audit_logs' || table === 'attendance_audit_logs' || table === 'chat_audit_events') {
              resolve({ data: null, error: { message: 'Audit log records are immutable and cannot be modified' } });
              return;
            }
            const patch = payload as Row;
            for (let i = 0; i < list.length; i++) {
              if (filters.every((fn) => fn(list[i]))) {
                const candidate = { ...list[i], ...patch };
                if (checkUniqueViolation(table, candidate, i)) {
                  resolve({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } });
                  return;
                }
                list[i] = candidate;
                resultRows.push(hydrateSelect(table, list[i], selectExpr));
              }
            }
          } else if (mode === 'delete') {
            const kept: Row[] = [];
            for (const r of list) {
              if (filters.every((fn) => fn(r))) {
                resultRows.push({ ...r });
                if (table === 'organizations') cascadeDeleteOrg(String(r.id));
                if (table === 'approved_users') cascadeDeleteUser(String(r.user_id));
                if (table === 'teams') {
                  const tid = String(r.id);
                  tables.team_members = ensureTable('team_members').filter((m) => m.team_id !== tid);
                  tables.team_tracking_settings = ensureTable('team_tracking_settings').filter((s) => s.team_id !== tid);
                  tables.alert_rule_teams = ensureTable('alert_rule_teams').filter((rt) => rt.team_id !== tid);
                  for (const child of ensureTable('teams')) {
                    if (child.parent_team_id === tid) child.parent_team_id = null;
                  }
                  for (const log of ensureTable('alert_logs')) {
                    if (log.team_id === tid) log.team_id = null;
                  }
                }
                if (table === 'alert_rules') {
                  const rid = String(r.id);
                  tables.alert_rule_teams = ensureTable('alert_rule_teams').filter((rt) => rt.rule_id !== rid);
                  tables.alert_rule_websites = ensureTable('alert_rule_websites').filter((rw) => rw.rule_id !== rid);
                  tables.alert_rule_recipients = ensureTable('alert_rule_recipients').filter((rr) => rr.rule_id !== rid);
                  tables.alert_rule_exceptions = ensureTable('alert_rule_exceptions').filter((re) => re.rule_id !== rid);
                  for (const log of ensureTable('alert_logs')) {
                    if (log.rule_id === rid) log.rule_id = null;
                  }
                }
                if (table === 'alert_logs') {
                  const aid = String(r.id);
                  tables.alert_notification_logs = ensureTable('alert_notification_logs').filter((n) => n.alert_log_id !== aid);
                }
                if (table === 'chat_conversations') {
                  const cid = String(r.id);
                  const callIds = new Set(
                    ensureTable('chat_calls').filter((c) => c.conversation_id === cid).map((c) => String(c.id)),
                  );
                  tables.chat_conversation_members = ensureTable('chat_conversation_members').filter((m) => m.conversation_id !== cid);
                  tables.chat_messages = ensureTable('chat_messages').filter((m) => m.conversation_id !== cid);
                  tables.chat_message_attachments = ensureTable('chat_message_attachments').filter((a) => a.conversation_id !== cid);
                  tables.chat_calls = ensureTable('chat_calls').filter((c) => c.conversation_id !== cid);
                  tables.chat_call_participants = ensureTable('chat_call_participants').filter((p) => !callIds.has(String(p.call_id)));
                  tables.chat_call_signals = ensureTable('chat_call_signals').filter((s) => !callIds.has(String(s.call_id)));
                }
              } else {
                kept.push(r);
              }
            }
            tables[table] = kept;
          }

          if (orders.length > 0) {
            resultRows.sort((a, b) => {
              for (const o of orders) {
                const va = a[o.col];
                const vb = b[o.col];
                if (va === vb) continue;
                if (va == null) return o.asc ? 1 : -1;
                if (vb == null) return o.asc ? -1 : 1;
                const cmp = typeof va === 'number' && typeof vb === 'number'
                  ? va - vb
                  : typeof va === 'boolean' && typeof vb === 'boolean'
                    ? Number(va) - Number(vb)
                    : String(va).localeCompare(String(vb));
                if (cmp !== 0) return o.asc ? cmp : -cmp;
              }
              return 0;
            });
          }

          const totalCount = resultRows.length;
          if (rangeBounds) {
            resultRows = resultRows.slice(rangeBounds[0], rangeBounds[1] + 1);
          } else if (limitN !== null) {
            resultRows = resultRows.slice(0, limitN);
          }

          if (selectOpts.head) {
            resolve({ data: null, count: totalCount, error: null });
          } else if (expectSingle) {
            if (!resultRows[0]) resolve({ data: null, error: { message: 'Row not found' } });
            else resolve({ data: resultRows[0], error: null });
          } else if (expectMaybeSingle) {
            resolve({ data: resultRows[0] ?? null, error: null });
          } else {
            resolve({ data: resultRows, count: totalCount, error: null });
          }
        } catch (err) {
          if (reject) reject(err);
          else throw err;
        }
      },
    };
    return api;
  }

  function consumeRateLimit(key: string, maxAttempts: number, windowMinutes: number): boolean {
    const list = ensureTable('admin_login_limits');
    const now = Date.now();
    const winMs = windowMinutes * 60_000;
    const existing = list.find((r) => r.key_hash === key);
    if (!existing) {
      list.push({ key_hash: key, window_started_at: new Date(now).toISOString(), attempts: 1 });
      return 1 <= maxAttempts;
    }
    const startedMs = Date.parse(String(existing.window_started_at));
    if (now - startedMs >= winMs) {
      existing.window_started_at = new Date(now).toISOString();
      existing.attempts = 1;
    } else {
      existing.attempts = Number(existing.attempts ?? 0) + 1;
    }
    return Number(existing.attempts) <= maxAttempts;
  }

  const db = {
    from: (table: string) => makeQuery(table),
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'consume_admin_login_attempt') {
        return { data: consumeRateLimit(String(args.p_key), 10, 15), error: null };
      }
      if (name === 'consume_rate_limit') {
        return {
          data: consumeRateLimit(
            String(args.p_key),
            Number(args.p_max_attempts ?? 10),
            Number(args.p_window_minutes ?? 15),
          ),
          error: null,
        };
      }
      if (name === 'chat_storage_usage') {
        const files = ensureTable('chat_message_attachments').filter((a) => a.organization_id === args.p_organization_id);
        return {
          data: [{ file_count: files.length, total_bytes: files.reduce((s, a) => s + Number(a.file_size ?? 0), 0) }],
          error: null,
        };
      }
      if (name === 'cleanup_organization_history') {
        const orgId = String(args.p_organization_id);
        const cutoff = String(args.p_cutoff);
        const cutoffDate = cutoff.slice(0, 10);
        let deleted = 0;
        const del = (t: string, pred: (r: Row) => boolean) => {
          const prev = ensureTable(t).length;
          tables[t] = ensureTable(t).filter((r) => !(r.organization_id === orgId && pred(r)));
          deleted += prev - tables[t].length;
        };
        del('employee_audit_logs', (r) => String(r.timestamp ?? '') < cutoff);
        del('time_segments', (r) => String(r.end_at ?? r.start_at ?? '') < cutoff);
        del('daily_activities', (r) => String(r.local_date ?? '') < cutoffDate);
        del('attendance_sessions', (r) => r.status === 'checked_out' && String(r.checked_out_at ?? '') < cutoff);
        del('usb_events', (r) => String(r.timestamp ?? '') < cutoff);
        del('application_logs', (r) => String(r.local_date ?? '') < cutoffDate);
        const removedAlerts = new Set(
          ensureTable('alert_logs')
            .filter((r) => r.organization_id === orgId && String(r.triggered_at ?? '') < cutoff)
            .map((r) => String(r.id)),
        );
        if (removedAlerts.size > 0) {
          del('alert_logs', (r) => removedAlerts.has(String(r.id)));
          tables.alert_notification_logs = ensureTable('alert_notification_logs').filter(
            (n) => !removedAlerts.has(String(n.alert_log_id)),
          );
        }
        const expiredCallIds = new Set(
          ensureTable('chat_calls')
            .filter(
              (r) =>
                r.organization_id === orgId &&
                ['ended', 'missed', 'declined'].includes(String(r.status)) &&
                String(r.ended_at ?? r.created_at ?? '') < cutoff,
            )
            .map((r) => String(r.id)),
        );
        if (expiredCallIds.size > 0) {
          del('chat_calls', (r) => expiredCallIds.has(String(r.id)));
          tables.chat_call_participants = ensureTable('chat_call_participants').filter((p) => !expiredCallIds.has(String(p.call_id)));
          tables.chat_call_signals = ensureTable('chat_call_signals').filter((s) => !expiredCallIds.has(String(s.call_id)));
        }
        return { data: deleted, error: null };
      }
      if (name === 'review_leave_atomic') {
        const orgId = String(args.p_organization_id);
        const reqId = String(args.p_request_id);
        const decision = String(args.p_decision);
        const actorUserId = String(args.p_actor_user_id);
        const remarks = args.p_remarks == null ? null : String(args.p_remarks);
        if (decision !== 'approved' && decision !== 'rejected') {
          return { data: null, error: { message: 'Invalid leave decision' } };
        }
        const req = ensureTable('leave_requests').find((r) => r.id === reqId && r.organization_id === orgId);
        if (!req) return { data: null, error: { message: 'LEAVE_NOT_FOUND' } };
        if (req.status !== 'pending') return { data: null, error: { message: 'LEAVE_ALREADY_PROCESSED' } };
        const reqYear = Number(String(req.from_date).slice(0, 4));
        const lt = ensureTable('leave_types').find((l) => l.id === req.leave_type_id && l.organization_id === orgId);
        let bal = ensureTable('leave_balances').find(
          (b) =>
            b.organization_id === orgId &&
            b.user_id === req.user_id &&
            b.leave_type_id === req.leave_type_id &&
            Number(b.year) === reqYear,
        );
        const nowIso = new Date().toISOString();
        if (!bal) {
          bal = {
            id: crypto.randomUUID(),
            organization_id: orgId,
            user_id: req.user_id,
            leave_type_id: req.leave_type_id,
            year: reqYear,
            allocated_days: Number(lt?.default_annual_quota ?? 0),
            used_days: 0,
            pending_days: 0,
            created_at: nowIso,
            updated_at: nowIso,
          };
          tables.leave_balances.push(bal);
        }
        const days = Number(req.total_days ?? 0);
        bal.pending_days = Math.max(0, Math.round((Number(bal.pending_days ?? 0) - days) * 10) / 10);
        if (decision === 'approved') {
          bal.used_days = Math.round((Number(bal.used_days ?? 0) + days) * 10) / 10;
        }
        bal.updated_at = nowIso;
        req.status = decision;
        req.reviewed_by = actorUserId;
        req.reviewed_at = nowIso;
        req.remarks = remarks;
        req.updated_at = nowIso;
        return { data: { ...req }, error: null };
      }
      if (name === 'super_dashboard_snapshot') {
        const orgs = ensureTable('organizations').map((org) => {
          const users = ensureTable('approved_users').filter((u) => u.organization_id === org.id);
          const employees = users.filter((u) => u.role === 'employee');
          const admins = users.filter((u) => u.role === 'admin' && u.status === 'active')
            .map((a) => ({ user_id: a.user_id, name: a.name, email: a.email }));
          const shots = ensureTable('screenshots').filter((s) => s.organization_id === org.id && s.status === 'uploaded');
          return {
            ...org,
            admins,
            total_employees: employees.length,
            active_employees: employees.filter((e) => e.status === 'active').length,
            active_tracking_users: ensureTable('device_status').filter((d) => d.organization_id === org.id && d.status === 'monitoring').length,
            screenshots_count: shots.length,
            storage_bytes: shots.reduce((s, r) => s + Number(r.size_bytes ?? 0), 0),
          };
        });
        return {
          data: {
            organizations: orgs,
            summary: {
              total_organizations: orgs.length,
              active_organizations: orgs.filter((o) => o.status === 'active').length,
              inactive_organizations: orgs.filter((o) => o.status === 'inactive').length,
              total_employees: orgs.reduce((s, o) => s + o.total_employees, 0),
              active_tracking_users: orgs.reduce((s, o) => s + o.active_tracking_users, 0),
              total_storage_bytes: orgs.reduce((s, o) => s + o.storage_bytes, 0),
            },
          },
          error: null,
        };
      }
      if (name === 'admin_daily_usage') {
        const orgId = String(args.p_organization_id);
        const date = String(args.p_date);
        const logs = ensureTable('application_logs').filter(
          (l) => l.organization_id === orgId && l.local_date === date && Number(l.duration_seconds ?? 0) > 0,
        );
        const totalSeconds = logs.reduce((s, l) => s + Number(l.duration_seconds ?? 0), 0);
        return { data: { totalSeconds, websiteSeconds: 0, apps: [], sites: [] }, error: null };
      }
      return { data: null, error: { message: `Unknown RPC: ${name}` } };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (filePath: string, bytes: Uint8Array, opts?: { contentType?: string }) => {
          storageFiles.set(`${bucket}:${filePath}`, {
            bucket,
            path: filePath,
            bytes,
            contentType: opts?.contentType ?? 'application/octet-stream',
          });
          return { data: { path: filePath }, error: null };
        },
        copy: async (from: string, to: string) => {
          const file = storageFiles.get(`${bucket}:${from}`);
          if (!file) return { data: null, error: { message: 'Object not found' } };
          storageFiles.set(`${bucket}:${to}`, { ...file, path: to });
          return { data: { path: to }, error: null };
        },
        createSignedUploadUrl: async (filePath: string) => ({
          data: { signedUrl: `https://signed.local/upload/${bucket}/${encodeURIComponent(filePath)}?token=t`, path: filePath, token: 't' },
          error: null,
        }),
        remove: async (paths: string[]) => {
          for (const p of paths) storageFiles.delete(`${bucket}:${p}`);
          return { data: paths.map((p) => ({ name: p })), error: null };
        },
        createSignedUrl: async (filePath: string, ttl: number) => ({
          data: { signedUrl: `https://signed.local/${bucket}/${encodeURIComponent(filePath)}?ttl=${ttl}` },
          error: null,
        }),
        createSignedUrls: async (paths: string[], ttl: number) => ({
          data: paths.map((p) => ({
            path: p,
            signedUrl: `https://signed.local/${bucket}/${encodeURIComponent(p)}?ttl=${ttl}`,
          })),
          error: null,
        }),
      }),
    },
  };

  /** Stands in for the storage service: PUT to signed upload URLs and ranged GET from signed download URLs. */
  const storageFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const parts = url.pathname.split('/').filter(Boolean);
    if (init?.method === 'PUT') {
      const [, bucket, file] = parts;
      const path = decodeURIComponent(file);
      if (storageFiles.has(`${bucket}:${path}`)) return new Response('Duplicate', { status: 409 });
      storageFiles.set(`${bucket}:${path}`, {
        bucket, path, bytes: new Uint8Array(init.body as ArrayBuffer), contentType: headers.get('content-type') ?? '',
      });
      return new Response('{}', { status: 200 });
    }
    const file = storageFiles.get(`${parts[0]}:${decodeURIComponent(parts[1])}`);
    if (!file) return new Response('Not found', { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(headers.get('range') ?? '');
    if (!range) return new Response(file.bytes.slice(), { status: 200, headers: { 'content-type': file.contentType } });
    const part = file.bytes.slice(Number(range[1]), Number(range[2]) + 1);
    return new Response(part, {
      status: 206,
      headers: { 'content-type': file.contentType, 'content-range': `bytes ${range[1]}-${Number(range[1]) + part.length - 1}/${file.bytes.length}` },
    });
  }) as typeof fetch;

  return { db, tables, storageFiles, queryCounts, storageFetch };
}
