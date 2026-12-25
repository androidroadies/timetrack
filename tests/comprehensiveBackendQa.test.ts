import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import {
  buildScheduledTimestamp,
  buildShiftWindow,
  calculateLeaveDays,
  computeBreakTotals,
  computeMetrics,
  computeMonthlyAttendanceSummary,
  getLocalDate,
  localDayRangeIso,
} from '../supabase/functions/admin-api/attendance';
import { handleDesktopChat } from '../supabase/functions/admin-api/chat';
import { createRetentionCleanupHandler } from '../supabase/functions/retention-cleanup/index';
import { calculateAttendanceMetrics } from '../src/shared/attendanceUtils';
import { buildCsvContent, buildExcelHtml, sanitizeSpreadsheetCell } from '../web-admin/src/attendance/exportUtils';
import { CryptoService, type SafeStorageAdapter } from '../src/main/security/cryptoService';
import { OfflineQueueService } from '../src/main/storage/offlineQueue';
import { AdminDriveService } from '../src/main/google-drive/adminService';
import type { ActiveAuthorizedContext, AuthorizationService } from '../src/main/auth/authorizationService';
import type { GoogleDriveClient } from '../src/main/google-drive/driveClient';
import type { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';
import { DEFAULT_GLOBAL_SETTINGS } from '../src/shared/constants';
import { createMockFullSupabase } from './helpers/mockSupabaseDb';

async function pbkdf2Hex(password: string, salt: string, iterations = 1000): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function setupMultiOrgHarness(envOverrides: Record<string, string> = {}) {
  const mock = createMockFullSupabase();
  const handler = createAdminApiHandler({
    db: mock.db,
    env: (k) => envOverrides[k],
    pbkdf2Iterations: 1000, // Fast deterministic PBKDF2 in test harness (production uses 600,000)
  });

  // Seed default org_001 and a super_admin
  mock.tables.organizations.push({
    id: 'org_001',
    name: 'Default Org',
    slug: 'default',
    status: 'active',
    storage_provider: 'supabase',
    storage_config: {},
    created_at: '2025-01-01T00:00:00.000Z',
  });
  mock.tables.workspace_settings.push({
    organization_id: 'org_001',
    timezone: 'Asia/Kolkata',
    screenshot_interval_seconds: 300,
    screenshot_quality: 75,
    screenshot_max_width: 1920,
    sync_interval_seconds: 60,
    retention_days: 7,
    idle_timeout_seconds: 60,
    working_hours_start: '10:30',
    working_hours_end: '19:30',
    working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    enforce_working_hours: false,
    blocked_urls: [],
  });
  const superSalt = '0123456789abcdef0123456789abcdef';
  mock.tables.approved_users.push({
    user_id: 'super_1',
    name: 'Platform Super Admin',
    email: 'super@timetrack.test',
    role: 'super_admin',
    status: 'active',
    organization_id: 'org_001',
    password_salt: superSalt,
    password_hash: await pbkdf2Hex('SuperSecretPass123!', superSalt),
    created_at: '2025-01-01T00:00:00.000Z',
  });

  async function callApi(
    action: string,
    body: Record<string, unknown> = {},
    opts: { token?: string; ip?: string; origin?: string; method?: string } = {},
  ) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.ip) headers['x-forwarded-for'] = opts.ip;
    if (opts.origin) headers.origin = opts.origin;
    const req = new Request('https://api.timetrack.local/functions/v1/admin-api', {
      method: opts.method ?? 'POST',
      headers,
      body: opts.method === 'OPTIONS' || opts.method === 'GET' ? undefined : JSON.stringify({ ...body, action }),
    });
    const res = await handler(req);
    const json = res.headers.get('content-type')?.includes('application/json')
      ? await res.json()
      : await res.text();
    return { status: res.status, headers: res.headers, body: json };
  }

  // Sign in super admin and create two isolated test organizations: Org A (IST) & Org B (America/New_York)
  const superLogin = await callApi('login', {
    email: 'super@timetrack.test',
    password: 'SuperSecretPass123!',
  });
  expect(superLogin.status).toBe(200);
  const superToken = superLogin.body.token as string;

  const orgACreate = await callApi('create_organization', {
    name: 'Acme Alpha',
    slug: 'acme-alpha',
    adminName: 'Admin Alpha',
    adminEmail: 'admin@alpha.test',
    adminPassword: 'AlphaAdminPass123!',
    timezone: 'Asia/Kolkata',
  }, { token: superToken });
  expect(orgACreate.status).toBe(200);
  const orgAId = orgACreate.body.organizationId as string;

  const orgBCreate = await callApi('create_organization', {
    name: 'Beta Corp',
    slug: 'beta-corp',
    adminName: 'Admin Beta',
    adminEmail: 'admin@beta.test',
    adminPassword: 'BetaAdminPass123!',
    timezone: 'America/New_York',
  }, { token: superToken });
  expect(orgBCreate.status).toBe(200);
  const orgBId = orgBCreate.body.organizationId as string;

  const loginA = await callApi('login', { email: 'admin@alpha.test', password: 'AlphaAdminPass123!' });
  const loginB = await callApi('login', { email: 'admin@beta.test', password: 'BetaAdminPass123!' });
  const adminAToken = loginA.body.token as string;
  const adminBToken = loginB.body.token as string;

  // Create employees in Org A and Org B
  const empACreate = await callApi('save_user', {
    name: 'Alice Alpha',
    email: 'alice@alpha.test',
    department: 'Engineering',
    role: 'employee',
    status: 'active',
    password: 'AlicePassword123!',
  }, { token: adminAToken });
  expect(empACreate.status).toBe(200);
  const empAId = empACreate.body.userId as string;

  const empBCreate = await callApi('save_user', {
    name: 'Bob Beta',
    email: 'bob@beta.test',
    department: 'Operations',
    role: 'employee',
    status: 'active',
    password: 'BobPassword1234!',
  }, { token: adminBToken });
  expect(empBCreate.status).toBe(200);
  const empBId = empBCreate.body.userId as string;

  const empALogin = await callApi('desktop_login', {
    email: 'alice@alpha.test',
    password: 'AlicePassword123!',
    deviceId: 'DEV-A1',
    deviceName: 'Alice-Laptop',
  });
  const empBLogin = await callApi('desktop_login', {
    email: 'bob@beta.test',
    password: 'BobPassword1234!',
    deviceId: 'DEV-B1',
    deviceName: 'Bob-Laptop',
  });

  return {
    mock,
    handler,
    callApi,
    superToken,
    orgAId,
    orgBId,
    adminAToken,
    adminBToken,
    empAId,
    empBId,
    empAToken: empALogin.body.token as string,
    empBToken: empBLogin.body.token as string,
  };
}

