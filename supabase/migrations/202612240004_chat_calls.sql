-- Chat Voice, Video & Screen-Share Calling (1-on-1 & Group WebRTC Signaling)
-- Follows TimeTrack's zero-direct-Data-API security architecture:
-- RLS enabled, direct anon/authenticated access revoked, all access mediated via admin-api (service_role).

-- 1. Call Sessions
create table if not exists public.chat_calls (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  call_type text not null default 'audio' check (call_type in ('audio', 'video')),
  mode text not null default 'direct' check (mode in ('direct', 'group')),
  status text not null default 'ringing' check (status in ('ringing', 'active', 'ended', 'missed', 'declined')),
  initiated_by text not null,
  started_at timestamptz not null default now(),
  connected_at timestamptz,
  ended_at timestamptz,
  end_reason text,
  peak_participants integer not null default 1 check (peak_participants >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one active/ringing call per conversation
create unique index if not exists chat_calls_one_active_per_conv_uidx
  on public.chat_calls (conversation_id)
  where status in ('ringing', 'active');

create index if not exists chat_calls_org_status_idx
  on public.chat_calls (organization_id, status, created_at desc);

create index if not exists chat_calls_conv_created_idx
  on public.chat_calls (conversation_id, created_at desc);

-- 2. Call Participants
create table if not exists public.chat_call_participants (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.chat_calls(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  employee_email text not null,
  status text not null default 'ringing' check (status in ('ringing', 'joined', 'declined', 'left', 'missed')),
  audio_muted boolean not null default false,
  video_enabled boolean not null default false,
  screen_sharing boolean not null default false,
  joined_at timestamptz,
  left_at timestamptz,
  last_heartbeat_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists chat_call_participants_unique_idx
  on public.chat_call_participants (call_id, employee_email);

create index if not exists chat_call_participants_org_emp_active_idx
  on public.chat_call_participants (organization_id, employee_email, status)
  where status in ('ringing', 'joined');

create index if not exists chat_call_participants_call_status_idx
  on public.chat_call_participants (call_id, status);

-- 3. Short-Lived WebRTC Signaling Queue (SDP offer/answer/renegotiate & ICE candidates)
create table if not exists public.chat_call_signals (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.chat_calls(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  from_email text not null,
  to_email text not null,
  signal_type text not null check (signal_type in ('offer', 'answer', 'ice', 'renegotiate')),
  payload jsonb not null default '{}'::jsonb,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists chat_call_signals_pending_idx
  on public.chat_call_signals (call_id, to_email, created_at asc)
  where consumed_at is null;

create index if not exists chat_call_signals_cleanup_idx
  on public.chat_call_signals (created_at);

-- 4. Organisation & Employee Call Policy Columns
alter table public.chat_org_settings
  add column if not exists allow_calls boolean not null default true;

alter table public.chat_org_settings
  add column if not exists allow_video_calls boolean not null default true;

alter table public.chat_employee_permissions
  add column if not exists can_make_calls boolean not null default true;

-- 5. Security Hardening (RLS + service_role only)
alter table public.chat_calls enable row level security;
alter table public.chat_call_participants enable row level security;
alter table public.chat_call_signals enable row level security;

revoke all on table
  public.chat_calls,
  public.chat_call_participants,
  public.chat_call_signals
from anon, authenticated;

grant select, insert, update, delete on table
  public.chat_calls,
  public.chat_call_participants,
  public.chat_call_signals
to service_role;

-- 6. Periodic cleanup of consumed/stale signals & abandoned calls via pg_cron
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'timetrack-chat-call-signals-cleanup',
      '* * * * *',
      $job$
        delete from public.chat_call_signals
        where (consumed_at is not null and consumed_at < now() - interval '2 minutes')
           or created_at < now() - interval '10 minutes';

        update public.chat_calls
        set status = 'missed',
            ended_at = now(),
            end_reason = 'timeout',
            updated_at = now()
        where status = 'ringing'
          and started_at < now() - interval '90 seconds';

        update public.chat_calls c
        set status = 'ended',
            ended_at = now(),
            end_reason = 'abandoned',
            updated_at = now()
        where c.status = 'active'
          and not exists (
            select 1
            from public.chat_call_participants p
            where p.call_id = c.id
              and p.status = 'joined'
              and p.last_heartbeat_at > now() - interval '90 seconds'
          );
      $job$
    );
  end if;
end $$;
