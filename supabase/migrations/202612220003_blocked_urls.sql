alter table public.workspace_settings
  add column blocked_urls text[] not null default '{}',
  add constraint workspace_settings_blocked_urls_limit check (cardinality(blocked_urls) <= 40);