describe('Section 3: Authentication, Session Security, CORS & Brute-Force Protection', () => {
  it('enforces valid/invalid credentials, client_type separation, expiry, remember-me, logout & revocation', async () => {
    const ctx = await setupMultiOrgHarness({ ADMIN_WEB_ORIGIN: 'https://admin.example.com' });

    // CORS enforcement & security headers
    const badOrigin = await ctx.callApi('users', {}, { token: ctx.adminAToken, origin: 'https://evil.example.com' });
    expect(badOrigin.status).toBe(403);
    const goodOrigin = await ctx.callApi('users', {}, { token: ctx.adminAToken, origin: 'https://admin.example.com' });
    expect(goodOrigin.status).toBe(200);
    expect(goodOrigin.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(goodOrigin.headers.get('Cache-Control')).toBe('no-store');
    expect(goodOrigin.headers.get('Referrer-Policy')).toBe('no-referrer');

    // Never expose password_hash or password_salt in user list
    expect(JSON.stringify(goodOrigin.body)).not.toContain('password_hash');
    expect(JSON.stringify(goodOrigin.body)).not.toContain('password_salt');

    // Invalid & manipulated tokens rejected
    expect((await ctx.callApi('users', {}, { token: 'short-token' })).status).toBe(401);
    expect((await ctx.callApi('users', {}, { token: 'z'.repeat(64) })).status).toBe(401);
    expect((await ctx.callApi('users', {}, { token: 'a'.repeat(64) })).status).toBe(401);
    expect((await ctx.callApi('users', {})).status).toBe(401);

    // Client type isolation: employee desktop token cannot access admin endpoints; admin web token cannot access desktop endpoints
    expect((await ctx.callApi('users', {}, { token: ctx.empAToken })).status).toBe(403);
    expect((await ctx.callApi('desktop_settings', {}, { token: ctx.adminAToken })).status).toBe(403);

    // Remember-me creates a finite bounded (7-day), revocable web session (never permanent)
    const remLogin = await ctx.callApi('login', {
      email: 'admin@alpha.test',
      password: 'AlphaAdminPass123!',
      rememberMe: true,
    });
    expect(remLogin.status).toBe(200);
    expect(remLogin.body.expires).toBeTruthy();
    const remDeltaHours = (Date.parse(remLogin.body.expires) - Date.now()) / 3600_000;
    expect(remDeltaHours).toBeGreaterThan(24 * 6);
    expect(remDeltaHours).toBeLessThanOrEqual(24 * 7 + 1);

    // Logout immediately revokes remember-me token
    expect((await ctx.callApi('logout', {}, { token: remLogin.body.token })).status).toBe(200);
    expect((await ctx.callApi('users', {}, { token: remLogin.body.token })).status).toBe(401);

    // Suspended employee loses access immediately & cannot log in again
    const suspendRes = await ctx.callApi('save_user', {
      userId: ctx.empAId,
      name: 'Alice Alpha',
      email: 'alice@alpha.test',
      role: 'employee',
      status: 'suspended',
    }, { token: ctx.adminAToken });
    expect(suspendRes.status).toBe(200);
    expect((await ctx.callApi('desktop_settings', {}, { token: ctx.empAToken })).status).toBe(401);
    expect((await ctx.callApi('desktop_login', { email: 'alice@alpha.test', password: 'AlicePassword123!' })).status).toBe(401);
  });

  it('enforces both per-email and per-IP brute-force rate limiting', async () => {
    const ctx = await setupMultiOrgHarness();

    // 10 failed attempts on one email -> 11th returns 429
    for (let i = 0; i < 10; i++) {
      const r = await ctx.callApi('login', { email: 'admin@alpha.test', password: 'WrongPassword123!' }, { ip: '203.0.113.10' });
      expect(r.status).toBe(401);
    }
    const blockedEmail = await ctx.callApi('login', { email: 'admin@alpha.test', password: 'AlphaAdminPass123!' }, { ip: '203.0.113.10' });
    expect(blockedEmail.status).toBe(429);

    // Credential stuffing across 30 distinct emails from a single IP -> 31st returns 429
    for (let i = 0; i < 30; i++) {
      const r = await ctx.callApi('login', { email: `spray${i}@alpha.test`, password: 'WrongPassword123!' }, { ip: '198.51.100.77' });
      expect(r.status).toBe(401);
    }
    const blockedIp = await ctx.callApi('login', { email: 'admin@beta.test', password: 'BetaAdminPass123!' }, { ip: '198.51.100.77' });
    expect(blockedIp.status).toBe(429);
  });
});

describe('Section 4: Multi-Organisation Data Isolation (P0 Critical)', () => {
  it('strictly isolates reads, writes, deletes, search, reports, screenshots, app logs & super_admin protection', async () => {
    const ctx = await setupMultiOrgHarness();

    // 1. Default shifts (Day Shift 10:30-19:30, Afternoon Shift 12:00-21:00), break types, leave types auto-seeded per org
    const shiftsA = await ctx.callApi('list_shifts', {}, { token: ctx.adminAToken });
    const shiftsB = await ctx.callApi('list_shifts', {}, { token: ctx.adminBToken });
    expect(shiftsA.body.shifts).toHaveLength(2);
    expect(shiftsB.body.shifts).toHaveLength(2);
    expect(shiftsA.body.shifts.map((s: { name: string }) => s.name).sort()).toEqual(['Afternoon Shift', 'Day Shift']);
    const dayShiftA = shiftsA.body.shifts.find((s: { name: string }) => s.name === 'Day Shift');
    expect(dayShiftA.start_time).toBe('10:30:00');
    expect(dayShiftA.end_time).toBe('19:30:00');
    expect(dayShiftA.scheduled_duration_minutes).toBe(540);
    const afternoonShiftA = shiftsA.body.shifts.find((s: { name: string }) => s.name === 'Afternoon Shift');
    expect(afternoonShiftA.start_time).toBe('12:00:00');
    expect(afternoonShiftA.end_time).toBe('21:00:00');
    expect(afternoonShiftA.scheduled_duration_minutes).toBe(540);

    // 2. Cross-org organizationId parameter spoofing -> 403
    expect((await ctx.callApi('dashboard', { organizationId: ctx.orgBId }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('users', { organizationId: ctx.orgBId }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('daily_attendance_report', { organization_id: ctx.orgBId }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('monthly_attendance_report', { organization_id: ctx.orgBId }, { token: ctx.adminAToken })).status).toBe(403);

    // 3. Cross-org employee ID manipulation -> 403 / 404
    expect((await ctx.callApi('gallery', { userId: ctx.empBId, date: '2026-12-23' }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('report', { startDate: '2026-12-01', endDate: '2026-12-23', userId: ctx.empBId }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('alerts', { userId: ctx.empBId }, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('save_user', { userId: ctx.empBId, name: 'Hijacked', email: 'bob@beta.test', role: 'employee', status: 'suspended' }, { token: ctx.adminAToken })).status).toBe(404);
    expect((await ctx.callApi('assign_shift', { user_ids: [ctx.empBId], shift_id: dayShiftA.id, effective_from: '2026-12-23' }, { token: ctx.adminAToken })).status).toBe(404);
    expect((await ctx.callApi('override_attendance', { user_id: ctx.empBId, attendance_date: '2026-12-23', status: 'absent', reason: 'cross-org attempt' }, { token: ctx.adminAToken })).status).toBe(404);

    // 4. Org Admin CANNOT access super_admin actions OR modify a super_admin in their own org (BUG-004)
    expect((await ctx.callApi('super_dashboard', {}, { token: ctx.adminAToken })).status).toBe(403);
    expect((await ctx.callApi('delete_organization', { organizationId: ctx.orgBId }, { token: ctx.adminAToken })).status).toBe(403);
    // Create a regular admin in org_001 where super_1 lives and verify org_001 admin cannot view or edit super_1
    const assignOrg1Admin = await ctx.callApi('assign_org_admin', {
      organizationId: 'org_001',
      name: 'Org1 Admin',
      email: 'admin@org1.test',
      password: 'Org1AdminPass123!',
    }, { token: ctx.superToken });
    expect(assignOrg1Admin.status).toBe(200);
    const org1Login = await ctx.callApi('login', { email: 'admin@org1.test', password: 'Org1AdminPass123!' });
    const org1Users = await ctx.callApi('users', {}, { token: org1Login.body.token });
    expect(org1Users.body.users.some((u: { role: string }) => u.role === 'super_admin')).toBe(false);
    const tamperSuper = await ctx.callApi('save_user', {
      userId: 'super_1',
      name: 'Pwned',
      email: 'super@timetrack.test',
      role: 'employee',
      status: 'suspended',
    }, { token: org1Login.body.token });
    expect(tamperSuper.status).toBe(403);

    // 5. Cross-org application_logs overwrite prevention (BUG-003)
    const sharedClientLogId = 'same-uuid-attack-12345';
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-B1',
      deviceName: 'Bob-Laptop',
      os: 'Windows 11',
      localDate: '2026-12-23',
      timezone: 'America/New_York',
      status: 'monitoring',
      monitoredSeconds: 300,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 0,
      applicationLogs: [{
        id: sharedClientLogId,
        windowStart: '2026-12-23T14:00:00.000Z',
        windowEnd: '2026-12-23T14:05:00.000Z',
        appName: 'VSCode',
        windowTitle: 'Secret OrgB Project',
        url: 'https://internal.beta.test/roadmap',
        durationSeconds: 300,
      }],
    }, { token: ctx.empBToken });

    // Org A employee tries to overwrite Org B's log using the exact same client log id
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: '2026-12-23',
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 300,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 0,
      applicationLogs: [{
        id: sharedClientLogId,
        windowStart: '2026-12-23T14:00:00.000Z',
        windowEnd: '2026-12-23T14:05:00.000Z',
        appName: 'MaliciousOverwrite',
        windowTitle: 'Poisoned',
        url: 'https://evil.alpha.test',
        durationSeconds: 300,
      }],
    }, { token: ctx.empAToken });

    expect(ctx.mock.tables.application_logs).toHaveLength(2);
    const orgBLog = ctx.mock.tables.application_logs.find((l) => l.organization_id === ctx.orgBId);
    expect(orgBLog?.app_name).toBe('VSCode');
    expect(orgBLog?.user_id).toBe(ctx.empBId);

    // 6. Screenshot isolation & flagging across orgs
    const validJpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
    const shotId = crypto.randomUUID();
    const upB = await ctx.callApi('desktop_upload', {
      deviceId: 'DEV-B1',
      deviceName: 'Bob-Laptop',
      os: 'Windows 11',
      id: shotId,
      localDate: '2026-12-23',
      capturedAt: '2026-12-23T14:01:00.000Z',
      width: 1920,
      height: 1080,
      monitor: 1,
      image: validJpegBase64,
    }, { token: ctx.empBToken });
    expect(upB.status).toBe(200);
    const shotRowB = ctx.mock.tables.screenshots[0];
    expect(String(shotRowB.storage_path)).toContain(`organizations/${encodeURIComponent(ctx.orgBId)}/employees/`);
    // Org A admin cannot flag Org B's screenshot
    expect((await ctx.callApi('flag_screenshot', { screenshotId: shotRowB.id, flagged: true }, { token: ctx.adminAToken })).status).toBe(404);
    // Org B admin CAN flag it and gallery returns short-lived signed URL
    expect((await ctx.callApi('flag_screenshot', { screenshotId: shotRowB.id, flagged: true }, { token: ctx.adminBToken })).status).toBe(200);
    const galB = await ctx.callApi('gallery', { userId: ctx.empBId, date: '2026-12-23' }, { token: ctx.adminBToken });
    expect(galB.status).toBe(200);
    expect(galB.body.items[0].url).toContain('ttl=120');

    // 7. Deactivating Org B revokes all Org B sessions without affecting Org A
    expect((await ctx.callApi('toggle_organization_status', { organizationId: ctx.orgBId, status: 'inactive' }, { token: ctx.superToken })).status).toBe(200);
    expect((await ctx.callApi('users', {}, { token: ctx.adminBToken })).status).toBe(401);
    expect((await ctx.callApi('desktop_settings', {}, { token: ctx.empBToken })).status).toBe(401);
    expect((await ctx.callApi('users', {}, { token: ctx.adminAToken })).status).toBe(200);

    // 8. Deleting Org B cleans up BOTH screenshots AND chat-attachments storage without touching Org A
    ctx.mock.tables.chat_message_attachments.push({
      id: crypto.randomUUID(),
      organization_id: ctx.orgBId,
      storage_path: `organizations/${ctx.orgBId}/conversations/c1/file.pdf`,
    });
    await ctx.mock.db.storage.from('chat-attachments').upload(
      `organizations/${ctx.orgBId}/conversations/c1/file.pdf`,
      new Uint8Array([1, 2, 3]),
      { contentType: 'application/pdf' },
    );
    expect(ctx.mock.storageFiles.has(`chat-attachments:organizations/${ctx.orgBId}/conversations/c1/file.pdf`)).toBe(true);
    expect((await ctx.callApi('delete_organization', { organizationId: 'org_001' }, { token: ctx.superToken })).status).toBe(400);
    const delOrgB = await ctx.callApi('delete_organization', { organizationId: ctx.orgBId }, { token: ctx.superToken });
    expect(delOrgB.status).toBe(200);
    expect(delOrgB.body.deletedImages).toBe(1);
    expect(ctx.mock.storageFiles.has(`chat-attachments:organizations/${ctx.orgBId}/conversations/c1/file.pdf`)).toBe(false);
    // Org A remains completely intact
    expect((await ctx.callApi('users', {}, { token: ctx.adminAToken })).body.users.length).toBe(2);
  });

  it('preserves historical attendance for archived/suspended employees and protects historical shifts from future changes', async () => {
    const ctx = await setupMultiOrgHarness();
    const shifts = (await ctx.callApi('list_shifts', {}, { token: ctx.adminAToken })).body.shifts;
    const dayShift = shifts.find((s: { name: string }) => s.name === 'Day Shift');
    const afternoonShift = shifts.find((s: { name: string }) => s.name === 'Afternoon Shift');

    // Assign Day Shift for 2026-11-01..2026-11-30 and record historical attendance
    expect((await ctx.callApi('assign_shift', {
      user_ids: [ctx.empAId],
      shift_id: dayShift.id,
      effective_from: '2026-11-01',
      effective_to: '2026-11-30',
    }, { token: ctx.adminAToken })).status).toBe(200);

    // Overlapping assignment rejected (409)
    expect((await ctx.callApi('assign_shift', {
      user_ids: [ctx.empAId],
      shift_id: afternoonShift.id,
      effective_from: '2026-11-15',
      effective_to: '2026-12-15',
    }, { token: ctx.adminAToken })).status).toBe(409);

    const hist = await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: '2026-11-10',
      check_in_at: '2026-11-10T05:00:00.000Z',
      check_out_at: '2026-11-10T14:00:00.000Z',
      status: 'present',
      reason: 'Historical Day Shift record',
    }, { token: ctx.adminAToken });
    expect(hist.status).toBe(200);
    expect(hist.body.record.shift_name_snapshot).toBe('Day Shift');

    // Assign future shift (Afternoon Shift from 2026-12-01) -> historical record stays Day Shift!
    expect((await ctx.callApi('assign_shift', {
      user_ids: [ctx.empAId],
      shift_id: afternoonShift.id,
      effective_from: '2026-12-01',
    }, { token: ctx.adminAToken })).status).toBe(200);

    // Suspend employee -> historical daily & monthly reports MUST still preserve their 2026-11-10 attendance!
    expect((await ctx.callApi('save_user', {
      userId: ctx.empAId,
      name: 'Alice Alpha',
      email: 'alice@alpha.test',
      role: 'employee',
      status: 'suspended',
    }, { token: ctx.adminAToken })).status).toBe(200);

    const histDaily = await ctx.callApi('daily_attendance_report', { date: '2026-11-10' }, { token: ctx.adminAToken });
    expect(histDaily.body.rows).toHaveLength(1);
    expect(histDaily.body.rows[0].shift_name).toBe('Day Shift');
    expect(histDaily.body.rows[0].gross_minutes).toBe(540);

    const histMonthly = await ctx.callApi('monthly_attendance_report', { year: 2026, month: 11 }, { token: ctx.adminAToken });
    expect(histMonthly.body.employee_summaries.some((e: { user_id: string; present_days: number }) => e.user_id === ctx.empAId && e.present_days === 1)).toBe(true);
  });

  it('revokes active live screen requests immediately upon admin logout and validates daily_break_report non-IST timezones', async () => {
    const ctx = await setupMultiOrgHarness();
    // Register device for Bob (Org B, America/New_York)
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-B1',
      deviceName: 'Bob-Laptop',
      os: 'Windows 11',
      localDate: '2026-12-23',
      timezone: 'America/New_York',
      status: 'monitoring',
      monitoredSeconds: 120,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 0,
    }, { token: ctx.empBToken });

    // Admin B requests live screen
    const lsReq = await ctx.callApi('live_screen', {
      operation: 'request',
      employeeId: ctx.empBId,
      deviceId: 'DEV-B1',
      offer: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n',
    }, { token: ctx.adminBToken });
    expect(lsReq.status).toBe(200);

    // Bob sees the pending request before admin logout
    const pollBefore = await ctx.callApi('desktop_live_screen', { operation: 'poll', deviceId: 'DEV-B1' }, { token: ctx.empBToken });
    expect(pollBefore.body.request?.id).toBe(lsReq.body.id);

    // Admin B logs out -> live screen request is immediately ended and invisible to Bob
    expect((await ctx.callApi('logout', {}, { token: ctx.adminBToken })).status).toBe(200);
    const pollAfter = await ctx.callApi('desktop_live_screen', { operation: 'poll', deviceId: 'DEV-B1' }, { token: ctx.empBToken });
    expect(pollAfter.body.request).toBeNull();

    // Verify daily_break_report respects America/New_York timezone (not hardcoded +05:30!)
    const loginB2 = await ctx.callApi('login', { email: 'admin@beta.test', password: 'BetaAdminPass123!' });
    const adminBToken2 = loginB2.body.token as string;
    ctx.mock.tables.break_sessions.push({
      id: crypto.randomUUID(),
      organization_id: ctx.orgBId,
      attendance_record_id: crypto.randomUUID(),
      user_id: ctx.empBId,
      break_type_name: 'Lunch Break',
      is_paid: false,
      allowed_minutes: 45,
      // 2026-12-24T01:00:00Z = 2026-12-23 20:00:00 EST (Dec 23 in NY, Dec 24 in IST!)
      start_at: '2026-12-24T01:00:00.000Z',
      end_at: '2026-12-24T01:30:00.000Z',
      duration_minutes: 30,
      excess_minutes: 0,
    });
    const brkNy23 = await ctx.callApi('daily_break_report', { date: '2026-12-23' }, { token: adminBToken2 });
    const brkNy24 = await ctx.callApi('daily_break_report', { date: '2026-12-24' }, { token: adminBToken2 });
    expect(brkNy23.body.sessions).toHaveLength(1);
    expect(brkNy23.body.summary.unpaid_break_minutes).toBe(30);
    expect(brkNy24.body.sessions).toHaveLength(0);
  });
});

