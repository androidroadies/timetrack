import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import { getLocalDate } from '../supabase/functions/admin-api/attendance';
import { handleAdminChat, handleDesktopChat } from '../supabase/functions/admin-api/chat';
import { loadActiveCallsForUser } from '../supabase/functions/admin-api/chatCalls';
import { createRetentionCleanupHandler } from '../supabase/functions/retention-cleanup/index';
import { AppUsageTracker } from '../src/main/input/appUsageTracker';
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

async function setupHarness(envOverrides: Record<string, string> = {}) {
  const mock = createMockFullSupabase();
  const handler = createAdminApiHandler({
    db: mock.db,
    env: (k) => envOverrides[k],
    pbkdf2Iterations: 1000,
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

  const superToken = (await callApi('login', { email: 'super@timetrack.test', password: 'SuperSecretPass123!' })).body.token as string;
  const orgAId = (await callApi('create_organization', {
    name: 'Alpha Corp',
    slug: 'alpha-corp',
    adminName: 'Admin Alpha',
    adminEmail: 'admin@alpha.test',
    adminPassword: 'AlphaAdminPass123!',
    timezone: 'Asia/Kolkata',
  }, superToken)).body.organizationId as string;

  const orgBId = (await callApi('create_organization', {
    name: 'Beta Corp',
    slug: 'beta-corp',
    adminName: 'Admin Beta',
    adminEmail: 'admin@beta.test',
    adminPassword: 'BetaAdminPass123!',
    timezone: 'America/New_York',
  }, superToken)).body.organizationId as string;

  const adminAToken = (await callApi('login', { email: 'admin@alpha.test', password: 'AlphaAdminPass123!' })).body.token as string;
  const adminBToken = (await callApi('login', { email: 'admin@beta.test', password: 'BetaAdminPass123!' })).body.token as string;

  const empA1Id = (await callApi('save_user', {
    name: 'Alice Alpha', email: 'alice@alpha.test', role: 'employee', status: 'active', password: 'AlicePassword123!',
  }, adminAToken)).body.userId as string;
  const empA2Id = (await callApi('save_user', {
    name: 'Bob Alpha', email: 'bob@alpha.test', role: 'employee', status: 'active', password: 'BobPassword1234!',
  }, adminAToken)).body.userId as string;
  const empA3Id = (await callApi('save_user', {
    name: 'Cara Alpha', email: 'cara@alpha.test', role: 'employee', status: 'active', password: 'CaraPassword123!',
  }, adminAToken)).body.userId as string;
  const empB1Id = (await callApi('save_user', {
    name: 'Zoe Beta', email: 'zoe@beta.test', role: 'employee', status: 'active', password: 'ZoePassword1234!',
  }, adminBToken)).body.userId as string;

  const empA1Token = (await callApi('desktop_login', { email: 'alice@alpha.test', password: 'AlicePassword123!', deviceId: 'DEV-A1', deviceName: 'Alice-PC' })).body.token as string;
  const empA2Token = (await callApi('desktop_login', { email: 'bob@alpha.test', password: 'BobPassword1234!', deviceId: 'DEV-A2', deviceName: 'Bob-PC' })).body.token as string;
  const empA3Token = (await callApi('desktop_login', { email: 'cara@alpha.test', password: 'CaraPassword123!', deviceId: 'DEV-A3', deviceName: 'Cara-PC' })).body.token as string;
  const empB1Token = (await callApi('desktop_login', { email: 'zoe@beta.test', password: 'ZoePassword1234!', deviceId: 'DEV-B1', deviceName: 'Zoe-PC' })).body.token as string;

  return {
    mock,
    callApi,
    superToken,
    orgAId,
    orgBId,
    adminAToken,
    adminBToken,
    empA1Id,
    empA2Id,
    empA3Id,
    empB1Id,
    empA1Token,
    empA2Token,
    empA3Token,
    empB1Token,
  };
}

describe('v1.2.0 Backend QA: WebRTC Chat Calls Security, Concurrency & State Integrity (BUG-021, BUG-023, BUG-029)', () => {
  it('enforces call policy revocation mid-call, strict signal schema/rate limits, unjoined media guard & atomic signal poll', async () => {
    const ctx = await setupHarness({ LIVE_SCREEN_ICE_SERVERS: 'not-valid-json' });

    // Create DM between Alice & Bob
    const dm = await ctx.callApi('desktop_chat', { operation: 'create_direct_conversation', targetEmail: 'bob@alpha.test' }, ctx.empA1Token);
    const convId = dm.body.conversation.id as string;

    // Start voice call; verify malformed ICE env falls back gracefully without 500 (BUG-035)
    const start = await ctx.callApi('desktop_chat', { operation: 'call_start', conversationId: convId, callType: 'audio' }, ctx.empA1Token);
    expect(start.status).toBe(200);
    expect(start.body.iceServers[0].urls).toBe('stun:stun.cloudflare.com:3478');
    const callId = start.body.call.id as string;

    // BUG-029: Unjoined Bob (still ringing) cannot call call_media_state to promote voice call to video
    const unjoinedMedia = await ctx.callApi('desktop_chat', {
      operation: 'call_media_state',
      callId,
      videoEnabled: true,
    }, ctx.empA2Token);
    expect(unjoinedMedia.status).toBe(403);
    const callRow = ctx.mock.tables.chat_calls.find((c) => c.id === callId)!;
    expect(callRow.call_type).toBe('audio');

    // BUG-029: Initiator Alice cannot decline her own call
    const selfDecline = await ctx.callApi('desktop_chat', { operation: 'call_decline', callId }, ctx.empA1Token);
    expect(selfDecline.status).toBe(400);

    // Bob joins the call
    const join = await ctx.callApi('desktop_chat', { operation: 'call_join', callId, videoEnabled: false }, ctx.empA2Token);
    expect(join.status).toBe(200);

    // BUG-029: Joined Bob cannot call call_decline
    const joinedDecline = await ctx.callApi('desktop_chat', { operation: 'call_decline', callId }, ctx.empA2Token);
    expect(joinedDecline.status).toBe(409);

    // BUG-023: Invalid signal payloads rejected (bad SDP, missing ICE candidates, oversized desktop_chat body)
    expect((await ctx.callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'offer',
      payload: { sdp: { type: 'offer', sdp: 'malicious-non-sdp' } },
    }, ctx.empA1Token)).status).toBe(400);

    expect((await ctx.callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'ice',
      payload: { junk: true },
    }, ctx.empA1Token)).status).toBe(400);

    // Non-upload desktop_chat body exceeding 32 KB is rejected with 413
    expect((await ctx.callApi('desktop_chat', {
      operation: 'send_message',
      conversationId: convId,
      content: 'a'.repeat(40_000),
    }, ctx.empA1Token)).status).toBe(413);

    // Valid offer sent by Alice; unknown extra keys stripped
    const goodSig = await ctx.callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'offer',
      payload: { sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' }, extraEvilKey: 'drop-me' },
    }, ctx.empA1Token);
    expect(goodSig.status).toBe(200);
    const storedSig = ctx.mock.tables.chat_call_signals.find((s) => s.id === goodSig.body.id)!;
    expect((storedSig.payload as Record<string, unknown>).extraEvilKey).toBeUndefined();

    // BUG-029: Concurrent call_poll requests deliver each signal AT MOST ONCE
    const [poll1, poll2] = await Promise.all([
      ctx.callApi('desktop_chat', { operation: 'call_poll', callId }, ctx.empA2Token),
      ctx.callApi('desktop_chat', { operation: 'call_poll', callId }, ctx.empA2Token),
    ]);
    expect(poll1.status).toBe(200);
    expect(poll2.status).toBe(200);
    expect(poll1.body.signals.length + poll2.body.signals.length).toBe(1);

    // BUG-023: Rate limit enforces 429 after 120 signals in a minute
    for (let i = 0; i < 119; i++) {
      ctx.mock.tables.chat_call_signals.push({
        id: crypto.randomUUID(),
        call_id: callId,
        organization_id: ctx.orgAId,
        from_email: 'alice@alpha.test',
        to_email: 'bob@alpha.test',
        signal_type: 'ice',
        payload: { candidate: { candidate: 'candidate:1' } },
        consumed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      });
    }
    const rateLimited = await ctx.callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'ice',
      payload: { candidate: { candidate: 'candidate:overflow' } },
    }, ctx.empA1Token);
    expect(rateLimited.status).toBe(429);

    // BUG-021: Mid-call admin revocation of allow_calls immediately cuts off call_signal_send, call_media_state, and call_poll
    await ctx.callApi('admin_chat', { operation: 'update_settings', settings: { allow_calls: false } }, ctx.adminAToken);
    expect((await ctx.callApi('desktop_chat', {
      operation: 'call_media_state',
      callId,
      audioMuted: true,
    }, ctx.empA1Token)).status).toBe(403);
    expect((await ctx.callApi('desktop_chat', {
      operation: 'call_poll',
      callId,
    }, ctx.empA2Token)).status).toBe(403);
    expect((await ctx.callApi('desktop_chat', {
      operation: 'call_signal_send',
      callId,
      toEmail: 'bob@alpha.test',
      signalType: 'ice',
      payload: { candidate: { candidate: 'candidate:blocked' } },
    }, ctx.empA1Token)).status).toBe(403);
  });

  it('rejects joining calls in archived groups, auto-joins simultaneous call_start race, and cleans up calls on group removal / suspend / delete / org deactivate (BUG-021, BUG-025, BUG-029)', async () => {
    const ctx = await setupHarness();

    const grp = await ctx.callApi('desktop_chat', {
      operation: 'create_group_conversation',
      name: 'Core Eng',
      memberIds: ['bob@alpha.test', 'cara@alpha.test'],
    }, ctx.empA1Token);
    const groupId = grp.body.conversation.id as string;

    // Simultaneous call_start race: both Alice and Bob start at once -> both succeed & share ONE call
    const [s1, s2] = await Promise.all([
      ctx.callApi('desktop_chat', { operation: 'call_start', conversationId: groupId, callType: 'audio' }, ctx.empA1Token),
      ctx.callApi('desktop_chat', { operation: 'call_start', conversationId: groupId, callType: 'audio' }, ctx.empA2Token),
    ]);
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s1.body.call.id).toBe(s2.body.call.id);
    const callId = s1.body.call.id as string;

    // Cara joins too
    expect((await ctx.callApi('desktop_chat', { operation: 'call_join', callId }, ctx.empA3Token)).status).toBe(200);

    // Removing Cara from group immediately marks her left in the active call
    expect((await ctx.callApi('desktop_chat', {
      operation: 'manage_group_member',
      conversationId: groupId,
      memberAction: 'remove',
      targetEmail: 'cara@alpha.test',
    }, ctx.empA1Token)).status).toBe(200);
    const caraPart = ctx.mock.tables.chat_call_participants.find((p) => p.call_id === callId && p.employee_email === 'cara@alpha.test')!;
    expect(caraPart.status).toBe('left');

    // Archiving group blocks new call_join attempts
    expect((await ctx.callApi('admin_chat', { operation: 'manage_group', groupId, groupAction: 'archive' }, ctx.adminAToken)).status).toBe(200);
    // Re-add cara via table isn't needed; Bob trying to re-join archived call is blocked (403)
    expect((await ctx.callApi('desktop_chat', { operation: 'call_join', callId }, ctx.empA2Token)).status).toBe(403);

    // Suspending Bob immediately removes him from the active call & sets presence offline
    expect((await ctx.callApi('save_user', {
      userId: ctx.empA2Id, name: 'Bob Alpha', email: 'bob@alpha.test', role: 'employee', status: 'suspended',
    }, ctx.adminAToken)).status).toBe(200);
    const bobPart = ctx.mock.tables.chat_call_participants.find((p) => p.call_id === callId && p.employee_email === 'bob@alpha.test')!;
    expect(bobPart.status).toBe('left');

    // Deleting Alice ends the remaining solo call cleanly
    expect((await ctx.callApi('delete_user', { userId: ctx.empA1Id }, ctx.adminAToken)).status).toBe(200);
    const endedCall = ctx.mock.tables.chat_calls.find((c) => c.id === callId)!;
    expect(endedCall.status).toBe('ended');

    // Deactivating Org A ends all active calls in Org A
    const dmB = await ctx.callApi('desktop_chat', { operation: 'create_group_conversation', name: 'Ops', memberIds: [] }, ctx.empB1Token);
    const orgBCall = await ctx.callApi('desktop_chat', { operation: 'call_start', conversationId: dmB.body.conversation.id, callType: 'audio' }, ctx.empB1Token);
    expect(orgBCall.status).toBe(200);
    expect((await ctx.callApi('toggle_organization_status', { organizationId: ctx.orgBId, status: 'inactive' }, ctx.superToken)).status).toBe(200);
    expect(ctx.mock.tables.chat_calls.find((c) => c.id === orgBCall.body.call.id)?.status).toBe('ended');
  });
});

