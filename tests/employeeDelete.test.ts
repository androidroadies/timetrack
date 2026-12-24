import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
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

async function setupDeleteHarness(driveDeleteSpy?: (fileId: string) => Promise<void>) {
  const mock = createMockFullSupabase();
  const deleteFile = driveDeleteSpy ?? vi.fn(async () => undefined);
  const handler = createAdminApiHandler({
    db: mock.db,
    pbkdf2Iterations: 1000,
    drive: {
      isConfigured: () => true,
      deleteFile,
    },
  });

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

  async function callApi(action: string, body: Record<string, unknown> = {}, token?: string) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = new Request('https://api.timetrack.local/functions/v1/admin-api', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, action }),
    });
    const res = await handler(req);
    const json = await res.json();
    return { status: res.status, body: json };
  }

  const superLogin = await callApi('login', {
    email: 'super@timetrack.test',
    password: 'SuperSecretPass123!',
  });
  const superToken = superLogin.body.token as string;

  const orgA = await callApi('create_organization', {
    name: 'Alpha Org',
    slug: 'alpha-org',
    adminName: 'Admin Alpha',
    adminEmail: 'admin@alpha.test',
    adminPassword: 'AlphaAdminPass123!',
    timezone: 'Asia/Kolkata',
  }, superToken);
  const orgAId = orgA.body.organizationId as string;

  const orgB = await callApi('create_organization', {
    name: 'Beta Org',
    slug: 'beta-org',
    adminName: 'Admin Beta',
    adminEmail: 'admin@beta.test',
    adminPassword: 'BetaAdminPass123!',
    timezone: 'America/New_York',
  }, superToken);
  const orgBId = orgB.body.organizationId as string;

  const adminALogin = await callApi('login', { email: 'admin@alpha.test', password: 'AlphaAdminPass123!' });
  const adminBLogin = await callApi('login', { email: 'admin@beta.test', password: 'BetaAdminPass123!' });
  const adminAToken = adminALogin.body.token as string;
  const adminAId = adminALogin.body.user.user_id as string;
  const adminBToken = adminBLogin.body.token as string;

  const empA1 = await callApi('save_user', {
    name: 'Alice Alpha',
    email: 'alice@alpha.test',
    department: 'Engineering',
    role: 'employee',
    status: 'active',
    password: 'AlicePassword123!',
  }, adminAToken);
  const empA2 = await callApi('save_user', {
    name: 'Charlie Alpha',
    email: 'charlie@alpha.test',
    department: 'Design',
    role: 'employee',
    status: 'active',
    password: 'CharliePassword123!',
  }, adminAToken);
  const empB1 = await callApi('save_user', {
    name: 'Bob Beta',
    email: 'bob@beta.test',
    department: 'Operations',
    role: 'employee',
    status: 'active',
    password: 'BobPassword1234!',
  }, adminBToken);

  const empA1Login = await callApi('desktop_login', {
    email: 'alice@alpha.test',
    password: 'AlicePassword123!',
    deviceId: 'DEV-A1',
    deviceName: 'Alice-Laptop',
  });
  const empA2Login = await callApi('desktop_login', {
    email: 'charlie@alpha.test',
    password: 'CharliePassword123!',
    deviceId: 'DEV-A2',
    deviceName: 'Charlie-Laptop',
  });

  return {
    mock,
    callApi,
    deleteFile,
    superToken,
    orgAId,
    orgBId,
    adminAId,
    adminAToken,
    adminBToken,
    empA1Id: empA1.body.userId as string,
    empA2Id: empA2.body.userId as string,
    empB1Id: empB1.body.userId as string,
    empA1Token: empA1Login.body.token as string,
    empA2Token: empA2Login.body.token as string,
  };
}