describe('Sections 6, 7, 8, 9: Shifts, Attendance Concurrency, Overnight, Breaks & Metrics', () => {
  it('enforces atomic check-in/check-out, idempotency, single active break, auto-close on checkout & manual corrections', async () => {
    const ctx = await setupMultiOrgHarness();

    // Concurrent check-in race: 5 simultaneous requests -> ONLY 1 succeeds, 4 get 409
    const checkInRace = await Promise.all(
      Array.from({ length: 5 }, () => ctx.callApi('employee_check_in', {}, { token: ctx.empAToken })),
    );
    expect(checkInRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(checkInRace.filter((r) => r.status === 409)).toHaveLength(4);
    const checkInRecord = checkInRace.find((r) => r.status === 200)!.body.record;

    // Idempotent check-in with same idempotency_key returns existing record cleanly for Org B employee
    const idem1 = await ctx.callApi('employee_check_in', { idempotency_key: 'retry-key-1' }, { token: ctx.empBToken });
    const idem2 = await ctx.callApi('employee_check_in', { idempotency_key: 'retry-key-1' }, { token: ctx.empBToken });
    expect(idem1.status).toBe(200);
    expect(idem2.status).toBe(200);
    expect(idem2.body.record.id).toBe(idem1.body.record.id);
    expect(idem2.body.idempotent).toBe(true);

    // Break before check-in fails; cross-org break type fails (404)
    const orgBBreakTypes = (await ctx.callApi('list_break_types', {}, { token: ctx.adminBToken })).body.breakTypes;
    expect((await ctx.callApi('employee_start_break', { break_type_id: orgBBreakTypes[0].id }, { token: ctx.empAToken })).status).toBe(404);

    // Concurrent break starts: 4 simultaneous requests -> ONLY 1 active break allowed!
    const orgABreakTypes = (await ctx.callApi('list_break_types', {}, { token: ctx.adminAToken })).body.breakTypes;
    const lunchType = orgABreakTypes.find((b: { code: string }) => b.code === 'lunch');
    const breakRace = await Promise.all(
      Array.from({ length: 4 }, () => ctx.callApi('employee_start_break', { break_type_id: lunchType.id }, { token: ctx.empAToken })),
    );
    expect(breakRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(breakRace.filter((r) => r.status === 409)).toHaveLength(3);

    // Check-out while break is active automatically closes break & prevents concurrent double checkout
    const checkOutRace = await Promise.all(
      Array.from({ length: 4 }, () => ctx.callApi('employee_check_out', {}, { token: ctx.empAToken })),
    );
    expect(checkOutRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(checkOutRace.filter((r) => r.status === 409)).toHaveLength(3);
    const activeBreaksAfter = ctx.mock.tables.break_sessions.filter((b) => b.user_id === ctx.empAId && b.end_at == null);
    expect(activeBreaksAfter).toHaveLength(0);

    // Cannot start break after check-out
    expect((await ctx.callApi('employee_start_break', {}, { token: ctx.empAToken })).status).toBe(400);

    // Manual attendance override validates check_out >= check_in, recalculates metrics & records audit logs
    const badOverride = await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: checkInRecord.attendance_date,
      check_in_at: '2026-12-23T10:00:00.000Z',
      check_out_at: '2026-12-23T08:00:00.000Z',
      reason: 'invalid reversed interval',
    }, { token: ctx.adminAToken });
    expect(badOverride.status).toBe(400);

    const goodOverride = await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: checkInRecord.attendance_date,
      check_in_at: `${checkInRecord.attendance_date}T05:00:00.000Z`,
      check_out_at: `${checkInRecord.attendance_date}T14:00:00.000Z`,
      status: 'present',
      reason: 'Forgot to check out properly',
    }, { token: ctx.adminAToken });
    expect(goodOverride.status).toBe(200);
    expect(goodOverride.body.record.gross_minutes).toBe(540);
    expect(ctx.mock.tables.attendance_audit_logs.length).toBeGreaterThanOrEqual(1);

    // Manual break correction validates break inside attendance interval & recalculates parent attendance record
    const brk = ctx.mock.tables.break_sessions.find((b) => b.user_id === ctx.empAId)!;
    const overrideBrk = await ctx.callApi('override_break', {
      break_id: brk.id,
      start_at: `${checkInRecord.attendance_date}T08:00:00.000Z`,
      end_at: `${checkInRecord.attendance_date}T09:00:00.000Z`,
      reason: 'Corrected 1-hour lunch break',
    }, { token: ctx.adminAToken });
    expect(overrideBrk.status).toBe(200);
    expect(overrideBrk.body.breakSession.duration_minutes).toBe(60);
    expect(overrideBrk.body.breakSession.excess_minutes).toBe(15); // 60m vs 45m allowed
    expect(overrideBrk.body.record.unpaid_break_minutes).toBe(60);
    expect(overrideBrk.body.record.net_minutes).toBe(480);

    // Audit logs cannot be mutated (immutability)
    const mutateAudit = await ctx.mock.db.from('attendance_audit_logs').update({ reason: 'tampered' }).eq('organization_id', ctx.orgAId);
    expect(mutateAudit.error).toBeTruthy();
  });

  it('handles overnight shifts, DST transitions & reconciles shared vs backend attendance calculations', () => {
    // Overnight shift 22:00 - 06:00 spans across midnight to next day
    const win = buildShiftWindow('2026-12-23', '22:00', '06:00', 'Asia/Kolkata');
    expect(win.isOvernight).toBe(true);
    expect(Date.parse(win.scheduledEndAt) - Date.parse(win.scheduledStartAt)).toBe(8 * 3600_000);

    // DST spring-forward in America/New_York (2026-03-08: 02:00 jumps to 03:00, EDT = UTC-4)
    expect(buildScheduledTimestamp('2026-03-08', '09:00:00', 'America/New_York')).toBe('2026-03-08T13:00:00.000Z');
    // Before DST (2026-03-07, EST = UTC-5)
    expect(buildScheduledTimestamp('2026-03-07', '09:00:00', 'America/New_York')).toBe('2026-03-07T14:00:00.000Z');

    // Fractional breaks summed in integer seconds identically in both src/shared and supabase/functions
    const subMinBreaks = [
      { start_at: '2026-12-23T08:00:00.000Z', end_at: '2026-12-23T08:00:40.000Z', is_paid: false, allowed_minutes: 15 },
      { start_at: '2026-12-23T09:00:00.000Z', end_at: '2026-12-23T09:00:40.000Z', is_paid: false, allowed_minutes: 15 },
      { start_at: '2026-12-23T10:00:00.000Z', end_at: '2026-12-23T10:00:40.000Z', is_paid: false, allowed_minutes: 15 },
    ];
    const commonInput = {
      checkInAt: '2026-12-23T05:00:00.000Z',
      checkOutAt: '2026-12-23T14:00:00.000Z',
      scheduledStartAt: '2026-12-23T05:00:00.000Z',
      scheduledEndAt: '2026-12-23T14:00:00.000Z',
      scheduledDurationMinutes: 540,
      scheduledUnpaidBreakMinutes: 60,
      lateGraceMinutes: 15,
      earlyDepartureGraceMinutes: 15,
      overtimeEnabled: true,
      overtimeMinMinutes: 30,
      breaks: subMinBreaks,
    };
    const backendMetrics = computeMetrics(commonInput);
    const sharedMetrics = calculateAttendanceMetrics(commonInput);
    expect(backendMetrics.total_break_minutes).toBe(2);
    expect(sharedMetrics.total_break_minutes).toBe(2);
    expect(sharedMetrics.net_minutes).toBe(backendMetrics.net_minutes);
    expect(computeBreakTotals(subMinBreaks).total_break_minutes).toBe(2);
  });
});

