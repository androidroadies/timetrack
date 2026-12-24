import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminApiHandler } from '../supabase/functions/admin-api/index';
import {
  cleanDisplayFileName,
  validateFileContent,
  validateMagicBytes,
} from '../supabase/functions/admin-api/chatFileValidation';
import { createRetentionCleanupHandler } from '../supabase/functions/retention-cleanup/index';
import { createMockFullSupabase } from './helpers/mockSupabaseDb';
import { makeZip } from './helpers/zip';

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function setup() {
  const mock = createMockFullSupabase();
  const handler = createAdminApiHandler({
    db: mock.db, env: () => undefined, emailTransport: null, syncEmailDelivery: true, fetchImpl: mock.storageFetch,
  });
  for (const org of ['alpha', 'beta']) {
    mock.tables.organizations.push({ id: org, name: org, slug: org, status: 'active' });
    mock.tables.workspace_settings.push({
      organization_id: org, timezone: 'UTC', working_hours_start: '09:00', working_hours_end: '18:00',
      working_days: ['mon', 'tue', 'wed', 'thu', 'fri'], retention_days: 90,
    });
  }
  const tokens: Record<string, string> = {};
  const addUser = (name: string, org: string, role = 'employee') => {
    const email = `${name}@${org}.test`;
    mock.tables.approved_users.push({ user_id: `u-${name}`, name, email, role, status: 'active', organization_id: org });
    const token = sha256(`token-${name}`);
    tokens[name] = token;
    mock.tables.user_sessions.push({
      token_hash: sha256(token), user_id: `u-${name}`, client_type: role === 'employee' ? 'desktop' : 'web',
      device_id: 'D1', expires_at: new Date(Date.now() + 86400_000).toISOString(), revoked_at: null,
    });
    return email;
  };
  for (const n of ['alice', 'bob', 'cara']) addUser(n, 'alpha');
  for (const n of ['zed', 'yan']) addUser(n, 'beta');
  addUser('adam', 'alpha', 'admin');
  addUser('brenda', 'beta', 'admin');

  const call = async (who: string, action: string, body: Json) => {
    const res = await handler(new Request('http://local/admin-api', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
    }));
    return { status: res.status, body: (await res.json()) as Json };
  };
  const chat = (who: string, operation: string, body: Json = {}) => call(who, 'desktop_chat', { operation, ...body });
  const admin = (who: string, operation: string, body: Json = {}) => call(who, 'admin_chat', { operation, ...body });
  const ok = async (p: ReturnType<typeof chat>) => {
    const res = await p;
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };
  const dm = async (a: string, b: string) =>
    (await ok(chat(a, 'create_direct_conversation', { targetEmail: b }))).conversation.id as string;
  const group = async (owner: string, members: string[], name = 'Project') =>
    (await ok(chat(owner, 'create_group_conversation', { name, memberIds: members }))).conversation.id as string;
  const send = async (who: string, conversationId: string, content: string, extra: Json = {}) => {
    // Distinct timestamps: Postgres has microseconds, the mock only milliseconds
    await new Promise((r) => setTimeout(r, 2));
    return (await ok(chat(who, 'send_message', { conversationId, content, ...extra }))).message as Json;
  };
  const upload = async (who: string, conversationId: string, fileName: string, mimeType: string, bytes: Buffer, extra: Json = {}) => {
    const clientMessageId = crypto.randomUUID();
    const started = await chat(who, 'create_upload', { conversationId, clientMessageId, fileName, mimeType, fileSize: bytes.length, ...extra });
    if (started.status !== 200) return { started, done: started, clientMessageId };
    await mock.storageFetch(started.body.uploadUrl, {
      method: 'PUT', headers: { 'content-type': extra.putType ?? started.body.contentType }, body: new Uint8Array(extra.putBytes ?? bytes) as unknown as BodyInit,
    });
    const done = await chat(who, 'complete_upload', { uploadId: started.body.uploadId, conversationId, clientMessageId });
    return { started, done, clientMessageId };
  };
  return { mock, handler, call, chat, admin, ok, dm, group, send, upload, addUser };
}

