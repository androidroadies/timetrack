import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import {
  matchWebsitePattern,
  normalizeWebsiteRuleEntry,
  parseBulkWebsiteInput,
} from '../supabase/functions/admin-api/alerts';
import type { AlertEmailPayload, EmailTransportFn } from '../supabase/functions/_shared/emailService';
import { createMockFullSupabase } from './helpers/mockSupabaseDb';
import { CryptoService } from '../src/main/security/cryptoService';
import { SupabaseDesktopMonitor } from '../src/main/supabase/desktopMonitor';

const TEST_PBKDF2_ITERS = 1000;

async function hashPassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: TEST_PBKDF2_ITERS },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function seedMultiOrgEnv(opts: { emailTransport?: EmailTransportFn | null } = {}) {
  const mock = createMockFullSupabase();
  const sentEmails: AlertEmailPayload[] = [];
  const defaultTransport: EmailTransportFn = async (payload) => {
    sentEmails.push(payload);
    return { ok: true, messageId: `msg_${sentEmails.length}` };
  };

  const handler = createAdminApiHandler({
    db: mock.db,
    pbkdf2Iterations: TEST_PBKDF2_ITERS,
    emailTransport: opts.emailTransport !== undefined ? opts.emailTransport : defaultTransport,
    syncEmailDelivery: true,
    env: () => undefined,
  });

  const now = new Date().toISOString();
  mock.tables.organizations.push(
    { id: 'org_a', name: 'Glombis Corp', slug: 'glombis', status: 'active', storage_provider: 'supabase', storage_config: {}, created_at: now, updated_at: now },
    { id: 'org_b', name: 'Beta Systems', slug: 'beta', status: 'active', storage_provider: 'supabase', storage_config: {}, created_at: now, updated_at: now },
  );
  mock.tables.workspace_settings.push(
    {
      organization_id: 'org_a', timezone: 'Asia/Kolkata', screenshot_interval_seconds: 300,
      screenshot_quality: 75, screenshot_max_width: 1920, sync_interval_seconds: 60,
      retention_days: 90, idle_timeout_seconds: 60, working_hours_start: '09:00',
      working_hours_end: '18:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      enforce_working_hours: true, blocked_urls: [],
    },
    {
      organization_id: 'org_b', timezone: 'UTC', screenshot_interval_seconds: 300,
      screenshot_quality: 75, screenshot_max_width: 1920, sync_interval_seconds: 60,
      retention_days: 90, idle_timeout_seconds: 60, working_hours_start: '09:00',
      working_hours_end: '18:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      enforce_working_hours: false, blocked_urls: [],
    },
  );
  mock.tables.organization_attendance_settings.push(
    { organization_id: 'org_a', timezone: 'Asia/Kolkata', weekly_offs: ['sun'], late_grace_minutes: 15, early_departure_grace_minutes: 15, overtime_enabled: true, overtime_min_minutes: 30, half_day_threshold_minutes: 240, auto_mark_missing_checkout_hours: 16 },
    { organization_id: 'org_b', timezone: 'UTC', weekly_offs: ['sun'], late_grace_minutes: 15, early_departure_grace_minutes: 15, overtime_enabled: true, overtime_min_minutes: 30, half_day_threshold_minutes: 240, auto_mark_missing_checkout_hours: 16 },
  );
  const shiftAId = crypto.randomUUID();
  const shiftCustomId = crypto.randomUUID();
  mock.tables.work_shifts.push(
    {
      id: shiftAId, organization_id: 'org_a', name: 'Day Shift', start_time: '09:00:00', end_time: '18:00:00',
      scheduled_duration_minutes: 540, break_duration_minutes: 30, paid_break_minutes: 0, unpaid_break_minutes: 30,
      late_grace_minutes: 15, early_departure_grace_minutes: 15, working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      is_default: true, is_active: true,
    },
    {
      id: shiftCustomId, organization_id: 'org_a', name: 'Extended Shift', start_time: '10:00:00', end_time: '19:00:00',
      scheduled_duration_minutes: 540, break_duration_minutes: 45, paid_break_minutes: 0, unpaid_break_minutes: 45,
      late_grace_minutes: 15, early_departure_grace_minutes: 15, working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      is_default: false, is_active: true,
    },
  );
  mock.tables.break_types.push(
    { id: crypto.randomUUID(), organization_id: 'org_a', name: 'Lunch Break', code: 'lunch', is_paid: false, max_duration_minutes: 30, is_active: true },
    { id: crypto.randomUUID(), organization_id: 'org_a', name: 'Tea Break', code: 'tea', is_paid: true, max_duration_minutes: 15, is_active: true },
  );
  mock.tables.leave_types.push(
    { id: crypto.randomUUID(), organization_id: 'org_a', name: 'Casual Leave', code: 'casual', is_paid: true, default_annual_quota: 12, requires_approval: true, is_active: true },
  );

  async function addUser(u: {
    user_id: string; name: string; email: string; role: string; orgId: string | null;
    employee_code?: string; is_hr?: boolean;
  }) {
    const salt = '0123456789abcdef0123456789abcdef';
    mock.tables.approved_users.push({
      user_id: u.user_id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: 'active',
      organization_id: u.orgId,
      employee_code: u.employee_code ?? null,
      is_hr: Boolean(u.is_hr),
      password_salt: salt,
      password_hash: await hashPassword('Password123456!', salt),
      created_at: now,
      updated_at: now,
    });
  }

  await addUser({ user_id: 'super_1', name: 'Super Admin', email: 'super@platform.test', role: 'super_admin', orgId: null });
  await addUser({ user_id: 'admin_a', name: 'Org A Admin', email: 'admin@glombis.test', role: 'admin', orgId: 'org_a' });
  await addUser({ user_id: 'hr_a', name: 'Priya HR', email: 'hr@glombis.test', role: 'employee', orgId: 'org_a', employee_code: 'EMP-HR01', is_hr: true });
  await addUser({ user_id: 'mgr_a', name: 'Accounts Manager', email: 'manager.accounts@glombis.test', role: 'manager', orgId: 'org_a', employee_code: 'EMP-MGR1' });
  await addUser({ user_id: 'emp_a1', name: 'Alice Accounts', email: 'alice@glombis.test', role: 'employee', orgId: 'org_a', employee_code: 'EMP-001' });
  await addUser({ user_id: 'emp_a2', name: 'Bob Design', email: 'bob@glombis.test', role: 'employee', orgId: 'org_a', employee_code: 'EMP-002' });
  await addUser({ user_id: 'emp_a3', name: 'Carol Dev', email: 'carol@glombis.test', role: 'employee', orgId: 'org_a', employee_code: 'EMP-003' });
  await addUser({ user_id: 'emp_a4', name: 'Dan Unassigned', email: 'dan@glombis.test', role: 'employee', orgId: 'org_a', employee_code: 'EMP-004' });
  await addUser({ user_id: 'admin_b', name: 'Org B Admin', email: 'admin@beta.test', role: 'admin', orgId: 'org_b' });
  await addUser({ user_id: 'emp_b1', name: 'Beta Emp', email: 'emp@beta.test', role: 'employee', orgId: 'org_b', employee_code: 'BETA-01' });

  async function callApi(action: string, payload: Record<string, unknown> = {}, token?: string) {
    const req = new Request('https://local.test/functions/v1/admin-api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ ...payload, action }),
    });
    const res = await handler(req);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  async function login(email: string, desktop = false) {
    const res = await callApi(desktop ? 'desktop_login' : 'login', { email, password: 'Password123456!' });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  return {
    mock,
    sentEmails,
    shiftAId,
    shiftCustomId,
    callApi,
    adminAToken: await login('admin@glombis.test'),
    mgrAToken: await login('manager.accounts@glombis.test'),
    adminBToken: await login('admin@beta.test'),
    superToken: await login('super@platform.test'),
    empA1Token: await login('alice@glombis.test', true),
    empA2Token: await login('bob@glombis.test', true),
    empA3Token: await login('carol@glombis.test', true),
    empA4Token: await login('dan@glombis.test', true),
    hrAToken: await login('hr@glombis.test', true),
    empB1Token: await login('emp@beta.test', true),
  };
}

describe('Website URL Normalization & Pattern Matching', () => {
  it('supports exact_domain, domain_and_subdomains, specific_url_path, bulk parsing, and strips query parameters', () => {
    const bulk = parseBulkWebsiteInput('facebook.com, instagram.com\nhttps://www.linkedin.com/jobs?trk=secret#frag\nnetflix.com\ninvalid url');
    expect(bulk.valid.map((v) => `${v.url_pattern}|${v.match_type}`)).toEqual([
      'facebook.com|domain_and_subdomains',
      'instagram.com|domain_and_subdomains',
      'www.linkedin.com/jobs|specific_url_path',
      'netflix.com|domain_and_subdomains',
    ]);
    expect(bulk.invalid).toEqual(['invalid url']);

    // exact_domain
    expect(matchWebsitePattern({ host: 'facebook.com', path: '/' }, { url_pattern: 'facebook.com', match_type: 'exact_domain' })).toBe(true);
    expect(matchWebsitePattern({ host: 'www.facebook.com', path: '/home' }, { url_pattern: 'facebook.com', match_type: 'exact_domain' })).toBe(true);
    expect(matchWebsitePattern({ host: 'm.facebook.com', path: '/' }, { url_pattern: 'facebook.com', match_type: 'exact_domain' })).toBe(false);

    // domain_and_subdomains
    expect(matchWebsitePattern({ host: 'm.facebook.com', path: '/feed' }, { url_pattern: 'facebook.com', match_type: 'domain_and_subdomains' })).toBe(true);
    expect(matchWebsitePattern({ host: 'notfacebook.com', path: '/' }, { url_pattern: 'facebook.com', match_type: 'domain_and_subdomains' })).toBe(false);

    // specific_url_path
    const jobEntry = normalizeWebsiteRuleEntry('linkedin.com/jobs', 'specific_url_path')!;
    expect(matchWebsitePattern({ host: 'www.linkedin.com', path: '/jobs' }, jobEntry)).toBe(true);
    expect(matchWebsitePattern({ host: 'www.linkedin.com', path: '/jobs/view/12345' }, jobEntry)).toBe(true);
    expect(matchWebsitePattern({ host: 'www.linkedin.com', path: '/feed' }, jobEntry)).toBe(false);
    expect(matchWebsitePattern({ host: 'www.linkedin.com', path: '/jobs-other' }, jobEntry)).toBe(false);
  });
});

describe('Hierarchical Team Management, Member Assignment & Safe Deletion', () => {
  it('supports parent/child creation, circular hierarchy prevention, member transfers, bulk assignment, tracking inheritance, and safe deletion', async () => {
    const ctx = await seedMultiOrgEnv();

    // 1. Parent & child team creation
    const parentRes = await ctx.callApi('save_team', {
      name: 'GLOMBIS MAIN',
      code: 'MAIN',
      description: 'Main Operations',
      managerUserId: 'mgr_a',
      defaultShiftId: ctx.shiftCustomId,
    }, ctx.adminAToken);
    expect(parentRes.status).toBe(200);
    const parentId = parentRes.body.team.id as string;

    const childAccRes = await ctx.callApi('save_team', {
      name: 'ACCOUNTS',
      code: 'ACC',
      parentTeamId: parentId,
      managerUserId: 'mgr_a',
    }, ctx.adminAToken);
    expect(childAccRes.status).toBe(200);
    const accId = childAccRes.body.team.id as string;

    const grandChildRes = await ctx.callApi('save_team', {
      name: 'AP SUBTEAM',
      parentTeamId: accId,
    }, ctx.adminAToken);
    expect(grandChildRes.status).toBe(200);
    const grandChildId = grandChildRes.body.team.id as string;

    // 2. Circular hierarchy prevention (self-parent, direct cycle, indirect 3-node cycle)
    expect((await ctx.callApi('save_team', { teamId: parentId, name: 'GLOMBIS MAIN', parentTeamId: parentId }, ctx.adminAToken)).status).toBe(400);
    expect((await ctx.callApi('save_team', { teamId: parentId, name: 'GLOMBIS MAIN', parentTeamId: accId }, ctx.adminAToken)).status).toBe(400);
    expect((await ctx.callApi('save_team', { teamId: parentId, name: 'GLOMBIS MAIN', parentTeamId: grandChildId }, ctx.adminAToken)).status).toBe(400);

    // 3. Bulk member assignment & single primary team transfer
    expect((await ctx.callApi('add_team_members', { teamId: accId, userIds: ['emp_a1', 'emp_a2'] }, ctx.adminAToken)).status).toBe(200);
    expect((await ctx.callApi('assign_user_team', { userId: 'emp_a2', teamId: grandChildId }, ctx.adminAToken)).status).toBe(200);
    // Verify one primary team per employee
    const a2Memberships = ctx.mock.tables.team_members.filter((m) => m.user_id === 'emp_a2');
    expect(a2Memberships).toHaveLength(1);
    expect(a2Memberships[0].team_id).toBe(grandChildId);

    // Bulk employee update via Employees page API
    expect((await ctx.callApi('bulk_update_users_team', { userIds: ['emp_a2', 'emp_a3'], teamId: accId }, ctx.adminAToken)).status).toBe(200);

    // Unassigned count should include emp_a4, hr_a, mgr_a
    const listRes = await ctx.callApi('list_teams', {}, ctx.adminAToken);
    expect(listRes.status).toBe(200);
    expect(listRes.body.totalTeams).toBe(3);
    expect(listRes.body.unassignedCount).toBe(3);

    // Unassigned employees details view
    const unassignedDetails = await ctx.callApi('get_team_details', { teamId: 'unassigned' }, ctx.adminAToken);
    expect(unassignedDetails.status).toBe(200);
    expect(unassignedDetails.body.members.some((m: { user_id: string }) => m.user_id === 'emp_a4')).toBe(true);

    // 4. Tracking settings inheritance (parent custom -> child inherits -> desktop_settings reflects it)
    const saveTrackRes = await ctx.callApi('save_team_tracking_settings', {
      teamId: parentId,
      inheritFromParent: false,
      screenshotTracking: true,
      screenshotIntervalSeconds: 120,
      activityTracking: true,
      websiteTracking: true,
      inactivityTracking: true,
      breakTracking: true,
      alertMonitoring: true,
    }, ctx.adminAToken);
    expect(saveTrackRes.status).toBe(200);
    expect(saveTrackRes.body.effectiveTrackingSettings.screenshot_interval_seconds).toBe(120);

    // emp_a1 is in child team `accId`, which inherits from `parentId`
    const desktopSettingsRes = await ctx.callApi('desktop_settings', {}, ctx.empA1Token);
    expect(desktopSettingsRes.status).toBe(200);
    expect(desktopSettingsRes.body.settings.screenshot_interval_seconds).toBe(120);
    expect(desktopSettingsRes.body.team.name).toBe('ACCOUNTS');
    expect(desktopSettingsRes.body.teamTrackingSettings.inherited_from).toBe('parent_team');
    // Shift also inherited from parent team default shift (Extended Shift: 10:00 - 19:00)
    expect(desktopSettingsRes.body.settings.working_hours_start).toBe('10:00');

    // 5. Removing employee from team does NOT delete employee account
    expect((await ctx.callApi('remove_team_members', { teamId: accId, userIds: ['emp_a3'] }, ctx.adminAToken)).status).toBe(200);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === 'emp_a3')).toBe(true);

    // 6. Deleting a team reassigns members & child teams cleanly without deleting employee accounts
    const delRes = await ctx.callApi('delete_team', {
      teamId: accId,
      reassignEmployeesToTeamId: parentId,
      reassignChildrenToParentId: parentId,
    }, ctx.adminAToken);
    expect(delRes.status).toBe(200);
    expect(delRes.body.reassignedMembers).toBe(2);
    expect(delRes.body.reassignedChildren).toBe(1);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === 'emp_a1')).toBe(true);
    expect(ctx.mock.tables.team_members.find((m) => m.user_id === 'emp_a1')?.team_id).toBe(parentId);
    expect(ctx.mock.tables.teams.find((t) => t.id === grandChildId)?.parent_team_id).toBe(parentId);
  });
});