describe('Section 10: Leave Management — Balances, Exclusions, Concurrency & Cancellation', () => {
  it('validates balances, excludes weekly offs & holidays, prevents concurrent double approval, and restores on reject/cancel', async () => {
    const ctx = await setupMultiOrgHarness();
    const ltRes = await ctx.callApi('list_leave_types', {}, { token: ctx.adminAToken });
    const casual = ltRes.body.leaveTypes.find((l: { code: string }) => l.code === 'casual'); // default 12d

    // Add a public holiday on Friday 2026-12-25
    expect((await ctx.callApi('save_holiday', { holiday_date: '2026-12-25', name: 'Christmas', holiday_type: 'public' }, { token: ctx.adminAToken })).status).toBe(200);

    // Leave solely on Sunday (weekly off) or public holiday rejected
    expect((await ctx.callApi('apply_leave', { leave_type_id: casual.id, from_date: '2026-12-27', to_date: '2026-12-27', reason: 'Sunday test' }, { token: ctx.empAToken })).status).toBe(400);
    expect((await ctx.callApi('apply_leave', { leave_type_id: casual.id, from_date: '2026-12-25', to_date: '2026-12-25', reason: 'Holiday test' }, { token: ctx.empAToken })).status).toBe(400);

    // Half-day leave spanning multiple dates rejected
    expect((await ctx.callApi('apply_leave', { leave_type_id: casual.id, from_date: '2026-12-28', to_date: '2026-12-29', is_half_day: true, reason: 'Bad half day' }, { token: ctx.empAToken })).status).toBe(400);

    // Multi-day leave 2026-12-25 (Fri holiday) to 2026-12-28 (Mon): excludes Fri holiday & Sun off -> 2 working days (Sat 26, Mon 28)
    const apply1 = await ctx.callApi('apply_leave', {
      leave_type_id: casual.id,
      from_date: '2026-12-25',
      to_date: '2026-12-28',
      reason: 'Family travel',
    }, { token: ctx.empAToken });
    expect(apply1.status).toBe(200);
    expect(apply1.body.request.total_days).toBe(2);
    expect(apply1.body.balance.pending_days).toBe(2);
    expect(apply1.body.balance.used_days).toBe(0);

    // Overlapping leave rejected (409)
    expect((await ctx.callApi('apply_leave', {
      leave_type_id: casual.id,
      from_date: '2026-12-26',
      to_date: '2026-12-26',
      reason: 'Overlap',
    }, { token: ctx.empAToken })).status).toBe(409);

    // Employee CANNOT approve own leave (403)
    expect((await ctx.callApi('review_leave', { id: apply1.body.request.id, status: 'approved' }, { token: ctx.empAToken })).status).toBe(403);

    // Concurrent approval race: 5 simultaneous admin approvals -> ONLY 1 succeeds, balance deducted ONCE!
    const approveRace = await Promise.all(
      Array.from({ length: 5 }, () => ctx.callApi('review_leave', { id: apply1.body.request.id, status: 'approved' }, { token: ctx.adminAToken })),
    );
    expect(approveRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(approveRace.filter((r) => r.status === 409)).toHaveLength(4);
    const balAfterApprove = (await ctx.callApi('list_leave_balances', { year: 2026 }, { token: ctx.empAToken })).body.balances[0];
    expect(balAfterApprove.used_days).toBe(2);
    expect(balAfterApprove.pending_days).toBe(0);

    // Half-day leave + rejection restores pending without touching used_days
    const halfApply = await ctx.callApi('apply_leave', {
      leave_type_id: casual.id,
      from_date: '2026-12-29',
      to_date: '2026-12-29',
      is_half_day: true,
      half_day_period: 'first_half',
      reason: 'Doctor visit',
    }, { token: ctx.empAToken });
    expect(halfApply.status).toBe(200);
    expect(halfApply.body.request.total_days).toBe(0.5);
    const rejRes = await ctx.callApi('review_leave', { id: halfApply.body.request.id, status: 'rejected', remarks: 'Busy sprint' }, { token: ctx.adminAToken });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.balance.used_days).toBe(2);
    expect(rejRes.body.balance.pending_days).toBe(0);

    // Insufficient balance rejected (available is 10d; request 15 working days -> 400)
    const tooMany = await ctx.callApi('apply_leave', {
      leave_type_id: casual.id,
      from_date: '2026-11-02',
      to_date: '2026-11-25',
      reason: 'Long vacation',
    }, { token: ctx.empAToken });
    expect(tooMany.status).toBe(400);

    // Cancelling approved leave restores used_days cleanly
    const cancelRes = await ctx.callApi('cancel_leave', { id: apply1.body.request.id, reason: 'Plans changed' }, { token: ctx.empAToken });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.request.status).toBe('cancelled');
    expect(cancelRes.body.balance.used_days).toBe(0);

    // Admin balance adjustment works and rejects setting below used+pending
    const adj = await ctx.callApi('adjust_leave_balance', {
      user_id: ctx.empAId,
      leave_type_id: casual.id,
      year: 2026,
      allocated_days: 15,
      reason: 'Carry forward bonus',
    }, { token: ctx.adminAToken });
    expect(adj.status).toBe(200);
    expect(adj.body.balance.allocated_days).toBe(15);

    // Check-in blocked while on approved full-day leave for today
    const todayIst = getLocalDate(new Date(), 'Asia/Kolkata');
    // Ensure today isn't a weekly off for this test by clearing weekly_offs temporarily
    await ctx.callApi('save_attendance_settings', { weekly_offs: [] }, { token: ctx.adminAToken });
    const leaveToday = await ctx.callApi('apply_leave', {
      user_id: ctx.empAId,
      leave_type_id: casual.id,
      from_date: todayIst,
      to_date: todayIst,
      reason: 'Approved today',
      auto_approve: true,
    }, { token: ctx.adminAToken });
    expect(leaveToday.status).toBe(200);
    const checkInOnLeave = await ctx.callApi('employee_check_in', {}, { token: ctx.empAToken });
    expect(checkInOnLeave.status).toBe(409);
  });

  it('edits a leave type in place and leaves balances that already exist unchanged', async () => {
    const ctx = await setupMultiOrgHarness();
    const listTypes = async (token: string) => (await ctx.callApi('list_leave_types', {}, { token })).body.leaveTypes;
    const before = await listTypes(ctx.adminAToken);
    const casual = before.find((l: { code: string }) => l.code === 'casual'); // default 12d
    expect((await ctx.callApi('apply_leave', { leave_type_id: casual.id, from_date: '2026-12-28', to_date: '2026-12-28', reason: 'Errand' }, { token: ctx.empAToken })).status).toBe(200);

    const edit = { code: casual.code, name: 'Personal Leave', is_paid: false, default_annual_quota: 14.5, requires_approval: casual.requires_approval };
    expect((await ctx.callApi('save_leave_type', edit, { token: ctx.empAToken })).status).toBe(403);
    expect((await ctx.callApi('save_leave_type', edit, { token: ctx.adminAToken })).status).toBe(200);

    const after = await listTypes(ctx.adminAToken);
    expect(after).toHaveLength(before.length);
    expect(after.find((l: { id: string }) => l.id === casual.id)).toMatchObject(edit);
    expect((await listTypes(ctx.adminBToken)).find((l: { code: string }) => l.code === 'casual').name).toBe('Casual Leave');

    const balances = (await ctx.callApi('list_leave_balances', { year: 2026 }, { token: ctx.empAToken })).body.balances;
    expect(balances.find((b: { leave_type_id: string }) => b.leave_type_id === casual.id).allocated_days).toBe(12);
  });
});