describe('v1.2.0 Backend QA: Chat Isolation, Membership, Storage & Email-Change Hardening (BUG-022, BUG-024, BUG-025, BUG-030)', () => {
  it('blocks typing oracle/spoofing, removed-member edit, deleted-attachment download, duplicate upload, and storage leaks on group delete', async () => {
    const ctx = await setupHarness();

    // Private DM between Alice & Bob (Cara is NOT a member; Zoe is in Org B)
    const dm = await ctx.callApi('desktop_chat', { operation: 'create_direct_conversation', targetEmail: 'bob@alpha.test' }, ctx.empA1Token);
    const dmId = dm.body.conversation.id as string;

    // BUG-022: Zoe (Org B) cannot spoof typingConversationId = Org A's DM; Cara (non-member Org A) cannot spoof typing into Alice/Bob's DM
    await ctx.callApi('desktop_chat', { operation: 'update_presence', status: 'online', typingConversationId: dmId }, ctx.empB1Token);
    await ctx.callApi('desktop_chat', { operation: 'update_presence', status: 'online', typingConversationId: dmId }, ctx.empA3Token);
    const zoePres = ctx.mock.tables.chat_user_presence.find((p) => p.employee_email === 'zoe@beta.test');
    const caraPres = ctx.mock.tables.chat_user_presence.find((p) => p.employee_email === 'cara@alpha.test');
    expect(zoePres?.typing_conversation_id).toBeNull();
    expect(caraPres?.typing_conversation_id).toBeNull();

    const bobBoot = await ctx.callApi('desktop_chat', { operation: 'bootstrap' }, ctx.empA2Token);
    expect(bobBoot.body.typingByConv[dmId]).toBeUndefined();

    // Create group with Alice (owner) & Bob (member)
    const grp = await ctx.callApi('desktop_chat', {
      operation: 'create_group_conversation', name: 'Secret Project', memberIds: ['bob@alpha.test'],
    }, ctx.empA1Token);
    const groupId = grp.body.conversation.id as string;

    // Bob sends a text message and uploads a PNG attachment with idempotency key
    const bobMsg = await ctx.callApi('desktop_chat', {
      operation: 'send_message', conversationId: groupId, content: 'Original message',
    }, ctx.empA2Token);
    expect(bobMsg.status).toBe(200);

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const up1 = await ctx.callApi('desktop_chat', {
      operation: 'upload_attachment',
      conversationId: groupId,
      clientMessageId: 'idem-att-1',
      fileName: 'spec.png',
      mimeType: 'image/png',
      fileBase64: pngBytes.toString('base64'),
    }, ctx.empA2Token);
    expect(up1.status).toBe(200);
    const storageBeforeRetry = ctx.mock.storageFiles.size;

    // BUG-030: Retry upload_attachment with same clientMessageId -> idempotent, zero duplicate storage blob or attachment row!
    const up2 = await ctx.callApi('desktop_chat', {
      operation: 'upload_attachment',
      conversationId: groupId,
      clientMessageId: 'idem-att-1',
      fileName: 'spec.png',
      mimeType: 'image/png',
      fileBase64: pngBytes.toString('base64'),
    }, ctx.empA2Token);
    expect(up2.status).toBe(200);
    expect(up2.body.idempotent).toBe(true);
    expect(ctx.mock.storageFiles.size).toBe(storageBeforeRetry);
    expect(ctx.mock.tables.chat_message_attachments).toHaveLength(1);
    const attId = up1.body.message.attachments[0].id as string;
    const attMsgId = up1.body.message.id as string;

    // BUG-024: Remove Bob from group -> Bob CANNOT edit his historical message
    await ctx.callApi('desktop_chat', {
      operation: 'manage_group_member', conversationId: groupId, memberAction: 'remove', targetEmail: 'bob@alpha.test',
    }, ctx.empA1Token);
    expect((await ctx.callApi('desktop_chat', {
      operation: 'edit_message', messageId: bobMsg.body.message.id, content: 'Tampered after kick',
    }, ctx.empA2Token)).status).toBe(403);

    // BUG-024: Delete file message -> get_attachment_url MUST reject download, and the stored file is removed too
    expect((await ctx.callApi('desktop_chat', { operation: 'delete_message', messageId: attMsgId }, ctx.empA1Token)).status).toBe(200);
    // The file and its record are both gone, so the request is refused like any unknown attachment
    expect((await ctx.callApi('desktop_chat', { operation: 'get_attachment_url', attachmentId: attId }, ctx.empA1Token)).status).toBe(403);

    // BUG-030: Deleting the group removes its chat-attachments files from Storage
    expect(ctx.mock.storageFiles.size).toBe(0);
    expect((await ctx.callApi('desktop_chat', {
      operation: 'upload_attachment', conversationId: groupId, fileName: 'second.txt', mimeType: 'text/plain',
      fileBase64: Buffer.from('second file').toString('base64'),
    }, ctx.empA1Token)).status).toBe(200);
    expect(ctx.mock.storageFiles.size).toBe(1);
    expect((await ctx.callApi('admin_chat', { operation: 'manage_group', groupId, groupAction: 'delete' }, ctx.adminAToken)).status).toBe(200);
    expect(ctx.mock.storageFiles.size).toBe(0);

    // BUG-025: Super admin cannot self-downgrade via save_user
    expect((await ctx.callApi('save_user', {
      userId: 'super_1', name: 'Super', email: 'super@timetrack.test', role: 'admin', status: 'active',
    }, ctx.superToken)).status).toBe(400);

    // BUG-025: Changing Alice's email migrates her DM so a new user taking alice@alpha.test CANNOT see her private DM!
    await ctx.callApi('desktop_chat', { operation: 'send_message', conversationId: dmId, content: 'Confidential HR note' }, ctx.empA1Token);
    expect((await ctx.callApi('save_user', {
      userId: ctx.empA1Id, name: 'Alice Alpha', email: 'alice.renamed@alpha.test', role: 'employee', status: 'active',
    }, ctx.adminAToken)).status).toBe(200);

    const newHireRes = await ctx.callApi('save_user', {
      name: 'New Alice', email: 'alice@alpha.test', role: 'employee', status: 'active', password: 'NewHirePassword123!',
    }, ctx.adminAToken);
    expect(newHireRes.status).toBe(200);
    const newHireToken = (await ctx.callApi('desktop_login', {
      email: 'alice@alpha.test', password: 'NewHirePassword123!', deviceId: 'DEV-NEW', deviceName: 'New-PC',
    })).body.token as string;
    const newHireBoot = await ctx.callApi('desktop_chat', { operation: 'bootstrap' }, newHireToken);
    expect(newHireBoot.body.conversations).toHaveLength(0);
    expect((await ctx.callApi('desktop_chat', { operation: 'list_messages', conversationId: dmId }, newHireToken)).status).toBe(403);
  });
});

