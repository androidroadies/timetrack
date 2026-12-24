import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import { createMockFullSupabase } from './helpers/mockSupabaseDb';
import { isAllowedAppNavigationUrl, isAllowedSupabaseStorageUrl } from '../src/main/security/urlValidator';
import { employeeDailyActivity } from '../web-admin/src/reportUtils';
import { filterNavGroups, ADMIN_NAV_GROUPS } from '../web-admin/src/components/sidebar/navConfig';

const TEST_PBKDF2_ITERS = 1000;

async function hashPassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: TEST_PBKDF2_ITERS },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}

async function seedAuditEnv() {
  const mock = createMockFullSupabase();
  const handler = createAdminApiHandler({
    db: mock.db,
    pbkdf2Iterations: TEST_PBKDF2_ITERS,
    emailTransport: async () => ({ ok: true, messageId: 'msg_test' }),
    syncEmailDelivery: true,
    env: () => undefined,
  });

  const now = new Date().toISOString();
  mock.tables.organizations.push(
    { id: 'org_a', name: 'Alpha Corp', slug: 'alpha', status: 'active', storage_provider: 'supabase', storage_config: {}, created_at: now, updated_at: now },
    { id: 'org_b', name: 'Beta Corp', slug: 'beta', status: 'active', storage_provider: 'supabase', storage_config: {}, created_at: now, updated_at: now },
  );
  mock.tables.workspace_settings.push(
    {
      organization_id: 'org_a', timezone: 'UTC', screenshot_interval_seconds: 300,
      screenshot_quality: 75, screenshot_max_width: 1920, sync_interval_seconds: 60,
      retention_days: 90, idle_timeout_seconds: 60, working_hours_start: '09:00',
      working_hours_end: '18:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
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
    { organization_id: 'org_a', timezone: 'UTC', weekly_offs: ['sun'], late_grace_minutes: 15, early_departure_grace_minutes: 15, overtime_enabled: true, overtime_min_minutes: 30, half_day_threshold_minutes: 240, auto_mark_missing_checkout_hours: 16 },
  );

  const shift1Id = crypto.randomUUID();
  const shift2Id = crypto.randomUUID();
  mock.tables.work_shifts.push(
    {
      id: shift1Id, organization_id: 'org_a', name: 'Morning Shift', start_time: '09:00:00', end_time: '18:00:00',
      scheduled_duration_minutes: 540, break_duration_minutes: 60, paid_break_minutes: 0, unpaid_break_minutes: 60,
      late_grace_minutes: 15, early_departure_grace_minutes: 15, working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      is_default: true, is_active: true,
    },
    {
      id: shift2Id, organization_id: 'org_a', name: 'Evening Shift', start_time: '13:00:00', end_time: '22:00:00',
      scheduled_duration_minutes: 540, break_duration_minutes: 60, paid_break_minutes: 0, unpaid_break_minutes: 60,
      late_grace_minutes: 15, early_departure_grace_minutes: 15, working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      is_default: false, is_active: true,
    },
  );

  const leaveTypeId = crypto.randomUUID();
  mock.tables.leave_types.push({
    id: leaveTypeId, organization_id: 'org_a', name: 'Annual Leave', code: 'annual',
    is_paid: true, default_annual_quota: 20, requires_approval: true, is_active: true,
  });

  const salt = '0123456789abcdef0123456789abcdef';
  const passwordHash = await hashPassword('Password123456!', salt);

  const users = [
    { user_id: 'admin_a', name: 'Admin A', email: 'admin@alpha.test', role: 'admin', organization_id: 'org_a', is_hr: false },
    { user_id: 'hr_a', name: 'HR User', email: 'hr@alpha.test', role: 'employee', organization_id: 'org_a', is_hr: true },
    { user_id: 'mgr_a', name: 'Team Manager A', email: 'mgr@alpha.test', role: 'manager', organization_id: 'org_a', is_hr: false },
    { user_id: 'emp_t1', name: 'Alice Team1', email: 'alice@alpha.test', role: 'employee', organization_id: 'org_a', is_hr: false },
    { user_id: 'emp_t2', name: 'Bob Team2', email: 'bob@alpha.test', role: 'employee', organization_id: 'org_a', is_hr: false },
    { user_id: 'emp_unassigned', name: 'Charlie Unassigned', email: 'charlie@alpha.test', role: 'employee', organization_id: 'org_a', is_hr: false },
    { user_id: 'emp_b1', name: 'Other Org User', email: 'outsider@beta.test', role: 'employee', organization_id: 'org_b', is_hr: false },
  ];
  for (const u of users) {
    mock.tables.approved_users.push({
      ...u,
      status: 'active',
      employee_code: null,
      password_salt: salt,
      password_hash: passwordHash,
      created_at: now,
      updated_at: now,
    });
  }

  const team1Id = crypto.randomUUID();
  const subTeam1Id = crypto.randomUUID();
  const team2Id = crypto.randomUUID();
  mock.tables.teams.push(
    { id: team1Id, organization_id: 'org_a', name: 'Engineering', parent_team_id: null, manager_user_id: 'mgr_a', created_at: now, updated_at: now },
    { id: subTeam1Id, organization_id: 'org_a', name: 'Backend', parent_team_id: team1Id, manager_user_id: 'mgr_a', created_at: now, updated_at: now },
    { id: team2Id, organization_id: 'org_a', name: 'Sales', parent_team_id: null, manager_user_id: null, created_at: now, updated_at: now },
  );

  // Assign emp_t1 -> subTeam1Id (under Engineering), emp_t2 -> team2, leave emp_unassigned unassigned
  mock.tables.team_members.push(
    { organization_id: 'org_a', team_id: subTeam1Id, user_id: 'emp_t1', assigned_at: now },
    { organization_id: 'org_a', team_id: team2Id, user_id: 'emp_t2', assigned_at: now },
  );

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

  async function loginAs(email: string, action = 'login') {
    const res = await callApi(action, { email, password: 'Password123456!' });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  return {
    mock,
    callApi,
    loginAs,
    ids: { team1Id, subTeam1Id, team2Id, shift1Id, shift2Id, leaveTypeId },
  };
}

describe('Full Audit Hardening Regression Suite', () => {
  it('enforces manager isolation across teams, member movement, deletion, and org directory', async () => {
    const { callApi, loginAs, ids } = await seedAuditEnv();
    const mgrToken = await loginAs('mgr@alpha.test');

    // list_teams must not leak out-of-scope users (Bob, Charlie, HR, Admin) in managers list
    const teamsRes = await callApi('list_teams', {}, mgrToken);
    expect(teamsRes.status).toBe(200);
    const managerIds = (teamsRes.body.managers as Array<{ user_id: string }>).map(m => m.user_id);
    expect(managerIds).toContain('mgr_a');
    expect(managerIds).not.toContain('emp_t2');
    expect(managerIds).not.toContain('emp_unassigned');
    expect(managerIds).not.toContain('admin_a');

    // Manager cannot hijack unassigned employees into their team
    const grabUnassigned = await callApi('add_team_members', {
      teamId: ids.team1Id,
      userIds: ['emp_unassigned'],
    }, mgrToken);
    expect(grabUnassigned.status).toBe(403);

    // Manager cannot reassign an admin via move_team_members
    const moveAdmin = await callApi('move_team_members', {
      targetTeamId: ids.team1Id,
      userIds: ['admin_a'],
    }, mgrToken);
    expect(moveAdmin.status).toBe(403);

    // Manager cannot remove team members to unassigned
    const removeMembers = await callApi('remove_team_members', {
      teamId: ids.subTeam1Id,
      userIds: ['emp_t1'],
    }, mgrToken);
    expect(removeMembers.status).toBe(403);

    // Manager cannot delete top-level team at all (403)
    const deleteTopLevel = await callApi('delete_team', {
      teamId: ids.team1Id,
    }, mgrToken);
    expect(deleteTopLevel.status).toBe(403);

    // Manager cannot delete a sub-team with members without reassignEmployeesTo (403)
    const deleteSubWithoutReassign = await callApi('delete_team', {
      teamId: ids.subTeam1Id,
    }, mgrToken);
    expect(deleteSubWithoutReassign.status).toBe(403);
  });

  it('scopes dashboard usage and pushes manager SQL filtering before query limit on logs', async () => {
    const { mock, callApi, loginAs } = await seedAuditEnv();
    const adminToken = await loginAs('admin@alpha.test');
    const mgrToken = await loginAs('mgr@alpha.test');

    // Seed 520 out-of-scope audit logs newer than 1 in-scope manager log
    const baseMs = Date.now();
    mock.tables.employee_audit_logs.push({
      id: 'log_in_scope',
      organization_id: 'org_a',
      user_id: 'emp_t1',
      device_id: 'dev_1',
      action: 'check_in',
      details: 'In-scope log',
      timestamp: new Date(baseMs - 600_000).toISOString(),
    });
    for (let i = 0; i < 520; i++) {
      mock.tables.employee_audit_logs.push({
        id: `log_other_${i}`,
        organization_id: 'org_a',
        user_id: 'emp_t2',
        device_id: 'dev_2',
        action: 'check_in',
        details: 'Other team log',
        timestamp: new Date(baseMs - i * 1000).toISOString(),
      });
    }

    const mgrLogs = await callApi('logs', {}, mgrToken);
    expect(mgrLogs.status).toBe(200);
    expect((mgrLogs.body.logs as Array<{ id: string }>).map(l => l.id)).toEqual(['log_in_scope']);

    // Manager dashboard omits org-wide usage stats
    const mgrDash = await callApi('dashboard', { includeUsage: true }, mgrToken);
    expect(mgrDash.status).toBe(200);
    expect(mgrDash.body.usage).toBeNull();

    const adminDash = await callApi('dashboard', { includeUsage: true }, adminToken);
    expect(adminDash.status).toBe(200);
    expect(adminDash.body.usage).not.toBeNull();
  });

  it('enforces alert rule recipient validation, cross-org email blocking, and manager redaction', async () => {
    const { callApi, loginAs, ids } = await seedAuditEnv();
    const adminToken = await loginAs('admin@alpha.test');
    const mgrToken = await loginAs('mgr@alpha.test');

    // Cross-org custom email must be rejected with 403
    const crossOrg = await callApi('save_alert_rule', {
      name: 'Cross Org Custom',
      ruleType: 'inactivity',
      isActive: true,
      scopeType: 'all_teams',
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [{ recipient_type: 'custom_email', email: 'outsider@beta.test' }],
    }, adminToken);
    expect(crossOrg.status).toBe(403);

    // Non-HR user rejected for hr_user recipient
    const badHr = await callApi('save_alert_rule', {
      name: 'Bad HR',
      ruleType: 'inactivity',
      isActive: true,
      scopeType: 'all_teams',
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [{ recipient_type: 'hr_user', user_id: 'emp_t1' }],
    }, adminToken);
    expect(badHr.status).toBe(400);

    // Non-admin user rejected for org_admin recipient
    const badOrgAdmin = await callApi('save_alert_rule', {
      name: 'Bad Org Admin',
      ruleType: 'inactivity',
      isActive: true,
      scopeType: 'all_teams',
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [{ recipient_type: 'org_admin', user_id: 'emp_t1' }],
    }, adminToken);
    expect(badOrgAdmin.status).toBe(400);

    // Manager cannot exempt out-of-scope users
    const badException = await callApi('save_alert_rule', {
      name: 'Mgr Bad Exception',
      ruleType: 'inactivity',
      isActive: true,
      scopeType: 'selected_teams',
      teamIds: [ids.team1Id],
      exceptionUserIds: ['emp_t2'],
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [{ recipient_type: 'team_manager', user_id: 'mgr_a' }],
    }, mgrToken);
    expect(badException.status).toBe(403);

    // Admin creates org-wide rule with custom email & out-of-scope exception; manager sees redacted view
    const orgRule = await callApi('save_alert_rule', {
      name: 'Org Wide Rule',
      ruleType: 'inactivity',
      isActive: true,
      scopeType: 'all_teams',
      exceptionUserIds: ['emp_t1', 'emp_t2'],
      maxDurationValue: 15,
      durationUnit: 'minutes',
      recipients: [
        { recipient_type: 'hr_user', user_id: 'hr_a' },
        { recipient_type: 'custom_email', email: 'exec-secret@external.example' },
      ],
    }, adminToken);
    expect(orgRule.status).toBe(200);

    const mgrRules = await callApi('list_alert_rules', {}, mgrToken);
    expect(mgrRules.status).toBe(200);
    const listed = (mgrRules.body.rules as Array<Record<string, unknown>>).find(r => r.name === 'Org Wide Rule')!;
    expect(listed).toBeTruthy();
    expect(listed.exception_user_ids).toEqual(['emp_t1']);
    const customRec = (listed.recipients as Array<Record<string, unknown>>).find(r => r.recipient_type === 'custom_email')!;
    expect(customRec.email).not.toBe('exec-secret@external.example');
  });

  it('hardens chat disabled gating, idempotency, upload security, tombstoned DMs, and call resurrection', async () => {
    const { mock, callApi, loginAs } = await seedAuditEnv();
    const adminToken = await loginAs('admin@alpha.test');
    const aliceToken = await loginAs('alice@alpha.test', 'desktop_login');
    const bobToken = await loginAs('bob@alpha.test', 'desktop_login');

    // Create a DM between Alice and Bob
    const dmRes = await callApi('desktop_chat', {
      operation: 'create_direct_conversation',
      targetEmail: 'bob@alpha.test',
    }, aliceToken);
    expect(dmRes.status).toBe(200);
    const convId = dmRes.body.conversation.id as string;

    // send_message with duplicate clientMessageId must NOT overwrite original text
    const cid = crypto.randomUUID();
    const msg1 = await callApi('desktop_chat', {
      operation: 'send_message',
      conversationId: convId,
      content: 'Original secret message',
      clientMessageId: cid,
    }, aliceToken);
    expect(msg1.status).toBe(200);

    const msg1Dup = await callApi('desktop_chat', {
      operation: 'send_message',
      conversationId: convId,
      content: 'TAMPERED OVERWRITE ATTEMPT',
      clientMessageId: cid,
    }, aliceToken);
    expect(msg1Dup.status).toBe(200);
    expect(msg1Dup.body.message.id).toBe(msg1.body.message.id);
    expect(msg1Dup.body.message.content).toBe('Original secret message');

    // Upload blocks SVG/HTML payloads
    const svgUpload = await callApi('desktop_chat', {
      operation: 'upload_attachment',
      conversationId: convId,
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml',
      fileBase64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'),
    }, aliceToken);
    expect(svgUpload.status).toBe(400);

    // Soft-deleted message must not leak attachment metadata/signed URLs in list_messages
    const validUpload = await callApi('desktop_chat', {
      operation: 'upload_attachment',
      conversationId: convId,
      fileName: 'note.txt',
      mimeType: 'text/plain',
      fileBase64: Buffer.from('hello world').toString('base64'),
    }, aliceToken);
    expect(validUpload.status).toBe(200);
    const fileMsgId = validUpload.body.message.id as string;

    const delMsg = await callApi('desktop_chat', {
      operation: 'delete_message',
      messageId: fileMsgId,
    }, aliceToken);
    expect(delMsg.status).toBe(200);

    const listedMsgs = await callApi('desktop_chat', {
      operation: 'list_messages',
      conversationId: convId,
    }, bobToken);
    expect(listedMsgs.status).toBe(200);
    const deletedRow = (listedMsgs.body.messages as Array<Record<string, unknown>>).find(m => m.id === fileMsgId)!;
    expect(deletedRow.deleted_at).toBeTruthy();
    expect(deletedRow.attachments).toEqual([]);

    // Tombstoned DM: deleting Alice prevents a newly hired employee with alice@alpha.test from seeing old DM
    const delAlice = await callApi('delete_user', { userId: 'emp_t1' }, adminToken);
    expect(delAlice.status).toBe(200);

    // Bob still keeps historical DM messages
    const bobMsgsAfterDelete = await callApi('desktop_chat', {
      operation: 'list_messages',
      conversationId: convId,
    }, bobToken);
    expect(bobMsgsAfterDelete.status).toBe(200);
    expect((bobMsgsAfterDelete.body.messages as unknown[]).length).toBeGreaterThanOrEqual(1);

    // Re-create user with recycled email alice@alpha.test
    const recreateAlice = await callApi('save_user', {
      name: 'New Alice',
      email: 'alice@alpha.test',
      role: 'employee',
      status: 'active',
      password: 'Password123456!',
    }, adminToken);
    expect(recreateAlice.status).toBe(200);
    const newAliceToken = await loginAs('alice@alpha.test', 'desktop_login');

    const newAliceBootstrap = await callApi('desktop_chat', { operation: 'bootstrap' }, newAliceToken);
    expect(newAliceBootstrap.status).toBe(200);
    expect(newAliceBootstrap.body.conversations).toEqual([]);

    const newAliceReadOld = await callApi('desktop_chat', {
      operation: 'list_messages',
      conversationId: convId,
    }, newAliceToken);
    expect(newAliceReadOld.status).toBe(403);

    // Disable chat for Bob: bootstrap returns empty, list_org_employees returns 403, call_poll omits iceServers
    mock.tables.chat_employee_permissions.push({
      organization_id: 'org_a',
      employee_email: 'bob@alpha.test',
      chat_enabled: false,
      can_create_groups: false,
      can_upload_files: false,
      can_make_calls: false,
    });
    const disabledBoot = await callApi('desktop_chat', { operation: 'bootstrap' }, bobToken);
    expect(disabledBoot.status).toBe(200);
    expect(disabledBoot.body.conversations).toEqual([]);
    const disabledDir = await callApi('desktop_chat', { operation: 'list_org_employees' }, bobToken);
    expect(disabledDir.status).toBe(403);
    const disabledCallPoll = await callApi('desktop_chat', { operation: 'call_poll' }, bobToken);
    expect(disabledCallPoll.status).toBe(200);
    expect(disabledCallPoll.body.iceServers).toBeUndefined();

    // Re-enable Bob and test zombie call resurrection guard + ICE candidate sanitization
    mock.tables.chat_employee_permissions.length = 0;
    const newDm = await callApi('desktop_chat', {
      operation: 'create_direct_conversation',
      targetEmail: 'bob@alpha.test',
    }, newAliceToken);
    expect(newDm.status).toBe(200);
    const newConvId = newDm.body.conversation.id as string;

    const startCall = await callApi('desktop_chat', {
      operation: 'call_start',
      conversationId: newConvId,
      callType: 'audio',
    }, newAliceToken);
    expect(startCall.status).toBe(200);
    const callId = startCall.body.call.id as string;

    // Invalid ICE candidate rejected (400)
    const badIce = await callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'ice_candidate',
      payload: { candidate: 12345, evil: 'x'.repeat(5000) },
    }, newAliceToken);
    expect(badIce.status).toBe(400);

    // End the call, then attempt call_join -> must fail with 409 and NOT resurrect call
    const endCall = await callApi('desktop_chat', { operation: 'call_end', callId }, newAliceToken);
    expect(endCall.status).toBe(200);
    const zombieJoin = await callApi('desktop_chat', { operation: 'call_join', callId }, bobToken);
    expect(zombieJoin.status).toBe(409);
    expect(['ended', 'missed']).toContain(mock.tables.chat_calls.find(c => c.id === callId)!.status);
  });

  it('enforces leave span bounds, blocks cancelling started approved leaves, and supports atomic shift replacement', async () => {
    const { mock, callApi, loginAs, ids } = await seedAuditEnv();
    const adminToken = await loginAs('admin@alpha.test');
    const aliceToken = await loginAs('alice@alpha.test', 'desktop_login');

    // Leave span > 366 days rejected
    const hugeLeave = await callApi('apply_leave', {
      leave_type_id: ids.leaveTypeId,
      from_date: '2026-01-01',
      to_date: '2028-06-01',
      reason: 'Multi-year span',
    }, aliceToken);
    expect(hugeLeave.status).toBe(400);

    // Seed an already-started approved leave for Alice and verify employee cancel_leave is blocked (403)
    const leaveId = crypto.randomUUID();
    mock.tables.leave_requests.push({
      id: leaveId,
      organization_id: 'org_a',
      user_id: 'emp_t1',
      leave_type_id: ids.leaveTypeId,
      from_date: '2020-01-01',
      to_date: '2099-12-31',
      total_days: 5,
      is_half_day: false,
      status: 'approved',
      created_at: new Date().toISOString(),
    });
    const cancelStarted = await callApi('cancel_leave', {
      id: leaveId,
    }, aliceToken);
    expect(cancelStarted.status).toBe(403);

    // Atomic shift replacement via replace_assignment_id
    const assign1 = await callApi('assign_shift', {
      user_ids: ['emp_t1'],
      shift_id: ids.shift1Id,
      effective_from: '2026-05-01',
      effective_to: '2026-05-31',
    }, adminToken);
    expect(assign1.status).toBe(200);
    const assignmentId = (assign1.body.assignments as Array<{ id: string }>)[0]!.id;

    // Seed a second non-overlapping assignment in June
    const assign2 = await callApi('assign_shift', {
      user_ids: ['emp_t1'],
      shift_id: ids.shift1Id,
      effective_from: '2026-06-01',
      effective_to: '2026-06-30',
    }, adminToken);
    expect(assign2.status).toBe(200);

    // Attempt atomic edit that overlaps June -> must return 409 AND keep May assignment intact!
    const badReplace = await callApi('assign_shift', {
      user_ids: ['emp_t1'],
      replace_assignment_id: assignmentId,
      shift_id: ids.shift2Id,
      effective_from: '2026-05-01',
      effective_to: '2026-06-15',
    }, adminToken);
    expect(badReplace.status).toBe(409);
    const stillIntact = mock.tables.employee_shift_assignments.find(a => a.id === assignmentId);
    expect(stillIntact).toBeTruthy();
    expect(stillIntact!.shift_id).toBe(ids.shift1Id);

    // Valid atomic edit updates shift in place with same id
    const goodReplace = await callApi('assign_shift', {
      user_ids: ['emp_t1'],
      replace_assignment_id: assignmentId,
      shift_id: ids.shift2Id,
      effective_from: '2026-05-01',
      effective_to: '2026-05-31',
    }, adminToken);
    expect(goodReplace.status).toBe(200);
    expect(mock.tables.employee_shift_assignments.find(a => a.id === assignmentId)!.shift_id).toBe(ids.shift2Id);
  });

  it('validates Electron URL allowlists, web-admin reportUtils active_input_seconds, and manager nav gating', () => {
    // Electron URL validator
    expect(isAllowedAppNavigationUrl('file:///C:/Users/victim/evil.html')).toBe(false);
    expect(isAllowedAppNavigationUrl('file:///app/dist/renderer/index.html')).toBe(true);
    expect(
      isAllowedAppNavigationUrl(
        'file:///C:/app/dist/renderer/index.html#chat',
        undefined,
        'file:///C:/app/dist/renderer/index.html',
      ),
    ).toBe(true);
    expect(
      isAllowedAppNavigationUrl(
        'file:///C:/other/dist/renderer/index.html',
        undefined,
        'file:///C:/app/dist/renderer/index.html',
      ),
    ).toBe(false);

    expect(
      isAllowedSupabaseStorageUrl(
        'https://proj.supabase.co/storage/v1/object/sign/chat-attachments/org/a.png?token=abc',
        'https://proj.supabase.co',
      ),
    ).toBe(true);
    expect(
      isAllowedSupabaseStorageUrl(
        'https://evil.example/storage/v1/object/sign/a.png',
        'https://proj.supabase.co',
      ),
    ).toBe(false);
    expect(
      isAllowedSupabaseStorageUrl(
        'https://proj.supabase.co/rest/v1/approved_users',
        'https://proj.supabase.co',
      ),
    ).toBe(false);

    // employeeDailyActivity sums active_input_seconds
    const agg = employeeDailyActivity([
      {
        user_id: 'u1',
        local_date: '2026-05-01',
        device_id: 'd1',
        monitored_seconds: 1000,
        active_input_seconds: 600,
        idle_seconds: 200,
        manual_pause_seconds: 0,
        screenshots_count: 5,
      },
      {
        user_id: 'u1',
        local_date: '2026-05-01',
        device_id: 'd2',
        monitored_seconds: 500,
        active_input_seconds: 250,
        idle_seconds: 100,
        manual_pause_seconds: 0,
        screenshots_count: 2,
      },
    ]);
    expect(agg[0]!.active_input_seconds).toBe(850);
    expect(agg[0]!.monitored_seconds).toBe(1500);

    // Manager navigation hides admin-only routes
    const mgrNav = filterNavGroups(ADMIN_NAV_GROUPS, {
      role: 'manager',
      isSuperAdmin: false,
      hasOrganization: true,
    });
    const mgrRoutes = new Set(
      mgrNav.flatMap(g => g.items.flatMap(i => [i.id, ...(i.children?.map(c => c.id) ?? [])])),
    );
    expect(mgrRoutes.has('Overview')).toBe(true);
    expect(mgrRoutes.has('Teams')).toBe(true);
    expect(mgrRoutes.has('Alerts')).toBe(true);
    expect(mgrRoutes.has('Reports/Working Hours')).toBe(true);
    expect(mgrRoutes.has('Settings/Alert Rules')).toBe(true);
    expect(mgrRoutes.has('Settings/Monitoring')).toBe(false);
    expect(mgrRoutes.has('Settings/Breaks')).toBe(false);
    expect(mgrRoutes.has('Settings/Leave Types')).toBe(false);
    expect(mgrRoutes.has('Audit log')).toBe(true);
    expect(mgrRoutes.has('Attendance Settings')).toBe(false);
    expect(mgrRoutes.has('Chat Settings')).toBe(false);
    expect(mgrRoutes.has('Attendance')).toBe(false);
    expect(mgrRoutes.has('Work Schedule')).toBe(false);
    expect(mgrRoutes.has('Breaks')).toBe(false);
    expect(mgrRoutes.has('Leaves')).toBe(false);
    expect(mgrRoutes.has('Chat Overview')).toBe(false);
    expect(mgrRoutes.has('Reports/Daily Attendance')).toBe(false);

    // The Communication section, including Chat Settings, is for admins only
    const adminRoutes = new Set(
      filterNavGroups(ADMIN_NAV_GROUPS, { role: 'admin', isSuperAdmin: false, hasOrganization: true })
        .flatMap(g => g.items.flatMap(i => [i.id, ...(i.children?.map(c => c.id) ?? [])])),
    );
    expect(adminRoutes.has('Chat Settings')).toBe(true);
    expect(adminRoutes.has('Chat Overview')).toBe(true);
    expect(adminRoutes.has('Groups')).toBe(true);
    expect(adminRoutes.has('Shared Files')).toBe(true);
    expect(mgrRoutes.has('Groups')).toBe(false);
    expect(mgrRoutes.has('Shared Files')).toBe(false);
  });

  it('verifies PostgreSQL hardening migration is non-destructive and includes required security & index DDL', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase/migrations/202612240007_audit_perf_security_hardening.sql',
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).not.toMatch(/\b(DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i);
    expect(sql).toMatch(/ALTER FUNCTION public\.consume_admin_login_attempt[\s\S]*SET search_path = public, pg_temp/i);
    expect(sql).toMatch(/REVOKE ALL ON SEQUENCE public\.workspace_settings_id_seq FROM public, anon, authenticated/i);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS/i);
  });
});
