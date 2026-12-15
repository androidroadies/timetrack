-- Track idle threshold in workspace settings and separate active vs idle time.

alter table public.workspace_settings
  add column if not exists idle_timeout_seconds integer not null default 300
  check (idle_timeout_seconds between 60 and 3600);

alter table public.daily_activities
  add column if not exists idle_seconds integer not null default 0
  check (idle_seconds >= 0);

alter table public.device_status
  add column if not exists idle_seconds integer not null default 0
  check (idle_seconds >= 0),
  add column if not exists is_idle boolean not null default false;

alter table public.time_segments
  drop constraint if exists time_segments_type_check;

alter table public.time_segments
  add constraint time_segments_type_check
  check (type in ('monitoring', 'paused_manual', 'paused_system', 'idle'));
