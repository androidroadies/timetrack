import { pbkdf2Sync, randomBytes } from 'node:crypto';

const ref = process.env.SUPABASE_PROJECT_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const email = process.env.TIMETRACK_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.TIMETRACK_ADMIN_PASSWORD;
if (!ref || !/^[a-z0-9]+$/.test(ref) || !token) throw new Error('Supabase project and access token are required.');
if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid admin email is required.');
if (!password || password.length < 12 || password.length > 128) throw new Error('Set TIMETRACK_ADMIN_PASSWORD to 12–128 characters.');

const salt = randomBytes(16).toString('hex');
const hash = pbkdf2Sync(password, salt, 600000, 32, 'sha256').toString('hex');
const id = randomBytes(16).toString('hex');
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const query = `with account as (
insert into public.approved_users (user_id, name, email, role, status, password_hash, password_salt)
values (${quote(id)}, 'Workspace Admin', ${quote(email)}, 'admin', 'active', ${quote(hash)}, ${quote(salt)})
on conflict (lower(email)) do update set
  role = 'admin', status = 'active', password_hash = excluded.password_hash,
  password_salt = excluded.password_salt, updated_at = now()
returning user_id
)
update public.user_sessions set revoked_at = now()
where user_id = (select user_id from account) and revoked_at is null;`;
const response = await fetch('https://api.supabase.com/v1/projects/' + ref + '/database/query', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query }),
});
if (!response.ok) throw new Error('Admin setup failed with Supabase Management API HTTP ' + response.status + '. Check token database write permissions.');
console.log('Admin account created or updated. Existing sessions for this account were revoked.');
