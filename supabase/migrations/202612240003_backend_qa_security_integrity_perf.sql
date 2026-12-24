-- Comprehensive Backend QA Security, Multi-Org Isolation, Data Integrity & Performance Migration
-- Idempotent migration safe for re-execution and existing multi-organization deployments.

-- ============================================================================
-- 1. ROW LEVEL SECURITY & ZERO-DIRECT-DATA-API HARDENING (P0)
-- ============================================================================
-- TimeTrack authenticates all requests via app-managed `user_sessions` in the
-- `admin-api` Edge Function using `service_role`. Every public table must have
-- RLS enabled and all direct access revoked from `public`, `anon`, and `authenticated`.

do $$
declare
  tbl text;
begin
  for tbl in
    select unnest(array[
      'organizations',
      'admin_audit_logs',
      'live_screen_sessions',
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
      'chat_audit_events'
    ])
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated;', tbl);
    execute format('grant all on table public.%I to service_role;', tbl);
  end loop;
end $$;

-- Drop obsolete auth.jwt() policies on chat tables (all chat access flows through admin-api)
drop policy if exists "chat_conversations_select" on public.chat_conversations;
drop policy if exists "chat_conversations_insert" on public.chat_conversations;
drop policy if exists "chat_conversations_update" on public.chat_conversations;
drop policy if exists "chat_members_select" on public.chat_conversation_members;
drop policy if exists "chat_messages_select" on public.chat_messages;
drop policy if exists "chat_messages_insert" on public.chat_messages;
drop policy if exists "chat_messages_update" on public.chat_messages;
drop policy if exists "chat_attachments_select" on public.chat_message_attachments;
drop policy if exists "chat_presence_select" on public.chat_user_presence;
drop policy if exists "chat_org_settings_select" on public.chat_org_settings;

-- Lock down helper function from public/anon/authenticated execution
revoke all on function public.current_chat_user() from public, anon, authenticated;
grant execute on function public.current_chat_user() to service_role;

-- ============================================================================
-- 2. AUDIT LOG IMMUTABILITY TRIGGERS (P1)
-- ============================================================================
-- Prevent modification of historical audit records across all audit tables.

create or replace function public.prevent_audit_log_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Audit log records are immutable and cannot be modified';
end;
$$;

revoke all on function public.prevent_audit_log_update() from public, anon, authenticated;

drop trigger if exists trg_admin_audit_logs_immutable on public.admin_audit_logs;
create trigger trg_admin_audit_logs_immutable
  before update on public.admin_audit_logs
  for each row execute function public.prevent_audit_log_update();

drop trigger if exists trg_attendance_audit_logs_immutable on public.attendance_audit_logs;
create trigger trg_attendance_audit_logs_immutable
  before update on public.attendance_audit_logs
  for each row execute function public.prevent_audit_log_update();

drop trigger if exists trg_chat_audit_events_immutable on public.chat_audit_events;
create trigger trg_chat_audit_events_immutable
  before update on public.chat_audit_events
  for each row execute function public.prevent_audit_log_update();

-- ============================================================================
-- 3. MULTI-ORG ISOLATION ON APPLICATION_LOGS (P0)
-- ============================================================================

alter table public.application_logs
  add column if not exists organization_id text references public.organizations(id) on delete cascade;

update public.application_logs l
set organization_id = coalesce(u.organization_id, 'org_001')
from public.approved_users u
where u.user_id = l.user_id
  and l.organization_id is null;

update public.application_logs
set organization_id = 'org_001'
where organization_id is null;

alter table public.application_logs
  alter column organization_id set default 'org_001',
  alter column organization_id set not null;

-- Keep admin_daily_usage strictly org-scoped using the new index
create or replace function public.admin_daily_usage(p_organization_id text, p_date date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with usage as materialized (
    select l.app_name as app, l.duration_seconds as seconds,
      lower(substring(l.url from '^https?://([^/?#@]+)(?:[/?#]|$)')) as site
    from public.application_logs l
    join public.approved_users u on u.user_id = l.user_id
    where l.organization_id = p_organization_id
      and u.organization_id = p_organization_id
      and u.role = 'employee'
      and l.local_date = p_date
      and l.duration_seconds > 0
  ),
  apps as (
    select app as label, sum(seconds) as seconds
    from usage group by app order by seconds desc, app limit 5
  ),
  sites as (
    select site as label, sum(seconds) as seconds
    from usage where site is not null group by site order by seconds desc, site limit 5
  )
  select jsonb_build_object(
    'totalSeconds', coalesce(sum(seconds), 0),
    'websiteSeconds', coalesce(sum(seconds) filter (where site is not null), 0),
    'apps', coalesce((select jsonb_agg(apps order by seconds desc, label) from apps), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(sites order by seconds desc, label) from sites), '[]'::jsonb)
  )
  from usage;
$$;

revoke all on function public.admin_daily_usage(text, date) from public, anon, authenticated;
grant execute on function public.admin_daily_usage(text, date) to service_role;

