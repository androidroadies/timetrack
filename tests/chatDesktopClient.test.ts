import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatTransferService } from '../src/main/chat/transfers';
import { isAllowedSupabaseStorageUrl } from '../src/main/security/urlValidator';
import { chatMimeType, decodeChatText, sanitizeChatOutbox, sanitizeChatText, type ChatConversation } from '../src/shared/chat';
import { encodeChatError, isRetryableChatStatus, parseChatError } from '../src/shared/chatErrors';
import { createChatNotificationWatermark, evaluateChatNotifications } from '../src/shared/chatNotifications';

describe('chat file transfers', () => {
  let server: http.Server;
  let base = '';
  let dir = '';
  let received: Buffer[] = [];
  let putStatuses: number[] = [];
  let slow = false;
  let body = Buffer.alloc(0);
  let declared: number | null = null;

  beforeEach(async () => {
    received = []; putStatuses = []; slow = false; declared = null;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-transfer-'));
    server = http.createServer(async (req, res) => {
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        try {
          for await (const c of req) {
            chunks.push(c as Buffer);
            if (slow) await new Promise((r) => setTimeout(r, 20));
          }
        } catch { return; }
        const status = putStatuses.shift() ?? 200;
        if (status === 200) received.push(Buffer.concat(chunks));
        res.writeHead(status).end();
        return;
      }
      res.writeHead(200, { 'content-length': declared ?? body.length });
      res.write(body);
      if (declared === null) res.end(); else res.destroy();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const request = { conversationId: 'c1', clientMessageId: 'm1', fileName: 'a.png', mimeType: 'image/png' };
  function service(overrides: Record<string, () => unknown> = {}) {
    const calls: string[] = [];
    const progress: number[] = [];
    const transfers = new ChatTransferService({
      chat: async <T>(operation: string) => {
        calls.push(operation);
        if (overrides[operation]) return overrides[operation]() as T;
        if (operation === 'create_upload') return { uploadId: 'u1', uploadUrl: `${base}/file` } as T;
        return { message: { id: 'done' } } as T;
      },
      isAllowedUrl: (url) => url.startsWith(base),
      notify: (p) => progress.push(p.percent),
      retryDelaysMs: [5, 5],
    });
    return { transfers, calls, progress };
  }

  it('uploads every byte, reports increasing progress and returns the confirmed message', async () => {
    const { transfers, calls, progress } = service();
    const data = Buffer.alloc(700_000, 7);
    expect(await transfers.upload('t1', request, data)).toEqual({ cancelled: false, message: { id: 'done' } });
    expect(received[0]!.equals(data)).toBe(true);
    expect(calls).toEqual(['create_upload', 'complete_upload']);
    expect(progress.length).toBeGreaterThan(3);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(100);
  });

  it('retries temporary storage failures, but not a refusal by policy', async () => {
    putStatuses = [503, 200];
    const first = service();
    expect((await first.transfers.upload('t1', request, Buffer.from('x'))).message).toEqual({ id: 'done' });
    expect(received).toHaveLength(1);

    const refused = service({ create_upload: () => { throw new Error(encodeChatError(403, 'Not allowed')); } });
    await expect(refused.transfers.upload('t2', request, Buffer.from('x'))).rejects.toThrow('Not allowed');
    expect(refused.calls).toEqual(['create_upload']);
  });

  it('cancels mid-upload, tells the server and never completes the message', async () => {
    slow = true;
    const { transfers, calls } = service();
    const pending = transfers.upload('t1', request, Buffer.alloc(20_000_000));
    await new Promise((r) => setTimeout(r, 60));
    transfers.cancel('t1');
    expect(await pending).toEqual({ cancelled: true });
    expect(calls).toEqual(['create_upload', 'cancel_upload']);
  });

  it('refuses to send a file to an address outside the storage origin', async () => {
    const { transfers } = service({ create_upload: () => ({ uploadId: 'u', uploadUrl: 'https://evil.example/x' }) });
    await expect(transfers.upload('t1', request, Buffer.from('x'))).rejects.toThrow('Blocked upload URL');
  });

  it('downloads the exact file, and an interrupted download leaves the existing file untouched', async () => {
    const { transfers } = service();
    body = Buffer.alloc(300_000, 3);
    const target = path.join(dir, 'report.pdf');
    await transfers.download('d1', `${base}/file`, target);
    expect(fs.readFileSync(target).equals(body)).toBe(true);

    declared = 999_999;
    await expect(transfers.download('d2', `${base}/file`, target)).rejects.toThrow();
    expect(fs.readFileSync(target).equals(body)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(['report.pdf']);
  });
});

describe('chat client helpers', () => {
  it('carries the HTTP status through Electron error messages', () => {
    const viaIpc = new Error(`Error invoking remote method 'supabase:chat': Error: ${encodeChatError(429, 'Slow down')}`);
    expect(parseChatError(viaIpc)).toEqual({ status: 429, message: 'Slow down' });
    expect(parseChatError(new Error('plain'))).toEqual({ status: null, message: 'plain' });
    expect([0, 408, 429, 500, 503].every(isRetryableChatStatus)).toBe(true);
    expect([400, 401, 403, 404, 409].some(isRetryableChatStatus)).toBe(false);
  });

  it('shows typed text exactly, keeping line breaks and angle brackets', () => {
    const typed = 'if (a < b) {\n  <tag>\n}';
    expect(decodeChatText(sanitizeChatText(typed))).toBe(typed);
  });

  it('drops malformed saved messages and keeps valid ones', () => {
    const good = {
      conversationId: 'c', clientMessageId: 'm', content: 'hi', createdAt: '2026-12-24T10:00:00.000Z',
      replyTo: null, mentions: ['a@x.test'], isAnnouncement: false,
    };
    expect(sanitizeChatOutbox([good, null, { content: 'no ids' }, 'x'])).toEqual([good]);
    expect(sanitizeChatOutbox({})).toEqual([]);
  });

  it('uses the file extension for the type when Windows reports a different one', () => {
    expect(chatMimeType('hours.csv', 'application/vnd.ms-excel')).toBe('text/csv');
    expect(chatMimeType('photo.JPG', '')).toBe('image/jpeg');
  });

  it('allows plain HTTP storage only for a local development backend', () => {
    const file = '/storage/v1/object/sign/chat-attachments/a.png?token=t';
    expect(isAllowedSupabaseStorageUrl(`http://127.0.0.1:54321${file}`, 'http://127.0.0.1:54321')).toBe(true);
    expect(isAllowedSupabaseStorageUrl(`http://abc.supabase.co${file}`, 'https://abc.supabase.co')).toBe(false);
    expect(isAllowedSupabaseStorageUrl(`http://127.0.0.1:9999${file}`, 'http://127.0.0.1:54321')).toBe(false);
  });

  it('notifies once when someone adds you to a group, never for your own group', () => {
    const watermark = createChatNotificationWatermark();
    const group = (id: string, created_by: string) => ({
      id, type: 'group', name: 'Payroll', created_by, unread_count: 0, members: [], last_message_at: null,
    }) as unknown as ChatConversation;
    const run = (conversations: ChatConversation[], prefs = {}) => evaluateChatNotifications({
      watermark, conversations, currentUserEmail: 'me@x.test', isActivelyViewingConversation: () => false,
      prefs: { dnd_enabled: false, show_previews: true, sound_enabled: true, ...prefs },
    });
    expect(run([group('g0', 'boss@x.test')])).toEqual([]);
    const both = [group('g0', 'boss@x.test'), group('g1', 'boss@x.test'), group('g2', 'me@x.test')];
    expect(run(both).map((e) => [e.conversationId, e.body])).toEqual([['g1', 'You were added to this group']]);
    expect(run(both)).toEqual([]);
    const hidden = run([...both, group('g3', 'boss@x.test')], { show_previews: false });
    expect(JSON.stringify(hidden)).not.toContain('Payroll');
  });
});