describe('Alert Rules Engine: Precedence, Conflicts, All 4 Types, Cooldown & Historical Snapshots', () => {
  it('evaluates Overtime Break (single alert per session, updates on resume, shift policy & grace period)', async () => {
    const ctx = await seedMultiOrgEnv();
    const accTeam = (await ctx.callApi('save_team', { name: 'Accounts', managerUserId: 'mgr_a' }, ctx.adminAToken)).body.team;
    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: accTeam.id }, ctx.adminAToken);

    // Accounts team: 30 minutes allowed break, 0 grace, notify Org Admin + Team Manager + HR + custom
    const ruleRes = await ctx.callApi('save_alert_rule', {
      name: 'Accounts Break Limit',
      ruleType: 'overtime_break',
      scopeType: 'selected_teams',
      teamIds: [accTeam.id],
      maxDurationValue: 30,
      durationUnit: 'minutes',
      gracePeriodMinutes: 0,
      useShiftBreakPolicy: false,
      recipients: [
        { recipient_type: 'org_admin' },
        { recipient_type: 'team_manager' },
        { recipient_type: 'hr_user' },
        { recipient_type: 'custom_email', email: 'ops@glombis.test' },
      ],
      emailNotification: true,
      inAppNotification: true,
      cooldownMinutes: 60,
      isActive: true,
    }, ctx.adminAToken);
    expect(ruleRes.status).toBe(200);

    // Conflict detection: adding a second active overtime_break rule on the same team with same priority (100) MUST fail with 409
    const conflictRes = await ctx.callApi('save_alert_rule', {
      name: 'Ambiguous Break Rule',
      ruleType: 'overtime_break',
      scopeType: 'selected_teams',
      teamIds: [accTeam.id],
      maxDurationValue: 20,
      durationUnit: 'minutes',
      priority: 100,
      isActive: true,
    }, ctx.adminAToken);
    expect(conflictRes.status).toBe(409);

    // With explicit distinct priority (e.g., 50), creation succeeds!
    const distinctPrio = await ctx.callApi('save_alert_rule', {
      name: 'Inactive Alt Break Rule',
      ruleType: 'overtime_break',
      scopeType: 'selected_teams',
      teamIds: [accTeam.id],
      maxDurationValue: 45,
      durationUnit: 'minutes',
      priority: 200,
      isActive: true,
    }, ctx.adminAToken);
    expect(distinctPrio.status).toBe(200);

    // Simulate desktop sync while employee is on a 35-minute ongoing break (exceeds 30m limit!)
    const segStart = new Date(Date.now() - 35 * 60_000).toISOString();
    const checkInStart = new Date(Date.now() - 120 * 60_000).toISOString();
    const today = new Date().toISOString().slice(0, 10);

    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: today, timezone: 'Asia/Kolkata', status: 'paused_manual',
      monitoredSeconds: 5100, manualPauseSeconds: 2100, systemPauseSeconds: 0, screenshotsCount: 5,
      segments: [
        { id: 'seg-work-1', type: 'monitoring', start_at: checkInStart, end_at: segStart, duration_seconds: 5100, reason: 'user_started' },
        { id: 'seg-brk-1', type: 'paused_manual', start_at: segStart, end_at: null, duration_seconds: 2100, reason: 'user_paused', pause_reason: 'Lunch Break' },
      ],
    }, ctx.empA1Token);

    let logs = (await ctx.callApi('alerts', { date: today }, ctx.adminAToken)).body;
    expect(logs.summary.overtime_break).toBe(1);
    expect(logs.alerts).toHaveLength(1);
    const firstAlertId = logs.alerts[0].id;
    expect(logs.alerts[0].team_name_snapshot).toBe('Accounts');
    expect(logs.alerts[0].exceeded_seconds).toBeGreaterThanOrEqual(4 * 60);
    // Email sent to Org Admin, Team Manager, HR user, and custom email (4 distinct recipients)
    expect(ctx.sentEmails).toHaveLength(4);
    expect(ctx.sentEmails[0].organizationName).toBe('Glombis Corp');
    expect(ctx.sentEmails[0].employeeName).toBe('Alice Accounts');
    expect(ctx.sentEmails[0].employeeId).toBe('EMP-001');
    expect(ctx.sentEmails[0].teamName).toBe('Accounts');
    expect(ctx.sentEmails[0].ruleName).toBe('Accounts Break Limit');

    // Employee resumes work after 42 minutes total break -> MUST update existing alert duration, NOT create duplicate alert or duplicate email!
    const resumedAt = new Date(Date.parse(segStart) + 42 * 60_000).toISOString();
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: today, timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 5200, manualPauseSeconds: 2520, systemPauseSeconds: 0, screenshotsCount: 5,
      segments: [
        { id: 'seg-work-1', type: 'monitoring', start_at: checkInStart, end_at: segStart, duration_seconds: 5100, reason: 'user_started' },
        { id: 'seg-brk-1', type: 'paused_manual', start_at: segStart, end_at: resumedAt, duration_seconds: 2520, reason: 'user_paused', pause_reason: 'Lunch Break' },
        { id: 'seg-work-2', type: 'monitoring', start_at: resumedAt, end_at: null, duration_seconds: 100, reason: 'user_resumed' },
      ],
    }, ctx.empA1Token);

    logs = (await ctx.callApi('alerts', { date: today }, ctx.adminAToken)).body;
    expect(logs.alerts).toHaveLength(1);
    expect(logs.alerts[0].id).toBe(firstAlertId);
    expect(logs.alerts[0].duration_seconds).toBe(42 * 60);
    expect(logs.alerts[0].exceeded_seconds).toBe(12 * 60);
    expect(ctx.sentEmails).toHaveLength(4); // No duplicate emails sent on update!

    // Transfer Alice to another team -> historical alert MUST retain "Accounts" snapshot!
    const devTeam = (await ctx.callApi('save_team', { name: 'Development' }, ctx.adminAToken)).body.team;
    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: devTeam.id }, ctx.adminAToken);
    logs = (await ctx.callApi('alerts', { date: today }, ctx.adminAToken)).body;
    expect(logs.alerts[0].team_name_snapshot).toBe('Accounts');
  });

  it('evaluates Inactivity per team threshold and suppresses during approved breaks, leave, outside hours, and after checkout', async () => {
    const ctx = await seedMultiOrgEnv();
    const accountsTeam = (await ctx.callApi('save_team', { name: 'Accounts' }, ctx.adminAToken)).body.team;
    const designTeam = (await ctx.callApi('save_team', { name: 'Graphic Design' }, ctx.adminAToken)).body.team;
    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: accountsTeam.id }, ctx.adminAToken);
    await ctx.callApi('assign_user_team', { userId: 'emp_a2', teamId: designTeam.id }, ctx.adminAToken);

    // Accounts: 10 min; Graphic Design: 20 min
    await ctx.callApi('save_alert_rule', {
      name: 'Accounts Inactivity 10m',
      ruleType: 'inactivity',
      scopeType: 'selected_teams',
      teamIds: [accountsTeam.id],
      maxDurationValue: 10,
      durationUnit: 'minutes',
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken);
    await ctx.callApi('save_alert_rule', {
      name: 'Design Inactivity 20m',
      ruleType: 'inactivity',
      scopeType: 'selected_teams',
      teamIds: [designTeam.id],
      maxDurationValue: 20,
      durationUnit: 'minutes',
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken);

    // 2026-12-23 is Wednesday (working day), 11:00 IST = 05:30 UTC (within 09:00–18:00 IST shift!)
    const workDate = '2026-12-23';
    const checkInIso = '2026-12-23T04:00:00.000Z'; // 09:30 IST
    const idle15Start = '2026-12-23T05:30:00.000Z'; // 11:00 IST
    const idle15End = '2026-12-23T05:45:00.000Z'; // 11:15 IST (15 minutes idle)

    // Both Alice (Accounts: 10m limit) and Bob (Design: 20m limit) are idle 15m during working hours:
    // Alice MUST trigger alert; Bob MUST NOT!
    for (const [tok, dev] of [[ctx.empA1Token, 'DEV-A1'], [ctx.empA2Token, 'DEV-A2']] as const) {
      await ctx.callApi('desktop_sync', {
        deviceId: dev, deviceName: dev, os: 'Windows 11',
        localDate: workDate, timezone: 'Asia/Kolkata', status: 'monitoring',
        monitoredSeconds: 5400, idleSeconds: 900, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 5,
        segments: [
          { id: `${dev}-w1`, type: 'monitoring', start_at: checkInIso, end_at: idle15Start, duration_seconds: 5400, reason: 'user_started' },
          { id: `${dev}-i1`, type: 'idle', start_at: idle15Start, end_at: idle15End, duration_seconds: 900, reason: 'inactivity' },
          { id: `${dev}-w2`, type: 'monitoring', start_at: idle15End, end_at: null, duration_seconds: 60, reason: 'activity_resumed' },
        ],
      }, tok);
    }

    let res = await ctx.callApi('alerts', { date: workDate }, ctx.adminAToken);
    expect(res.body.alerts).toHaveLength(1);
    expect(res.body.alerts[0].user_id).toBe('emp_a1');
    expect(res.body.alerts[0].rule_type).toBe('inactivity');
    expect(res.body.alerts[0].duration_seconds).toBe(900);

    // Outside working hours (21:00 IST = 15:30 UTC) -> MUST NOT trigger inactivity alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'DEV-A1', os: 'Windows 11',
      localDate: workDate, timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 6000, idleSeconds: 1800, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 5,
      segments: [
        { id: 'DEV-A1-afterhours', type: 'idle', start_at: '2026-12-23T15:30:00.000Z', end_at: '2026-12-23T16:00:00.000Z', duration_seconds: 1800, reason: 'inactivity' },
      ],
    }, ctx.empA1Token);

    res = await ctx.callApi('alerts', { date: workDate }, ctx.adminAToken);
    expect(res.body.alerts).toHaveLength(1); // Still only the in-hours alert!

    // Approved full-day leave -> MUST NOT trigger inactivity alert!
    const leaveDate = '2026-12-22';
    ctx.mock.tables.leave_requests.push({
      id: crypto.randomUUID(), organization_id: 'org_a', user_id: 'emp_a1',
      leave_type_id: ctx.mock.tables.leave_types[0].id, leave_type_name: 'Casual Leave',
      from_date: leaveDate, to_date: leaveDate, is_half_day: false, total_days: 1,
      reason: 'Vacation', status: 'approved',
    });
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'DEV-A1', os: 'Windows 11',
      localDate: leaveDate, timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 3600, idleSeconds: 1200, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
      segments: [
        { id: 'leave-w1', type: 'monitoring', start_at: '2026-12-22T04:00:00.000Z', end_at: '2026-12-22T05:00:00.000Z', duration_seconds: 3600, reason: 'user_started' },
        { id: 'leave-i1', type: 'idle', start_at: '2026-12-22T05:00:00.000Z', end_at: '2026-12-22T05:20:00.000Z', duration_seconds: 1200, reason: 'inactivity' },
      ],
    }, ctx.empA1Token);
    const leaveAlerts = await ctx.callApi('alerts', { date: leaveDate }, ctx.adminAToken);
    expect(leaveAlerts.body.alerts).toHaveLength(0);
  });

  it('evaluates Restricted Website & Job Portal with parent inheritance, employee exceptions, duplicate prevention, and cooldown', async () => {
    const ctx = await seedMultiOrgEnv();
    const parentTeam = (await ctx.callApi('save_team', { name: 'Engineering' }, ctx.adminAToken)).body.team;
    const childTeam = (await ctx.callApi('save_team', { name: 'Frontend', parentTeamId: parentTeam.id }, ctx.adminAToken)).body.team;
    const hrTeam = (await ctx.callApi('save_team', { name: 'HR & Recruitment' }, ctx.adminAToken)).body.team;

    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: childTeam.id }, ctx.adminAToken);
    await ctx.callApi('assign_user_team', { userId: 'emp_a2', teamId: childTeam.id }, ctx.adminAToken);
    await ctx.callApi('assign_user_team', { userId: 'hr_a', teamId: hrTeam.id }, ctx.adminAToken);
    // emp_a4 stays Unassigned

    // 1. Parent rule WITH includeChildTeams=true blocking social media (with emp_a2 as exception!)
    await ctx.callApi('save_alert_rule', {
      name: 'Engineering Restricted Sites',
      ruleType: 'restricted_website',
      scopeType: 'selected_teams',
      teamIds: [parentTeam.id],
      includeChildTeams: true,
      websites: [
        { website_name: 'Facebook', url_pattern: 'facebook.com', match_type: 'domain_and_subdomains' },
        { website_name: 'Netflix', url_pattern: 'netflix.com', match_type: 'domain_and_subdomains' },
      ],
      exceptionUserIds: ['emp_a2'],
      recipients: [{ recipient_type: 'org_admin' }],
      cooldownMinutes: 60,
      emailNotification: true,
      isActive: true,
    }, ctx.adminAToken);

    // 2. Org-wide restricted rule also containing facebook.com (tests duplicate alert prevention & higher-priority exception!)
    await ctx.callApi('save_alert_rule', {
      name: 'Org Social Block',
      ruleType: 'restricted_website',
      scopeType: 'all_teams',
      websites: [{ website_name: 'Facebook', url_pattern: 'facebook.com', match_type: 'domain_and_subdomains' }],
      recipients: [{ recipient_type: 'org_admin' }],
      cooldownMinutes: 60,
      emailNotification: true,
      isActive: true,
    }, ctx.adminAToken);

    // 3. Job Portal rule scoped ONLY to Engineering (with children) so HR & Recruitment is excluded!
    await ctx.callApi('save_alert_rule', {
      name: 'Engineering Job Portals',
      ruleType: 'job_portal',
      scopeType: 'selected_teams',
      teamIds: [parentTeam.id],
      includeChildTeams: true,
      websites: [
        { website_name: 'LinkedIn Jobs', url_pattern: 'linkedin.com/jobs', match_type: 'specific_url_path' },
        { website_name: 'Indeed', url_pattern: 'indeed.com', match_type: 'domain_and_subdomains' },
      ],
      recipients: [{ recipient_type: 'org_admin' }],
      cooldownMinutes: 60,
      emailNotification: true,
      isActive: true,
    }, ctx.adminAToken);

    const d = '2026-12-23';
    // Alice (childTeam): visits facebook.com (matches BOTH parent & org rules -> only ONE alert!), linkedin.com/jobs (policy_event!), linkedin.com/feed (NO alert!), docs.github.com (NO alert!)
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 1,
      applicationLogs: [
        { id: 'a1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://m.facebook.com/watch?token=secret123', durationSeconds: 45 },
        { id: 'a2', windowStart: '2026-12-23T06:05:00.000Z', windowEnd: '2026-12-23T06:10:00.000Z', appName: 'chrome', url: 'https://www.linkedin.com/jobs/view/999?ref=abc', durationSeconds: 60 },
        { id: 'a3', windowStart: '2026-12-23T06:10:00.000Z', windowEnd: '2026-12-23T06:15:00.000Z', appName: 'chrome', url: 'https://www.linkedin.com/feed', durationSeconds: 60 },
        { id: 'a4', windowStart: '2026-12-23T06:15:00.000Z', windowEnd: '2026-12-23T06:20:00.000Z', appName: 'chrome', url: 'https://docs.github.com/en', durationSeconds: 120 },
      ],
    }, ctx.empA1Token);

    // Second Facebook visit 10 minutes later -> triggers new window alert log, but EMAIL is suppressed by 60m cooldown!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 600, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 2,
      applicationLogs: [
        { id: 'a5', windowStart: '2026-12-23T06:20:00.000Z', windowEnd: '2026-12-23T06:25:00.000Z', appName: 'chrome', url: 'https://www.facebook.com/marketplace', durationSeconds: 30 },
      ],
    }, ctx.empA1Token);

    // Bob (emp_a2, has higher-priority exception on Engineering Restricted Sites for facebook.com!) -> NO alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D2', deviceName: 'Bob', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 1,
      applicationLogs: [
        { id: 'b1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://facebook.com/', durationSeconds: 40 },
      ],
    }, ctx.empA2Token);

    // Priya HR (hrTeam, excluded from Engineering Job Portals) -> visits indeed.com & linkedin.com/jobs -> NO alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'DHR', deviceName: 'Priya', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 1,
      applicationLogs: [
        { id: 'hr1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://www.indeed.com/candidates', durationSeconds: 100 },
      ],
    }, ctx.hrAToken);

    // Dan Unassigned (emp_a4): follows ONLY org-wide rules -> facebook.com alerts via Org Social Block, netflix.com does NOT!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D4', deviceName: 'Dan', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 1,
      applicationLogs: [
        { id: 'd1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://facebook.com/', durationSeconds: 20 },
        { id: 'd2', windowStart: '2026-12-23T06:05:00.000Z', windowEnd: '2026-12-23T06:10:00.000Z', appName: 'chrome', url: 'https://netflix.com/browse', durationSeconds: 20 },
      ],
    }, ctx.empA4Token);

    const allAlertsRes = await ctx.callApi('alerts', { date: d }, ctx.adminAToken);
    expect(allAlertsRes.status).toBe(200);
    expect(allAlertsRes.body.summary).toEqual({
      total: 4, // Alice fb #1, Alice linkedin/jobs, Alice fb #2, Dan fb
      overtime_break: 0,
      restricted_website: 3,
      inactivity: 0,
      job_portal: 1,
    });

    // Verify sensitive query parameters were stripped from stored matched_url!
    const aliceFb1 = allAlertsRes.body.alerts.find((a: { user_id: string; matched_domain: string }) => a.user_id === 'emp_a1' && a.matched_domain === 'm.facebook.com');
    expect(aliceFb1.matched_url).toBe('https://m.facebook.com/watch');
    expect(aliceFb1.rule_name_snapshot).toBe('Engineering Restricted Sites'); // More specific rule won, no duplicate from org rule!

    // Verify Job Portal classification is policy_event (NOT misconduct!)
    const jobAlert = allAlertsRes.body.alerts.find((a: { rule_type: string }) => a.rule_type === 'job_portal');
    expect(jobAlert.event_classification).toBe('policy_event');
    expect(jobAlert.matched_url).toBe('https://www.linkedin.com/jobs/view/999');

    // Verify Cooldown worked: Alice's 2nd Facebook alert logged skipped_cooldown in alert_notification_logs!
    const aliceFb2 = allAlertsRes.body.alerts.find((a: { user_id: string; matched_url: string }) => a.user_id === 'emp_a1' && a.matched_url === 'https://www.facebook.com/marketplace');
    const fb2Detail = await ctx.callApi('get_alert_log_details', { alertId: aliceFb2.id }, ctx.adminAToken);
    expect(fb2Detail.body.notifications[0].status).toBe('skipped_cooldown');

    // Verify Review & Resolve workflow
    const reviewRes = await ctx.callApi('update_alert_log_status', { alertId: jobAlert.id, reviewStatus: 'reviewed' }, ctx.adminAToken);
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.alert.review_status).toBe('reviewed');
    const resolveRes = await ctx.callApi('update_alert_log_status', {
      alertId: jobAlert.id, reviewStatus: 'resolved', resolutionNotes: 'Confirmed acceptable.',
    }, ctx.adminAToken);
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.alert.review_status).toBe('resolved');
    expect(resolveRes.body.alert.resolution_notes).toBe('Confirmed acceptable.');
  });
});

