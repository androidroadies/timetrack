-- Organisation-Specific Internal Chat, Group Messaging & File-Sharing System
-- Enforces strict organisation-level isolation via RLS and helper functions.
-- Note: public.approved_users uses email (text) as its primary identifier.

-- 1. Helper function to get the authenticated user's active approved_users record
create or replace function public.current_chat_user()
returns table (
  email text,
  name text,
  role text,
  organization_id text
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    au.email,
    au.name,
    au.role,
    au.organization_id
  from public.approved_users au
  where lower(au.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and au.status = 'active'
  limit 1;
$$;

-- 2. Conversations (direct & group)
create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  type text not null check (type in ('direct', 'group')),
  name text,
  description text,
  avatar_url text,
  direct_pair_key text, -- sorted "min_email|max_email" for 1:1 uniqueness within org
  created_by text references public.approved_users(email) on delete set null,
  archived_at timestamptz,
  last_message_at timestamptz,
  last_message_preview text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists chat_conversations_direct_pair_uidx
  on public.chat_conversations (organization_id, direct_pair_key)
  where type = 'direct' and direct_pair_key is not null;

create index if not exists chat_conversations_org_last_msg_idx
  on public.chat_conversations (organization_id, last_message_at desc nulls last);

-- 3. Conversation Members
create table if not exists public.chat_conversation_members (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  employee_email text not null references public.approved_users(email) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  muted_until timestamptz,
  pinned_at timestamptz,
  last_read_at timestamptz,
  mark_unread boolean not null default false,
  notification_pref text not null default 'all' check (notification_pref in ('all', 'mentions', 'none'))
);

create unique index if not exists chat_conv_members_unique_idx
  on public.chat_conversation_members (conversation_id, employee_email);

create index if not exists chat_conv_members_emp_idx
  on public.chat_conversation_members (employee_email, organization_id)
  where removed_at is null;

-- 4. Messages
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  sender_email text not null references public.approved_users(email) on delete cascade,
  client_message_id text not null, -- idempotency key for deduplication
  content text not null default '',
  message_type text not null default 'text' check (message_type in ('text', 'file', 'system', 'announcement')),
  reply_to_id uuid references public.chat_messages(id) on delete set null,
  forwarded_from_id uuid references public.chat_messages(id) on delete set null,
  mentions text[] not null default '{}',
  is_pinned boolean not null default false,
  is_announcement boolean not null default false,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists chat_messages_client_dedup_uidx
  on public.chat_messages (conversation_id, sender_email, client_message_id);

create index if not exists chat_messages_conv_created_idx
  on public.chat_messages (conversation_id, created_at desc);

create index if not exists chat_messages_org_idx
  on public.chat_messages (organization_id, created_at desc);

-- 5. Message Attachments
create table if not exists public.chat_message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  uploader_email text not null references public.approved_users(email) on delete cascade,
  file_name text not null,
  file_size bigint not null check (file_size >= 0),
  mime_type text not null,
  file_ext text not null,
  storage_path text not null,
  thumbnail_path text,
  checksum text,
  created_at timestamptz not null default now()
);

create index if not exists chat_attachments_conv_idx
  on public.chat_message_attachments (conversation_id, created_at desc);

create index if not exists chat_attachments_org_idx
  on public.chat_message_attachments (organization_id, created_at desc);

-- 6. Message Reactions
create table if not exists public.chat_message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  employee_email text not null references public.approved_users(email) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (message_id, employee_email, emoji)
);

-- 7. Message Read & Delivery Receipts
create table if not exists public.chat_message_receipts (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  employee_email text not null references public.approved_users(email) on delete cascade,
  delivered_at timestamptz,
  read_at timestamptz,
  unique (message_id, employee_email)
);

-- 8. User Presence & Typing
create table if not exists public.chat_user_presence (
  employee_email text primary key references public.approved_users(email) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  status text not null default 'offline' check (status in ('online', 'away', 'offline')),
  last_seen_at timestamptz not null default now(),
  typing_conversation_id uuid references public.chat_conversations(id) on delete set null,
  typing_at timestamptz
);

create index if not exists chat_presence_org_idx
  on public.chat_user_presence (organization_id, status);