let t: ReturnType<typeof setup>;
beforeEach(() => { t = setup(); });

describe('organisation isolation at the API', () => {
  it('refuses every operation on another organisation’s records, for employees and administrators', async () => {
    const conversationId = await t.dm('alice', 'bob@alpha.test');
    const msg = await t.send('alice', conversationId, 'alpha confidential');
    const file = (await t.upload('alice', conversationId, 'plan.png', 'image/png', PNG)).done.body.message;
    const attachmentId = file.attachments[0].id;
    const zedDm = await t.dm('zed', 'yan@beta.test');

    const attempts: Array<[string, Json]> = [
      ['list_messages', { conversationId }],
      ['list_pinned_messages', { conversationId }],
      ['send_message', { conversationId, content: 'x' }],
      ['mark_read', { conversationId }],
      ['mark_delivered', { items: [{ conversationId, upToCreatedAt: new Date().toISOString() }] }],
      ['update_conversation_prefs', { conversationId, muted: true }],
      ['search_messages', { conversationId, query: 'confidential' }],
      ['list_shared_files', { conversationId }],
      ['create_upload', { conversationId, clientMessageId: 'x', fileName: 'a.png', mimeType: 'image/png', fileSize: 12 }],
      ['get_attachment_url', { attachmentId }],
      ['edit_message', { messageId: msg.id, content: 'x' }],
      ['delete_message', { messageId: msg.id }],
      ['toggle_reaction', { messageId: msg.id, emoji: '👍' }],
      ['toggle_pin_message', { messageId: msg.id }],
      ['report_message', { messageId: msg.id, reason: 'x' }],
      ['forward_message', { messageId: msg.id, conversationId: zedDm, clientMessageId: 'x' }],
      ['send_message', { conversationId: zedDm, content: 'fwd', forwardedFromId: msg.id }],
      ['create_direct_conversation', { targetEmail: 'bob@alpha.test' }],
      ['create_group_conversation', { name: 'mix', memberIds: ['yan@beta.test', 'bob@alpha.test'] }],
    ];
    for (const [operation, body] of attempts) {
      const res = await t.chat('zed', operation, body);
      expect([403, 404], `${operation} returned ${res.status}`).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain('confidential');
    }
    expect((await t.ok(t.chat('zed', 'search_messages', { query: 'confidential' }))).results).toEqual([]);
    expect((await t.ok(t.chat('zed', 'list_shared_files'))).results).toEqual([]);
    expect((await t.ok(t.chat('zed', 'get_group_avatars', { conversationIds: [conversationId] }))).avatars).toEqual({});
    const boot = await t.ok(t.chat('zed', 'bootstrap'));
    expect(boot.employees.map((e: Json) => e.email)).toEqual(['yan@beta.test']);
    expect(JSON.stringify(boot)).not.toContain('alpha');

    // An administrator of another organisation cannot reach it either, even by naming the organisation
    const overview = await t.ok(t.call('brenda', 'admin_chat', { operation: 'overview', organizationId: 'beta' }));
    expect(JSON.stringify(overview)).not.toContain('alpha.test');
    const foreign = await t.call('brenda', 'admin_chat', { operation: 'overview', organizationId: 'alpha' });
    if (foreign.status === 200) expect(JSON.stringify(foreign.body)).not.toContain('alpha.test');
  });

  it('blocks a deactivated employee immediately', async () => {
    const conversationId = await t.dm('alice', 'bob@alpha.test');
    t.mock.tables.approved_users.find((u) => u.user_id === 'u-bob')!.status = 'inactive';
    expect((await t.chat('bob', 'list_messages', { conversationId })).status).toBe(403);
    const boot = await t.ok(t.chat('alice', 'bootstrap'));
    expect(boot.employees.map((e: Json) => e.email)).toEqual(['cara@alpha.test']);
  });

  it('does not offer people who cannot use chat: administrators and employees with chat turned off', async () => {
    await t.ok(t.admin('adam', 'update_employee_permissions', { employeeEmail: 'cara@alpha.test', chat_enabled: false }));
    const boot = await t.ok(t.chat('alice', 'bootstrap'));
    expect(boot.employees.map((e: Json) => e.email)).toEqual(['bob@alpha.test']);
    for (const targetEmail of ['cara@alpha.test', 'adam@alpha.test']) {
      expect((await t.chat('alice', 'create_direct_conversation', { targetEmail })).status).toBe(403);
    }
  });
});