describe('Team Manager RBAC, Multi-Organization Isolation & Email Retry', () => {
  it('strictly enforces Team Manager scope and cross-organization isolation at the backend level', async () => {
    const ctx = await seedMultiOrgEnv();
    const accTeam = (await ctx.callApi('save_team', { name: 'Accounts', managerUserId: 'mgr_a' }, ctx.adminAToken)).body.team;
    const accChild = (await ctx.callApi('save_team', { name: 'Payroll', parentTeamId: accTeam.id }, ctx.adminAToken)).body.team;
    const devTeam = (await ctx.callApi('save_team', { name: 'Development' }, ctx.adminAToken)).body.team;

    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: accChild.id }, ctx.adminAToken);
    await ctx.callApi('assign_user_team', { userId: 'emp_a3', teamId: devTeam.id }, ctx.adminAToken);

    // Org B team
    const orgBTeam = (await ctx.callApi('save_team', { name: 'Beta Core' }, ctx.adminBToken)).body.team;

    // Team manager sees ONLY Accounts + Payroll (NOT Development, NOT Unassigned)
    const mgrTeams = await ctx.callApi('list_teams', {}, ctx.mgrAToken);
    expect(mgrTeams.status).toBe(200);
    expect(mgrTeams.body.teams.map((t: { name: string }) => t.name).sort()).toEqual(['Accounts', 'Payroll']);
    expect(mgrTeams.body.canManageAllTeams).toBe(false);

    // Manager CANNOT access Development team or Unassigned or org-wide settings or org-wide alert rules
    expect((await ctx.callApi('get_team_details', { teamId: devTeam.id }, ctx.mgrAToken)).status).toBe(403);
    expect((await ctx.callApi('get_team_details', { teamId: 'unassigned' }, ctx.mgrAToken)).status).toBe(403);
    expect((await ctx.callApi('save_settings', { settings: { retention_days: 30 } }, ctx.mgrAToken)).status).toBe(403);
    expect((await ctx.callApi('save_alert_rule', {
      name: 'Manager Org Wide Attempt', ruleType: 'inactivity', scopeType: 'all_teams', maxDurationValue: 10, durationUnit: 'minutes',
    }, ctx.mgrAToken)).status).toBe(403);
    expect((await ctx.callApi('save_alert_rule', {
      name: 'Manager Wrong Team Attempt', ruleType: 'inactivity', scopeType: 'selected_teams', teamIds: [devTeam.id], maxDurationValue: 10, durationUnit: 'minutes',
    }, ctx.mgrAToken)).status).toBe(403);

    // Manager CAN create an alert rule scoped to their authorized child team (Payroll)
    const mgrRule = await ctx.callApi('save_alert_rule', {
      name: 'Payroll Restricted Sites',
      ruleType: 'restricted_website',
      scopeType: 'selected_teams',
      teamIds: [accChild.id],
      websites: [{ url_pattern: 'reddit.com', match_type: 'domain_and_subdomains' }],
      emailNotification: false,
      isActive: true,
    }, ctx.mgrAToken);
    expect(mgrRule.status).toBe(200);

    // Cross-organization isolation: Org A CANNOT access Org B teams, assign Org B users, or send emails to Org B users!
    expect((await ctx.callApi('get_team_details', { teamId: orgBTeam.id }, ctx.adminAToken)).status).toBe(404);
    expect((await ctx.callApi('add_team_members', { teamId: accTeam.id, userIds: ['emp_b1'] }, ctx.adminAToken)).status).toBe(404);
    expect((await ctx.callApi('save_alert_rule', {
      name: 'Cross Org Recipient Attempt',
      ruleType: 'inactivity',
      scopeType: 'all_teams',
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [{ recipient_type: 'custom_email', email: 'admin@beta.test' }],
    }, ctx.adminAToken)).status).toBe(403);
  });

  it('retries transient email delivery failures and records attempt counts', async () => {
    let calls = 0;
    const flakyTransport: EmailTransportFn = async () => {
      calls++;
      if (calls < 2) return { ok: false, error: 'Transient 503', retryable: true };
      return { ok: true, messageId: 'recovered-1' };
    };
    const ctx = await seedMultiOrgEnv({ emailTransport: flakyTransport });
    await ctx.callApi('save_alert_rule', {
      name: 'Retry Rule',
      ruleType: 'restricted_website',
      scopeType: 'all_teams',
      websites: [{ url_pattern: 'reddit.com', match_type: 'domain_and_subdomains' }],
      recipients: [{ recipient_type: 'org_admin' }],
      emailNotification: true,
      isActive: true,
    }, ctx.adminAToken);

    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: '2026-12-23', timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 120, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
      applicationLogs: [
        { id: 'r1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://www.reddit.com/r/all', durationSeconds: 15 },
      ],
    }, ctx.empA1Token);

    expect(calls).toBe(2);
    const logs = (await ctx.callApi('alerts', { date: '2026-12-23' }, ctx.adminAToken)).body.alerts;
    expect(logs).toHaveLength(1);
    expect(logs[0].notification_status).toBe('sent');
    const detail = (await ctx.callApi('get_alert_log_details', { alertId: logs[0].id }, ctx.adminAToken)).body;
    expect(detail.notifications[0].attempt_count).toBe(2);
  });

  it('covers alert rule CRUD (search, filters, sort, pagination, duplicate, toggle, delete), shift break policy + grace period, includeChildTeams=false, new team auto-coverage, and inactivity break/checkout suppression', async () => {
    const ctx = await seedMultiOrgEnv();
    const parentTeam = (await ctx.callApi('save_team', { name: 'Operations', defaultShiftId: ctx.shiftCustomId }, ctx.adminAToken)).body.team;
    const childTeam = (await ctx.callApi('save_team', { name: 'Logistics', parentTeamId: parentTeam.id }, ctx.adminAToken)).body.team;
    await ctx.callApi('assign_user_team', { userId: 'emp_a1', teamId: childTeam.id }, ctx.adminAToken);

    // 1. Parent rule with includeChildTeams=false must NOT apply to child team!
    const parentOnlyRule = (await ctx.callApi('save_alert_rule', {
      name: 'Ops Parent Only Web Rule',
      ruleType: 'restricted_website',
      scopeType: 'selected_teams',
      teamIds: [parentTeam.id],
      includeChildTeams: false,
      websites: [{ url_pattern: 'twitter.com', match_type: 'domain_and_subdomains' }],
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken)).body.rule;

    // 2. All Teams rule created BEFORE a new team exists must auto-apply to that newly created team!
    const allTeamsRule = (await ctx.callApi('save_alert_rule', {
      name: 'All Teams Streaming Rule',
      ruleType: 'restricted_website',
      scopeType: 'all_teams',
      websites: [{ url_pattern: 'twitch.tv', match_type: 'domain_and_subdomains' }],
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken)).body.rule;

    const brandNewTeam = (await ctx.callApi('save_team', { name: 'Brand New QA Team' }, ctx.adminAToken)).body.team;
    await ctx.callApi('assign_user_team', { userId: 'emp_a3', teamId: brandNewTeam.id }, ctx.adminAToken);

    // 3. Overtime break rule using Assigned Shift Break Policy (Extended Shift = 45m) + 5m grace = 50m threshold
    const shiftBreakRule = (await ctx.callApi('save_alert_rule', {
      name: 'Shift Policy Break Rule',
      ruleType: 'overtime_break',
      scopeType: 'selected_teams',
      teamIds: [parentTeam.id],
      includeChildTeams: true,
      useShiftBreakPolicy: true,
      maxDurationValue: 30,
      durationUnit: 'minutes',
      gracePeriodMinutes: 5,
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken)).body.rule;

    // 4. Duplicate, list (filter/search/sort/paginate), toggle, and delete lifecycle
    const dupRes = await ctx.callApi('duplicate_alert_rule', { ruleId: shiftBreakRule.id }, ctx.adminAToken);
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.rule.name).toContain('(Copy)');
    expect(dupRes.body.rule.is_active).toBe(false);

    // Enabling the duplicate succeeds because duplicate bumped priority (+10)
    const toggleOn = await ctx.callApi('toggle_alert_rule', { ruleId: dupRes.body.rule.id, isActive: true }, ctx.adminAToken);
    expect(toggleOn.status).toBe(200);
    expect(toggleOn.body.is_active).toBe(true);

    // Search + Filter + Sort + Pagination on list_alert_rules
    const listed = await ctx.callApi('list_alert_rules', {
      search: 'Streaming',
      ruleType: 'restricted_website',
      status: 'active',
      sortBy: 'name',
      sortDir: 'asc',
      page: 1,
      pageSize: 1,
    }, ctx.adminAToken);
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    expect(listed.body.rules[0].id).toBe(allTeamsRule.id);

    // Trigger alerts on 2026-12-23
    const d = '2026-12-23';
    // emp_a1 (in childTeam) visits twitter.com -> parentOnlyRule has includeChildTeams=false so NO alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
      applicationLogs: [
        { id: 't1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://twitter.com/home', durationSeconds: 20 },
      ],
    }, ctx.empA1Token);

    // emp_a3 (in brandNewTeam created AFTER allTeamsRule) visits twitch.tv -> MUST trigger alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D3', deviceName: 'Carol', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 300, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
      applicationLogs: [
        { id: 'tw1', windowStart: '2026-12-23T06:00:00.000Z', windowEnd: '2026-12-23T06:05:00.000Z', appName: 'chrome', url: 'https://www.twitch.tv/stream', durationSeconds: 20 },
      ],
    }, ctx.empA3Token);

    let dayAlerts = (await ctx.callApi('alerts', { date: d }, ctx.adminAToken)).body.alerts;
    expect(dayAlerts).toHaveLength(1);
    expect(dayAlerts[0].user_id).toBe('emp_a3');
    expect(dayAlerts[0].team_name_snapshot).toBe('Brand New QA Team');

    // Delete allTeamsRule -> historical alert log MUST retain rule_name_snapshot!
    expect((await ctx.callApi('delete_alert_rule', { ruleId: allTeamsRule.id }, ctx.adminAToken)).status).toBe(200);
    dayAlerts = (await ctx.callApi('alerts', { date: d }, ctx.adminAToken)).body.alerts;
    expect(dayAlerts).toHaveLength(1);
    expect(dayAlerts[0].rule_name_snapshot).toBe('All Teams Streaming Rule');

    // Shift Break Policy + Grace Period (Extended Shift = 45m + 5m grace = 50m threshold):
    // 48m break -> NO alert; 52m break -> alert with allowed=45m, exceeded=7m!
    const break48Start = '2026-12-23T06:30:00.000Z';
    const break48End = '2026-12-23T07:18:00.000Z'; // 48m
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 3600, manualPauseSeconds: 2880, systemPauseSeconds: 0, screenshotsCount: 0,
      segments: [
        { id: 'sw1', type: 'monitoring', start_at: '2026-12-23T05:00:00.000Z', end_at: break48Start, duration_seconds: 5400, reason: 'user_started' },
        { id: 'sb1', type: 'paused_manual', start_at: break48Start, end_at: break48End, duration_seconds: 2880, reason: 'user_paused', pause_reason: 'Lunch' },
      ],
    }, ctx.empA1Token);
    expect((await ctx.callApi('alerts', { date: d, ruleType: 'overtime_break' }, ctx.adminAToken)).body.alerts).toHaveLength(0);

    // Extend break to 52m (exceeds 45m + 5m grace) -> triggers alert with allowed=45m, exceeded=7m!
    const break52End = '2026-12-23T07:22:00.000Z';
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'monitoring', monitoredSeconds: 3700, manualPauseSeconds: 3120, systemPauseSeconds: 0, screenshotsCount: 0,
      segments: [
        { id: 'sw1', type: 'monitoring', start_at: '2026-12-23T05:00:00.000Z', end_at: break48Start, duration_seconds: 5400, reason: 'user_started' },
        { id: 'sb1', type: 'paused_manual', start_at: break48Start, end_at: break52End, duration_seconds: 3120, reason: 'user_paused', pause_reason: 'Lunch' },
      ],
    }, ctx.empA1Token);
    const brkAlerts = (await ctx.callApi('alerts', { date: d, ruleType: 'overtime_break' }, ctx.adminAToken)).body.alerts;
    expect(brkAlerts).toHaveLength(1);
    expect(brkAlerts[0].allowed_seconds).toBe(45 * 60);
    expect(brkAlerts[0].duration_seconds).toBe(52 * 60);
    expect(brkAlerts[0].exceeded_seconds).toBe(7 * 60);

    // Delete parentOnlyRule & duplicate to verify clean cleanup
    expect((await ctx.callApi('delete_alert_rule', { ruleId: parentOnlyRule.id }, ctx.adminAToken)).status).toBe(200);
    expect((await ctx.callApi('delete_alert_rule', { ruleId: dupRes.body.rule.id }, ctx.adminAToken)).status).toBe(200);

    // Inactivity suppression during approved break AND after checkout!
    await ctx.callApi('save_alert_rule', {
      name: 'Ops Inactivity 5m',
      ruleType: 'inactivity',
      scopeType: 'all_teams',
      maxDurationValue: 5,
      durationUnit: 'minutes',
      emailNotification: false,
      isActive: true,
    }, ctx.adminAToken);

    // Idle overlapping the break window (06:40 - 07:00) MUST NOT generate inactivity alert;
    // Idle AFTER checkout MUST NOT generate inactivity alert!
    await ctx.callApi('desktop_sync', {
      deviceId: 'D1', deviceName: 'Alice', os: 'Windows 11', localDate: d, timezone: 'Asia/Kolkata',
      status: 'idle', monitoredSeconds: 30000, manualPauseSeconds: 3120, systemPauseSeconds: 0, screenshotsCount: 0,
      segments: [
        { id: 'idle-during-break', type: 'idle', start_at: '2026-12-23T06:40:00.000Z', end_at: '2026-12-23T07:00:00.000Z', duration_seconds: 1200, reason: 'inactivity' },
        { id: 'checkout-1', type: 'idle', start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T08:00:00.000Z', duration_seconds: 0, reason: 'user_checked_out' },
        { id: 'idle-after-checkout', type: 'idle', start_at: '2026-12-23T08:10:00.000Z', end_at: '2026-12-23T08:30:00.000Z', duration_seconds: 1200, reason: 'inactivity' },
      ],
    }, ctx.empA1Token);
    expect((await ctx.callApi('alerts', { date: d, ruleType: 'inactivity' }, ctx.adminAToken)).body.alerts).toHaveLength(0);
  });
});

