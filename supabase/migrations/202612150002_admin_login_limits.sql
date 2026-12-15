-- Shared throttling for the app-managed login endpoint.
create table if not exists public.admin_login_limits (
  key_hash text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0
);
alter table public.admin_login_limits enable row level security;
revoke all on public.admin_login_limits from public, anon, authenticated;
grant all on public.admin_login_limits to service_role;

create or replace function public.consume_admin_login_attempt(p_key text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  insert into public.admin_login_limits(key_hash, window_started_at, attempts)
  values (p_key, now(), 1)
  on conflict (key_hash) do update set
    attempts = case when admin_login_limits.window_started_at < now() - interval '15 minutes'
      then 1 else admin_login_limits.attempts + 1 end,
    window_started_at = case when admin_login_limits.window_started_at < now() - interval '15 minutes'
      then now() else admin_login_limits.window_started_at end
  returning attempts into n;
  return n <= 10;
end;
$$;
revoke all on function public.consume_admin_login_attempt(text) from public, anon, authenticated;
grant execute on function public.consume_admin_login_attempt(text) to service_role;
