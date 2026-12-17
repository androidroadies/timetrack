-- Existing tokens retain their original deadlines, including expired tokens.
alter table public.user_sessions
  alter column expires_at drop not null,
  add constraint web_sessions_require_expiry check (client_type = 'desktop' or expires_at is not null);