describe('group history and permissions', () => {
  it('hides everything sent before someone joined, through every path', async () => {
    const id = await t.group('alice', ['bob@alpha.test']);
    const old = await t.send('alice', id, 'salary review secret');
    const oldFile = (await t.upload('alice', id, 'secret.png', 'image/png', PNG)).done.body.message;
    await t.ok(t.chat('alice', 'toggle_pin_message', { messageId: old.id }));
    await new Promise((r) => setTimeout(r, 3));
    await t.ok(t.chat('alice', 'manage_group_member', { conversationId: id, memberAction: 'add', targetEmail: 'cara@alpha.test' }));

    let boot = await t.ok(t.chat('cara', 'bootstrap'));
    expect(boot.conversations[0]).toMatchObject({ unread_count: 0, last_message_preview: null });
    expect(JSON.stringify(boot)).not.toContain('secret');
    expect((await t.ok(t.chat('cara', 'list_messages', { conversationId: id }))).messages).toEqual([]);
    expect((await t.ok(t.chat('cara', 'list_pinned_messages', { conversationId: id }))).messages).toEqual([]);
    expect((await t.ok(t.chat('cara', 'search_messages', { query: 'secret' }))).results).toEqual([]);
    expect((await t.ok(t.chat('cara', 'list_shared_files'))).results).toEqual([]);
    expect((await t.chat('cara', 'get_attachment_url', { attachmentId: oldFile.attachments[0].id })).status).toBe(404);
    expect((await t.chat('cara', 'toggle_reaction', { messageId: old.id, emoji: '👍' })).status).toBe(404);
    expect((await t.chat('cara', 'send_message', { conversationId: id, content: 'x', forwardedFromId: old.id })).status).toBe(404);

    // A reply quoting an older message does not leak the quoted text
    await t.send('bob', id, 'agreed', { replyToId: old.id });
    const [reply] = (await t.ok(t.chat('cara', 'list_messages', { conversationId: id }))).messages;
    expect(reply.reply_to).toEqual({ id: old.id, sender_name: null, preview: null });
    const forBob = (await t.ok(t.chat('bob', 'list_messages', { conversationId: id }))).messages.at(-1);
    expect(forBob.reply_to.preview).toBe('salary review secret');
    boot = await t.ok(t.chat('cara', 'bootstrap'));
    expect(boot.conversations[0].unread_count).toBe(1);
  });

  it('keeps roles when an existing member is added again, and lets only group admins announce', async () => {
    const id = await t.group('alice', ['bob@alpha.test', 'cara@alpha.test']);
    await t.ok(t.chat('alice', 'manage_group_member', { conversationId: id, memberAction: 'set_role', targetEmail: 'bob@alpha.test', role: 'admin' }));
    // Bob (admin) must not be able to demote the owner by "adding" them again
    await t.ok(t.chat('bob', 'manage_group_member', { conversationId: id, memberAction: 'add', targetEmail: 'alice@alpha.test' }));
    const roles = Object.fromEntries(t.mock.tables.chat_conversation_members.map((m) => [m.employee_email, m.role]));
    expect(roles).toEqual({ 'alice@alpha.test': 'owner', 'bob@alpha.test': 'admin', 'cara@alpha.test': 'member' });

    expect((await t.chat('cara', 'send_message', { conversationId: id, content: 'hi all', messageType: 'announcement' })).status).toBe(403);
    expect((await t.send('bob', id, 'Office closed Friday', { messageType: 'announcement' })).message_type).toBe('announcement');
    // Removed members lose access at once
    await t.ok(t.chat('bob', 'manage_group_member', { conversationId: id, memberAction: 'remove', targetEmail: 'cara@alpha.test' }));
    expect((await t.chat('cara', 'list_messages', { conversationId: id })).status).toBe(403);
    expect((await t.ok(t.chat('cara', 'search_messages', { query: 'Office' }))).results).toEqual([]);
    expect(t.mock.tables.chat_audit_events.map((e) => e.action)).toEqual(
      expect.arrayContaining(['group_created', 'group_role_changed', 'group_member_removed']),
    );
  });

  it('stores a verified group picture and never exposes its storage path', async () => {
    const id = await t.group('alice', ['bob@alpha.test']);
    expect((await t.upload('bob', id, 'g.png', 'image/png', PNG, { purpose: 'group_avatar' })).started.status).toBe(403);
    expect((await t.upload('alice', id, 'g.pdf', 'application/pdf', Buffer.from('%PDF-1.7'), { purpose: 'group_avatar' })).started.status).toBe(400);
    expect((await t.upload('alice', id, 'g.png', 'image/png', PNG, { purpose: 'group_avatar' })).done.status).toBe(200);
    const [conv] = (await t.ok(t.chat('bob', 'bootstrap'))).conversations;
    expect(conv.avatar_url).toBeNull();
    expect(conv.avatar_key).toMatch(/^[0-9a-f-]{36}$/);
    expect((await t.ok(t.chat('bob', 'get_group_avatars', { conversationIds: [id] }))).avatars[id]).toContain('signed.local');
    await t.upload('alice', id, 'h.png', 'image/png', PNG, { purpose: 'group_avatar' });
    expect(t.mock.storageFiles.size).toBe(1);
    await t.ok(t.chat('alice', 'update_group', { conversationId: id, removeAvatar: true }));
    expect(t.mock.storageFiles.size).toBe(0);
  });
});

