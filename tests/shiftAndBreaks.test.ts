import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import { getLocalDate } from '../supabase/functions/admin-api/attendance';
import { createMockFullSupabase, type Row } from './helpers/mockSupabaseDb';

const PASSWORD = 'LongEnoughPass123!';
const TIMEZONE = 'Asia/Kolkata';

async function setup() {
  const mock = createMockFullSupabase();
  let failTable: string | null = null;
  // Lets a test make inserts into one table fail, the way a dropped database connection would
  const db = new Proxy(mock.db, {
    get(target, prop) {
      if (prop !== 'from') return Reflect.get(target, prop);
      return (table: string) => {
        const query = (target as { from(name: string): Record<string, unknown> }).from(table);
        if (table !== failTable) return query;
        return { ...query, insert: () => Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } }) };
      };
    },
  });
  const handler = createAdminApiHandler({ db, env: () => undefined, pbkdf2Iterations: 1000 });

  async function callApi(action: string, body: Record<string, unknown> = {}, token?: string) {
    const res = await handler(new Request('https://api.timetrack.local/functions/v1/admin-api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...body, action }),
    }));
    return { status: res.status, body: await res.json() };
  }

  async function createOrg(name: string) {
    const slug = name.toLowerCase();
    const created = await callApi('signup_organization', {
      name, slug, adminName: `${name} Admin`, adminEmail: `admin@${slug}.test`, adminPassword: PASSWORD, timezone: TIMEZONE,
    });
    expect(created.status).toBe(200);
    const login = await callApi('login', { email: `admin@${slug}.test`, password: PASSWORD });
    expect(login.status).toBe(200);
    return { token: login.body.token as string, orgId: login.body.user.organization_id as string };
  }

  const org = await createOrg('Alpha');

  async function addUser(email: string, extra: Record<string, unknown> = {}) {
    return callApi('save_user', {
      name: email.split('@')[0], email, role: 'employee', status: 'active', password: PASSWORD, ...extra,
    }, org.token);
  }

  async function addShift(token = org.token, name = 'Early Shift') {
    const res = await callApi('save_shift', { name, start_time: '07:00', end_time: '16:00' }, token);
    expect(res.status).toBe(200);
    return res.body.shift.id as string;
  }

  async function signInDesktop(email: string) {
    const res = await callApi('desktop_login', { email, password: PASSWORD, deviceId: 'DEV-1', deviceName: 'Laptop' });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  return {
    ...org, mock, callApi, createOrg, addUser, addShift, signInDesktop,
    failInsertsInto: (table: string | null) => { failTable = table; },
  };
}

const rowsFor = (rows: Row[] | undefined, userId: string) => (rows ?? []).filter(row => row.user_id === userId);

describe('Adding an employee with their shift timing', () => {
  it('assigns the chosen shift from today with no end date and shows it in the user list', async () => {
    const ctx = await setup();
    const shiftId = await ctx.addShift();
    const res = await ctx.addUser('priya@alpha.test', { shiftId });
    expect(res.status).toBe(200);

    expect(rowsFor(ctx.mock.tables.employee_shift_assignments, res.body.userId)).toEqual([
      expect.objectContaining({
        organization_id: ctx.orgId, shift_id: shiftId,
        effective_from: getLocalDate(new Date(), TIMEZONE), effective_to: null,
      }),
    ]);
    const users = (await ctx.callApi('users', {}, ctx.token)).body.users as Row[];
    expect(users.find(user => user.user_id === res.body.userId)?.shift_name).toBe('Early Shift');

    // The desktop app follows the same hours from the first sign-in
    const desktop = await ctx.callApi('desktop_settings', {}, await ctx.signInDesktop('priya@alpha.test'));
    expect(desktop.body.settings).toMatchObject({ working_hours_start: '07:00', working_hours_end: '16:00' });
  });

  it('refuses unknown, removed and other organizations\' shifts without creating the user', async () => {
    const ctx = await setup();
    const removed = await ctx.addShift(ctx.token, 'Old Shift');
    expect((await ctx.callApi('delete_shift', { id: removed }, ctx.token)).status).toBe(200);
    const other = await ctx.createOrg('Beta');
    const foreign = await ctx.addShift(other.token, 'Beta Shift');

    for (const shiftId of ['00000000-0000-4000-8000-000000000000', removed, foreign]) {
      expect((await ctx.addUser('sam@alpha.test', { shiftId })).status).toBe(404);
    }
    expect((await ctx.addUser('sam@alpha.test', { shiftId: 'not-a-shift' })).status).toBe(400);
    expect(ctx.mock.tables.approved_users.some(user => user.email === 'sam@alpha.test')).toBe(false);
  });

  it('takes a shift only for a new employee, and still works without one', async () => {
    const ctx = await setup();
    const shiftId = await ctx.addShift();
    expect((await ctx.addUser('lead@alpha.test', { role: 'manager', shiftId })).status).toBe(400);

    const plain = await ctx.addUser('omar@alpha.test');
    expect(plain.status).toBe(200);
    expect((await ctx.addUser('omar@alpha.test', { userId: plain.body.userId, password: '', shiftId })).status).toBe(400);
    expect(rowsFor(ctx.mock.tables.employee_shift_assignments, plain.body.userId)).toEqual([]);
  });

  it('leaves no half-made user behind when the shift cannot be saved', async () => {
    const ctx = await setup();
    const shiftId = await ctx.addShift();
    ctx.failInsertsInto('employee_shift_assignments');
    expect((await ctx.addUser('nina@alpha.test', { shiftId })).status).toBeGreaterThanOrEqual(500);
    expect(ctx.mock.tables.approved_users.some(user => user.email === 'nina@alpha.test')).toBe(false);

    ctx.failInsertsInto(null);
    const retry = await ctx.addUser('nina@alpha.test', { shiftId });
    expect(retry.status).toBe(200);
    expect(rowsFor(ctx.mock.tables.employee_shift_assignments, retry.body.userId)).toHaveLength(1);
  });
});