describe('Employee delete (delete_user)', () => {
  it('deletes an employee, revokes sessions, removes Supabase & Drive screenshots, cleans chat state, and writes audit log', async () => {
    const driveDeleteSpy = vi.fn(async () => undefined);
    const ctx = await setupDeleteHarness(driveDeleteSpy);

    // Seed desktop activity, screenshots (>100 to verify batching + flagged + google_drive), attendance, and chat state
    const validJpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
    const up = await ctx.callApi('desktop_upload', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      id: crypto.randomUUID(),
      localDate: '2026-12-23',
      capturedAt: '2026-12-23T09:00:00.000Z',
      width: 1920,
      height: 1080,
      monitor: 1,
      image: validJpegBase64,
    }, ctx.empA1Token);
    expect(up.status).toBe(200);
    // Flag the uploaded screenshot to ensure flagged screenshots are also deleted with the employee
    ctx.mock.tables.screenshots[0].is_flagged = true;

    // Add 105 more Supabase Storage screenshots + 2 Google Drive screenshots for Alice, plus 1 for Charlie
    for (let i = 0; i < 105; i++) {
      const sp = `organizations/${ctx.orgAId}/employees/${ctx.empA1Id}/2026-12-23/batch-${i}.jpg`;
      ctx.mock.storageFiles.set(`screenshots:${sp}`, {
        bucket: 'screenshots',
        path: sp,
        bytes: new Uint8Array([0xff, 0xd8]),
        contentType: 'image/jpeg',
      });
      ctx.mock.tables.screenshots.push({
        id: crypto.randomUUID(),
        organization_id: ctx.orgAId,
        user_id: ctx.empA1Id,
        device_id: 'DEV-A1',
        device_name: 'Alice-Laptop',
        local_date: '2026-12-23',
        storage_bucket: 'screenshots',
        storage_path: sp,
        file_name: `batch-${i}.jpg`,
        captured_at: '2026-12-23T09:05:00.000Z',
        monitor: 1,
        status: 'uploaded',
        is_flagged: false,
      });
    }
    for (const fileId of ['gdrive-file-1', 'gdrive-file-2']) {
      ctx.mock.tables.screenshots.push({
        id: crypto.randomUUID(),
        organization_id: ctx.orgAId,
        user_id: ctx.empA1Id,
        device_id: 'DEV-A1',
        device_name: 'Alice-Laptop',
        local_date: '2026-12-23',
        storage_bucket: 'google_drive',
        storage_path: fileId,
        file_name: `${fileId}.jpg`,
        captured_at: '2026-12-23T09:10:00.000Z',
        monitor: 1,
        status: 'uploaded',
        is_flagged: false,
      });
    }
    const charlieShotPath = `organizations/${ctx.orgAId}/employees/${ctx.empA2Id}/2026-12-23/keep.jpg`;
    ctx.mock.storageFiles.set(`screenshots:${charlieShotPath}`, {
      bucket: 'screenshots',
      path: charlieShotPath,
      bytes: new Uint8Array([0xff, 0xd8]),
      contentType: 'image/jpeg',
    });
    ctx.mock.tables.screenshots.push({
      id: crypto.randomUUID(),
      organization_id: ctx.orgAId,
      user_id: ctx.empA2Id,
      device_id: 'DEV-A2',
      device_name: 'Charlie-Laptop',
      local_date: '2026-12-23',
      storage_bucket: 'screenshots',
      storage_path: charlieShotPath,
      file_name: 'keep.jpg',
      captured_at: '2026-12-23T09:10:00.000Z',
      monitor: 1,
      status: 'uploaded',
      is_flagged: false,
    });

    // Seed desktop sync activity + attendance + live screen + chat group, DM, presence, permissions
    await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1',
      deviceName: 'Alice-Laptop',
      os: 'Windows 11',
      localDate: '2026-12-23',
      timezone: 'Asia/Kolkata',
      status: 'monitoring',
      monitoredSeconds: 600,
      manualPauseSeconds: 0,
      systemPauseSeconds: 0,
      screenshotsCount: 1,
    }, ctx.empA1Token);

    ctx.mock.tables.live_screen_sessions.push({
      id: crypto.randomUUID(),
      organization_id: ctx.orgAId,
      employee_id: ctx.empA1Id,
      device_id: 'DEV-A1',
      admin_session: 'admin-sess',
      requester_email: 'admin@alpha.test',
      status: 'pending',
    });

    const dmRes = await ctx.callApi('desktop_chat', {
      operation: 'create_direct_conversation',
      targetEmail: 'charlie@alpha.test',
    }, ctx.empA1Token);
    expect(dmRes.status).toBe(200);
    const dmConvId = dmRes.body.conversation.id as string;

    const grpRes = await ctx.callApi('desktop_chat', {
      operation: 'create_group_conversation',
      name: 'Engineering Team',
      memberIds: ['charlie@alpha.test'],
    }, ctx.empA1Token);
    expect(grpRes.status).toBe(200);
    const groupConvId = grpRes.body.conversation.id as string;

    ctx.mock.tables.chat_user_presence.push({
      employee_email: 'alice@alpha.test',
      organization_id: ctx.orgAId,
      status: 'online',
      last_seen_at: new Date().toISOString(),
    });
    ctx.mock.tables.chat_employee_permissions.push({
      employee_email: 'alice@alpha.test',
      organization_id: ctx.orgAId,
      chat_enabled: true,
      can_create_groups: true,
      can_share_files: true,
    });

    // Delete Alice
    const delRes = await ctx.callApi('delete_user', { userId: ctx.empA1Id }, ctx.adminAToken);
    expect(delRes.status).toBe(200);
    expect(delRes.body).toEqual({ ok: true, userId: ctx.empA1Id, deletedImages: 108 });

    // Alice is removed from approved_users and child tables; Charlie is untouched
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === ctx.empA1Id)).toBe(false);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === ctx.empA2Id)).toBe(true);
    expect(ctx.mock.tables.device_status.some((d) => d.user_id === ctx.empA1Id)).toBe(false);
    expect(ctx.mock.tables.daily_activities.some((a) => a.user_id === ctx.empA1Id)).toBe(false);
    expect(ctx.mock.tables.attendance_records.some((a) => a.user_id === ctx.empA1Id)).toBe(false);
    expect(ctx.mock.tables.live_screen_sessions.some((s) => s.employee_id === ctx.empA1Id)).toBe(false);

    // Storage cleaned up for Alice (106 Supabase + 2 Drive), Charlie's screenshot remains
    expect(driveDeleteSpy).toHaveBeenCalledTimes(2);
    expect(driveDeleteSpy).toHaveBeenCalledWith('gdrive-file-1');
    expect(driveDeleteSpy).toHaveBeenCalledWith('gdrive-file-2');
    expect(ctx.mock.tables.screenshots.filter((s) => s.user_id === ctx.empA1Id)).toHaveLength(0);
    expect(ctx.mock.tables.screenshots.filter((s) => s.user_id === ctx.empA2Id)).toHaveLength(1);
    expect(ctx.mock.storageFiles.has(`screenshots:${charlieShotPath}`)).toBe(true);
    expect(ctx.mock.storageFiles.size).toBe(1);

    // Chat presence & permissions deleted, group membership marked removed, DM membership kept for Charlie's history
    expect(ctx.mock.tables.chat_user_presence.some((p) => p.employee_email === 'alice@alpha.test')).toBe(false);
    expect(ctx.mock.tables.chat_employee_permissions.some((p) => p.employee_email === 'alice@alpha.test')).toBe(false);
    const groupMem = ctx.mock.tables.chat_conversation_members.find(
      (m) => m.conversation_id === groupConvId && m.employee_email === 'alice@alpha.test',
    );
    expect(groupMem?.removed_at).toBeTruthy();
    const dmMem = ctx.mock.tables.chat_conversation_members.find(
      (m) => m.conversation_id === dmConvId && m.employee_email === 'alice@alpha.test',
    );
    expect(dmMem?.removed_at).toBeNull();

    // Alice's existing session is immediately invalid and she cannot sign back in
    expect((await ctx.callApi('desktop_settings', {}, ctx.empA1Token)).status).toBe(401);
    expect((await ctx.callApi('desktop_login', { email: 'alice@alpha.test', password: 'AlicePassword123!' })).status).toBe(401);

    // Audit log recorded
    const auditEntry = ctx.mock.tables.admin_audit_logs.find(
      (l) => l.action === 'user_deleted' && l.target_id === ctx.empA1Id,
    );
    expect(auditEntry).toBeTruthy();
    expect(auditEntry?.organization_id).toBe(ctx.orgAId);
    expect(String(auditEntry?.details)).toContain('alice@alpha.test');

    // Same email can be re-created cleanly (even in another organization) without PK collisions
    const recreate = await ctx.callApi('save_user', {
      name: 'Alice Rejoined',
      email: 'alice@alpha.test',
      role: 'employee',
      status: 'active',
      password: 'NewAlicePassword123!',
    }, ctx.adminBToken);
    expect(recreate.status).toBe(200);
  });

  it('enforces RBAC, multi-org isolation, admin protection, and allows super_admin scoped deletion', async () => {
    const ctx = await setupDeleteHarness();

    // Unauthenticated & employee token rejected
    expect((await ctx.callApi('delete_user', { userId: ctx.empA1Id })).status).toBe(401);
    expect((await ctx.callApi('delete_user', { userId: ctx.empA2Id }, ctx.empA1Token)).status).toBe(403);

    // Validation errors
    expect((await ctx.callApi('delete_user', {}, ctx.adminAToken)).status).toBe(400);
    expect((await ctx.callApi('delete_user', { userId: 'nonexistent-user' }, ctx.adminAToken)).status).toBe(404);

    // Cross-org isolation: Org A admin cannot delete Org B's employee or spoof organizationId
    expect((await ctx.callApi('delete_user', { userId: ctx.empB1Id }, ctx.adminAToken)).status).toBe(404);
    expect((await ctx.callApi('delete_user', { userId: ctx.empB1Id, organizationId: ctx.orgBId }, ctx.adminAToken)).status).toBe(403);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === ctx.empB1Id)).toBe(true);

    // Admin cannot delete themselves
    expect((await ctx.callApi('delete_user', { userId: ctx.adminAId }, ctx.adminAToken)).status).toBe(400);

    // Admin cannot delete another admin (protects admin_audit_logs immutability & org access)
    const secondAdmin = await ctx.callApi('save_user', {
      name: 'Second Admin',
      email: 'admin2@alpha.test',
      role: 'admin',
      status: 'active',
      password: 'SecondAdminPass123!',
    }, ctx.adminAToken);
    expect(secondAdmin.status).toBe(200);
    expect((await ctx.callApi('delete_user', { userId: secondAdmin.body.userId }, ctx.adminAToken)).status).toBe(400);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === secondAdmin.body.userId)).toBe(true);

    // Regular admin in org_001 cannot delete super_admin
    const org1Admin = await ctx.callApi('assign_org_admin', {
      organizationId: 'org_001',
      name: 'Org1 Admin',
      email: 'admin@org1.test',
      password: 'Org1AdminPass123!',
    }, ctx.superToken);
    expect(org1Admin.status).toBe(200);
    const org1Login = await ctx.callApi('login', { email: 'admin@org1.test', password: 'Org1AdminPass123!' });
    expect((await ctx.callApi('delete_user', { userId: 'super_1' }, org1Login.body.token)).status).toBe(403);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === 'super_1')).toBe(true);

    // Super admin CAN delete an employee in a selected organization
    const superDel = await ctx.callApi('delete_user', {
      userId: ctx.empB1Id,
      organizationId: ctx.orgBId,
    }, ctx.superToken);
    expect(superDel.status).toBe(200);
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === ctx.empB1Id)).toBe(false);
  });

  it('suspends and revokes sessions before storage cleanup so a transient storage failure locks out the user and allows clean retry', async () => {
    let shouldFail = true;
    const driveDeleteSpy = vi.fn(async () => {
      if (shouldFail) throw new Error('Transient Drive API error');
    });
    const ctx = await setupDeleteHarness(driveDeleteSpy);

    ctx.mock.tables.screenshots.push({
      id: crypto.randomUUID(),
      organization_id: ctx.orgAId,
      user_id: ctx.empA1Id,
      device_id: 'DEV-A1',
      device_name: 'Alice-Laptop',
      local_date: '2026-12-23',
      storage_bucket: 'google_drive',
      storage_path: 'gdrive-retry-file',
      file_name: 'retry.jpg',
      captured_at: '2026-12-23T09:10:00.000Z',
      monitor: 1,
      status: 'uploaded',
      is_flagged: false,
    });

    // First attempt fails during Google Drive deletion
    const first = await ctx.callApi('delete_user', { userId: ctx.empA1Id }, ctx.adminAToken);
    expect(first.status).toBe(500);
    // User is still present so admin can retry, but already suspended & session revoked immediately
    const aliceRow = ctx.mock.tables.approved_users.find((u) => u.user_id === ctx.empA1Id);
    expect(aliceRow?.status).toBe('suspended');
    expect((await ctx.callApi('desktop_settings', {}, ctx.empA1Token)).status).toBe(401);

    // Retry succeeds cleanly once storage recovers
    shouldFail = false;
    const retry = await ctx.callApi('delete_user', { userId: ctx.empA1Id }, ctx.adminAToken);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ ok: true, userId: ctx.empA1Id, deletedImages: 1 });
    expect(ctx.mock.tables.approved_users.some((u) => u.user_id === ctx.empA1Id)).toBe(false);
  });
});