describe('messages, receipts and search', () => {
  it('marks delivered only when the app confirms it, and keeps the first timestamps', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    const msg = await t.send('alice', id, 'hello');
    await t.ok(t.chat('bob', 'bootstrap'));
    await t.ok(t.chat('bob', 'list_messages', { conversationId: id }));
    expect(t.mock.tables.chat_message_receipts).toEqual([]);

    await t.ok(t.chat('bob', 'mark_delivered', { items: [{ conversationId: id, upToCreatedAt: msg.created_at }] }));
    const [first] = t.mock.tables.chat_message_receipts;
    expect(first.delivered_at).toBeTruthy();
    expect(first.read_at ?? null).toBeNull();
    await new Promise((r) => setTimeout(r, 3));
    await t.ok(t.chat('bob', 'mark_read', { conversationId: id }));
    const read = { ...t.mock.tables.chat_message_receipts[0] };
    expect(read.delivered_at).toBe(first.delivered_at);
    await new Promise((r) => setTimeout(r, 3));
    await t.ok(t.chat('bob', 'mark_read', { conversationId: id }));
    expect(t.mock.tables.chat_message_receipts).toEqual([read]);
  });

  it('removes the text from the list preview and the file from storage when a message is deleted', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    await t.send('alice', id, 'first');
    const secret = await t.send('alice', id, 'my password is hunter2');
    await t.ok(t.chat('alice', 'edit_message', { messageId: secret.id, content: 'edited text' }));
    expect(t.mock.tables.chat_conversations[0].last_message_preview).toBe('edited text');
    await t.ok(t.chat('alice', 'delete_message', { messageId: secret.id }));
    expect(t.mock.tables.chat_conversations[0].last_message_preview).toBe('first');
    const file = (await t.upload('alice', id, 'a.png', 'image/png', PNG)).done.body.message;
    expect(t.mock.storageFiles.size).toBe(1);
    await t.ok(t.chat('alice', 'delete_message', { messageId: file.id }));
    expect(t.mock.storageFiles.size).toBe(0);
    expect(t.mock.tables.chat_message_attachments).toEqual([]);
  });

  it('accepts a retry of an already stored message even after the rate limit is reached', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    for (let i = 0; i < 40; i++) await t.ok(t.chat('alice', 'send_message', { conversationId: id, content: `m${i}`, clientMessageId: `c${i}` }));
    expect((await t.chat('alice', 'send_message', { conversationId: id, content: 'one more', clientMessageId: 'c40' })).status).toBe(429);
    const retry = await t.chat('alice', 'send_message', { conversationId: id, content: 'm39', clientMessageId: 'c39' });
    expect(retry).toMatchObject({ status: 200, body: { idempotent: true } });
    expect(t.mock.tables.chat_messages).toHaveLength(40);
  });

  it('searches the whole history literally, and pages through long conversations without gaps', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    const base = Date.now() - 1000_000;
    for (let i = 0; i < 250; i++) {
      t.mock.tables.chat_messages.push({
        id: crypto.randomUUID(), conversation_id: id, organization_id: 'alpha', sender_email: 'alice@alpha.test',
        client_message_id: `h${i}`, content: i === 3 ? 'budget is 100% final' : `line ${i}`, message_type: 'text',
        mentions: [], created_at: new Date(base + i * 1000).toISOString(), deleted_at: null,
      });
    }
    expect((await t.ok(t.chat('bob', 'search_messages', { query: '100%' }))).results).toHaveLength(1);
    expect((await t.ok(t.chat('bob', 'search_messages', { query: '1%0' }))).results).toHaveLength(0);
    expect((await t.chat('bob', 'search_messages', { query: 'a' })).status).toBe(400);
    const seen: string[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await t.ok(t.chat('bob', 'list_messages', { conversationId: id, limit: 100, before }));
      seen.unshift(...page.messages.map((m: Json) => m.content));
      if (!page.hasMore) break;
      before = page.messages[0].created_at;
    }
    expect(seen).toHaveLength(250);
    expect(seen[249]).toBe('line 249');
    expect(new Set(seen).size).toBe(250);
  });

  it('only stores mentions of people in the conversation, and only emoji as reactions', async () => {
    const id = await t.group('alice', ['bob@alpha.test']);
    const msg = await t.send('alice', id, 'ping', { mentions: ['bob@alpha.test', 'cara@alpha.test', 'zed@beta.test'] });
    expect(msg.mentions).toEqual(['bob@alpha.test']);
    expect((await t.chat('bob', 'toggle_reaction', { messageId: msg.id, emoji: 'rude word' })).status).toBe(400);
    for (const emoji of ['👍', '❤️', '👨‍👩‍👧', '🇮🇳', '👍🏽']) {
      expect((await t.ok(t.chat('bob', 'toggle_reaction', { messageId: msg.id, emoji }))).added).toBe(true);
    }
  });

  it('forwards the original text and a separate copy of its file', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    const source = (await t.upload('alice', id, 'Résumé.png', 'image/png', PNG)).done.body.message;
    const target = await t.dm('bob', 'cara@alpha.test');
    const fwd = (await t.ok(t.chat('bob', 'forward_message', { messageId: source.id, conversationId: target, clientMessageId: 'f1' }))).message;
    expect(fwd.attachments[0].file_name).toBe('Résumé.png');
    await t.ok(t.chat('bob', 'forward_message', { messageId: source.id, conversationId: target, clientMessageId: 'f1' }));
    expect(t.mock.storageFiles.size).toBe(2);
    await t.ok(t.chat('alice', 'delete_message', { messageId: source.id }));
    expect((await t.ok(t.chat('cara', 'get_attachment_url', { attachmentId: fwd.attachments[0].id }))).fileSize).toBe(PNG.length);
  });
});

