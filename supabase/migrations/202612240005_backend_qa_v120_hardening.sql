-- TimeTrack v1.2.0 Backend QA Security, Data Integrity, Cron & Performance Hardening
-- Idempotent migration safe for re-execution on existing multi-organization deployments.

-- ============================================================================
-- 1. ZERO-DIRECT-DATA-API HARDENING FOR CHAT CALL TABLES & FUNCTIONS (P0)
-- ============================================================================
-- 202612240004 revoked anon & authenticated but omitted PUBLIC. Lock down all
-- chat call tables and every internal/SECURITY DEFINER helper function cleanly.

do $$
declare
  tbl text;
begin
  for tbl in
    select unnest(array[
      'chat_calls',
      'chat_call_participants',
      'chat_call_signals'
    ])
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated;', tbl);
    execute format('grant select, insert, update, delete on table public.%I to service_role;', tbl);
  end loop;
end $$;

-- Ensure zero internal RPCs or SECURITY DEFINER helpers in public are executable by PUBLIC/anon/authenticated
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'consume_admin_login_attempt',
        'consume_rate_limit',
        'cleanup_organization_history',
        'cleanup_employee_history',
        'review_leave_atomic',
        'super_dashboard_snapshot',
        'admin_daily_usage',
        'current_chat_user',
        'prevent_audit_log_update'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated;', fn.sig);
    if fn.proname <> 'prevent_audit_log_update' then
      execute format('grant execute on function %s to service_role;', fn.sig);
    end if;
  end loop;
end $$;

-- ============================================================================
-- 2. CALL DATA INTEGRITY CONSTRAINTS (P1)
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_chat_calls_timestamps'
      and conrelid = 'public.chat_calls'::regclass
  ) then
    alter table public.chat_calls
      add constraint chk_chat_calls_timestamps
      check (ended_at is null or ended_at >= started_at);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_chat_call_participants_timestamps'
      and conrelid = 'public.chat_call_participants'::regclass
  ) then
    alter table public.chat_call_participants
      add constraint chk_chat_call_participants_timestamps
      check (left_at is null or joined_at is null or left_at >= joined_at);
  end if;
end $$;

-- ============================================================================
-- 3. FIX PG_CRON STALE CALL CLEANUP TO FINALIZE PARTICIPANTS & SIGNALS (P1)
-- ============================================================================
-- Previously timetrack-chat-call-signals-cleanup ended chat_calls without
-- updating chat_call_participants, leaving stale ringing/joined rows forever.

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

        with missed_calls as (
          update public.chat_calls
          set status = 'missed',
              ended_at = now(),
              end_reason = 'timeout',
              updated_at = now()
          where status = 'ringing'
            and started_at < now() - interval '90 seconds'
          returning id
        ),
        missed_parts as (
          update public.chat_call_participants p
          set status = 'missed',
              video_enabled = false,
              screen_sharing = false,
              left_at = now()
          from missed_calls mc
          where p.call_id = mc.id
            and p.status in ('ringing', 'joined')
        )
        delete from public.chat_call_signals s
        using missed_calls mc
        where s.call_id = mc.id;

        with abandoned_calls as (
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
            )
          returning id
        ),
        abandoned_parts as (
          update public.chat_call_participants p
          set status = 'left',
              video_enabled = false,
              screen_sharing = false,
              left_at = now()
          from abandoned_calls ac
          where p.call_id = ac.id
            and p.status in ('ringing', 'joined')
        )
        delete from public.chat_call_signals s
        using abandoned_calls ac
        where s.call_id = ac.id;

        -- Defensive sweep: finalize any participant still ringing/joined on an already-finished call
        update public.chat_call_participants p
        set status = case when c.status = 'missed' then 'missed' else 'left' end,
            video_enabled = false,
            screen_sharing = false,
            left_at = coalesce(p.left_at, c.ended_at, now())
        from public.chat_calls c
        where p.call_id = c.id
          and c.status in ('ended', 'missed', 'declined')
          and p.status in ('ringing', 'joined');
      $job$
    );
  end if;
end $$;

-- ============================================================================
-- 4. EXTEND PER-ORG RETENTION CLEANUP TO PURGE EXPIRED COMPLETED CALLS (P1)
-- ============================================================================

create or replace function public.cleanup_organization_history(
  p_organization_id text,
  p_cutoff timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  total integer := 0;
  affected integer;
  org_tz text;
  cutoff_date date;
  lock_key bigint;
begin
  if p_organization_id is null or length(trim(p_organization_id)) = 0 then
    raise exception 'p_organization_id is required';
  end if;

  lock_key := hashtext('timetrack_retention:' || p_organization_id)::bigint;
  if not pg_try_advisory_xact_lock(lock_key) then
    return 0;
  end if;

  select coalesce(timezone, 'Asia/Kolkata') into org_tz
    from public.workspace_settings
    where organization_id = p_organization_id
    limit 1;

  if org_tz is null then
    org_tz := 'Asia/Kolkata';
  end if;

  cutoff_date := (p_cutoff at time zone org_tz)::date;

  delete from public.employee_audit_logs
    where organization_id = p_organization_id and timestamp < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.time_segments
    where organization_id = p_organization_id and coalesce(end_at, start_at) < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.daily_activities
    where organization_id = p_organization_id and local_date < cutoff_date;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.attendance_sessions
    where organization_id = p_organization_id
      and status = 'checked_out'
      and checked_out_at < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.usb_events
    where organization_id = p_organization_id and timestamp < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  delete from public.application_logs
    where organization_id = p_organization_id and local_date < cutoff_date;
  get diagnostics affected = row_count;
  total := total + affected;

  -- Clean up completed chat calls older than the organization's retention cutoff
  delete from public.chat_calls
    where organization_id = p_organization_id
      and status in ('ended', 'missed', 'declined')
      and coalesce(ended_at, created_at) < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;

  -- Clean up expired or revoked sessions older than 30 days for this org
  delete from public.user_sessions
    where organization_id = p_organization_id
      and (
        (revoked_at is not null and revoked_at < now() - interval '30 days')
        or (expires_at is not null and expires_at < now() - interval '30 days')
      );
  get diagnostics affected = row_count;
  total := total + affected;

  return total;
end;
$$;

revoke all on function public.cleanup_organization_history(text, timestamptz) from public, anon, authenticated;
grant execute on function public.cleanup_organization_history(text, timestamptz) to service_role;

-- ============================================================================
-- 5. PERFORMANCE INDEXES FOR CALL SIGNALING, BATCH HYDRATION & RETENTION (P2)
-- ============================================================================

create index if not exists idx_chat_call_signals_org_sender_created
  on public.chat_call_signals (organization_id, from_email, created_at desc);

create index if not exists idx_chat_calls_org_completed_ended
  on public.chat_calls (organization_id, ended_at)
  where status in ('ended', 'missed', 'declined');

create index if not exists idx_chat_call_participants_org_call_created
  on public.chat_call_participants (organization_id, call_id, created_at asc);
