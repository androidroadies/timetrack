-- Full Application Audit: Non-Destructive Performance Indexes & Security Hardening
-- Adds missing composite, partial, expression, and FK-cascade indexes matched directly
-- against hot query paths in admin-api and retention-cleanup, plus hardens function
-- search_path and sequence privileges without altering or deleting any data.

-- ============================================================================
-- 1. SECURITY HARDENING (search_path & sequence privileges)
-- ============================================================================

-- Prevent implicit pg_temp precedence before public on SECURITY DEFINER login limiter
alter function public.consume_admin_login_attempt(text)
  set search_path = public, pg_temp;

-- Lock down workspace_settings_id_seq created in 202612180001_multi_organization.sql
alter sequence public.workspace_settings_id_seq owned by public.workspace_settings.id;
revoke all on sequence public.workspace_settings_id_seq from public, anon, authenticated;
grant usage, select, update on sequence public.workspace_settings_id_seq to service_role;

-- ============================================================================
-- 2. AUTHENTICATION & ORG USER LISTINGS
-- ============================================================================

-- Login queries WHERE email = $1 (cannot use expression index lower(email))
create index if not exists idx_approved_users_email
  on public.approved_users (email);

-- Org user listings ordered by name (dashboard, users, attendance, teams, chat)
create index if not exists idx_approved_users_org_role_name
  on public.approved_users (organization_id, role, name);

create index if not exists idx_approved_users_org_name
  on public.approved_users (organization_id, name);

-- ============================================================================
-- 3. SCREENSHOTS (GALLERY, HOURLY RETENTION & SUPER-DASHBOARD AGGREGATES)
-- ============================================================================

-- Gallery pagination (status = 'uploaded', ordered by captured_at desc)
create index if not exists idx_screenshots_org_user_date_uploaded_captured
  on public.screenshots (organization_id, user_id, local_date, captured_at desc)
  where status = 'uploaded';

-- Hourly retention-cleanup loop (is_flagged = false, ordered by captured_at asc)
create index if not exists idx_screenshots_org_unflagged_captured
  on public.screenshots (organization_id, captured_at asc)
  where is_flagged = false;

-- Super-dashboard storage stats (enables Index-Only Scan per organization)
create index if not exists idx_screenshots_org_uploaded_size
  on public.screenshots (organization_id) include (size_bytes)
  where status = 'uploaded';

-- ============================================================================
-- 4. TIME SEGMENTS, DAILY ACTIVITIES & APPLICATION LOGS
-- ============================================================================

-- Dashboard top-500 segments for date
create index if not exists idx_time_segments_org_date_start
  on public.time_segments (organization_id, local_date, start_at desc);

-- Gallery & attendance reconciliation per employee/date
create index if not exists idx_time_segments_org_user_date_start
  on public.time_segments (organization_id, user_id, local_date, start_at asc);

-- Hourly retention cleanup expression predicate coalesce(end_at, start_at) < cutoff
create index if not exists idx_time_segments_org_end_or_start
  on public.time_segments (organization_id, (coalesce(end_at, start_at)));

-- 90-day paginated report & employee gallery daily activities
create index if not exists idx_daily_activities_org_date_user_device
  on public.daily_activities (organization_id, local_date, user_id, device_id);

create index if not exists idx_daily_activities_org_user_date_device
  on public.daily_activities (organization_id, user_id, local_date, device_id);

-- Gallery top apps/websites sorted by duration_seconds desc
create index if not exists idx_application_logs_org_date_user_dur
  on public.application_logs (organization_id, local_date, user_id, duration_seconds desc);

-- ============================================================================
-- 5. INTERNAL CHAT & WEBRTC CALLS
-- ============================================================================

-- Critical missing FK/lookup index for list_messages attachment hydration
create index if not exists idx_chat_attachments_msg_org
  on public.chat_message_attachments (message_id, organization_id);

-- Upload rate-limit check (uploader_email + created_at)
create index if not exists idx_chat_attachments_org_uploader_created
  on public.chat_message_attachments (organization_id, uploader_email, created_at desc);

-- Active message listings & unread count scans
create index if not exists idx_chat_messages_org_conv_created
  on public.chat_messages (organization_id, conversation_id, created_at desc);

create index if not exists idx_chat_messages_org_conv_active_created
  on public.chat_messages (organization_id, conversation_id, created_at desc)
  where deleted_at is null;

create index if not exists idx_chat_messages_reply_to
  on public.chat_messages (reply_to_id)
  where reply_to_id is not null;

create index if not exists idx_chat_messages_forwarded_from
  on public.chat_messages (forwarded_from_id)
  where forwarded_from_id is not null;

create index if not exists idx_chat_conv_members_org_conv_active
  on public.chat_conversation_members (organization_id, conversation_id)
  where removed_at is null;

