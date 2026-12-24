import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleAdminChat, handleDesktopChat, type ChatActor, type ChatHelpers } from '../supabase/functions/admin-api/chat';

class HttpFailure extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Row = Record<string, unknown>;

function createMockSupabase() {
  const tables: Record<string, Row[]> = {
    approved_users: [
      { user_id: 'u_a1', name: 'Alice OrgA', email: 'alice@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
      { user_id: 'u_a2', name: 'Bob OrgA', email: 'bob@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
      { user_id: 'u_a3', name: 'Kinjal OrgA', email: 'kinjal@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
      { user_id: 'u_a_admin', name: 'Admin OrgA', email: 'admin@orga.com', role: 'admin', status: 'active', organization_id: 'org_A' },
      { user_id: 'u_b1', name: 'Carol OrgB', email: 'carol@orgb.com', role: 'employee', status: 'active', organization_id: 'org_B' },
      { user_id: 'u_b2', name: 'Dan OrgB', email: 'dan@orgb.com', role: 'employee', status: 'active', organization_id: 'org_B' },
    ],
    chat_conversations: [],
    chat_conversation_members: [],
    chat_messages: [],
    chat_message_attachments: [],
    chat_message_reactions: [],
    chat_message_receipts: [],
    chat_user_presence: [],
    chat_org_settings: [],
    chat_employee_permissions: [],
    chat_reported_messages: [],
    chat_audit_events: [],
  };

  const storageFiles = new Map<string, { bucket: string; bytes: Uint8Array; contentType: string }>();

  function applyFilters(rows: Row[], filters: Array<(r: Row) => boolean>) {
    return rows.filter((r) => filters.every((fn) => fn(r)));
  }

  function makeQuery(table: string) {
    let mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: unknown = null;
    let onConflict: string | undefined;
    let selectOpts: { count?: string; head?: boolean } = {};
    const filters: Array<(r: Row) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let expectSingle = false;
    let expectMaybeSingle = false;

    const api: Record<string, unknown> = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts) selectOpts = opts;
        return api;
      },
      insert(data: Row | Row[]) {
        mode = 'insert';
        payload = data;
        return api;
      },
      update(data: Row) {
        mode = 'update';
        payload = data;
        return api;
      },
      upsert(data: Row | Row[], opts?: { onConflict?: string }) {
        mode = 'upsert';
        payload = data;
        onConflict = opts?.onConflict;
        return api;
      },
      delete() {
        mode = 'delete';
        return api;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return api;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return api;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return api;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (r[col] ?? null) === val);
        return api;
      },
      gte(col: string, val: string) {
        filters.push((r) => String(r[col] ?? '') >= val);
        return api;
      },
      lt(col: string, val: string) {
        filters.push((r) => String(r[col] ?? '') < val);
        return api;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return api;
      },
      limit(n: number) {
        limitN = n;
        return api;
      },
      single() {
        expectSingle = true;
        return api;
      },
      maybeSingle() {
        expectMaybeSingle = true;
        return api;
      },
      then(resolve: (val: unknown) => void, reject?: (err: unknown) => void) {
        try {
          const list = tables[table] ?? [];
          let resultRows: Row[] = [];
          const now = new Date().toISOString();

          if (mode === 'select') {
            resultRows = applyFilters(list, filters).map((r) => ({ ...r }));
          } else if (mode === 'insert') {
            const items = Array.isArray(payload) ? payload : [payload as Row];
            for (const item of items) {
              const row: Row = {
                id: item.id ?? crypto.randomUUID(),
                created_at: item.created_at ?? now,
                updated_at: item.updated_at ?? now,
                joined_at: item.joined_at ?? now,
                removed_at: item.removed_at ?? null,
                deleted_at: item.deleted_at ?? null,
                archived_at: item.archived_at ?? null,
                is_pinned: item.is_pinned ?? false,
                ...item,
              };
              list.push(row);
              resultRows.push({ ...row });
            }
          } else if (mode === 'upsert') {
            const items = Array.isArray(payload) ? payload : [payload as Row];
            const conflictCols = onConflict
              ? onConflict.split(',').map((s) => s.trim())
              : table === 'chat_org_settings'
                ? ['organization_id']
                : table === 'chat_user_presence' || table === 'chat_employee_permissions'
                  ? ['employee_email']
                  : ['id'];
            for (const item of items) {
              const existingIdx = list.findIndex((r) => conflictCols.every((c) => r[c] === item[c]));
              if (existingIdx >= 0) {
                list[existingIdx] = { ...list[existingIdx], ...item };
                resultRows.push({ ...list[existingIdx] });
              } else {
                const row: Row = {
                  id: item.id ?? crypto.randomUUID(),
                  created_at: item.created_at ?? now,
                  updated_at: item.updated_at ?? now,
                  joined_at: item.joined_at ?? now,
                  removed_at: item.removed_at ?? null,
                  deleted_at: item.deleted_at ?? null,
                  archived_at: item.archived_at ?? null,
                  is_pinned: item.is_pinned ?? false,
                  ...item,
                };
                list.push(row);
                resultRows.push({ ...row });
              }
            }
          } else if (mode === 'update') {
            const patch = payload as Row;
            for (let i = 0; i < list.length; i++) {
              if (filters.every((fn) => fn(list[i]))) {
                list[i] = { ...list[i], ...patch };
                resultRows.push({ ...list[i] });
              }
            }
          } else if (mode === 'delete') {
            const kept: Row[] = [];
            for (const r of list) {
              if (filters.every((fn) => fn(r))) resultRows.push({ ...r });
              else kept.push(r);
            }
            tables[table] = kept;
          }

          if (orderCol) {
            const col = orderCol;
            resultRows.sort((a, b) => {
              const va = String(a[col] ?? '');
              const vb = String(b[col] ?? '');
              return orderAsc ? va.localeCompare(vb) : vb.localeCompare(va);
            });
          }
          const totalCount = resultRows.length;
          if (limitN !== null) resultRows = resultRows.slice(0, limitN);

          if (selectOpts.head) {
            resolve({ data: null, count: totalCount, error: null });
          } else if (expectSingle) {
            if (!resultRows[0]) resolve({ data: null, error: { message: 'Row not found' } });
            else resolve({ data: resultRows[0], error: null });
          } else if (expectMaybeSingle) {
            resolve({ data: resultRows[0] ?? null, error: null });
          } else {
            resolve({ data: resultRows, count: totalCount, error: null });
          }
        } catch (err) {
          if (reject) reject(err);
          else throw err;
        }
      },
    };
    return api;
  }

  const db = {
    from: (table: string) => makeQuery(table),
    storage: {
      from: (bucket: string) => ({
        upload: async (filePath: string, bytes: Uint8Array, opts: { contentType: string }) => {
          storageFiles.set(`${bucket}:${filePath}`, { bucket, bytes, contentType: opts.contentType });
          return { data: { path: filePath }, error: null };
        },
        createSignedUrl: async (filePath: string, _ttl: number) => ({
          data: { signedUrl: `https://signed.local/${bucket}/${encodeURIComponent(filePath)}` },
          error: null,
        }),
      }),
    },
  };

  const helpers: ChatHelpers = {
    db,
    fail(status: number, message: string): never {
      throw new HttpFailure(status, message);
    },
    checked<T>(result: { data: T; error: unknown }): T {
      if (result.error) throw new Error(String((result.error as { message?: string }).message ?? 'DB error'));
      return result.data;
    },
  };

  return { db, helpers, tables, storageFiles };
}