describe('Desktop Monitor Integration with Team Tracking Settings', () => {
  it('respects team screenshot_tracking=false and stops sending USB events while preserving session sync', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'timetrack-team-desktop-'));
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    const prevFetch = globalThis.fetch;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';

    const syncBodies: Array<Record<string, unknown>> = [];
    const captureAllMonitors = vi.fn().mockResolvedValue([]);

    globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (body.action === 'desktop_login') {
        return new Response(JSON.stringify({
          token: 'a'.repeat(64),
          expires: null,
          user: { user_id: 'emp_a1', name: 'Alice', email: 'alice@glombis.test', organization_id: 'org_a' },
        }), { status: 200 });
      }
      if (body.action === 'desktop_settings') {
        return new Response(JSON.stringify({
          settings: {
            screenshot_interval_seconds: 60,
            idle_timeout_seconds: 60,
            screenshot_quality: 75,
            screenshot_max_width: 1280,
            sync_interval_seconds: 60,
            retention_days: 30,
            timezone: 'UTC',
            enforce_working_hours: false,
            working_hours_start: '00:00',
            working_hours_end: '23:59',
            working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
            sensitive_app_exclusions: [],
            local_queue_max_mb: 100,
            local_queue_retention_days: 7,
            team_id: 'team-123',
            team_name: 'Privacy Team',
            team_tracking_settings: {
              screenshot_tracking: false,
              screenshot_interval_seconds: 60,
              activity_tracking: true,
              website_tracking: true,
              inactivity_tracking: true,
              break_tracking: true,
              alert_monitoring: true,
            },
          },
        }), { status: 200 });
      }
      if (body.action === 'desktop_sync') {
        syncBodies.push(body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const cryptoService = new CryptoService(dir, {
        isEncryptionAvailable: () => true,
        encryptString: (s: string) => Buffer.from(s, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8'),
      } as never);
      const monitor = new SupabaseDesktopMonitor({
        dir,
        crypto: cryptoService,
        device: { device_id: 'DEV-T1', device_name: 'TestBox', os: 'Windows 11', platform: 'win32' },
        capture: {
          captureAllMonitors,
          getMacScreenPermissionStatus: () => 'granted',
        } as never,
        guard: { check: async () => ({ excluded: false }) } as never,
        getIdleSeconds: () => 0,
      });

      const state = await monitor.login('alice@glombis.test', 'Password123456!');
      expect(state.team).toEqual({ id: 'team-123', name: 'Privacy Team' });
      expect(state.teamTrackingSettings?.screenshot_tracking).toBe(false);

      await monitor.control('start');
      // Because screenshot_tracking is false for this team, captureAllMonitors MUST NOT be called!
      expect(captureAllMonitors).not.toHaveBeenCalled();
      expect(syncBodies.length).toBeGreaterThan(0);
      // Verify no usbEvents field is sent anymore
      expect(syncBodies.every((b) => !('usbEvents' in b))).toBe(true);

      await monitor.shutdown();
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
      else process.env.SUPABASE_PUBLISHABLE_KEY = prevKey;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
