-- Default mouse/keyboard inactivity timeout to 1 minute (60 seconds).

alter table public.workspace_settings
  alter column idle_timeout_seconds set default 60;

update public.workspace_settings
  set idle_timeout_seconds = 60,
      updated_at = now()
where id = 1 and idle_timeout_seconds = 300;
