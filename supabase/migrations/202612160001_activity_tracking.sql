-- Track active mouse/keyboard input seconds and last input timestamp for activity reporting.

alter table public.daily_activities
  add column if not exists active_input_seconds integer not null default 0
  check (active_input_seconds >= 0);

alter table public.device_status
  add column if not exists active_input_seconds integer not null default 0
  check (active_input_seconds >= 0),
  add column if not exists last_input_at timestamptz;

create index if not exists time_segments_local_date_start_idx
  on public.time_segments (local_date desc, start_at desc);
