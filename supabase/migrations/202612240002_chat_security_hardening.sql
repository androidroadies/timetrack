-- Chat Security Hardening, Indexes & Default Org Settings
-- Aligns chat tables with TimeTrack's zero-direct-Data-API architecture:
-- all access is authenticated via app-managed `user_sessions` in the `admin-api` Edge Function.

revoke all on table
  public.chat_conversations,
  public.chat_conversation_members,
  public.chat_messages,
  public.chat_message_attachments,
  public.chat_message_reactions,
  public.chat_message_receipts,
  public.chat_user_presence,
  public.chat_org_settings,
  public.chat_employee_permissions,
  public.chat_reported_messages,
  public.chat_audit_events
from anon, authenticated;

-- Helpful lookup indexes for case-insensitive email queries and pagination
create index if not exists chat_conv_members_email_lower_idx
  on public.chat_conversation_members (organization_id, lower(employee_email))
  where removed_at is null;

create index if not exists chat_messages_conv_sender_created_idx
  on public.chat_messages (organization_id, sender_email, created_at desc);

create index if not exists chat_receipts_msg_email_idx
  on public.chat_message_receipts (message_id, lower(employee_email));

create index if not exists chat_reported_org_status_idx
  on public.chat_reported_messages (organization_id, status, created_at desc);

-- Seed default chat settings for all existing organizations idempotently
insert into public.chat_org_settings (organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;
