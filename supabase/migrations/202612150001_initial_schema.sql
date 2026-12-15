-- Employee Monitor (TimeTrack) — Supabase Schema, Storage Bucket, RLS & Auto-Delete Cron
-- Uses app-managed session authentication (`approved_users` + `user_sessions`) via Edge Functions.
-- Direct anon/authenticated Data API access is locked down via RLS and revoked privileges.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- 1. Workspace global configuration (singleton row id = 1)
create table if not exists public.workspace_settings (
  id integer primary key default 1 check (id = 1),
  version integer not null default 1,
  screenshot_interval_seconds integer not null default 300 check (screenshot_interval_seconds between 30 and 3600),
  screenshot_quality integer not null default 75 check (screenshot_quality between 30 and 100),
  screenshot_max_width integer not null default 1920 check (screenshot_max_width between 800 and 3840),
  working_hours_start text not null default '09:00',
  working_hours_end text not null default '18:00',
  working_days text[] not null default array['mon', 'tue', 'wed', 'thu', 'fri']::text[],
  enforce_working_hours boolean not null default false,
  sync_interval_seconds integer not null default 60 check (sync_interval_seconds between 15 and 1800),
  retention_days integer not null default 90 check (retention_days between 1 and 3650),
  local_queue_max_mb integer not null default 500 check (local_queue_max_mb between 50 and 10240),
  local_queue_retention_days integer not null default 7 check (local_queue_retention_days between 1 and 90),
  sensitive_app_exclusions text[] not null default array[
    '1Password',
    'Bitwarden',
    'KeePass',
    'KeePassXC',
    'Keychain Access',
    'LastPass',
    'Dashlane',
    'Private Browsing',
    'InPrivate',
    'Incognito'
  ]::text[],
  timezone text not null default 'Asia/Kolkata',
  updated_at timestamptz not null default now()
);

insert into public.workspace_settings (id)
values (1)
on conflict (id) do nothing;