create index if not exists idx_chat_conversations_org_type_created
  on public.chat_conversations (organization_id, type, created_at desc);

create index if not exists idx_chat_employee_permissions_org
  on public.chat_employee_permissions (organization_id);

create index if not exists idx_chat_reported_org_created
  on public.chat_reported_messages (organization_id, created_at desc);

create index if not exists idx_chat_reported_message_id
  on public.chat_reported_messages (message_id);

create index if not exists idx_chat_reported_conversation_id
  on public.chat_reported_messages (conversation_id);

create index if not exists idx_chat_presence_typing_conv
  on public.chat_user_presence (typing_conversation_id)
  where typing_conversation_id is not null;

-- Call retention cleanup & signal teardown
create index if not exists idx_chat_calls_org_completed_end_or_created
  on public.chat_calls (organization_id, (coalesce(ended_at, created_at)))
  where status in ('ended', 'missed', 'declined');

create index if not exists idx_chat_call_signals_call_id
  on public.chat_call_signals (call_id);

create index if not exists idx_chat_call_signals_consumed_at
  on public.chat_call_signals (consumed_at)
  where consumed_at is not null;

-- ============================================================================
-- 6. ALERTS, COOLDOWN & NOTIFICATIONS
-- ============================================================================

-- Index-Only Scan for notification cooldown checks (queued + sent)
create index if not exists idx_alert_notification_logs_org_rule_user_active_created
  on public.alert_notification_logs (organization_id, rule_id, user_id, created_at desc)
  include (recipient_email, sent_at, status)
  where status in ('queued', 'sent');

create index if not exists idx_alert_logs_org_rule_triggered
  on public.alert_logs (organization_id, rule_id, triggered_at desc)
  where rule_id is not null;

create index if not exists idx_alert_rules_org_active_updated
  on public.alert_rules (organization_id, updated_at desc)
  where is_active = true;

-- ============================================================================
-- 7. ATTENDANCE, SHIFTS, BREAKS, LEAVES, TEAMS & RETENTION/FK CASCADES
-- ============================================================================

-- Org-wide effective shift lookup on dashboard, users, and attendance reports
create index if not exists idx_shift_assignments_org_effective
  on public.employee_shift_assignments (organization_id, effective_from desc, effective_to);

create index if not exists idx_shift_assignments_user_id
  on public.employee_shift_assignments (user_id);

create index if not exists idx_shift_assignments_shift_id
  on public.employee_shift_assignments (shift_id);

-- Fast lookup of open check-in sessions
create index if not exists idx_attendance_records_open_session
  on public.attendance_records (organization_id, user_id, attendance_date desc)
  where check_in_at is not null and check_out_at is null;

create index if not exists idx_attendance_records_shift_id
  on public.attendance_records (shift_id)
  where shift_id is not null;

create index if not exists idx_attendance_audit_logs_record_id
  on public.attendance_audit_logs (attendance_record_id);

create index if not exists idx_attendance_audit_logs_org_created
  on public.attendance_audit_logs (organization_id, created_at desc);

create index if not exists idx_break_sessions_org_att_open
  on public.break_sessions (organization_id, attendance_record_id)
  where end_at is null;

create index if not exists idx_break_sessions_user_id
  on public.break_sessions (user_id);

create index if not exists idx_leave_balances_org_year_user
  on public.leave_balances (organization_id, year, user_id);

create index if not exists idx_leave_balances_user_id
  on public.leave_balances (user_id);

create index if not exists idx_leave_balances_leave_type_id
  on public.leave_balances (leave_type_id);

create index if not exists idx_leave_requests_org_created
  on public.leave_requests (organization_id, created_at desc);

create index if not exists idx_leave_requests_org_user_created
  on public.leave_requests (organization_id, user_id, created_at desc);

create index if not exists idx_leave_requests_org_approved_dates
  on public.leave_requests (organization_id, from_date, to_date)
  where status = 'approved';

create index if not exists idx_leave_requests_user_id
  on public.leave_requests (user_id);

create index if not exists idx_leave_requests_leave_type_id
  on public.leave_requests (leave_type_id);

create index if not exists idx_teams_org_name
  on public.teams (organization_id, name);

create index if not exists idx_teams_manager_user_id
  on public.teams (manager_user_id)
  where manager_user_id is not null;

create index if not exists idx_usb_events_org_timestamp
  on public.usb_events (organization_id, timestamp desc);

create index if not exists idx_attendance_sessions_org_checked_out
  on public.attendance_sessions (organization_id, checked_out_at)
  where status = 'checked_out';

create index if not exists idx_live_screen_admin_session
  on public.live_screen_sessions (admin_session);

create index if not exists idx_live_screen_employee_session
  on public.live_screen_sessions (employee_session)
  where employee_session is not null;

create index if not exists idx_admin_audit_logs_actor_user_id
  on public.admin_audit_logs (actor_user_id);