describe('file uploads', () => {
  let id: string;
  beforeEach(async () => { id = await t.dm('alice', 'bob@alpha.test'); });

  it('accepts files larger than the old 10 MB request ceiling and attaches them once', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]);
    const { started, done, clientMessageId } = await t.upload('alice', id, 'big.png', 'image/png', big);
    expect(done.body.message.attachments[0].file_size).toBe(big.length);
    const retry = await t.ok(t.chat('alice', 'complete_upload', { uploadId: started.body.uploadId, conversationId: id, clientMessageId }));
    expect(retry.idempotent).toBe(true);
    expect(retry.message.id).toBe(done.body.message.id);
    expect(t.mock.tables.chat_message_attachments).toHaveLength(1);
    expect(t.mock.tables.chat_pending_uploads).toEqual([]);
    expect([...t.mock.storageFiles.values()].every((f) => f.bucket === 'chat-attachments')).toBe(true);
  });

  it('rejects and deletes files whose stored content, size or type is not what was declared', async () => {
    const cases: Array<[string, string, Buffer, Json]> = [
      ['a.png', 'image/png', PNG, { putBytes: Buffer.from('MZ-not-image') }],
      ['b.png', 'image/png', PNG, { putBytes: Buffer.concat([PNG, PNG]) }],
      ['c.txt', 'text/plain', Buffer.from('<script>'), { putType: 'text/html' }],
      ['d.zip', 'application/zip', makeZip({ 'tools/setup.exe': 'x' }), {}],
      ['e.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', makeZip({ 'readme.txt': 'x' }), {}],
    ];
    for (const [name, mime, bytes, extra] of cases) {
      expect((await t.upload('alice', id, name, mime, bytes, extra)).done.status, name).toBe(400);
    }
    expect(t.mock.storageFiles.size).toBe(0);
    expect(t.mock.tables.chat_messages).toEqual([]);
    expect(t.mock.tables.chat_pending_uploads).toEqual([]);
  });

  it('refuses blocked types, mismatched MIME types and files over the organisation limit before upload', async () => {
    const start = (fileName: string, mimeType: string, fileSize = 10) =>
      t.chat('alice', 'create_upload', { conversationId: id, clientMessageId: fileName, fileName, mimeType, fileSize });
    expect((await start('run.exe', 'application/octet-stream')).status).toBe(400);
    expect((await start('page.html', 'text/html')).status).toBe(400);
    expect((await start('a.png', 'text/html')).status).toBe(400);
    expect((await start('a.png', 'image/png', 0)).status).toBe(400);
    expect((await start('a.png', 'image/png', 26 * 1024 * 1024)).status).toBe(413);
    await t.ok(t.admin('adam', 'update_settings', { settings: { allowed_file_types: ['pdf'] } }));
    expect((await start('a.png', 'image/png')).status).toBe(400);
    await t.ok(t.admin('adam', 'update_settings', { settings: { allow_file_sharing: false } }));
    expect((await start('a.pdf', 'application/pdf')).status).toBe(403);
  });

  it('lets only the uploader finish or cancel, and not before the file has arrived', async () => {
    const started = await t.ok(t.chat('alice', 'create_upload', { conversationId: id, clientMessageId: 'c', fileName: 'a.png', mimeType: 'image/png', fileSize: PNG.length }));
    expect((await t.chat('alice', 'complete_upload', { uploadId: started.uploadId })).status).toBe(409);
    expect((await t.chat('bob', 'complete_upload', { uploadId: started.uploadId })).status).toBe(410);
    await t.ok(t.chat('bob', 'cancel_upload', { uploadId: started.uploadId }));
    expect(t.mock.tables.chat_pending_uploads).toHaveLength(1);
    await t.ok(t.chat('alice', 'cancel_upload', { uploadId: started.uploadId }));
    expect(t.mock.tables.chat_pending_uploads).toEqual([]);
  });
});

