-- Work Schedule, Attendance Management, Break Tracking, Leave Management

alter table public.approved_users
  add column if not exists department text;

create table if not exists public.organization_attendance_settings (
  organization_id text primary key references public.organizations(id) on delete cascade,
  timezone text not null default 'Asia/Kolkata',
  weekly_offs text[] not null default array['sun'],
  late_grace_minutes integer not null default 15,
  early_departure_grace_minutes integer not null default 15,
  overtime_enabled boolean not null default true,
  overtime_min_minutes integer not null default 30,
  half_day_threshold_minutes integer not null default 240,
  auto_mark_missing_checkout_hours integer not null default 16,
  updated_at timestamptz not null default now()
);

create table if not exists public.work_shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  start_time time not null,
  end_time time not null,
  scheduled_duration_minutes integer not null,
  break_duration_minutes integer not null default 60,
  paid_break_minutes integer not null default 0,
  unpaid_break_minutes integer not null default 60,
  late_grace_minutes integer not null default 15,
  early_departure_grace_minutes integer not null default 15,
  working_days text[] not null default array['mon','tue','wed','thu','fri','sat'],
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_work_shifts_org on public.work_shifts(organization_id, is_active);

create table if not exists public.employee_shift_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  shift_id uuid not null references public.work_shifts(id) on delete restrict,
  effective_from date not null,
  effective_to date,
  assigned_by text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_shift_assignment_dates check (effective_to is null or effective_to >= effective_from)
);

create index if not exists idx_shift_assignments_org_user on public.employee_shift_assignments(organization_id, user_id, effective_from);

create table if not exists public.organization_holidays (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  holiday_date date not null,
  name text not null,
  holiday_type text not null default 'public',
  is_optional boolean not null default false,
  created_at timestamptz not null default now(),
  unique (organization_id, holiday_date)
);

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  attendance_date date not null,
  shift_id uuid references public.work_shifts(id) on delete set null,
  shift_name_snapshot text,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  scheduled_duration_minutes integer not null default 540,
  scheduled_unpaid_break_minutes integer not null default 60,
  check_in_at timestamptz,
  check_out_at timestamptz,
  status text not null default 'present',
  is_late boolean not null default false,
  late_minutes integer not null default 0,
  is_early_departure boolean not null default false,
  early_departure_minutes integer not null default 0,
  gross_minutes integer not null default 0,
  total_break_minutes integer not null default 0,
  paid_break_minutes integer not null default 0,
  unpaid_break_minutes integer not null default 0,
  net_minutes integer not null default 0,
  overtime_minutes integer not null default 0,
  shortfall_minutes integer not null default 0,
  is_manual_override boolean not null default false,
  override_reason text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, attendance_date)
);

create index if not exists idx_attendance_org_date on public.attendance_records(organization_id, attendance_date);
create index if not exists idx_attendance_user_date on public.attendance_records(user_id, attendance_date);

create table if not exists public.attendance_audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  attendance_record_id uuid not null references public.attendance_records(id) on delete cascade,
  user_id text not null,
  actor_user_id text not null,
  actor_email text not null,
  reason text not null,
  previous_data jsonb not null default '{}'::jsonb,
  new_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.break_types (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  code text not null,
  is_paid boolean not null default false,
  max_duration_minutes integer not null default 60,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.break_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  attendance_record_id uuid not null references public.attendance_records(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  break_type_id uuid references public.break_types(id) on delete set null,
  break_type_name text not null,
  is_paid boolean not null default false,
  allowed_minutes integer not null default 0,
  start_at timestamptz not null,
  end_at timestamptz,
  duration_minutes integer not null default 0,
  excess_minutes integer not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_break_sessions_attendance on public.break_sessions(attendance_record_id);
create index if not exists idx_break_sessions_org_user on public.break_sessions(organization_id, user_id, start_at);

create table if not exists public.leave_types (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  code text not null,
  is_paid boolean not null default true,
  default_annual_quota numeric(5,1) not null default 12.0,
  requires_approval boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.leave_balances (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete cascade,
  year integer not null,
  allocated_days numeric(5,1) not null default 0,
  used_days numeric(5,1) not null default 0,
  pending_days numeric(5,1) not null default 0,
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, leave_type_id, year)
);

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations(id) on delete cascade,
  user_id text not null references public.approved_users(user_id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete restrict,
  leave_type_name text not null,
  from_date date not null,
  to_date date not null,
  is_half_day boolean not null default false,
  half_day_period text,
  total_days numeric(5,1) not null,
  reason text not null,
  status text not null default 'pending',
  reviewed_by text,
  reviewed_at timestamptz,
  remarks text,
  applied_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_leave_dates check (to_date >= from_date)
);

create index if not exists idx_leave_requests_org_status on public.leave_requests(organization_id, status, from_date);

-- Seed default shifts, break types, leave types, and settings for existing organizations
insert into public.organization_attendance_settings (organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;

insert into public.work_shifts (organization_id, name, start_time, end_time, scheduled_duration_minutes, break_duration_minutes, paid_break_minutes, unpaid_break_minutes, is_default)
select id, 'Day Shift', '10:30:00'::time, '19:30:00'::time, 540, 60, 0, 60, true
from public.organizations
where not exists (select 1 from public.work_shifts ws where ws.organization_id = organizations.id and ws.name = 'Day Shift');

insert into public.work_shifts (organization_id, name, start_time, end_time, scheduled_duration_minutes, break_duration_minutes, paid_break_minutes, unpaid_break_minutes, is_default)
select id, 'Afternoon Shift', '12:00:00'::time, '21:00:00'::time, 540, 60, 0, 60, false
from public.organizations
where not exists (select 1 from public.work_shifts ws where ws.organization_id = organizations.id and ws.name = 'Afternoon Shift');

insert into public.break_types (organization_id, name, code, is_paid, max_duration_minutes)
select o.id, bt.name, bt.code, bt.is_paid, bt.max_duration_minutes
from public.organizations o
cross join (values
  ('Lunch Break', 'lunch', false, 45),
  ('Tea Break', 'tea', true, 15),
  ('Personal Break', 'personal', false, 15),
  ('Other Break', 'other', false, 15)
) as bt(name, code, is_paid, max_duration_minutes)
on conflict (organization_id, code) do nothing;

insert into public.leave_types (organization_id, name, code, is_paid, default_annual_quota)
select o.id, lt.name, lt.code, lt.is_paid, lt.quota
from public.organizations o
cross join (values
  ('Casual Leave', 'casual', true, 12.0),
  ('Sick Leave', 'sick', true, 10.0),
  ('Paid Leave', 'paid', true, 15.0),
  ('Unpaid Leave', 'unpaid', false, 30.0),
  ('Emergency Leave', 'emergency', true, 5.0),
  ('Other Leave', 'other', false, 5.0)
) as lt(name, code, is_paid, quota)
on conflict (organization_id, code) do nothing;
