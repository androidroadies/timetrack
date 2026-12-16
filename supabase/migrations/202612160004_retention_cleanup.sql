-- Retain screenshots and employee history for seven days by default.
alter table public.workspace_settings alter column retention_days set default 7;
update public.workspace_settings set retention_days = 7, updated_at = now() where id = 1;

insert into public.internal_cron_config (key, secret_value)
values ('retention_cleanup', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

-- Storage objects are removed by the Storage API in the Edge Function.
-- Delete database history in a single transaction after the image cleanup.
create or replace function public.cleanup_employee_history(p_cutoff timestamptz)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  total integer := 0;
  affected integer;
  cutoff_date date;
begin
  select (p_cutoff at time zone timezone)::date into cutoff_date
    from public.workspace_settings where id = 1;
  delete from public.employee_audit_logs where timestamp < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;
  delete from public.time_segments where coalesce(end_at, start_at) < p_cutoff;
  get diagnostics affected = row_count;
  total := total + affected;
  -- Keep whole daily aggregates until their local day has expired.
  delete from public.daily_activities where local_date < cutoff_date;
  get diagnostics affected = row_count;
  total := total + affected;
  delete from public.attendance_sessions
    where status = 'checked_out' and checked_out_at < p_cutoff;
  get diagnostics affected = row_count;
  return total + affected;
end;
$$;
revoke all on function public.cleanup_employee_history(timestamptz) from public, anon, authenticated;
grant execute on function public.cleanup_employee_history(timestamptz) to service_role;

-- Configure the Vault secret timetrack_project_url before enabling the job.
create or replace function public.request_retention_cleanup()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  project_url text;
  cron_secret text;
begin
  select decrypted_secret into project_url from vault.decrypted_secrets
    where name = 'timetrack_project_url' limit 1;
  select secret_value into cron_secret from public.internal_cron_config
    where key = 'retention_cleanup';
  if project_url is null or cron_secret is null then
    raise warning 'Retention cleanup needs the timetrack_project_url Vault secret';
    return;
  end if;
  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/retention-cleanup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Secret', cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end;
$$;
revoke all on function public.request_retention_cleanup() from public, anon, authenticated;
grant execute on function public.request_retention_cleanup() to service_role;

-- Reuse the named job on subsequent deployments.
select cron.schedule('timetrack-retention-cleanup', '17 * * * *',
  'select public.request_retention_cleanup()');
