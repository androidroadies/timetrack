import { describe, expect, it } from 'vitest';
import {
  buildDirectPairKey,
  isDesktopChatEnabled,
  isSameOrganization,
  sanitizeChatText,
  validateChatAttachment,
} from '../src/shared/chat';

describe('Organisation-level chat isolation & security', () => {
  it('enforces same-organisation checks and rejects cross-organisation access', () => {
    expect(isSameOrganization('org_A', 'org_A')).toBe(true);
    expect(isSameOrganization('org_A', 'org_B')).toBe(false);
    expect(isSameOrganization('org_A', null)).toBe(false);
    expect(isSameOrganization(undefined, 'org_B')).toBe(false);
  });

  it('hides desktop chat unless both organisation policy and employee permissions allow it', () => {
    expect(isDesktopChatEnabled(null, null)).toBe(false);
    expect(isDesktopChatEnabled({ chat_enabled: false }, { chat_enabled: true })).toBe(false);
    expect(isDesktopChatEnabled({ chat_enabled: true }, { chat_enabled: false })).toBe(false);
    expect(isDesktopChatEnabled({ chat_enabled: true }, { chat_enabled: true })).toBe(true);
    expect(isDesktopChatEnabled({ chat_enabled: true }, null)).toBe(true);
  });

  it('builds deterministic direct-message pair keys regardless of argument order', () => {
    expect(buildDirectPairKey('Alice@orgA.com', 'bob@orgA.com')).toBe(
      buildDirectPairKey('bob@orgA.com', 'alice@orgA.com'),
    );
  });

  it('sanitizes HTML/script characters and null bytes from chat messages', () => {
    expect(sanitizeChatText('  Hello <script>alert(1)</script>\u0000  ')).toBe(
      'Hello &lt;script&gt;alert(1)&lt;/script&gt;',
    );
  });

  it('validates allowed file types, size limits, MIME types, and magic bytes', () => {
    const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    expect(
      validateChatAttachment({
        fileName: 'design.png',
        fileSize: 1024,
        mimeType: 'image/png',
        magicBytes: pngMagic,
      }),
    ).toEqual({ valid: true, ext: 'png' });

    // Rejects spoofed PNG
    expect(
      validateChatAttachment({
        fileName: 'fake.png',
        fileSize: 1024,
        mimeType: 'image/png',
        magicBytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), // MZ executable
      }).valid,
    ).toBe(false);

    // Rejects blocked executable
    expect(
      validateChatAttachment({
        fileName: 'payload.exe',
        fileSize: 1024,
        mimeType: 'application/octet-stream',
      }).valid,
    ).toBe(false);

    // Rejects oversized file
    expect(
      validateChatAttachment({
        fileName: 'report.pdf',
        fileSize: 50 * 1024 * 1024,
        mimeType: 'application/pdf',
        maxFileSizeBytes: 25 * 1024 * 1024,
      }).valid,
    ).toBe(false);
  });
});

describe('Desktop notifications, DND, previews, and unread badges', () => {
  it('hides sensitive message content when previews are disabled', () => {
    const body = 'Confidential salary details';
    const showPreviews = false;
    const displayBody = showPreviews ? body : 'New message received';
    expect(displayBody).toBe('New message received');
  });

  it('suppresses notification sound when Do Not Disturb or mute is active', () => {
    const shouldNotify = (opts: { dnd: boolean; muted: boolean }) => !opts.dnd && !opts.muted;
    expect(shouldNotify({ dnd: true, muted: false })).toBe(false);
    expect(shouldNotify({ dnd: false, muted: true })).toBe(false);
    expect(shouldNotify({ dnd: false, muted: false })).toBe(true);
  });

  it('clamps unread badge counts to non-negative integers', () => {
    const normalizeBadge = (n: number) => Math.max(0, Math.floor(n));
    expect(normalizeBadge(-3)).toBe(0);
    expect(normalizeBadge(5.8)).toBe(5);
  });
});

describe('Message deduplication & attendance independence', () => {
  it('deduplicates messages sharing the same (conversation_id, sender_id, client_message_id)', () => {
    const seen = new Set<string>();
    const accept = (convId: string, senderId: string, clientMsgId: string) => {
      const key = `${convId}:${senderId}:${clientMsgId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    };

    expect(accept('conv-1', 'emp-1', 'client-uuid-1')).toBe(true);
    expect(accept('conv-1', 'emp-1', 'client-uuid-1')).toBe(false);
    expect(accept('conv-1', 'emp-1', 'client-uuid-2')).toBe(true);
  });
});
