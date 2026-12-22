create index if not exists application_logs_date_user_idx
  on public.application_logs (local_date, user_id);

create or replace function public.admin_daily_usage(p_organization_id text, p_date date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with usage as materialized (
    select l.app_name as app, l.duration_seconds as seconds,
      lower(substring(l.url from '^https?://([^/?#@]+)(?:[/?#]|$)')) as site
    from public.application_logs l
    join public.approved_users u on u.user_id = l.user_id
    where u.organization_id = p_organization_id and u.role = 'employee'
      and l.local_date = p_date and l.duration_seconds > 0
  ),
  apps as (
    select app as label, sum(seconds) as seconds
    from usage group by app order by seconds desc, app limit 5
  ),
  sites as (
    select site as label, sum(seconds) as seconds
    from usage where site is not null group by site order by seconds desc, site limit 5
  )
  select jsonb_build_object(
    'totalSeconds', coalesce(sum(seconds), 0),
    'websiteSeconds', coalesce(sum(seconds) filter (where site is not null), 0),
    'apps', coalesce((select jsonb_agg(apps order by seconds desc, label) from apps), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(sites order by seconds desc, label) from sites), '[]'::jsonb)
  )
  from usage;
$$;

revoke all on function public.admin_daily_usage(text, date) from public, anon, authenticated;
grant execute on function public.admin_daily_usage(text, date) to service_role;

