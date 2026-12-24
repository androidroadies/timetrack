-- Hierarchical Team Management & Team-Based Alert Rule Configuration Migration
-- Safe, idempotent migration preserving all existing multi-organization data.

-- ============================================================================
-- 1. EXTEND APPROVED_USERS FOR TEAM MANAGERS, HR RECIPIENTS & EMPLOYEE CODE
-- ============================================================================

alter table public.approved_users
  drop constraint if exists approved_users_role_check;

alter table public.approved_users
  add constraint approved_users_role_check
  check (role in ('super_admin', 'admin', 'manager', 'employee'));

alter table public.approved_users
  add column if not exists employee_code text;

alter table public.approved_users
  add column if not exists is_hr boolean not null default false;

create unique index if not exists idx_approved_users_org_employee_code_uidx
  on public.approved_users (organization_id, lower(employee_code))
  where employee_code is not null;

-- ============================================================================
-- 2. HIERARCHICAL TEAMS & TEAM MEMBERS
-- ============================================================================

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  code text,
  description text,
  parent_team_id uuid references public.teams(id) on delete set null,
  manager_user_id text references public.approved_users(user_id) on delete set null,
  default_shift_id uuid references public.work_shifts(id) on delete set null,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_teams_not_self_parent check (parent_team_id is null or parent_team_id <> id),
  constraint chk_teams_name_nonempty check (length(trim(name)) > 0)
);

create unique index if not exists idx_teams_org_parent_name_uidx
  on public.teams (
    organization_id,
    coalesce(parent_team_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(name)
  );

create unique index if not exists idx_teams_org_code_uidx
  on public.teams (organization_id, lower(code))
  where code is not null;

create index if not exists idx_teams_org_parent
  on public.teams (organization_id, parent_team_id, name);

create index if not exists idx_teams_org_manager
  on public.teams (organization_id, manager_user_id)
  where manager_user_id is not null;

create index if not exists idx_teams_parent_id
  on public.teams (parent_team_id)
  where parent_team_id is not null;

create index if not exists idx_teams_default_shift
  on public.teams (default_shift_id)
  where default_shift_id is not null;

-- Prevent circular parent-child relationships and cross-organization parent links at DB level
create or replace function public.prevent_team_hierarchy_cycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent_org text;
  cycle_found boolean := false;
  max_depth integer := 0;
begin
  if new.parent_team_id is null then
    return new;
  end if;

  if new.parent_team_id = new.id then
    raise exception 'A team cannot be its own parent';
  end if;

  select t.organization_id into parent_org
  from public.teams t
  where t.id = new.parent_team_id;

  if parent_org is null then
    raise exception 'Parent team does not exist';
  end if;

  if parent_org <> new.organization_id then
    raise exception 'Parent team must belong to the same organization';
  end if;

  with recursive ancestors(team_id, parent_id, depth) as (
    select t.id, t.parent_team_id, 1
    from public.teams t
    where t.id = new.parent_team_id
    union all
    select t.id, t.parent_team_id, a.depth + 1
    from public.teams t
    join ancestors a on t.id = a.parent_id
    where a.depth < 64
  )
  select
    exists(select 1 from ancestors where team_id = new.id),
    coalesce(max(depth), 0)
  into cycle_found, max_depth
  from ancestors;

  if cycle_found then
    raise exception 'Circular parent-child team hierarchy is not allowed';
  end if;

  if max_depth >= 50 then
    raise exception 'Team hierarchy exceeds maximum allowed nesting depth';
  end if;

  return new;
end;
$$;

revoke all on function public.prevent_team_hierarchy_cycle() from public, anon, authenticated;

drop trigger if exists trg_teams_prevent_cycle on public.teams;
create trigger trg_teams_prevent_cycle
  before insert or update of parent_team_id, organization_id on public.teams
  for each row execute function public.prevent_team_hierarchy_cycle();

-- One primary team per employee per organization
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  assigned_by text,
  assigned_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_team_members_org_user unique (organization_id, user_id)
);

create index if not exists idx_team_members_org_team
  on public.team_members (organization_id, team_id);

create index if not exists idx_team_members_team_id
  on public.team_members (team_id);

create index if not exists idx_team_members_user_id
  on public.team_members (user_id);

-- ============================================================================
-- 3. TEAM TRACKING SETTINGS (WITH PARENT / ORGANIZATION INHERITANCE)
-- ============================================================================

