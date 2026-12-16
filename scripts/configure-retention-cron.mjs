const ref = process.env.SUPABASE_PROJECT_REF
const token = process.env.SUPABASE_ACCESS_TOKEN
if (!ref || !/^[a-z0-9]+$/.test(ref) || !token) throw new Error('Supabase project and access token are required.')

const url = `https://${ref}.supabase.co`
const query = `do $setup$
declare existing_id uuid;
begin
  select id into existing_id from vault.secrets where name = 'timetrack_project_url' limit 1;
  if existing_id is null then
    perform vault.create_secret('${url}', 'timetrack_project_url');
  else
    perform vault.update_secret(existing_id, '${url}');
  end if;
end;
$setup$;`
const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query }),
})
if (!response.ok) throw new Error(`Retention configuration failed with Supabase Management API HTTP ${response.status}.`)
console.log('Retention cleanup project URL configured.')
