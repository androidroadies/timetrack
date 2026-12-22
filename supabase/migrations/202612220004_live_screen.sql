create table public.live_screen_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  employee_id text not null references public.approved_users(user_id) on delete cascade,
  device_id text not null,
  admin_session text not null references public.user_sessions(token_hash) on delete cascade,
  employee_session text references public.user_sessions(token_hash) on delete cascade,
  requester_email text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'ended')),
  offer text,
  answer text,
  expires_at timestamptz not null default now() + interval '2 minutes',
  viewer_until timestamptz not null default now() + interval '20 seconds'
);

alter table public.live_screen_sessions enable row level security;
revoke all on public.live_screen_sessions from anon, authenticated;
grant select, insert, update, delete on public.live_screen_sessions to service_role;

create unique index live_screen_one_session_per_device
  on public.live_screen_sessions (organization_id, employee_id, device_id)
  where status in ('pending', 'approved');

select cron.schedule('timetrack-live-screen-cleanup', '* * * * *',
  'delete from public.live_screen_sessions where expires_at <= now() or viewer_until <= now()');