create table if not exists public.team_tracking_settings (
  team_id uuid primary key references public.teams(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  inherit_from_parent boolean not null default true,
  screenshot_tracking boolean,
  screenshot_interval_seconds integer check (
    screenshot_interval_seconds is null or screenshot_interval_seconds between 30 and 3600
  ),
  activity_tracking boolean,
  website_tracking boolean,
  inactivity_tracking boolean,
  break_tracking boolean,
  alert_monitoring boolean,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_team_tracking_settings_org
  on public.team_tracking_settings (organization_id);

-- ============================================================================
-- 4. TEAM-BASED ALERT RULES & SUPPORTING ENTITIES
-- ============================================================================

create table if not exists public.alert_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  description text,
  rule_type text not null check (
    rule_type in ('overtime_break', 'inactivity', 'restricted_website', 'job_portal')
  ),
  scope_type text not null default 'selected_teams' check (
    scope_type in ('all_teams', 'selected_teams')
  ),
  include_child_teams boolean not null default false,
  in_app_notification boolean not null default true,
  email_notification boolean not null default true,
  cooldown_minutes integer not null default 30 check (cooldown_minutes between 0 and 1440),
  priority integer not null default 100 check (priority between 1 and 1000),
  is_active boolean not null default true,
  -- Duration fields for overtime_break and inactivity
  max_duration_value integer check (max_duration_value is null or max_duration_value > 0),
  duration_unit text check (duration_unit is null or duration_unit in ('minutes', 'hours')),
  grace_period_minutes integer not null default 0 check (grace_period_minutes between 0 and 240),
  use_shift_break_policy boolean not null default false,
  -- Default match type for website rules
  default_match_type text check (
    default_match_type is null or default_match_type in ('exact_domain', 'domain_and_subdomains', 'specific_url_path')
  ),
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_alert_rules_name_nonempty check (length(trim(name)) > 0)
);

create index if not exists idx_alert_rules_org_type_active
  on public.alert_rules (organization_id, rule_type, is_active);

create index if not exists idx_alert_rules_org_updated
  on public.alert_rules (organization_id, updated_at desc);

create table if not exists public.alert_rule_teams (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  rule_id uuid not null references public.alert_rules(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint uq_alert_rule_teams_rule_team unique (rule_id, team_id)
);

create index if not exists idx_alert_rule_teams_org_team
  on public.alert_rule_teams (organization_id, team_id);

create index if not exists idx_alert_rule_teams_rule
  on public.alert_rule_teams (rule_id);

create index if not exists idx_alert_rule_teams_team
  on public.alert_rule_teams (team_id);

create table if not exists public.alert_rule_websites (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  rule_id uuid not null references public.alert_rules(id) on delete cascade,
  website_name text,
  url_pattern text not null,
  match_type text not null default 'domain_and_subdomains' check (
    match_type in ('exact_domain', 'domain_and_subdomains', 'specific_url_path')
  ),
  created_at timestamptz not null default now(),
  constraint uq_alert_rule_websites_rule_pattern unique (rule_id, url_pattern, match_type)
);

create index if not exists idx_alert_rule_websites_org_rule
  on public.alert_rule_websites (organization_id, rule_id);

create index if not exists idx_alert_rule_websites_rule
  on public.alert_rule_websites (rule_id);

create table if not exists public.alert_rule_recipients (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  rule_id uuid not null references public.alert_rules(id) on delete cascade,
  recipient_type text not null check (
    recipient_type in ('org_admin', 'team_manager', 'hr_user', 'custom_email')
  ),
  user_id text references public.approved_users(user_id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

create index if not exists idx_alert_rule_recipients_org_rule
  on public.alert_rule_recipients (organization_id, rule_id);

create index if not exists idx_alert_rule_recipients_rule
  on public.alert_rule_recipients (rule_id);

create index if not exists idx_alert_rule_recipients_user
  on public.alert_rule_recipients (user_id)
  where user_id is not null;

create table if not exists public.alert_rule_exceptions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  rule_id uuid not null references public.alert_rules(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  reason text,
  created_at timestamptz not null default now(),
  constraint uq_alert_rule_exceptions_rule_user unique (rule_id, user_id)
);

create index if not exists idx_alert_rule_exceptions_org_user
  on public.alert_rule_exceptions (organization_id, user_id);

create index if not exists idx_alert_rule_exceptions_rule
  on public.alert_rule_exceptions (rule_id);

create index if not exists idx_alert_rule_exceptions_user
  on public.alert_rule_exceptions (user_id);

-- ============================================================================
-- 5. ALERT LOGS & EMAIL NOTIFICATION LOGS
-- ============================================================================

create table if not exists public.alert_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  rule_id uuid references public.alert_rules(id) on delete set null,
  rule_name_snapshot text not null,
  rule_type text not null check (
    rule_type in ('overtime_break', 'inactivity', 'restricted_website', 'job_portal')
  ),
  event_classification text not null default 'policy_alert' check (
    event_classification in ('policy_alert', 'policy_event')
  ),
  user_id text not null references public.approved_users(user_id) on delete cascade,
  employee_name_snapshot text not null,
  employee_email_snapshot text not null,
  employee_code_snapshot text,
  team_id uuid references public.teams(id) on delete set null,
  team_name_snapshot text,
  local_date date not null,
  triggered_at timestamptz not null default now(),
  session_key text not null,
  title text not null,
  details text not null,
  matched_url text,
  matched_domain text,
  app_name text,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  allowed_seconds integer check (allowed_seconds is null or allowed_seconds >= 0),
  exceeded_seconds integer check (exceeded_seconds is null or exceeded_seconds >= 0),
  notification_status text not null default 'pending' check (
    notification_status in ('pending', 'sent', 'partial', 'failed', 'skipped', 'in_app_only')
  ),
  review_status text not null default 'open' check (
    review_status in ('open', 'reviewed', 'resolved')
  ),
  reviewed_by text,
  reviewed_at timestamptz,
  resolved_by text,
  resolved_at timestamptz,
  resolution_notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_alert_logs_org_session_key unique (organization_id, session_key)
);

create index if not exists idx_alert_logs_org_triggered
  on public.alert_logs (organization_id, triggered_at desc);

create index if not exists idx_alert_logs_org_date_type
  on public.alert_logs (organization_id, local_date desc, rule_type);

create index if not exists idx_alert_logs_org_team_triggered
  on public.alert_logs (organization_id, team_id, triggered_at desc);

create index if not exists idx_alert_logs_org_user_triggered
  on public.alert_logs (organization_id, user_id, triggered_at desc);

create index if not exists idx_alert_logs_org_review_triggered
  on public.alert_logs (organization_id, review_status, triggered_at desc);

create index if not exists idx_alert_logs_rule_id
  on public.alert_logs (rule_id)
  where rule_id is not null;

create index if not exists idx_alert_logs_user_id
  on public.alert_logs (user_id);

create index if not exists idx_alert_logs_team_id
  on public.alert_logs (team_id)
  where team_id is not null;

create table if not exists public.alert_notification_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  alert_log_id uuid not null references public.alert_logs(id) on delete cascade,
  rule_id uuid references public.alert_rules(id) on delete set null,
  user_id text references public.approved_users(user_id) on delete set null,
  channel text not null default 'email' check (channel in ('email', 'in_app')),
  recipient_email text not null,
  recipient_type text,
  status text not null default 'queued' check (
    status in ('queued', 'sent', 'failed', 'skipped_cooldown', 'skipped_unconfigured', 'skipped_duplicate')
  ),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  provider_message_id text,
  subject text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_alert_notification_logs_dedupe_uidx
  on public.alert_notification_logs (alert_log_id, channel, lower(recipient_email));

create index if not exists idx_alert_notification_logs_cooldown
  on public.alert_notification_logs (organization_id, rule_id, user_id, lower(recipient_email), sent_at desc)
  where status = 'sent';

create index if not exists idx_alert_notification_logs_alert
  on public.alert_notification_logs (alert_log_id);

create index if not exists idx_alert_notification_logs_rule
  on public.alert_notification_logs (rule_id)
  where rule_id is not null;

create index if not exists idx_alert_notification_logs_user
  on public.alert_notification_logs (user_id)
  where user_id is not null;

-- ============================================================================
-- 6. ROW LEVEL SECURITY & ZERO-DIRECT-DATA-API HARDENING
-- ============================================================================

do $$
declare
  tbl text;
begin
  for tbl in
    select unnest(array[
      'teams',
      'team_members',
      'team_tracking_settings',
      'alert_rules',
      'alert_rule_teams',
      'alert_rule_websites',
      'alert_rule_recipients',
      'alert_rule_exceptions',
      'alert_logs',
      'alert_notification_logs'
    ])
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated;', tbl);
    execute format('grant select, insert, update, delete on table public.%I to service_role;', tbl);
  end loop;
end $$;

-- ============================================================================
-- 7. EXTEND PER-ORGANIZATION RETENTION CLEANUP TO INCLUDE ALERT LOGS
-- ============================================================================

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

  delete from public.alert_logs
    where organization_id = p_organization_id and triggered_at < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.chat_calls
    where organization_id = p_organization_id
      and status in ('ended', 'missed', 'declined')
      and coalesce(ended_at, created_at) < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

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