-- ============================================================================
-- 4. DATA INTEGRITY CONSTRAINTS & CONCURRENCY GUARDS (P1)
-- ============================================================================

-- Idempotency support on attendance check-in
alter table public.attendance_records
  add column if not exists idempotency_key text;

create unique index if not exists idx_attendance_records_idempotency_uidx
  on public.attendance_records (organization_id, user_id, idempotency_key)
  where idempotency_key is not null;

-- Atomic single-active-break-per-employee guard
create unique index if not exists idx_break_sessions_one_active_per_user
  on public.break_sessions (organization_id, user_id)
  where end_at is null;

-- Safe idempotent CHECK constraints
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_break_sessions_valid_interval'
      and conrelid = 'public.break_sessions'::regclass
  ) then
    alter table public.break_sessions
      add constraint chk_break_sessions_valid_interval
      check ((end_at is null or end_at >= start_at) and duration_minutes >= 0 and excess_minutes >= 0 and allowed_minutes >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_attendance_records_nonneg'
      and conrelid = 'public.attendance_records'::regclass
  ) then
    alter table public.attendance_records
      add constraint chk_attendance_records_nonneg
      check (
        (check_out_at is null or check_in_at is null or check_out_at >= check_in_at)
        and gross_minutes >= 0
        and total_break_minutes >= 0
        and paid_break_minutes >= 0
        and unpaid_break_minutes >= 0
        and net_minutes >= 0
        and overtime_minutes >= 0
        and shortfall_minutes >= 0
        and late_minutes >= 0
        and early_departure_minutes >= 0
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_leave_balances_nonneg'
      and conrelid = 'public.leave_balances'::regclass
  ) then
    alter table public.leave_balances
      add constraint chk_leave_balances_nonneg
      check (allocated_days >= 0 and used_days >= 0 and pending_days >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_leave_requests_valid'
      and conrelid = 'public.leave_requests'::regclass
  ) then
    alter table public.leave_requests
      add constraint chk_leave_requests_valid
      check (
        total_days > 0
        and status in ('pending', 'approved', 'rejected', 'cancelled')
        and (not is_half_day or from_date = to_date)
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_work_shifts_valid'
      and conrelid = 'public.work_shifts'::regclass
  ) then
    alter table public.work_shifts
      add constraint chk_work_shifts_valid
      check (
        scheduled_duration_minutes > 0
        and break_duration_minutes >= 0
        and paid_break_minutes >= 0
        and unpaid_break_minutes >= 0
        and late_grace_minutes >= 0
        and early_departure_grace_minutes >= 0
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_org_attendance_settings_valid'
      and conrelid = 'public.organization_attendance_settings'::regclass
  ) then
    alter table public.organization_attendance_settings
      add constraint chk_org_attendance_settings_valid
      check (
        late_grace_minutes >= 0
        and early_departure_grace_minutes >= 0
        and overtime_min_minutes >= 0
        and half_day_threshold_minutes >= 0
        and auto_mark_missing_checkout_hours >= 1
      );
  end if;
end $$;

-- ============================================================================
-- 5. CONFIGURABLE RATE LIMITING RPC (P0)
-- ============================================================================

create or replace function public.consume_rate_limit(
  p_key text,
  p_max_attempts integer default 10,
  p_window_minutes integer default 15
)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n integer;
  win interval;
begin
  win := make_interval(mins => greatest(1, p_window_minutes));
  insert into public.admin_login_limits(key_hash, window_started_at, attempts)
  values (p_key, now(), 1)
  on conflict (key_hash) do update set
    attempts = case when admin_login_limits.window_started_at < now() - win
      then 1 else admin_login_limits.attempts + 1 end,
    window_started_at = case when admin_login_limits.window_started_at < now() - win
      then now() else admin_login_limits.window_started_at end
  returning attempts into n;
  return n <= greatest(1, p_max_attempts);
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

-- ============================================================================
-- 6. PER-ORGANIZATION RETENTION CLEANUP & JOB LOCKING (P0)
-- ============================================================================
-- Fixes cross-organization data loss where global min(retention_days) wiped all orgs.

