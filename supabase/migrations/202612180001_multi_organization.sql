-- Multi-Organization & Super Admin Migration (Idempotent)
-- Treats the existing single-organization deployment as 'org_001' without data loss.

-- 1. Organizations table
create table if not exists public.organizations (
  id text primary key,
  name text not null,
  slug text not null,
  logo_url text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  storage_provider text not null default 'supabase' check (storage_provider in ('supabase', 'google_drive')),
  storage_config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists organizations_slug_lower_uidx
  on public.organizations (lower(slug));

-- Seed default organization 'org_001' idempotently
insert into public.organizations (id, name, slug, status, storage_provider)
values ('org_001', 'Default Organization', 'default', 'active', 'supabase')
on conflict (id) do nothing;

-- 2. Update workspace_settings to support per-organization settings
alter table public.workspace_settings
  drop constraint if exists workspace_settings_id_check;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_settings' and column_name = 'organization_id'
  ) then
    alter table public.workspace_settings
      add column organization_id text references public.organizations(id) on delete cascade;
  end if;
end $$;

update public.workspace_settings
set organization_id = 'org_001'
where organization_id is null;

alter table public.workspace_settings
  alter column organization_id set not null;

create unique index if not exists workspace_settings_org_uidx
  on public.workspace_settings (organization_id);

-- Ensure id auto-increments for new organizations
create sequence if not exists public.workspace_settings_id_seq;
select setval('public.workspace_settings_id_seq', coalesce((select max(id) from public.workspace_settings), 1), true);
alter table public.workspace_settings
  alter column id set default nextval('public.workspace_settings_id_seq');

-- 3. Update approved_users for multi-org & super_admin role
alter table public.approved_users
  drop constraint if exists approved_users_role_check;

alter table public.approved_users
  add constraint approved_users_role_check
  check (role in ('super_admin', 'admin', 'employee'));

alter table public.approved_users
  add column if not exists organization_id text references public.organizations(id) on delete cascade;

update public.approved_users
set organization_id = 'org_001'
where organization_id is null and role in ('admin', 'employee');

create index if not exists approved_users_org_idx
  on public.approved_users (organization_id, role, status);

-- 4. Add organization_id to all tenant-scoped tables and backfill to 'org_001'
alter table public.user_sessions
  add column if not exists organization_id text references public.organizations(id) on delete cascade;
update public.user_sessions set organization_id = 'org_001' where organization_id is null;
create index if not exists user_sessions_org_idx on public.user_sessions (organization_id);

alter table public.attendance_sessions
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists attendance_sessions_org_idx on public.attendance_sessions (organization_id, local_date desc);

alter table public.device_status
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists device_status_org_idx on public.device_status (organization_id, last_seen desc);

alter table public.daily_activities
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists daily_activities_org_idx on public.daily_activities (organization_id, local_date desc);

alter table public.time_segments
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists time_segments_org_idx on public.time_segments (organization_id, local_date desc);

alter table public.screenshots
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists screenshots_org_idx on public.screenshots (organization_id, user_id, local_date desc);

alter table public.employee_audit_logs
  add column if not exists organization_id text not null default 'org_001' references public.organizations(id) on delete cascade;
create index if not exists employee_audit_logs_org_idx on public.employee_audit_logs (organization_id, timestamp desc);

alter table public.retention_cleanup_logs
  add column if not exists organization_id text references public.organizations(id) on delete set null;

-- 5. Admin & Super Admin audit logs
create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  timestamp timestamptz not null default now(),
  actor_user_id text not null references public.approved_users(user_id) on delete cascade,
  actor_email text not null,
  actor_role text not null,
  organization_id text references public.organizations(id) on delete set null,
  action text not null,
  target_id text,
  details text,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists admin_audit_logs_ts_idx on public.admin_audit_logs (timestamp desc);
create index if not exists admin_audit_logs_org_idx on public.admin_audit_logs (organization_id, timestamp desc);

-- Lock down direct PostgREST access on new tables
revoke all on public.organizations from anon, authenticated;
revoke all on public.admin_audit_logs from anon, authenticated;