const aliceA: ChatActor = { user_id: 'u_a1', name: 'Alice OrgA', email: 'alice@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' };
const bobA: ChatActor = { user_id: 'u_a2', name: 'Bob OrgA', email: 'bob@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' };
const kinjalA: ChatActor = { user_id: 'u_a3', name: 'Kinjal OrgA', email: 'kinjal@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' };
const adminA: ChatActor = { user_id: 'u_a_admin', name: 'Admin OrgA', email: 'admin@orga.com', role: 'admin', status: 'active', organization_id: 'org_A' };
const carolB: ChatActor = { user_id: 'u_b1', name: 'Carol OrgB', email: 'carol@orgb.com', role: 'employee', status: 'active', organization_id: 'org_B' };

describe('Chat Backend QA — Multi-Org Isolation, Messaging, Groups, Files & Admin', () => {
  it('preloads and searches ONLY same-organisation employees and blocks cross-organisation discovery/messaging', async () => {
    const { helpers } = createMockSupabase();

    // Alice (Org A) bootstraps and searches "kin"
    const bootA = await handleDesktopChat(helpers, aliceA, 'org_A', { operation: 'bootstrap' }) as {
      employees: Array<{ email: string; name: string }>;
    };
    const emailsA = bootA.employees.map((e) => e.email);
    expect(emailsA).toContain('bob@orga.com');
    expect(emailsA).toContain('kinjal@orga.com');
    expect(emailsA).not.toContain('alice@orga.com');
    expect(emailsA).not.toContain('carol@orgb.com');
    expect(emailsA).not.toContain('dan@orgb.com');

    const searchKin = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'list_org_employees',
      query: 'kin',
    }) as { employees: Array<{ email: string }> };
    expect(searchKin.employees.map((e) => e.email)).toEqual(['kinjal@orga.com']);

    // Cross-org DM attempt MUST fail with 403
    await expect(
      handleDesktopChat(helpers, aliceA, 'org_A', {
        operation: 'create_direct_conversation',
        targetEmail: 'carol@orgb.com',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Cross-org group creation MUST fail with 403
    await expect(
      handleDesktopChat(helpers, aliceA, 'org_A', {
        operation: 'create_group_conversation',
        name: 'Cross-Org Group',
        memberIds: ['bob@orga.com', 'carol@orgb.com'],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('supports direct messaging, idempotent deduplication, edit/delete, reactions, receipts, and blocks Org B access', async () => {
    const { helpers } = createMockSupabase();

    // Alice starts DM with Bob (Org A)
    const dm1 = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: 'bob@orga.com',
    }) as { conversation: { id: string } };
    const convId = dm1.conversation.id;

    // Starting DM again returns same conversation
    const dm2 = await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: 'alice@orga.com',
    }) as { conversation: { id: string } };
    expect(dm2.conversation.id).toBe(convId);

    // Send with idempotency key (duplicate retry produces single message)
    const msg1 = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'send_message',
      conversationId: convId,
      content: 'Hello <Bob>!',
      clientMessageId: 'dedup-key-1',
    }) as { message: { id: string; content: string } };
    expect(msg1.message.content).toBe('Hello &lt;Bob&gt;!');

    const msg1Retry = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'send_message',
      conversationId: convId,
      content: 'Hello <Bob>!',
      clientMessageId: 'dedup-key-1',
    }) as { message: { id: string } };
    expect(msg1Retry.message.id).toBe(msg1.message.id);

    // Carol (Org B) CANNOT read or send messages in Org A's DM
    await expect(
      handleDesktopChat(helpers, carolB, 'org_B', { operation: 'list_messages', conversationId: convId }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      handleDesktopChat(helpers, carolB, 'org_B', { operation: 'send_message', conversationId: convId, content: 'Intrusion' }),
    ).rejects.toMatchObject({ status: 403 });

    // Bob lists messages, reacts, and marks read
    const bobList = await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'list_messages',
      conversationId: convId,
    }) as { messages: Array<{ id: string }> };
    expect(bobList.messages).toHaveLength(1);

    await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'toggle_reaction',
      messageId: msg1.message.id,
      emoji: '👍',
    });
    await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'mark_read',
      conversationId: convId,
    });

    // Bob cannot edit Alice's message; Alice can edit her own
    await expect(
      handleDesktopChat(helpers, bobA, 'org_A', { operation: 'edit_message', messageId: msg1.message.id, content: 'Hacked' }),
    ).rejects.toMatchObject({ status: 403 });

    const edited = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'edit_message',
      messageId: msg1.message.id,
      content: 'Hello Bob (edited)',
    }) as { message: { content: string; edited_at: string } };
    expect(edited.message.content).toBe('Hello Bob (edited)');
    expect(edited.message.edited_at).toBeTruthy();

    // Alice deletes her message
    await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'delete_message',
      messageId: msg1.message.id,
    });
    const afterDelete = await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'list_messages',
      conversationId: convId,
    }) as { messages: Array<{ deleted_at: string | null }> };
    expect(afterDelete.messages[0].deleted_at).toBeTruthy();
  });

  it('enforces group member permissions, removal revocation, and file attachment security', async () => {
    const { helpers, storageFiles } = createMockSupabase();

    // Alice creates a group with Bob
    const grp = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'create_group_conversation',
      name: 'Engineering',
      description: 'Org A Eng team',
      memberIds: ['bob@orga.com'],
    }) as { conversation: { id: string } };
    const groupId = grp.conversation.id;

    // Non-member Kinjal cannot read group messages
    await expect(
      handleDesktopChat(helpers, kinjalA, 'org_A', { operation: 'list_messages', conversationId: groupId }),
    ).rejects.toMatchObject({ status: 403 });

    // Non-admin Bob cannot add members
    await expect(
      handleDesktopChat(helpers, bobA, 'org_A', {
        operation: 'manage_group_member',
        conversationId: groupId,
        memberAction: 'add',
        targetEmail: 'kinjal@orga.com',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Owner Alice adds Kinjal, uploads a valid PNG, and blocks a spoofed PNG / .exe
    await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'manage_group_member',
      conversationId: groupId,
      memberAction: 'add',
      targetEmail: 'kinjal@orga.com',
    });

    const validPngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const uploaded = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'upload_attachment',
      conversationId: groupId,
      fileName: 'spec.png',
      mimeType: 'image/png',
      fileBase64: validPngBase64,
    }) as { message: { attachments: Array<{ id: string; storage_path: string }> } };
    const att = uploaded.message.attachments[0];
    expect(att.storage_path).toContain('organizations/org_A/conversations/');
    expect(storageFiles.size).toBe(1);

    // Spoofed PNG with MZ executable header MUST be rejected
    const fakeExeBase64 = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]).toString('base64');
    await expect(
      handleDesktopChat(helpers, aliceA, 'org_A', {
        operation: 'upload_attachment',
        conversationId: groupId,
        fileName: 'spoof.png',
        mimeType: 'image/png',
        fileBase64: fakeExeBase64,
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Cross-org user Carol CANNOT download Org A's attachment
    await expect(
      handleDesktopChat(helpers, carolB, 'org_B', { operation: 'get_attachment_url', attachmentId: att.id }),
    ).rejects.toMatchObject({ status: 403 });

    // Alice removes Kinjal -> Kinjal immediately loses access to group & attachment
    await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'manage_group_member',
      conversationId: groupId,
      memberAction: 'remove',
      targetEmail: 'kinjal@orga.com',
    });
    await expect(
      handleDesktopChat(helpers, kinjalA, 'org_A', { operation: 'list_messages', conversationId: groupId }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      handleDesktopChat(helpers, kinjalA, 'org_A', { operation: 'get_attachment_url', attachmentId: att.id }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('supports Admin Communication controls, org settings enforcement, and audit logging', async () => {
    const { helpers, tables } = createMockSupabase();

    // Admin disables group creation for Org A
    await handleAdminChat(helpers, adminA, 'org_A', {
      operation: 'update_settings',
      settings: { allow_group_creation: false },
    });

    // Alice can no longer create groups
    await expect(
      handleDesktopChat(helpers, aliceA, 'org_A', {
        operation: 'create_group_conversation',
        name: 'Blocked Group',
        memberIds: ['bob@orga.com'],
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Admin disables chat access for Bob
    await handleAdminChat(helpers, adminA, 'org_A', {
      operation: 'update_employee_permissions',
      employeeEmail: 'bob@orga.com',
      chat_enabled: false,
    });
    await expect(
      handleDesktopChat(helpers, bobA, 'org_A', {
        operation: 'create_direct_conversation',
        targetEmail: 'alice@orga.com',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Admin overview only shows Org A data and includes audit events
    const overview = await handleAdminChat(helpers, adminA, 'org_A', { operation: 'overview' }) as {
      employees: Array<{ email: string }>;
      auditEvents: Array<{ action: string }>;
    };
    expect(overview.employees.every((e) => e.email.endsWith('@orga.com'))).toBe(true);
    expect(overview.auditEvents.length).toBeGreaterThanOrEqual(2);
    expect(tables.chat_audit_events.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts @mentions, exposes unread/mention notification metadata, and handles clock-skew & upToCreatedAt in mark_read', async () => {
    const { helpers, tables } = createMockSupabase();

    // Create group with Alice, Bob, and Kinjal
    const grp = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'create_group_conversation',
      name: 'Release Team',
      memberIds: ['bob@orga.com', 'kinjal@orga.com'],
    }) as { conversation: { id: string } };
    const groupId = grp.conversation.id;

    // Alice sends a message mentioning @bob
    const m1 = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'send_message',
      conversationId: groupId,
      content: 'Hey @bob please check the build',
      clientMessageId: 'mention-1',
    }) as { message: { id: string; mentions: string[]; created_at: string } };
    expect(m1.message.mentions).toContain('bob@orga.com');
    expect(m1.message.mentions).not.toContain('kinjal@orga.com');

    // Simulate Postgres clock being 60 seconds AHEAD of Edge Function clock on m1
    const futureTs = new Date(Date.now() + 60_000).toISOString();
    const m1Row = tables.chat_messages.find((r) => r.id === m1.message.id)!;
    m1Row.created_at = futureTs;

    // Bob bootstraps -> sees 1 unread message with mention metadata
    const bobBoot1 = await handleDesktopChat(helpers, bobA, 'org_A', { operation: 'bootstrap' }) as {
      totalUnread: number;
      conversations: Array<{
        id: string;
        unread_count: number;
        latest_unread_message_id: string;
        latest_unread_mentioned_me: boolean;
        latest_mention_message_id: string;
        latest_mention_sender_name: string;
      }>;
    };
    expect(bobBoot1.totalUnread).toBe(1);
    expect(bobBoot1.conversations[0]).toMatchObject({
      id: groupId,
      unread_count: 1,
      latest_unread_message_id: m1.message.id,
      latest_unread_mentioned_me: true,
      latest_mention_message_id: m1.message.id,
      latest_mention_sender_name: 'Alice OrgA',
    });

    // Bob marks read -> anchored to DB message timestamp (futureTs), NOT Edge Function's earlier clock!
    await handleDesktopChat(helpers, bobA, 'org_A', { operation: 'mark_read', conversationId: groupId });
    const bobBootAfterRead = await handleDesktopChat(helpers, bobA, 'org_A', { operation: 'bootstrap' }) as {
      totalUnread: number;
    };
    expect(bobBootAfterRead.totalUnread).toBe(0);

    // Another message arrives 500 microseconds later (same millisecond!) -> MUST be counted as unread!
    const microLaterTs = futureTs.replace(/(\.\d{3})Z$/, '$1500Z');
    const m2 = await handleDesktopChat(helpers, aliceA, 'org_A', {
      operation: 'send_message',
      conversationId: groupId,
      content: 'Urgent @all update',
      clientMessageId: 'mention-all',
    }) as { message: { id: string; mentions: string[] } };
    expect(m2.message.mentions).toContain('bob@orga.com');
    expect(m2.message.mentions).toContain('kinjal@orga.com');
    const m2Row = tables.chat_messages.find((r) => r.id === m2.message.id)!;
    m2Row.created_at = microLaterTs;

    const bobBootMicro = await handleDesktopChat(helpers, bobA, 'org_A', { operation: 'bootstrap' }) as {
      totalUnread: number;
    };
    expect(bobBootMicro.totalUnread).toBe(1);

    // mark_read with upToCreatedAt=futureTs (older than m2) MUST NOT swallow m2!
    await handleDesktopChat(helpers, bobA, 'org_A', {
      operation: 'mark_read',
      conversationId: groupId,
      upToCreatedAt: futureTs,
    });
    const bobBootStillUnread = await handleDesktopChat(helpers, bobA, 'org_A', { operation: 'bootstrap' }) as {
      totalUnread: number;
    };
    expect(bobBootStillUnread.totalUnread).toBe(1);
  });
});
