-- Meetings were recorded as "Other Break" and reduced worked hours. Give them a paid type of their own.
-- Organizations that already have a type named Meeting, active or removed, keep it as it is.
insert into public.break_types (organization_id, name, code, is_paid, max_duration_minutes)
select o.id, 'Meeting', 'meeting', true, 60
from public.organizations o
where not exists (
  select 1 from public.break_types bt
  where bt.organization_id = o.id and lower(trim(bt.name)) = 'meeting'
)
on conflict (organization_id, code) do nothing;