describe('file content checks', () => {
  const check = (ext: string, b: Buffer) => validateFileContent(ext, b.length, async (s, e) => new Uint8Array(b.subarray(s, e)));
  it('recognises each supported format and rejects impostors', async () => {
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const good: Record<string, Buffer> = {
      jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), png: PNG, webp: Buffer.from('RIFF0000WEBPVP8 '), pdf: Buffer.from('%PDF-1.4'),
      doc: ole, xls: ole, ppt: ole, mp3: Buffer.from('ID3\u0003'), wav: Buffer.from('RIFF0000WAVEfmt '),
      mp4: Buffer.from('\0\0\0\u0018ftypmp42'), txt: Buffer.from('héllo'), csv: Buffer.from('a,b\n1,2'),
      zip: makeZip({ 'a/b.txt': 'x', 'app.js': 'ok' }),
      docx: makeZip({ '[Content_Types].xml': '', 'word/document.xml': '' }),
      xlsx: makeZip({ '[Content_Types].xml': '', 'xl/workbook.xml': '' }),
      pptx: makeZip({ '[Content_Types].xml': '', 'ppt/presentation.xml': '' }),
    };
    for (const [ext, bytes] of Object.entries(good)) expect(await check(ext, bytes), ext).toBeNull();
    for (const ext of Object.keys(good)) expect(await check(ext, Buffer.from('MZ\0\0 program')), ext).toBeTruthy();
    expect(validateMagicBytes('webp', good.wav)).toBeTruthy();
    expect(validateMagicBytes('png', Buffer.from([1]))).toBeTruthy();
    expect(await check('docx', makeZip({ '[Content_Types].xml': '', 'word/document.xml': '', 'word/vbaProject.bin': '' }))).toMatch(/macros/);
    expect(await check('zip', makeZip({ 'x/INVOICE.PDF.EXE ': '' }))).toMatch(/programs/);
    expect(await check('zip', good.zip.subarray(0, good.zip.length - 5))).toMatch(/damaged/);
  });
  it('keeps readable names while removing deceptive characters', () => {
    expect(cleanDisplayFileName('Résumé – अंतिम.pdf')).toBe('Résumé – अंतिम.pdf');
    expect(cleanDisplayFileName('../..\\evil\u202Efdp.exe')).toBe('._._evilfdp.exe');
  });
});

