-- USB storage device connection/disconnection events for desktop monitoring.

create table if not exists public.usb_events (
  id text primary key,
  timestamp timestamptz not null default now(),
  user_id text not null references public.approved_users(user_id) on delete cascade,
  organization_id text references public.organizations(id) on delete cascade,
  device_id text,
  device_name text,
  event_type text not null check (event_type in ('connected', 'disconnected')),
  drive_letter text,
  volume_label text,
  serial_number text,
  size_bytes bigint
);

create index if not exists usb_events_timestamp_idx
  on public.usb_events (timestamp desc);

create index if not exists usb_events_user_timestamp_idx
  on public.usb_events (user_id, timestamp desc);

alter table public.usb_events enable row level security;
revoke all on table public.usb_events from public, anon, authenticated;
grant all on table public.usb_events to service_role;
