-- Employee audit log for desktop sign-ins, check-ins, idle transitions, pauses, and check-outs.

create table if not exists public.employee_audit_logs (
  id text primary key,
  timestamp timestamptz not null default now(),
  user_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text,
  device_name text,
  action text not null,
  details text
);

create index if not exists employee_audit_logs_timestamp_idx
  on public.employee_audit_logs (timestamp desc);

create index if not exists employee_audit_logs_user_timestamp_idx
  on public.employee_audit_logs (user_id, timestamp desc);

alter table public.employee_audit_logs enable row level security;
revoke all on table public.employee_audit_logs from public, anon, authenticated;
grant all on table public.employee_audit_logs to service_role;

-- Backfill recent segment events into employee_audit_logs so existing activity is visible immediately.
insert into public.employee_audit_logs (id, timestamp, user_id, device_id, device_name, action, details)
select
  s.id || ':start',
  s.start_at,
  s.user_id,
  s.device_id,
  ds.device_name,
  case
    when s.type = 'idle' then 'idle_started'
    when s.type = 'paused_manual' then 'manual_pause'
    when s.type = 'paused_system' then 'system_pause'
    when s.reason = 'activity_resumed' then 'activity_resumed'
    else 'check_in'
  end,
  case
    when s.type = 'idle' then 'No mouse/keyboard activity'
    when s.type = 'paused_manual' then coalesce(s.reason, 'Manual pause')
    when s.type = 'paused_system' then coalesce(s.reason, 'System pause')
    when s.reason = 'activity_resumed' then 'Mouse/keyboard activity resumed'
    when s.reason = 'user_resumed' then 'Resumed work'
    else 'Checked in'
  end
from public.time_segments s
left join public.device_status ds
  on ds.user_id = s.user_id and ds.device_id = s.device_id
where s.reason is distinct from 'day_rollover'
on conflict (id) do nothing;