describe('v1.2.0 Backend QA: Attendance, Desktop Sync Timestamp Validation & Atomic Leave Review (BUG-027, BUG-028, BUG-031, BUG-035)', () => {
  it('prevents idle desktop sync from force-closing API check-ins, classifies paid desktop breaks, rejects forged timestamps, and uses atomic leave RPC', async () => {
    const ctx = await setupHarness();
    const todayIst = getLocalDate(new Date(), 'Asia/Kolkata');

    // BUG-027: Employee checks in & starts a break via API; idle desktop heartbeat MUST NOT force-checkout!
    const ci = await ctx.callApi('employee_check_in', {}, ctx.empA1Token);
    expect(ci.status).toBe(200);
    const brk = await ctx.callApi('employee_start_break', {}, ctx.empA1Token);
    expect(brk.status).toBe(200);

    const idleSync = await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: todayIst, timezone: 'Asia/Kolkata', status: 'idle',
      monitoredSeconds: 0, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0, segments: [],
    }, ctx.empA1Token);
    expect(idleSync.status).toBe(200);

    const statusAfterIdle = await ctx.callApi('employee_attendance_status', {}, ctx.empA1Token);
    expect(statusAfterIdle.body.record.check_out_at).toBeNull();
    expect(statusAfterIdle.body.activeBreak).toBeTruthy();

    // BUG-027: synthesizeDesktopRecord honors paid break_types (Tea Break = paid, not deducted from net hours)
    const pastDate = '2026-12-22';
    ctx.mock.tables.time_segments.push(
      { id: 'ts1', organization_id: ctx.orgAId, user_id: ctx.empA2Id, local_date: pastDate, type: 'monitoring', start_at: `${pastDate}T05:00:00.000Z`, end_at: `${pastDate}T08:00:00.000Z`, duration_seconds: 10800, reason: 'user_started' },
      { id: 'ts2', organization_id: ctx.orgAId, user_id: ctx.empA2Id, local_date: pastDate, type: 'paused_manual', start_at: `${pastDate}T08:00:00.000Z`, end_at: `${pastDate}T08:15:00.000Z`, duration_seconds: 900, reason: 'Tea break' },
      { id: 'ts3', organization_id: ctx.orgAId, user_id: ctx.empA2Id, local_date: pastDate, type: 'monitoring', start_at: `${pastDate}T08:15:00.000Z`, end_at: `${pastDate}T14:00:00.000Z`, duration_seconds: 20700, reason: 'user_resumed' },
    );
    const dailyPast = await ctx.callApi('daily_attendance_report', { date: pastDate }, ctx.adminAToken);
    const bobRow = dailyPast.body.rows.find((r: { user_id: string }) => r.user_id === ctx.empA2Id);
    expect(bobRow.gross_minutes).toBe(540);
    expect(bobRow.paid_break_minutes).toBe(15);
    expect(bobRow.unpaid_break_minutes).toBe(0);
    expect(bobRow.net_minutes).toBe(540);

    // BUG-028: Manipulated future localDate, out-of-range segment timestamps, and spoofed counters rejected (400)
    expect((await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: '2099-01-01', timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 60, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
    }, ctx.empA1Token)).status).toBe(400);

    expect((await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: todayIst, timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 9999999, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
    }, ctx.empA1Token)).status).toBe(400);

    expect((await ctx.callApi('desktop_sync', {
      deviceId: 'DEV-A1', deviceName: 'Alice-PC', os: 'Windows 11',
      localDate: todayIst, timezone: 'Asia/Kolkata', status: 'monitoring',
      monitoredSeconds: 60, manualPauseSeconds: 0, systemPauseSeconds: 0, screenshotsCount: 0,
      segments: [{ id: 'forged', type: 'monitoring', start_at: '1999-01-01T00:00:00.000Z', end_at: '1999-01-01T01:00:00.000Z', duration_seconds: 3600 }],
    }, ctx.empA1Token)).status).toBe(400);

    // BUG-035: Google Drive root_folder_id injection rejected (400)
    expect((await ctx.callApi('update_organization', {
      organizationId: ctx.orgAId,
      storageProvider: 'google_drive',
      storageConfig: { root_folder_id: "' or '1'='1" },
    }, ctx.superToken)).status).toBe(400);

    // BUG-031: Leave approval uses atomic RPC and blocks concurrent double deduction
    const casual = (await ctx.callApi('list_leave_types', {}, ctx.adminAToken)).body.leaveTypes.find((l: { code: string }) => l.code === 'casual');
    const applied = await ctx.callApi('apply_leave', {
      leave_type_id: casual.id, from_date: '2026-12-28', to_date: '2026-12-29', reason: 'Year end break',
    }, ctx.empA2Token);
    expect(applied.status).toBe(200);
    const race = await Promise.all([
      ctx.callApi('review_leave', { id: applied.body.request.id, status: 'approved' }, ctx.adminAToken),
      ctx.callApi('review_leave', { id: applied.body.request.id, status: 'approved' }, ctx.adminAToken),
    ]);
    expect(race.filter((r) => r.status === 200)).toHaveLength(1);
    expect(race.filter((r) => r.status === 409)).toHaveLength(1);
    const bal = (await ctx.callApi('list_leave_balances', { year: 2026 }, ctx.empA2Token)).body.balances[0];
    expect(bal.used_days).toBe(2);
    expect(bal.pending_days).toBe(0);
  });
});