create or replace function public.cleanup_organization_history(
  p_organization_id text,
  p_cutoff timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  total integer := 0;
  affected integer;
  org_tz text;
  cutoff_date date;
  lock_key bigint;
begin
  if p_organization_id is null or length(trim(p_organization_id)) = 0 then
    raise exception 'p_organization_id is required';
  end if;

  -- Transaction-scoped advisory lock per organization prevents overlapping duplicate runs
  lock_key := hashtext('timetrack_retention:' || p_organization_id)::bigint;
  if not pg_try_advisory_xact_lock(lock_key) then
    return 0;
  end if;

  select coalesce(timezone, 'Asia/Kolkata') into org_tz
    from public.workspace_settings
    where organization_id = p_organization_id
    limit 1;

  if org_tz is null then
    org_tz := 'Asia/Kolkata';
  end if;

  cutoff_date := (p_cutoff at time zone org_tz)::date;

  delete from public.employee_audit_logs
    where organization_id = p_organization_id and timestamp < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.time_segments
    where organization_id = p_organization_id and coalesce(end_at, start_at) < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.daily_activities
    where organization_id = p_organization_id and local_date < cutoff_date;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.attendance_sessions
    where organization_id = p_organization_id
      and status = 'checked_out'
      and checked_out_at < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.usb_events
    where organization_id = p_organization_id and timestamp < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.application_logs
    where organization_id = p_organization_id and local_date < cutoff_date;
  get diagnostics affected = row_count;
  total := total + affected;

  -- Clean up expired or revoked sessions older than 30 days for this org
  delete from public.user_sessions
    where organization_id = p_organization_id
      and (
        (revoked_at is not null and revoked_at < now() - interval '30 days')
        or (expires_at is not null and expires_at < now() - interval '30 days')
      );
  get diagnostics affected = row_count;
  total := total + affected;

  return total;
end;
$$;

revoke all on function public.cleanup_organization_history(text, timestamptz) from public, anon, authenticated;
grant execute on function public.cleanup_organization_history(text, timestamptz) to service_role;

-- Replace legacy global cleanup_employee_history so it safely respects each organization's own retention_days
create or replace function public.cleanup_employee_history(p_cutoff timestamptz)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  total integer := 0;
  rec record;
  org_cutoff timestamptz;
begin
  for rec in
    select organization_id, retention_days
    from public.workspace_settings
    where retention_days between 1 and 3650
  loop
    org_cutoff := least(p_cutoff, now() - make_interval(days => rec.retention_days));
    total := total + public.cleanup_organization_history(rec.organization_id, org_cutoff);
  end loop;
  return total;
end;
$$;

revoke all on function public.cleanup_employee_history(timestamptz) from public, anon, authenticated;
grant execute on function public.cleanup_employee_history(timestamptz) to service_role;

-- ============================================================================
-- 7. ATOMIC LEAVE APPROVAL / CANCELLATION & CHECKOUT TRANSACTIONS (P1)
-- ============================================================================

create or replace function public.review_leave_atomic(
  p_organization_id text,
  p_request_id uuid,
  p_decision text,
  p_actor_user_id text,
  p_remarks text default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  req public.leave_requests;
  req_year integer;
  lt_quota numeric(5,1);
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid leave decision';
  end if;

  select * into req
  from public.leave_requests
  where id = p_request_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'LEAVE_NOT_FOUND';
  end if;

  if req.status <> 'pending' then
    raise exception 'LEAVE_ALREADY_PROCESSED';
  end if;

  req_year := extract(year from req.from_date)::integer;
  select default_annual_quota into lt_quota
  from public.leave_types
  where id = req.leave_type_id and organization_id = p_organization_id;

  insert into public.leave_balances (organization_id, user_id, leave_type_id, year, allocated_days, used_days, pending_days)
  values (p_organization_id, req.user_id, req.leave_type_id, req_year, coalesce(lt_quota, 0), 0, 0)
  on conflict (organization_id, user_id, leave_type_id, year) do nothing;

  if p_decision = 'approved' then
    update public.leave_balances
    set
      pending_days = greatest(0, pending_days - req.total_days),
      used_days = used_days + req.total_days,
      updated_at = now()
    where organization_id = p_organization_id
      and user_id = req.user_id
      and leave_type_id = req.leave_type_id
      and year = req_year;
  else
    update public.leave_balances
    set
      pending_days = greatest(0, pending_days - req.total_days),
      updated_at = now()
    where organization_id = p_organization_id
      and user_id = req.user_id
      and leave_type_id = req.leave_type_id
      and year = req_year;
  end if;

  update public.leave_requests
  set
    status = p_decision,
    reviewed_by = p_actor_user_id,
    reviewed_at = now(),
    remarks = p_remarks,
    updated_at = now()
  where id = p_request_id and organization_id = p_organization_id
  returning * into req;

  return req;
end;
$$;

revoke all on function public.review_leave_atomic(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.review_leave_atomic(text, uuid, text, text, text) to service_role;

-- ============================================================================
-- 8. PERFORMANCE INDEXES (P2)
-- ============================================================================

create index if not exists idx_application_logs_org_date_user
  on public.application_logs (organization_id, local_date, user_id);

create index if not exists idx_user_sessions_active_user
  on public.user_sessions (user_id)
  where revoked_at is null;

create index if not exists idx_employee_audit_org_action_ts
  on public.employee_audit_logs (organization_id, action, timestamp desc);

create index if not exists idx_usb_events_org_type_ts
  on public.usb_events (organization_id, event_type, timestamp desc);

create index if not exists idx_attendance_records_org_date_status
  on public.attendance_records (organization_id, attendance_date, status);

create index if not exists idx_leave_requests_org_user_status_dates
  on public.leave_requests (organization_id, user_id, status, from_date, to_date);

create index if not exists idx_work_shifts_org_default
  on public.work_shifts (organization_id)
  where is_default = true and is_active = true;

create index if not exists idx_break_sessions_org_start
  on public.break_sessions (organization_id, start_at desc);