describe('Recording the break an employee chose', () => {
  const today = getLocalDate(new Date(), TIMEZONE);
  const at = (time: string) => `${today}T${time}:00.000Z`;
  const minutesBetween = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 60000;
  const work = (id: string, start: string, end: string | null) => ({
    id, type: 'monitoring', start_at: at(start), end_at: end && at(end),
    duration_seconds: end ? minutesBetween(at(start), at(end)) * 60 : 0, reason: 'user_started',
  });
  const pause = (id: string, start: string, end: string | null, extra: Record<string, unknown>) => ({
    ...work(id, start, end), type: 'paused_manual', reason: 'user_paused', ...extra,
  });
  const checkout = (time: string) => ({
    id: 'checkout', type: 'idle', start_at: at(time), end_at: at(time), duration_seconds: 0, reason: 'user_checked_out',
  });

  async function setupEmployee() {
    const ctx = await setup();
    const userId = (await ctx.addUser('priya@alpha.test')).body.userId as string;
    const desktop = await ctx.signInDesktop('priya@alpha.test');
    const breakTypes = async () => (await ctx.callApi('desktop_settings', {}, desktop)).body.settings.break_types as Array<{
      id: string; name: string; is_paid: boolean; max_duration_minutes: number;
    }>;
    return {
      ...ctx, userId, breakTypes,
      addBreakType: async (name: string, extra: Record<string, unknown>) =>
        (await ctx.callApi('save_break_type', { name, ...extra }, ctx.token)).body.breakType as { id: string; name: string },
      sync: (segments: unknown[], extra: Record<string, unknown> = {}) => ctx.callApi('desktop_sync', {
        deviceId: 'DEV-1', deviceName: 'Laptop', os: 'Windows 11', localDate: today, timezone: TIMEZONE, status: 'monitoring',
        monitoredSeconds: 8 * 3600, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0, segments, ...extra,
      }, desktop),
      breaks: () => rowsFor(ctx.mock.tables.break_sessions, userId).sort((a, b) => String(a.start_at).localeCompare(String(b.start_at))),
      record: () => rowsFor(ctx.mock.tables.attendance_records, userId)[0],
    };
  }

  it('gives the desktop app the active break types, with Meeting as paid time', async () => {
    const ctx = await setupEmployee();
    await ctx.addBreakType('Prayer Break', { is_paid: true, max_duration_minutes: 20 });
    const tea = (await ctx.breakTypes()).find(type => type.name === 'Tea Break');
    await ctx.callApi('save_break_type', { id: tea?.id, name: 'Tea Break', is_active: false }, ctx.token);

    const types = await ctx.breakTypes();
    expect(types.map(type => type.name)).toEqual(['Lunch Break', 'Meeting', 'Other Break', 'Personal Break', 'Prayer Break']);
    expect(types.find(type => type.name === 'Meeting')).toEqual({
      id: expect.any(String), name: 'Meeting', is_paid: true, max_duration_minutes: 60,
    });
  });

  it('records the exact type that was chosen, whatever the note says', async () => {
    const ctx = await setupEmployee();
    const prayer = await ctx.addBreakType('Prayer Break', { is_paid: true, max_duration_minutes: 20 });
    expect((await ctx.sync([
      work('w1', '04:00', '05:00'),
      pause('b1', '05:00', '05:30', { break_type_id: prayer.id, pause_reason: 'Prayer Break: back before lunch' }),
      work('w2', '05:30', null),
    ])).status).toBe(200);
    expect(ctx.breaks()).toEqual([expect.objectContaining({
      break_type_id: prayer.id, break_type_name: 'Prayer Break', is_paid: true,
      allowed_minutes: 20, duration_minutes: 30, excess_minutes: 10,
    })]);
  });

  it('does not take meetings off worked hours, from new and already installed desktop apps', async () => {
    for (const viaId of [true, false]) {
      const ctx = await setupEmployee();
      const meeting = (await ctx.breakTypes()).find(type => type.name === 'Meeting');
      await ctx.sync([
        work('w1', '04:00', '08:00'),
        pause('b1', '08:00', '09:00', { pause_reason: 'Meeting', ...(viaId ? { break_type_id: meeting?.id } : {}) }),
        work('w2', '09:00', '13:00'),
        checkout('13:00'),
      ], { status: 'idle' });
      expect(ctx.breaks()).toEqual([expect.objectContaining({ break_type_name: 'Meeting', is_paid: true })]);
      expect(ctx.record()).toMatchObject({ gross_minutes: 540, net_minutes: 540, paid_break_minutes: 60, unpaid_break_minutes: 0 });
    }
  });

  it('matches typed reasons from installed desktop apps to a break type of the same name', async () => {
    const ctx = await setupEmployee();
    await ctx.addBreakType('Prayer Break', { is_paid: true, max_duration_minutes: 20 });
    await ctx.sync([
      work('w1', '04:00', '05:00'),
      pause('b1', '05:00', '05:10', { pause_reason: 'prayer break' }),
      pause('b2', '06:00', '06:10', { pause_reason: 'Tea / Coffee' }),
      pause('b3', '07:00', '07:10', { pause_reason: 'Bank visit' }),
    ]);
    expect(ctx.breaks().map(row => row.break_type_name)).toEqual(['Prayer Break', 'Tea Break', 'Other Break']);
  });

  it('keeps the recorded type when a later sync leaves that break out', async () => {
    const ctx = await setupEmployee();
    const lunch = (await ctx.breakTypes()).find(type => type.name === 'Lunch Break');
    await ctx.sync([work('w1', '04:00', '08:00'), pause('b1', '08:00', '08:40', { break_type_id: lunch?.id, pause_reason: 'Lunch Break: with client' })]);
    const recorded = ctx.breaks()[0];

    // The second half of a long day, or a second computer
    await ctx.sync([work('w2', '08:40', null)]);
    expect(ctx.breaks()).toEqual([expect.objectContaining({
      id: recorded?.id, break_type_id: lunch?.id, break_type_name: 'Lunch Break', allowed_minutes: 45,
      duration_minutes: 40, notes: recorded?.notes,
    })]);
  });

  it('still records a break type that was removed after the break started', async () => {
    const ctx = await setupEmployee();
    const prayer = await ctx.addBreakType('Prayer Break', { is_paid: true, max_duration_minutes: 20 });
    await ctx.callApi('save_break_type', { id: prayer.id, name: 'Prayer Break', is_paid: true, max_duration_minutes: 20, is_active: false }, ctx.token);
    await ctx.sync([work('w1', '04:00', '05:00'), pause('b1', '05:00', '05:10', { break_type_id: prayer.id, pause_reason: 'Prayer Break' })]);
    expect(ctx.breaks()[0]).toMatchObject({ break_type_name: 'Prayer Break', is_paid: true });
  });

  it('keeps the type of a break that runs past midnight', async () => {
    const ctx = await setupEmployee();
    const meeting = (await ctx.breakTypes()).find(type => type.name === 'Meeting');
    expect((await ctx.sync([pause('b1', '04:00', '04:30', { reason: 'day_rollover', break_type_id: meeting?.id })])).status).toBe(200);
    expect(ctx.breaks()[0]).toMatchObject({ break_type_name: 'Meeting', is_paid: true, notes: '[desktop] Meeting' });
  });

  it('refuses a break type on anything but a break', async () => {
    const ctx = await setupEmployee();
    const lunch = (await ctx.breakTypes()).find(type => type.name === 'Lunch Break');
    expect((await ctx.sync([{ ...work('w1', '04:00', '05:00'), break_type_id: lunch?.id }])).status).toBe(400);
    expect((await ctx.sync([pause('b1', '05:00', '05:10', { break_type_id: 'lunch' })])).status).toBe(400);
  });

  it('adds Meeting to existing organizations without touching one they already have', () => {
    const sql = fs.readFileSync(
      path.resolve(import.meta.dirname, '../supabase/migrations/202612240008_meeting_break_type.sql'), 'utf8',
    ).replace(/\s+/g, ' ').toLowerCase();
    expect(sql).toContain("select o.id, 'meeting', 'meeting', true, 60 from public.organizations o");
    expect(sql).toContain("lower(trim(bt.name)) = 'meeting'");
    expect(sql).toContain('on conflict (organization_id, code) do nothing');
  });
});
