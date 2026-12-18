create or replace function public.super_dashboard_snapshot()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with user_stats as (
    select organization_id,
      count(*) filter (where role = 'employee') as total_employees,
      count(*) filter (where role = 'employee' and status = 'active') as active_employees,
      jsonb_agg(jsonb_build_object('user_id', user_id, 'name', name, 'email', email) order by user_id)
        filter (where role = 'admin' and status = 'active') as admins
    from public.approved_users
    where role in ('employee', 'admin')
    group by organization_id
  ),
  tracking_stats as (
    select organization_id, count(distinct user_id) as active_tracking_users
    from public.device_status
    where status = 'monitoring' and last_seen > now() - interval '3 minutes'
    group by organization_id
  ),
  storage_stats as (
    select organization_id, count(*) as screenshots_count, sum(size_bytes) as storage_bytes
    from public.screenshots
    where status = 'uploaded'
    group by organization_id
  ),
  organizations as (
    select org.*,
      coalesce(users.admins, '[]'::jsonb) as admins,
      coalesce(users.total_employees, 0) as total_employees,
      coalesce(users.active_employees, 0) as active_employees,
      coalesce(tracking.active_tracking_users, 0) as active_tracking_users,
      coalesce(storage.storage_bytes, 0) as storage_bytes,
      coalesce(storage.screenshots_count, 0) as screenshots_count
    from public.organizations org
    left join user_stats users on users.organization_id = org.id
    left join tracking_stats tracking on tracking.organization_id = org.id
    left join storage_stats storage on storage.organization_id = org.id
  )
  select jsonb_build_object(
    'organizations', coalesce(jsonb_agg(to_jsonb(org) order by org.created_at, org.id), '[]'::jsonb),
    'summary', jsonb_build_object(
      'total_organizations', count(*),
      'active_organizations', count(*) filter (where org.status = 'active'),
      'inactive_organizations', count(*) filter (where org.status = 'inactive'),
      'total_employees', (select coalesce(sum(total_employees), 0) from user_stats),
      'active_tracking_users', coalesce(sum(org.active_tracking_users), 0),
      'total_storage_bytes', coalesce(sum(org.storage_bytes), 0)
    )
  )
  from organizations org;
$$;

revoke all on function public.super_dashboard_snapshot() from public, anon, authenticated;
grant execute on function public.super_dashboard_snapshot() to service_role;
