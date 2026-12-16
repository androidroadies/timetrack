-- The application no longer stores administrator access history.
-- Keep existing records until explicitly removed by the workspace owner.
revoke insert, update, delete, truncate on public.admin_access_logs
  from public, anon, authenticated, service_role;