-- 9. Organisation Chat Settings
create table if not exists public.chat_org_settings (
  organization_id text primary key references public.organizations(id) on delete cascade,
  chat_enabled boolean not null default true,
  allow_group_creation boolean not null default true,
  allow_file_sharing boolean not null default true,
  max_file_size_bytes bigint not null default 26214400, -- 25 MB
  allowed_file_types text[] not null default array[
    'jpg','jpeg','png','webp','pdf','doc','docx','txt','xls','xlsx','csv','ppt','pptx','zip','mp3','wav','mp4'
  ],
  message_retention_days integer not null default 365,
  allow_after_hours boolean not null default true,
  notification_policy text not null default 'all' check (notification_policy in ('all', 'mentions_only', 'disabled')),
  moderation_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 10. Employee Chat Permissions & Notification Preferences
create table if not exists public.chat_employee_permissions (
  employee_email text primary key references public.approved_users(email) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  chat_enabled boolean not null default true,
  can_create_groups boolean not null default true,
  can_share_files boolean not null default true,
  dnd_enabled boolean not null default false,
  show_previews boolean not null default true,
  sound_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 11. Reported Messages & Audit Events
create table if not exists public.chat_reported_messages (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  organization_id text not null references public.organizations(id) on delete cascade,
  reported_by text not null references public.approved_users(email) on delete cascade,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed', 'action_taken')),
  reviewed_by text references public.approved_users(email) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  actor_email text references public.approved_users(email) on delete set null,
  action text not null,
  target_type text not null,
  target_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists chat_audit_events_org_idx
  on public.chat_audit_events (organization_id, created_at desc);

-- Enable RLS on all chat tables
alter table public.chat_conversations enable row level security;
alter table public.chat_conversation_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_message_attachments enable row level security;
alter table public.chat_message_reactions enable row level security;
alter table public.chat_message_receipts enable row level security;
alter table public.chat_user_presence enable row level security;
alter table public.chat_org_settings enable row level security;
alter table public.chat_employee_permissions enable row level security;
alter table public.chat_reported_messages enable row level security;
alter table public.chat_audit_events enable row level security;

-- Strict Organisation-Isolated RLS Policies
create policy "chat_conversations_select" on public.chat_conversations
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      join public.chat_conversation_members m
        on m.conversation_id = chat_conversations.id
       and lower(m.employee_email) = lower(u.email)
       and m.removed_at is null
      where u.organization_id = chat_conversations.organization_id
    )
  );

create policy "chat_conversations_insert" on public.chat_conversations
  for insert to authenticated
  with check (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_conversations.organization_id
    )
  );

create policy "chat_conversations_update" on public.chat_conversations
  for update to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      join public.chat_conversation_members m
        on m.conversation_id = chat_conversations.id
       and lower(m.employee_email) = lower(u.email)
       and m.removed_at is null
      where u.organization_id = chat_conversations.organization_id
    )
  )
  with check (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_conversations.organization_id
    )
  );

create policy "chat_members_select" on public.chat_conversation_members
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_conversation_members.organization_id
    )
  );

create policy "chat_messages_select" on public.chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      join public.chat_conversation_members m
        on m.conversation_id = chat_messages.conversation_id
       and lower(m.employee_email) = lower(u.email)
       and m.removed_at is null
      where u.organization_id = chat_messages.organization_id
    )
  );

create policy "chat_messages_insert" on public.chat_messages
  for insert to authenticated
  with check (
    exists (
      select 1 from public.current_chat_user() u
      join public.chat_conversation_members m
        on m.conversation_id = chat_messages.conversation_id
       and lower(m.employee_email) = lower(u.email)
       and m.removed_at is null
      where u.organization_id = chat_messages.organization_id
        and lower(u.email) = lower(chat_messages.sender_email)
    )
  );

create policy "chat_messages_update" on public.chat_messages
  for update to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_messages.organization_id
        and lower(u.email) = lower(chat_messages.sender_email)
    )
  )
  with check (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_messages.organization_id
        and lower(u.email) = lower(chat_messages.sender_email)
    )
  );

create policy "chat_attachments_select" on public.chat_message_attachments
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      join public.chat_conversation_members m
        on m.conversation_id = chat_message_attachments.conversation_id
       and lower(m.employee_email) = lower(u.email)
       and m.removed_at is null
      where u.organization_id = chat_message_attachments.organization_id
    )
  );

create policy "chat_presence_select" on public.chat_user_presence
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_user_presence.organization_id
    )
  );

create policy "chat_org_settings_select" on public.chat_org_settings
  for select to authenticated
  using (
    exists (
      select 1 from public.current_chat_user() u
      where u.organization_id = chat_org_settings.organization_id
    )
  );

-- Storage bucket for chat attachments (separate from monitoring screenshots)
insert into storage.buckets (id, name, public)
values ('chat-attachments', 'chat-attachments', false)
on conflict (id) do nothing;