describe('v1.2.0 Backend QA: Retention, Migration Hardening, Performance & Desktop Bounds (BUG-026, BUG-032, BUG-033, BUG-034)', () => {
  it('purges expired completed chat_calls per organization while preserving active calls and other orgs, and validates 202612240005 SQL', async () => {
    const sql = fs.readFileSync(
      path.resolve(import.meta.dirname, '../supabase/migrations/202612240005_backend_qa_v120_hardening.sql'),
      'utf8',
    );
    expect(sql).toContain('revoke all on table public.%I from public, anon, authenticated');
    expect(sql).toContain('with missed_calls as');
    expect(sql).toContain('with abandoned_calls as');
    expect(sql).toContain('delete from public.chat_calls');
    expect(sql).toContain('idx_chat_call_signals_org_sender_created');

    const mock = createMockFullSupabase();
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z');
    const cleanup = createRetentionCleanupHandler({ db: mock.db, now: () => nowMs });
    mock.tables.workspace_settings.push(
      { organization_id: 'org_short', retention_days: 7, timezone: 'UTC' },
      { organization_id: 'org_long', retention_days: 365, timezone: 'UTC' },
    );
    const oldIso = new Date(nowMs - 30 * 86400_000).toISOString();
    mock.tables.chat_calls.push(
      { id: 'c-short-old', organization_id: 'org_short', status: 'ended', ended_at: oldIso, created_at: oldIso },
      { id: 'c-short-live', organization_id: 'org_short', status: 'active', ended_at: null, created_at: oldIso },
      { id: 'c-long-old', organization_id: 'org_long', status: 'ended', ended_at: oldIso, created_at: oldIso },
    );
    mock.tables.chat_call_participants.push(
      { id: 'p1', call_id: 'c-short-old', organization_id: 'org_short', status: 'left' },
      { id: 'p2', call_id: 'c-short-live', organization_id: 'org_short', status: 'joined' },
    );

    const res = await cleanup(new Request('https://fn.local/retention-cleanup', {
      method: 'POST',
      headers: { 'x-cron-secret': 'test-cron-secret-0123456789abcdef' },
    }));
    expect(res.status).toBe(200);
    expect(mock.tables.chat_calls.map((c) => c.id)).toEqual(['c-short-live', 'c-long-old']);
    expect(mock.tables.chat_call_participants.map((p) => p.id)).toEqual(['p2']);
  });

  it('batches loadActiveCallsForUser in O(1) queries (2 queries for 25 calls) and skips time_segments scan when attendance_records exist', async () => {
    const mock = createMockFullSupabase();
    const orgId = 'org_perf';
    const nowIso = new Date().toISOString();
    const convIds: string[] = [];
    const nameMap = new Map<string, string>();
    const convNameMap = new Map<string, string | null>();
    for (let i = 0; i < 25; i++) {
      const cid = crypto.randomUUID();
      const callId = crypto.randomUUID();
      convIds.push(cid);
      convNameMap.set(cid, `Room ${i}`);
      mock.tables.chat_calls.push({
        id: callId, organization_id: orgId, conversation_id: cid, call_type: 'audio', mode: 'group',
        status: 'active', initiated_by: `host${i}@org.test`, started_at: nowIso, connected_at: nowIso,
        ended_at: null, peak_participants: 3, created_at: nowIso, updated_at: nowIso,
      });
      mock.tables.chat_call_participants.push(
        { id: crypto.randomUUID(), call_id: callId, organization_id: orgId, employee_email: `host${i}@org.test`, status: 'joined', last_heartbeat_at: nowIso, created_at: nowIso },
        { id: crypto.randomUUID(), call_id: callId, organization_id: orgId, employee_email: 'me@org.test', status: 'ringing', last_heartbeat_at: nowIso, created_at: nowIso },
      );
    }

    const qBefore = { ...mock.queryCounts };
    const callRes = await loadActiveCallsForUser(
      {
        db: mock.db,
        fail: (_s, m) => { throw new Error(m); },
        checked: (r) => { if (r.error) throw new Error('db'); return r.data; },
      },
      orgId,
      'me@org.test',
      convIds,
      nameMap,
      convNameMap,
    );
    expect(Object.keys(callRes.activeCallsByConv)).toHaveLength(25);
    expect(callRes.incomingCalls).toHaveLength(25);
    expect((mock.queryCounts.chat_call_participants ?? 0) - (qBefore.chat_call_participants ?? 0)).toBe(1);
    expect((mock.queryCounts.chat_calls ?? 0) - (qBefore.chat_calls ?? 0)).toBe(1);

    // Verify daily & monthly attendance reports skip time_segments scan when all attendance_records exist
    const ctx = await setupHarness();
    const targetDate = '2026-11-12';
    for (const uid of [ctx.empA1Id, ctx.empA2Id, ctx.empA3Id]) {
      ctx.mock.tables.attendance_records.push({
        id: `${uid}:${targetDate}`, organization_id: ctx.orgAId, user_id: uid, attendance_date: targetDate,
        status: 'present', check_in_at: `${targetDate}T05:00:00.000Z`, check_out_at: `${targetDate}T14:00:00.000Z`,
        gross_minutes: 540, net_minutes: 480, total_break_minutes: 60, unpaid_break_minutes: 60, paid_break_minutes: 0,
      });
    }
    const segsBeforeDaily = ctx.mock.queryCounts.time_segments ?? 0;
    const dailyRes = await ctx.callApi('daily_attendance_report', { date: targetDate }, ctx.adminAToken);
    expect(dailyRes.status).toBe(200);
    expect((ctx.mock.queryCounts.time_segments ?? 0) - segsBeforeDaily).toBe(0);

    const segsBeforeMonthly = ctx.mock.queryCounts.time_segments ?? 0;
    const monthlyRes = await ctx.callApi('monthly_attendance_report', { year: 2026, month: 11 }, ctx.adminAToken);
    expect(monthlyRes.status).toBe(200);
    expect((ctx.mock.queryCounts.time_segments ?? 0) - segsBeforeMonthly).toBe(0);
  });

  it('bounds AppUsageTracker memory offline and drains oldest-first batches without data loss (BUG-034)', () => {
    const tracker = new AppUsageTracker();
    const baseMs = Date.parse('2026-01-15T00:00:00.000Z');
    // Push 1,200 distinct historical buckets (> 1,000 cap)
    for (let i = 0; i < 1200; i++) {
      tracker.recordRawLine(
        JSON.stringify({ appName: `App${i}`, windowTitle: `Win ${i}`, address: null }),
        baseMs + i * 5 * 60_000,
      );
    }
    // Bounded at 1,000 entries max, default snapshot returns oldest 150
    const batch1 = tracker.snapshot();
    expect(batch1).toHaveLength(150);
    expect(batch1[0]!.appName).toBe('App200'); // Oldest 200 evicted by 1,000 cap

    // Acknowledging batch1 leaves the remaining 850 entries intact for subsequent syncs (no silent drop!)
    tracker.acknowledge(batch1);
    const batch2 = tracker.snapshot();
    expect(batch2).toHaveLength(150);
    expect(batch2[0]!.appName).toBe('App350');
  });
});
