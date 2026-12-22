-- Application & URL activity logs grouped by time window (e.g. 5-minute intervals)

create table if not exists public.application_logs (
  id text primary key,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  local_date date not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  app_name text not null,
  window_title text,
  url text,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists application_logs_user_date_window_idx
  on public.application_logs (user_id, local_date, window_start);

create index if not exists application_logs_window_start_idx
  on public.application_logs (window_start desc);

alter table public.application_logs enable row level security;
revoke all on table public.application_logs from public, anon, authenticated;
grant all on table public.application_logs to service_role;