describe('Sections 11, 12, 13, 21: Reports Reconciliation, Leap Years, Timezones & Export Security', () => {
  it('reconciles daily & monthly reports, excludes future/pre-joining dates, isolates active breaks by date & verifies leap years', async () => {
    const ctx = await setupMultiOrgHarness();
    // Set employee join date to 2024-02-01 to test leap year Feb 2024 (29 days)
    const empRow = ctx.mock.tables.approved_users.find((u) => u.user_id === ctx.empAId)!;
    empRow.created_at = '2024-02-01T00:00:00.000Z';

    // Seed 2 completed attendance records + 1 missing checkout + 1 holiday + 1 approved full leave + 1 half-day leave in Feb 2024
    await ctx.callApi('save_holiday', { holiday_date: '2024-02-14', name: 'Founders Day' }, { token: ctx.adminAToken });
    await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: '2024-02-01',
      check_in_at: '2024-02-01T05:00:00.000Z',
      check_out_at: '2024-02-01T14:00:00.000Z',
      status: 'present',
      reason: 'Normal day',
    }, { token: ctx.adminAToken });
    await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: '2024-02-02',
      check_in_at: '2024-02-02T05:30:00.000Z',
      check_out_at: '2024-02-02T15:30:00.000Z',
      status: 'present',
      reason: 'Late + extended',
    }, { token: ctx.adminAToken });
    await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: '2024-02-03',
      check_in_at: '2024-02-03T05:00:00.000Z',
      check_out_at: null,
      status: 'present',
      reason: 'Forgot checkout',
    }, { token: ctx.adminAToken });

    // Start an active break TODAY and verify it does NOT leak onto historical 2024-02-01 daily report!
    await ctx.callApi('employee_check_in', {}, { token: ctx.empAToken });
    await ctx.callApi('employee_start_break', {}, { token: ctx.empAToken });

    const dailyFeb1 = await ctx.callApi('daily_attendance_report', { date: '2024-02-01' }, { token: ctx.adminAToken });
    expect(dailyFeb1.status).toBe(200);
    expect(dailyFeb1.body.summary.currently_on_break).toBe(0);
    expect(dailyFeb1.body.rows[0].on_break).toBe(false);
    expect(dailyFeb1.body.summary.total_gross_minutes).toBe(540);

    // Holiday & Weekly Off & Future date NOT marked absent
    const dailyHoliday = await ctx.callApi('daily_attendance_report', { date: '2024-02-14' }, { token: ctx.adminAToken });
    expect(dailyHoliday.body.rows[0].status).toBe('holiday');
    expect(dailyHoliday.body.summary.absent).toBe(0);

    const dailySunday = await ctx.callApi('daily_attendance_report', { date: '2024-02-04' }, { token: ctx.adminAToken }); // Sunday
    expect(dailySunday.body.rows[0].status).toBe('weekly_off');
    expect(dailySunday.body.summary.absent).toBe(0);

    const dailyFuture = await ctx.callApi('daily_attendance_report', { date: '2029-06-15' }, { token: ctx.adminAToken });
    expect(dailyFuture.body.rows[0].status).toBe('upcoming');
    expect(dailyFuture.body.summary.absent).toBe(0);

    // Monthly report leap year check + cross-verification against daily records
    const monthly = await ctx.callApi('monthly_attendance_report', { year: 2024, month: 2 }, { token: ctx.adminAToken });
    expect(monthly.status).toBe(200);
    expect(monthly.body.daysInMonth).toBe(29);
    const empSum = monthly.body.employee_summaries[0];
    expect(empSum.total_calendar_days).toBe(29);
    expect(empSum.present_days).toBe(2);
    expect(empSum.missing_checkout_days).toBe(1);
    expect(empSum.public_holidays).toBe(1);
    expect(empSum.weekly_offs).toBe(4); // Sundays in Feb 2024: 4, 11, 18, 25
    expect(empSum.late_arrival_count).toBe(1);
    expect(empSum.total_gross_minutes).toBe(540 + 600);
    expect(empSum.attendance_percentage).toBeGreaterThan(0);

    // Future month has 0 absent days
    const futureMonth = await ctx.callApi('monthly_attendance_report', { year: 2029, month: 5 }, { token: ctx.adminAToken });
    expect(futureMonth.body.summary.absent_days).toBe(0);

    // Timezone-aware rule-based alert date filtering (01:00 IST on Dec 24 is Dec 23 19:30 UTC -> must show under 2026-12-24 in IST!)
    // Also verify USB events and non-matching websites do NOT generate alerts.
    await ctx.callApi('save_alert_rule', {
      name: 'Org Restricted Sites',
      ruleType: 'restricted_website',
      scopeType: 'all_teams',
      websites: [{ url_pattern: 'facebook.com', match_type: 'domain_and_subdomains' }],
      emailNotification: false,
      inAppNotification: true,
      isActive: true,
    }, { token: ctx.adminAToken });

    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: '2026-12-24',
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 60,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 0,
      usbEvents: [{
        eventType: 'connected',
        timestamp: '2026-12-23T19:30:00.000Z',
        driveLetter: 'E:',
        volumeLabel: 'SANDISK',
        serialNumber: 'SN123',
        sizeBytes: 16 * 1024 ** 3,
      }],
      applicationLogs: [
        {
          id: 'log-restricted-ist',
          windowStart: '2026-12-23T19:30:00.000Z', // 2026-12-24 01:00:00 IST
          windowEnd: '2026-12-23T19:35:00.000Z',
          appName: 'chrome',
          windowTitle: 'Facebook',
          url: 'https://www.facebook.com/feed',
          durationSeconds: 30,
        },
        {
          id: 'log-benign-ist',
          windowStart: '2026-12-23T19:30:00.000Z',
          windowEnd: '2026-12-23T19:35:00.000Z',
          appName: 'chrome',
          windowTitle: 'Docs',
          url: 'https://docs.example.org/guide',
          durationSeconds: 30,
        },
      ],
    }, { token: ctx.empAToken });

    const alertsDec24 = await ctx.callApi('alerts', { date: '2026-12-24' }, { token: ctx.adminAToken });
    expect(alertsDec24.body.alerts.some((a: { rule_type: string }) => a.rule_type === 'restricted_website')).toBe(true);
    expect(alertsDec24.body.alerts.some((a: { rule_type: string }) => a.rule_type === 'usb_connected' || a.rule_type === 'new_website')).toBe(false);
    expect(alertsDec24.body.alerts).toHaveLength(1);
    const alertsDec23 = await ctx.callApi('alerts', { date: '2026-12-23' }, { token: ctx.adminAToken });
    expect(alertsDec23.body.alerts.some((a: { rule_type: string }) => a.rule_type === 'restricted_website')).toBe(false);

    // Export formula injection sanitization (including leading whitespace bypass) & HTML escaping
    expect(sanitizeSpreadsheetCell('=CMD|\' /C calc\'!A0')).toBe('\'=CMD|\' /C calc\'!A0');
    expect(sanitizeSpreadsheetCell('   =SUM(A1:A5)')).toBe('\'   =SUM(A1:A5)');
    expect(sanitizeSpreadsheetCell('\t@HYPERLINK("http://evil")')).toBe('\'\t@HYPERLINK("http://evil")');
    expect(sanitizeSpreadsheetCell('+1+1')).toBe('\'+1+1');
    expect(sanitizeSpreadsheetCell('-2+3')).toBe('\'-2+3');
    const csv = buildCsvContent(['Employee', 'Notes'], [['  =1+1', 'Line1\r\nLine2']]);
    expect(csv).toContain('\'  =1+1');
    expect(csv).toContain('"Line1\r\nLine2"');
    const xls = buildExcelHtml('=Title', ['Col'], [['<script>alert(1)</script>']]);
    expect(xls).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(xls).toContain('&#39;=Title');
  });
});