describe('administration, moderation, chat hours and retention', () => {
  it('shares reported text only while review is on, and logs every look at it', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    const first = await t.send('alice', id, 'private words one');
    expect((await t.ok(t.chat('bob', 'report_message', { messageId: first.id, reason: 'rude' }))).contentShared).toBe(false);
    await t.ok(t.admin('adam', 'update_settings', { settings: { moderation_enabled: true } }));
    const second = await t.send('alice', id, 'private words two');
    await t.ok(t.chat('bob', 'report_message', { messageId: second.id, reason: 'rude' }));
    await t.ok(t.chat('bob', 'report_message', { messageId: second.id, reason: 'again' }));

    const overview = await t.ok(t.admin('adam', 'overview'));
    expect(overview.reports).toHaveLength(2);
    expect(JSON.stringify(overview)).not.toContain('private words');
    const reportOf = (messageId: string) => overview.reports.find((r: Json) => r.message_id === messageId);
    expect(reportOf(first.id).has_content).toBe(false);
    expect((await t.admin('adam', 'view_reported_message', { reportId: reportOf(first.id).id })).status).toBe(404);
    expect((await t.admin('brenda', 'view_reported_message', { reportId: reportOf(second.id).id })).status).toBe(403);
    // Deleting the message afterwards does not hide what was reported
    await t.ok(t.chat('alice', 'delete_message', { messageId: second.id }));
    expect((await t.ok(t.admin('adam', 'view_reported_message', { reportId: reportOf(second.id).id }))).content).toBe('private words two');
    expect(t.mock.tables.chat_audit_events.filter((e) => e.action === 'view_reported_message')).toHaveLength(1);
    expect(JSON.stringify(t.mock.tables.chat_audit_events)).not.toContain('private words');

    await t.ok(t.admin('adam', 'update_settings', { settings: { moderation_enabled: false } }));
    expect((await t.admin('adam', 'view_reported_message', { reportId: reportOf(second.id).id })).status).toBe(403);
  });

  it('applies chat hours from the schedule without looking at attendance', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    await t.ok(t.admin('adam', 'update_settings', { settings: { allow_after_hours: false } }));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2027-01-06T10:00:00Z')); // Wednesday, working hours, nobody checked in
      for (const s of t.mock.tables.user_sessions) s.expires_at = '2027-02-01T00:00:00Z';
      expect((await t.ok(t.chat('alice', 'bootstrap'))).availability.canSend).toBe(true);
      expect((await t.chat('alice', 'send_message', { conversationId: id, content: 'in hours' })).status).toBe(200);
      vi.setSystemTime(new Date('2027-01-06T20:00:00Z'));
      expect((await t.ok(t.chat('alice', 'bootstrap'))).availability).toMatchObject({ canSend: false });
      expect((await t.chat('alice', 'send_message', { conversationId: id, content: 'late' })).status).toBe(403);
      expect((await t.chat('alice', 'list_messages', { conversationId: id })).status).toBe(200);
      // An overnight shift is still open the next morning
      const shiftId = crypto.randomUUID();
      t.mock.tables.work_shifts.push({ id: shiftId, organization_id: 'alpha', is_default: true, is_active: true, start_time: '22:00:00', end_time: '06:00:00', working_days: ['wed'] });
      vi.setSystemTime(new Date('2027-01-07T04:00:00Z'));
      expect((await t.chat('alice', 'send_message', { conversationId: id, content: 'night shift' })).status).toBe(200);
      vi.setSystemTime(new Date('2027-01-07T07:00:00Z'));
      expect((await t.chat('alice', 'send_message', { conversationId: id, content: 'over' })).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
    expect(t.mock.tables.attendance_records).toEqual([]);
  });

  it('counts storage over all files, not only the listed ones', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    for (let i = 0; i < 230; i++) {
      t.mock.tables.chat_message_attachments.push({ id: crypto.randomUUID(), organization_id: 'alpha', conversation_id: id, file_size: 10, uploader_email: 'alice@alpha.test', created_at: new Date().toISOString() });
    }
    t.mock.tables.chat_message_attachments.push({ id: 'b', organization_id: 'beta', file_size: 999, uploader_email: 'zed@beta.test', created_at: new Date().toISOString() });
    expect((await t.ok(t.admin('adam', 'overview'))).stats.totalStorageBytes).toBe(2300);
  });

  it('expires messages, files and abandoned uploads per organisation, keeping openly reported messages', async () => {
    const id = await t.dm('alice', 'bob@alpha.test');
    const other = await t.dm('zed', 'yan@beta.test');
    const file = (await t.upload('alice', id, 'a.png', 'image/png', PNG)).done.body.message;
    const reported = await t.send('alice', id, 'reported');
    await t.ok(t.chat('bob', 'report_message', { messageId: reported.id, reason: 'x' }));
    await t.send('zed', other, 'beta keeps a year');
    const old = new Date(Date.now() - 40 * 86400_000).toISOString();
    for (const m of t.mock.tables.chat_messages) m.created_at = old;
    for (const c of t.mock.tables.chat_conversations) c.last_message_at = old;
    const recent = await t.send('alice', id, 'recent');
    await t.ok(t.chat('alice', 'create_upload', { conversationId: id, clientMessageId: 'gone', fileName: 'b.png', mimeType: 'image/png', fileSize: 12 }));
    t.mock.tables.chat_pending_uploads[0].expires_at = old;
    await t.ok(t.admin('adam', 'update_settings', { settings: { message_retention_days: 30 } }));

    const res = await createRetentionCleanupHandler({ db: t.mock.db })(new Request('http://local', {
      method: 'POST', headers: { 'x-cron-secret': 'test-cron-secret-0123456789abcdef' },
    }));
    expect(await res.json()).toMatchObject({ error: null });
    const left = t.mock.tables.chat_messages.map((m) => m.id);
    expect(left).not.toContain(file.id);
    expect(left).toEqual(expect.arrayContaining([reported.id, recent.id]));
    expect(t.mock.tables.chat_messages.some((m) => m.organization_id === 'beta')).toBe(true);
    expect(t.mock.storageFiles.size).toBe(0);
    expect(t.mock.tables.chat_pending_uploads).toEqual([]);
  });
});