-- 2. Approved users (managed by Admin; password stored as salted PBKDF2-SHA256 hash)
create table if not exists public.approved_users (
  user_id text primary key,
  name text not null,
  email text not null,
  role text not null check (role in ('admin', 'employee')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  password_hash text not null,
  password_salt text not null,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists approved_users_email_lower_uidx
  on public.approved_users (lower(email));

-- 3. App-managed sessions (revoked immediately on logout, suspension, or user deletion)
create table if not exists public.user_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.approved_users(user_id) on delete cascade,
  token_hash text not null unique,
  client_type text not null default 'desktop' check (client_type in ('desktop', 'web')),
  device_id text,
  device_name text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists user_sessions_user_id_idx on public.user_sessions (user_id);
create index if not exists user_sessions_expires_at_idx on public.user_sessions (expires_at);

-- 4. Employee Check-In / Break / Check-Out attendance sessions
create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  device_name text not null,
  os text not null default '',
  local_date date not null,
  checked_in_at timestamptz not null,
  checked_out_at timestamptz,
  status text not null check (status in ('checked_in', 'on_break', 'checked_out')),
  monitored_seconds integer not null default 0 check (monitored_seconds >= 0),
  break_seconds integer not null default 0 check (break_seconds >= 0),
  system_pause_seconds integer not null default 0 check (system_pause_seconds >= 0),
  notes text,
  updated_at timestamptz not null default now()
);

create index if not exists attendance_sessions_user_date_idx
  on public.attendance_sessions (user_id, local_date desc, checked_in_at desc);
create index if not exists attendance_sessions_date_idx
  on public.attendance_sessions (local_date desc, checked_in_at desc);

-- 5. Live per-device monitoring status
create table if not exists public.device_status (
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  device_name text not null,
  os text not null,
  status text not null check (status in ('idle', 'monitoring', 'paused_manual', 'paused_system')),
  last_seen timestamptz not null default now(),
  last_screenshot timestamptz,
  monitored_seconds integer not null default 0 check (monitored_seconds >= 0),
  screenshots_today integer not null default 0 check (screenshots_today >= 0),
  local_date date,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

create index if not exists device_status_last_seen_idx on public.device_status (last_seen desc);

-- 6. Daily aggregated activity per user & device
create table if not exists public.daily_activities (
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  local_date date not null,
  timezone text not null,
  device_name text not null,
  os text not null,
  monitored_seconds integer not null default 0 check (monitored_seconds >= 0),
  manual_pause_seconds integer not null default 0 check (manual_pause_seconds >= 0),
  system_pause_seconds integer not null default 0 check (system_pause_seconds >= 0),
  screenshots_count integer not null default 0 check (screenshots_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id, local_date)
);

create index if not exists daily_activities_date_user_idx
  on public.daily_activities (local_date desc, user_id);

-- 7. Monitoring / pause segments
create table if not exists public.time_segments (
  id text primary key,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  local_date date not null,
  type text not null check (type in ('monitoring', 'paused_manual', 'paused_system')),
  start_at timestamptz not null,
  end_at timestamptz,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  reason text,
  updated_at timestamptz not null default now()
);

create index if not exists time_segments_user_date_start_idx
  on public.time_segments (user_id, local_date, start_at);

-- 8. Screenshot metadata linked to private Supabase Storage objects
create table if not exists public.screenshots (
  id uuid primary key,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  device_name text not null,
  local_date date not null,
  storage_bucket text not null default 'screenshots',
  storage_path text not null unique,
  file_name text not null,
  captured_at timestamptz not null,
  uploaded_at timestamptz not null default now(),
  monitor integer not null default 1 check (monitor >= 1),
  status text not null default 'uploaded' check (status in ('uploaded', 'queued', 'failed')),
  width integer,
  height integer,
  size_bytes bigint,
  sha256 text
);

create index if not exists screenshots_user_date_captured_idx
  on public.screenshots (user_id, local_date, captured_at);
create index if not exists screenshots_captured_at_idx
  on public.screenshots (captured_at);

-- 9. Admin audit logs
create table if not exists public.admin_access_logs (
  id uuid primary key default gen_random_uuid(),
  timestamp timestamptz not null default now(),
  admin_user_id text not null,
  admin_email text not null,
  action text not null,
  target_user_id text,
  target_resource_id text,
  details text
);

create index if not exists admin_access_logs_timestamp_idx
  on public.admin_access_logs (timestamp desc);

-- 10. Auto-delete retention execution logs
create table if not exists public.retention_cleanup_logs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  triggered_by text not null check (triggered_by in ('cron', 'admin')),
  retention_days integer not null,
  cutoff_at timestamptz not null,
  deleted_storage_count integer not null default 0,
  deleted_db_count integer not null default 0,
  error_message text
);

create index if not exists retention_cleanup_logs_ran_at_idx
  on public.retention_cleanup_logs (ran_at desc);

-- 11. Internal cron secret store (service_role only)
create table if not exists public.internal_cron_config (
  key text primary key,
  secret_value text not null,
  updated_at timestamptz not null default now()
);

-- Enable RLS on every public table & revoke direct anon/authenticated access
do $$
declare
  tbl text;
begin
  for tbl in
    select unnest(array[
      'workspace_settings',
      'approved_users',
      'user_sessions',
      'attendance_sessions',
      'device_status',
      'daily_activities',
      'time_segments',
      'screenshots',
      'admin_access_logs',
      'retention_cleanup_logs',
      'internal_cron_config'
    ])
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated;', tbl);
    execute format('grant all on table public.%I to service_role;', tbl);
  end loop;
end $$;

-- 12. Private Storage bucket for screenshots
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'screenshots',
  'screenshots',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[];

-- Retention scheduling is intentionally deferred until a purge function and project-specific Vault secrets are configured.