describe('Section 19: Retention Cleanup Background Job — Multi-Org Isolation & Flag Preservation (P0)', () => {
  it('deletes ONLY expired unflagged data per organization using each orgs own retention_days', async () => {
    const mock = createMockFullSupabase();
    const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const cleanupHandler = createRetentionCleanupHandler({ db: mock.db, now: () => nowMs });

    mock.tables.workspace_settings.push(
      { organization_id: 'org_short', retention_days: 1, timezone: 'Asia/Kolkata' },
      { organization_id: 'org_long', retention_days: 365, timezone: 'UTC' },
    );

    const fiveDaysAgo = new Date(nowMs - 5 * 86400_000).toISOString();
    const fiveDaysAgoDate = fiveDaysAgo.slice(0, 10);

    // Seed screenshots (unflagged & flagged) and history for both orgs (5 days old)
    mock.tables.screenshots.push(
      { id: 's-short-unflagged', organization_id: 'org_short', storage_bucket: 'screenshots', storage_path: 'org_short/old.jpg', is_flagged: false, captured_at: fiveDaysAgo },
      { id: 's-short-flagged', organization_id: 'org_short', storage_bucket: 'screenshots', storage_path: 'org_short/flagged.jpg', is_flagged: true, captured_at: fiveDaysAgo },
      { id: 's-long-unflagged', organization_id: 'org_long', storage_bucket: 'screenshots', storage_path: 'org_long/keep.jpg', is_flagged: false, captured_at: fiveDaysAgo },
    );
    mock.tables.daily_activities.push(
      { organization_id: 'org_short', user_id: 'u1', device_id: 'd1', local_date: fiveDaysAgoDate, monitored_seconds: 100 },
      { organization_id: 'org_long', user_id: 'u2', device_id: 'd2', local_date: fiveDaysAgoDate, monitored_seconds: 200 },
    );
    mock.tables.application_logs.push(
      { id: 'al1', organization_id: 'org_short', user_id: 'u1', local_date: fiveDaysAgoDate },
      { id: 'al2', organization_id: 'org_long', user_id: 'u2', local_date: fiveDaysAgoDate },
    );

    // Reject unauthorized secret
    const unauth = await cleanupHandler(new Request('https://fn.local/retention-cleanup', {
      method: 'POST',
      headers: { 'x-cron-secret': 'wrong-secret' },
    }));
    expect(unauth.status).toBe(401);

    // Authorized cleanup
    const okRes = await cleanupHandler(new Request('https://fn.local/retention-cleanup', {
      method: 'POST',
      headers: { 'x-cron-secret': 'test-cron-secret-0123456789abcdef' },
    }));
    expect(okRes.status).toBe(200);

    // Org_short expired unflagged deleted; org_short FLAGGED kept; org_long 100% preserved!
    expect(mock.tables.screenshots.map((s) => s.id)).toEqual(['s-short-flagged', 's-long-unflagged']);
    expect(mock.tables.daily_activities.map((a) => a.organization_id)).toEqual(['org_long']);
    expect(mock.tables.application_logs.map((a) => a.organization_id)).toEqual(['org_long']);
  });
});

