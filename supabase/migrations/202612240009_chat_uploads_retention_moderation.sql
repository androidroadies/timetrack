-- Chat: direct-to-storage uploads, storage usage totals, and moderation evidence.
-- Additive only: no existing column, row or policy is changed.

-- 1. Uploads that were authorised but not yet verified and attached to a message
create table if not exists public.chat_pending_uploads (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  uploader_email text not null,
  purpose text not null default 'attachment' check (purpose in ('attachment', 'group_avatar')),
  client_message_id text not null,
  file_name text not null,
  file_size bigint not null check (file_size > 0),
  mime_type text not null,
  file_ext text not null,
  storage_path text not null unique,
  caption text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours'
);

create index if not exists idx_chat_pending_uploads_expires
  on public.chat_pending_uploads (expires_at);
create index if not exists idx_chat_pending_uploads_org_uploader
  on public.chat_pending_uploads (organization_id, uploader_email, created_at desc);
create index if not exists idx_chat_pending_uploads_conversation
  on public.chat_pending_uploads (conversation_id);

alter table public.chat_pending_uploads enable row level security;
revoke all on table public.chat_pending_uploads from public, anon, authenticated;
grant select, insert, update, delete on table public.chat_pending_uploads to service_role;

-- 2. Copy of a reported message, stored only while the organisation has message review switched on
alter table public.chat_reported_messages
  add column if not exists message_snapshot text,
  add column if not exists message_sender_email text;

-- 3. Exact storage usage per organisation (the admin panel previously summed only the latest 200 files)
create or replace function public.chat_storage_usage(p_organization_id text)
returns table (file_count bigint, total_bytes bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::bigint, coalesce(sum(a.file_size), 0)::bigint
  from public.chat_message_attachments a
  where a.organization_id = p_organization_id;
$$;

revoke all on function public.chat_storage_usage(text) from public, anon, authenticated;
grant execute on function public.chat_storage_usage(text) to service_role;

-- 4. Open-report lookups (admin panel and retention exemptions)
create index if not exists idx_chat_reported_messages_org_status
  on public.chat_reported_messages (organization_id, status, created_at desc);