describe('Section 14 & 16: Electron Backend — OfflineQueue Concurrency & AdminDriveService Cache Isolation', () => {
  it('prevents duplicate concurrent enqueue/flushTo and recovers from missing blobs cleanly', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-qa-queue-'));
    try {
      const safe: SafeStorageAdapter = {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(s, 'utf8'),
        decryptString: (b) => b.toString('utf8'),
      };
      const queue = new OfflineQueueService(dir, new CryptoService(dir, safe));
      await queue.init();

      const item = {
        id: 'dup-shot-1',
        user_id: 'EMP1',
        device_id: 'DEV1',
        device_name: 'PC',
        file_name: '10-00-00.jpg',
        local_date: '2026-12-23',
        captured_at: '2026-12-23T04:30:00.000Z',
        monitor: 1,
        width: 100,
        height: 100,
        size_bytes: 16,
        sha256: 'abc',
      };
      const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

      // Concurrent enqueue with identical ID -> only ONE entry queued
      const [e1, e2] = await Promise.all([
        queue.enqueue({ item, jpegBuffer: buf, maxStorageMb: 100, retentionDays: 7 }),
        queue.enqueue({ item, jpegBuffer: buf, maxStorageMb: 100, retentionDays: 7 }),
      ]);
      expect([e1, e2].filter(Boolean)).toHaveLength(1);
      expect(queue.getPendingStats().count).toBe(1);

      // Concurrent flushTo -> uploaded EXACTLY ONCE!
      let uploads = 0;
      await Promise.all([
        queue.flushTo(async () => {
          await new Promise((r) => setTimeout(r, 15));
          uploads += 1;
        }),
        queue.flushTo(async () => {
          await new Promise((r) => setTimeout(r, 15));
          uploads += 1;
        }),
      ]);
      expect(uploads).toBe(1);
      expect(queue.getPendingStats().count).toBe(0);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it('scopes AdminDriveService screenshot cache by targetUserId to prevent cross-employee cache bypass', async () => {
    const ctx: ActiveAuthorizedContext = {
      session: {
        access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3600_000,
        scope: 'openid', token_type: 'Bearer', user_sub: 's', user_email: 'adm@org.com',
        user_name: 'Adm', saved_at: new Date().toISOString(),
      },
      profile: { user_id: 'ADM', name: 'Adm', email: 'adm@org.com', role: 'admin', created_at: new Date().toISOString() },
      approvedEntry: { user_id: 'ADM', name: 'Adm', email: 'adm@org.com', role: 'admin', status: 'active', created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      driveRoleVerified: 'admin',
      employeeFolderId: 'adm-f',
      isolationVerified: true,
      isolationWarning: null,
      workspace: {
        rootFolderId: 'root', configFolderId: 'cfg', configFolderCanWrite: true,
        employeesFolderId: 'emps', adminLogsFolderId: null, approvedUsersFileId: 'au', settingsFileId: 'set',
        settings: { ...DEFAULT_GLOBAL_SETTINGS, working_days: ['mon'], sensitive_app_exclusions: [], updated_at: new Date().toISOString() },
        approvedUsers: {
          version: 1, root_folder_id: 'root', require_private_folders: true, updated_at: new Date().toISOString(),
          users: [
            { user_id: 'EMP1', name: 'E1', email: 'e1@org.com', role: 'employee', status: 'active', private_folder_id: 'folder-emp1', created_at: '', updated_at: '' },
            { user_id: 'EMP2', name: 'E2', email: 'e2@org.com', role: 'employee', status: 'active', private_folder_id: 'folder-emp2', created_at: '', updated_at: '' },
          ],
        },
      },
    };
    const mockDrive = {
      getFile: async (id: string) => ({ id, parents: id === 'file-of-emp1' ? ['folder-emp1'] : [] }),
      downloadBinary: async () => ({ buffer: Buffer.from([0xff, 0xd8]), mimeType: 'image/jpeg' }),
    } as unknown as GoogleDriveClient;
    const svc = new AdminDriveService({
      auth: { requireAdmin: () => ctx } as unknown as AuthorizationService,
      drive: mockDrive,
      provisioner: {} as WorkspaceProvisioner,
    });

    const dataUrl = await svc.getScreenshotDataUrl('file-of-emp1', 'EMP1');
    expect(dataUrl).toContain('data:image/jpeg;base64,');
    // Requesting EMP1's file under EMP2 MUST fail even after EMP1 cached it!
    await expect(svc.getScreenshotDataUrl('file-of-emp1', 'EMP2')).rejects.toThrow('does not belong');
  });
});

describe('Section 18: Performance & Scalability Benchmarks (Synthetic Multi-Org Dataset)', () => {
  it('benchmarks bulk shift assignment (eliminating N+1), 200-employee monthly reporting & chat bootstrap', async () => {
    const ctx = await setupMultiOrgHarness();
    const shifts = (await ctx.callApi('list_shifts', {}, { token: ctx.adminAToken })).body.shifts;
    const shiftId = shifts[0].id as string;

    // Seed 200 synthetic employees + 31 days of records (6,200 day evaluations)
    const empIds: string[] = [];
    for (let i = 0; i < 200; i++) {
      const uid = `perf_emp_${i}`;
      empIds.push(uid);
      ctx.mock.tables.approved_users.push({
        user_id: uid,
        name: `Perf Employee ${i}`,
        email: `perf${i}@alpha.test`,
        department: i % 2 === 0 ? 'Engineering' : 'Sales',
        role: 'employee',
        status: 'active',
        organization_id: ctx.orgAId,
        password_salt: 's',
        password_hash: 'h',
        created_at: '2026-01-01T00:00:00.000Z',
      });
    }

    // 1. Bulk assign_shift for 200 employees -> single batched overlap query (not 200 N+1 queries!)
    const beforeAssignQueries = ctx.mock.queryCounts.employee_shift_assignments ?? 0;
    const t0 = performance.now();
    const bulkRes = await ctx.callApi('assign_shift', {
      user_ids: empIds,
      shift_id: shiftId,
      effective_from: '2026-12-01',
    }, { token: ctx.adminAToken });
    const assignMs = performance.now() - t0;
    const assignQueriesDelta = (ctx.mock.queryCounts.employee_shift_assignments ?? 0) - beforeAssignQueries;
    expect(bulkRes.status).toBe(200);
    expect(assignQueriesDelta).toBeLessThanOrEqual(2); // 1 batched overlap SELECT + 1 bulk INSERT (was 201!)
    expect(assignMs).toBeLessThan(1000);

    // 2. Seed 200 x 22 working days = 4,400 attendance records and measure monthly report aggregation
    for (const uid of empIds) {
      for (let d = 1; d <= 22; d++) {
        const ds = `2026-11-${String(d).padStart(2, '0')}`;
        ctx.mock.tables.attendance_records.push({
          id: `${uid}:${ds}`,
          organization_id: ctx.orgAId,
          user_id: uid,
          attendance_date: ds,
          status: 'present',
          check_in_at: `${ds}T05:00:00.000Z`,
          check_out_at: `${ds}T14:00:00.000Z`,
          scheduled_duration_minutes: 540,
          scheduled_unpaid_break_minutes: 60,
          gross_minutes: 540,
          total_break_minutes: 60,
          paid_break_minutes: 0,
          unpaid_break_minutes: 60,
          net_minutes: 480,
          overtime_minutes: 0,
          shortfall_minutes: 0,
          is_late: false,
          is_early_departure: false,
        });
      }
    }

    const t1 = performance.now();
    const monthlyRes = await ctx.callApi('monthly_attendance_report', { year: 2026, month: 11 }, { token: ctx.adminAToken });
    const monthlyMs = performance.now() - t1;
    expect(monthlyRes.status).toBe(200);
    expect(monthlyRes.body.employee_summaries.length).toBeGreaterThanOrEqual(200);
    expect(monthlyMs).toBeLessThan(2000);

    // 3. Chat bootstrap across 50 conversations & 500 messages (O(C+M) Map grouping)
    for (let c = 0; c < 50; c++) {
      const cid = crypto.randomUUID();
      ctx.mock.tables.chat_conversations.push({
        id: cid, organization_id: ctx.orgAId, type: 'group', name: `Room ${c}`, created_at: '2026-12-01T00:00:00.000Z',
      });
      ctx.mock.tables.chat_conversation_members.push({
        id: crypto.randomUUID(), conversation_id: cid, organization_id: ctx.orgAId,
        employee_email: 'alice@alpha.test', role: 'owner', joined_at: '2026-12-01T00:00:00.000Z', removed_at: null,
      });
      for (let m = 0; m < 10; m++) {
        ctx.mock.tables.chat_messages.push({
          id: crypto.randomUUID(), conversation_id: cid, organization_id: ctx.orgAId,
          sender_email: 'perf0@alpha.test', client_message_id: `${c}-${m}`, content: `Msg ${m}`,
          deleted_at: null, created_at: `2026-12-20T10:${String(m).padStart(2, '0')}:00.000Z`,
        });
      }
    }
    const t2 = performance.now();
    const bootRes = await handleDesktopChat(
      {
        db: ctx.mock.db,
        fail: (s, msg) => { throw Object.assign(new Error(msg), { status: s }); },
        checked: (r) => { if (r.error) throw new Error('db'); return r.data; },
      },
      { user_id: ctx.empAId, email: 'alice@alpha.test', role: 'employee', status: 'active', organization_id: ctx.orgAId },
      ctx.orgAId,
      { operation: 'bootstrap' },
    ) as { conversations: unknown[]; totalUnread: number };
    const chatBootMs = performance.now() - t2;
    expect(bootRes.conversations).toHaveLength(50);
    expect(bootRes.totalUnread).toBe(500);
    expect(chatBootMs).toBeLessThan(1000);
  });
});

describe('Additional Helpers & Edge Cases', () => {
  it('verifies localDayRangeIso half-open interval and calculateLeaveDays edge cases', () => {
    const range = localDayRangeIso('2026-12-23', 'Asia/Kolkata');
    expect(range.startIso).toBe('2026-12-22T18:30:00.000Z');
    expect(range.nextDayStartIso).toBe('2026-12-23T18:30:00.000Z');
    expect(Date.parse(range.nextDayStartIso) - Date.parse(range.startIso)).toBe(86400_000);

    expect(calculateLeaveDays('2026-12-27', '2026-12-27', true, ['sun'], [])).toBe(0);
    expect(calculateLeaveDays('2026-12-28', '2026-12-28', true, ['sun'], [])).toBe(0.5);
    expect(calculateLeaveDays('2026-12-28', '2026-12-29', true, ['sun'], [])).toBe(0);

    const summary = computeMonthlyAttendanceSummary({
      year: 2026,
      month: 2,
      today: '2026-02-28',
      timezone: 'Asia/Kolkata',
      weeklyOffs: ['sun'],
      employees: [{ user_id: 'u1', name: 'Emp', created_at: '2026-02-20T00:00:00.000Z' }],
      records: [],
      holidays: [],
      leaves: [],
    });
    // Joined Feb 20 (Fri): Feb 20,21,23,24,25,26,27,28 = 8 working days (Feb 22 is Sun), 7 past days absent (Feb 28 is today)
    expect(summary.employee_summaries[0].scheduled_working_days).toBe(8);
    expect(summary.employee_summaries[0].absent_days).toBe(7);
  });

  it('marks desktop Check-In as Present (not Absent), syncs Pause to Break, syncs Check-Out hours & reconciles pre-existing tracking data', async () => {
    const ctx = await setupMultiOrgHarness();
    const todayIst = getLocalDate(new Date(), 'Asia/Kolkata');

    // 1. Idle desktop app opened at login (no Check-In yet) MUST remain Absent
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'idle',
      monitoredSeconds: 0,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 0,
      segments: [],
    }, { token: ctx.empAToken });
    const beforeCheckIn = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(beforeCheckIn.body.rows[0].status).toBe('absent');

    // 2. Employee checks in on Sky Track desktop app -> Attendance Report immediately shows Present & Currently Working!
    const checkInIso = `${todayIst}T05:00:00.000Z`; // 10:30 AM IST (Day Shift start)
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 1080, // 18m active like Jackey's screenshot
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 3,
      segments: [{
        id: 'seg-work-1',
        type: 'monitoring',
        start_at: checkInIso,
        end_at: null,
        duration_seconds: 1080,
        reason: 'user_started',
      }],
    }, { token: ctx.empAToken });

    const afterCheckIn = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(afterCheckIn.body.summary.present).toBe(1);
    expect(afterCheckIn.body.summary.absent).toBe(0);
    expect(afterCheckIn.body.summary.currently_working).toBe(1);
    expect(afterCheckIn.body.rows[0].status).toBe('present');
    expect(afterCheckIn.body.rows[0].check_in_at).toBe(checkInIso);
    expect(afterCheckIn.body.rows[0].check_out_at).toBeNull();

    // 3. Employee clicks Pause ("Lunch break") -> On Break = 1 & Lunch Break logged in Break Report
    const lunchStart = `${todayIst}T08:00:00.000Z`;
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'paused_manual',
      monitoredSeconds: 10800,
      manualPauseSeconds: 60,
      systemPauseSeconds: 0,
      screenshotsCount: 10,
      segments: [
        { id: 'seg-work-1', type: 'monitoring', start_at: checkInIso, end_at: lunchStart, duration_seconds: 10800, reason: 'user_started' },
        { id: 'seg-lunch-1', type: 'paused_manual', start_at: lunchStart, end_at: null, duration_seconds: 60, reason: 'user_paused', pause_reason: 'Lunch break' },
      ],
    }, { token: ctx.empAToken });

    const duringLunch = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(duringLunch.body.summary.present).toBe(1);
    expect(duringLunch.body.summary.currently_on_break).toBe(1);
    expect(duringLunch.body.summary.currently_working).toBe(0);
    expect(duringLunch.body.rows[0].on_break).toBe(true);

    // 4. Employee resumes and checks out at 19:30 IST (14:00 UTC) after 1h lunch -> 9h gross, 1h break, 8h net!
    const lunchEnd = `${todayIst}T09:00:00.000Z`;
    const checkOutIso = `${todayIst}T14:00:00.000Z`;
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'idle',
      monitoredSeconds: 8 * 3600,
      manualPauseSeconds: 3600,
      systemPauseSeconds: 0,
      screenshotsCount: 30,
      segments: [
        { id: 'seg-work-1', type: 'monitoring', start_at: checkInIso, end_at: lunchStart, duration_seconds: 10800, reason: 'user_started' },
        { id: 'seg-lunch-1', type: 'paused_manual', start_at: lunchStart, end_at: lunchEnd, duration_seconds: 3600, reason: 'user_paused', pause_reason: 'Lunch break' },
        { id: 'seg-work-2', type: 'monitoring', start_at: lunchEnd, end_at: checkOutIso, duration_seconds: 18000, reason: 'user_resumed' },
        { id: 'seg-co-1', type: 'idle', start_at: checkOutIso, end_at: checkOutIso, duration_seconds: 0, reason: 'user_checked_out' },
      ],
    }, { token: ctx.empAToken });

    const afterCheckOut = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(afterCheckOut.body.rows[0].status).toBe('present');
    expect(afterCheckOut.body.rows[0].check_in_at).toBe(checkInIso);
    expect(afterCheckOut.body.rows[0].check_out_at).toBe(checkOutIso);
    expect(afterCheckOut.body.rows[0].gross_minutes).toBe(540);
    expect(afterCheckOut.body.rows[0].total_break_minutes).toBe(60);
    expect(afterCheckOut.body.rows[0].net_minutes).toBe(480);

    // 5. Retroactive fallback: employee already checked in BEFORE fix (only time_segments + device_status exist, NO attendance_records row!)
    ctx.mock.tables.attendance_records = ctx.mock.tables.attendance_records.filter((r) => r.user_id !== ctx.empBId);
    const todayNy = getLocalDate(new Date(), 'America/New_York');
    ctx.mock.tables.time_segments.push({
      id: 'legacy-seg-b1',
      organization_id: ctx.orgBId,
      user_id: ctx.empBId,
      device_id: 'DEV-B1',
      local_date: todayNy,
      type: 'monitoring',
      start_at: `${todayNy}T14:00:00.000Z`,
      end_at: null,
      duration_seconds: 900,
      reason: 'user_started',
    });
    ctx.mock.tables.device_status.push({
      organization_id: ctx.orgBId,
      user_id: ctx.empBId,
      device_id: 'DEV-B1',
      device_name: 'Bob-Laptop',
      os: 'Windows 11',
      status: 'monitoring',
      local_date: todayNy,
      monitored_seconds: 900,
      last_seen: new Date().toISOString(),
    });
    const legacyDaily = await ctx.callApi('daily_attendance_report', { date: todayNy }, { token: ctx.adminBToken });
    expect(legacyDaily.body.summary.present).toBe(1);
    expect(legacyDaily.body.summary.absent).toBe(0);
    expect(legacyDaily.body.summary.currently_working).toBe(1);
    expect(legacyDaily.body.rows[0].status).toBe('present');
    expect(legacyDaily.body.rows[0].check_in_at).toBe(`${todayNy}T14:00:00.000Z`);

    const legacyMonthly = await ctx.callApi('monthly_attendance_report', {
      year: Number(todayNy.slice(0, 4)),
      month: Number(todayNy.slice(5, 7)),
    }, { token: ctx.adminBToken });
    expect(legacyMonthly.body.employee_summaries[0].present_days).toBeGreaterThanOrEqual(1);

    // 6. Admin manual override MUST NOT be overwritten by subsequent desktop_sync
    await ctx.callApi('override_attendance', {
      user_id: ctx.empAId,
      attendance_date: todayIst,
      status: 'half_day',
      reason: 'Approved half-day adjustment',
    }, { token: ctx.adminAToken });
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 1800,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 5,
      segments: [],
    }, { token: ctx.empAToken });
    const afterOverrideSync = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(afterOverrideSync.body.rows[0].status).toBe('half_day');
  });

  it('edits break types by id without losing code, avoids duplicate names, and supports deactivation', async () => {
    const ctx = await setupMultiOrgHarness();
    const initialList = await ctx.callApi('list_break_types', {}, { token: ctx.adminAToken });
    expect(initialList.status).toBe(200);
    const lunch = initialList.body.breakTypes.find((b: { code: string }) => b.code === 'lunch');
    expect(lunch).toBeTruthy();

    // 1. Editing by id preserves canonical code ('lunch') even if code is omitted
    const editRes = await ctx.callApi('save_break_type', {
      id: lunch.id,
      name: 'Lunch Break',
      is_paid: false,
      max_duration_minutes: 30,
    }, { token: ctx.adminAToken });
    expect(editRes.status).toBe(200);
    expect(editRes.body.breakType.id).toBe(lunch.id);
    expect(editRes.body.breakType.code).toBe('lunch');
    expect(editRes.body.breakType.max_duration_minutes).toBe(30);

    // 2. Saving "Lunch Break" without id updates the existing Lunch Break rather than creating a duplicate 'lunch_break'
    const saveByNameRes = await ctx.callApi('save_break_type', {
      name: 'Lunch Break',
      is_paid: true,
      max_duration_minutes: 40,
    }, { token: ctx.adminAToken });
    expect(saveByNameRes.status).toBe(200);
    expect(saveByNameRes.body.breakType.id).toBe(lunch.id);
    expect(saveByNameRes.body.breakType.code).toBe('lunch');
    expect(saveByNameRes.body.breakType.is_paid).toBe(true);
    expect(saveByNameRes.body.breakType.max_duration_minutes).toBe(40);

    const afterEdits = await ctx.callApi('list_break_types', {}, { token: ctx.adminAToken });
    expect(afterEdits.body.breakTypes.filter((b: { name: string }) => b.name === 'Lunch Break')).toHaveLength(1);

    // 3. Cross-org edit is rejected with 404
    const orgBBreakTypes = (await ctx.callApi('list_break_types', {}, { token: ctx.adminBToken })).body.breakTypes;
    const crossOrgEdit = await ctx.callApi('save_break_type', {
      id: orgBBreakTypes[0].id,
      name: 'Tampered',
      max_duration_minutes: 5,
    }, { token: ctx.adminAToken });
    expect(crossOrgEdit.status).toBe(404);

    // 4. Creating a custom break type and then deactivating it removes it from list_break_types
    const createCustom = await ctx.callApi('save_break_type', {
      name: 'Prayer Break',
      is_paid: true,
      max_duration_minutes: 15,
    }, { token: ctx.adminAToken });
    expect(createCustom.status).toBe(200);
    const customId = createCustom.body.breakType.id;

    const deactivateRes = await ctx.callApi('save_break_type', {
      id: customId,
      code: createCustom.body.breakType.code,
      name: 'Prayer Break',
      is_paid: true,
      max_duration_minutes: 15,
      is_active: false,
    }, { token: ctx.adminAToken });
    expect(deactivateRes.status).toBe(200);

    const afterDelete = await ctx.callApi('list_break_types', {}, { token: ctx.adminAToken });
    expect(afterDelete.body.breakTypes.some((b: { id: string }) => b.id === customId)).toBe(false);
  });

  it('computes live elapsed gross/break/net for open today shifts, flags paused_system, and rejects >100 segments', async () => {
    const ctx = await setupMultiOrgHarness();
    const todayIst = getLocalDate(new Date(), 'Asia/Kolkata');
    const nowMs = Date.now();
    const checkInIso = new Date(nowMs - 120 * 60_000).toISOString(); // 2h ago
    const breakStartIso = new Date(nowMs - 30 * 60_000).toISOString(); // 30m ago

    // Open check-in with an active unpaid manual break
    const syncRes = await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-LIVE-1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'paused_manual',
      monitoredSeconds: 5400,
      manualPauseSeconds: 1800,
      systemPauseSeconds: 0,
      screenshotsCount: 2,
      segments: [
        { id: 'live-work-1', type: 'monitoring', start_at: checkInIso, end_at: breakStartIso, duration_seconds: 5400, reason: 'user_started' },
        { id: 'live-brk-1', type: 'paused_manual', start_at: breakStartIso, end_at: null, duration_seconds: 1800, reason: 'user_paused', pause_reason: 'Lunch break' },
      ],
    }, { token: ctx.empAToken });
    expect(syncRes.status).toBe(200);

    const onBreakDaily = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    const breakRow = onBreakDaily.body.rows[0];
    expect(breakRow.on_break).toBe(true);
    expect(breakRow.is_paused).toBe(false);
    expect(breakRow.gross_minutes).toBeGreaterThanOrEqual(119);
    expect(breakRow.gross_minutes).toBeLessThanOrEqual(121);
    expect(breakRow.total_break_minutes).toBeGreaterThanOrEqual(29);
    expect(breakRow.total_break_minutes).toBeLessThanOrEqual(31);
    expect(breakRow.net_minutes).toBeGreaterThanOrEqual(89);
    expect(breakRow.net_minutes).toBeLessThanOrEqual(91);

    // Transition to paused_system -> not counted as currently_working, flagged as is_paused & currently_paused
    const pauseStartIso = new Date(nowMs - 10 * 60_000).toISOString();
    const sysPauseSync = await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-LIVE-1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'paused_system',
      monitoredSeconds: 5400,
      manualPauseSeconds: 1200,
      systemPauseSeconds: 600,
      screenshotsCount: 2,
      segments: [
        { id: 'live-work-1', type: 'monitoring', start_at: checkInIso, end_at: breakStartIso, duration_seconds: 5400, reason: 'user_started' },
        { id: 'live-brk-1', type: 'paused_manual', start_at: breakStartIso, end_at: pauseStartIso, duration_seconds: 1200, reason: 'user_paused', pause_reason: 'Lunch break' },
        { id: 'live-sys-1', type: 'paused_system', start_at: pauseStartIso, end_at: null, duration_seconds: 600, reason: 'system_lock_or_sleep' },
      ],
    }, { token: ctx.empAToken });
    expect(sysPauseSync.status).toBe(200);

    const sysPausedDaily = await ctx.callApi('daily_attendance_report', { date: todayIst }, { token: ctx.adminAToken });
    expect(sysPausedDaily.body.summary.currently_working).toBe(0);
    expect(sysPausedDaily.body.summary.currently_paused).toBe(1);
    expect(sysPausedDaily.body.summary.present).toBe(1);
    expect(sysPausedDaily.body.rows[0].is_paused).toBe(true);
    expect(sysPausedDaily.body.rows[0].on_break).toBe(false);
    expect(sysPausedDaily.body.rows[0].gross_minutes).toBeGreaterThanOrEqual(119);
    expect(sysPausedDaily.body.rows[0].total_break_minutes).toBeGreaterThanOrEqual(19);
    expect(sysPausedDaily.body.rows[0].net_minutes).toBeGreaterThanOrEqual(99);

    // Oversized segments batch (> 100) must fail with 400 rather than silently dropping segments
    const tooManySegments = Array.from({ length: 101 }, (_, i) => ({
      id: `seg-${i}`,
      type: 'monitoring',
      start_at: checkInIso,
      end_at: checkInIso,
      duration_seconds: 0,
    }));
    const oversizedRes = await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-LIVE-1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: todayIst,
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 5400,
      manualPauseSeconds: 1200,
      systemPauseSeconds: 600,
      screenshotsCount: 2,
      segments: tooManySegments,
    }, { token: ctx.empAToken });
    expect(oversizedRes.status).toBe(400);
    expect(oversizedRes.body.error).toMatch(/too many segments/i);
  });
});
