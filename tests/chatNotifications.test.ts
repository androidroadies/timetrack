import { describe, expect, it } from 'vitest';
import type { ChatConversation, ChatNotificationPreferences } from '../src/shared/chat';
import {
  compareIsoTimestamps,
  createChatNotificationWatermark,
  decodeChatNotificationText,
  evaluateChatNotifications,
} from '../src/shared/chatNotifications';
import { createUnreadBadgePng } from '../src/main/chat/badgeIcon';

const DEFAULT_PREFS: ChatNotificationPreferences = {
  dnd_enabled: false,
  show_previews: true,
  sound_enabled: true,
};

function makeConv(overrides: Partial<ChatConversation> & { id: string }): ChatConversation {
  return {
    organization_id: 'org_A',
    type: 'direct',
    name: null,
    description: null,
    avatar_url: null,
    created_by: 'alice@orga.com',
    archived_at: null,
    last_message_at: null,
    last_message_preview: null,
    created_at: '2026-12-24T00:00:00.000Z',
    updated_at: '2026-12-24T00:00:00.000Z',
    unread_count: 0,
    is_muted: false,
    is_pinned: false,
    mark_unread: false,
    my_notification_pref: 'all',
    members: [
      {
        id: 'm1',
        conversation_id: overrides.id,
        organization_id: 'org_A',
        employee_id: 'alice@orga.com',
        role: 'member',
        joined_at: '2026-12-24T00:00:00.000Z',
        removed_at: null,
        muted_until: null,
        pinned_at: null,
        last_read_at: null,
        mark_unread: false,
        notification_pref: 'all',
        employee: {
          id: 'alice@orga.com',
          name: 'Alice',
          email: 'alice@orga.com',
          role: 'employee',
          organization_id: 'org_A',
          status: 'active',
        },
      },
      {
        id: 'm2',
        conversation_id: overrides.id,
        organization_id: 'org_A',
        employee_id: 'bob@orga.com',
        role: 'member',
        joined_at: '2026-12-24T00:00:00.000Z',
        removed_at: null,
        muted_until: null,
        pinned_at: null,
        last_read_at: null,
        mark_unread: false,
        notification_pref: 'all',
        employee: {
          id: 'bob@orga.com',
          name: 'Bob',
          email: 'bob@orga.com',
          role: 'employee',
          organization_id: 'org_A',
          status: 'active',
        },
      },
    ],
    ...overrides,
  };
}

describe('Chat notification helpers & timestamp precision', () => {
  it('decodes sanitized HTML entities back to clean plain text for native OS toasts', () => {
    expect(decodeChatNotificationText('Check &lt;script&gt;   &amp; deploy')).toBe('Check <script> &amp; deploy');
  });

  it('compares Postgres microsecond timestamps accurately without millisecond truncation', () => {
    expect(
      compareIsoTimestamps(
        '2026-12-24T10:00:00.123456+00:00',
        '2026-12-24T10:00:00.123100+00:00',
      ),
    ).toBe(1);
    expect(
      compareIsoTimestamps(
        '2026-12-24T10:00:00.123000+00:00',
        '2026-12-24T10:00:00.123Z',
      ),
    ).toBe(0);
    expect(
      compareIsoTimestamps(
        '2026-12-24T10:00:00.123001Z',
        '2026-12-24T10:00:00.123Z',
      ),
    ).toBe(1);
  });
});

describe('evaluateChatNotifications state machine', () => {
  it('seeds baseline watermarks on initial bootstrap without firing historical unread notifications', () => {
    const wm = createChatNotificationWatermark();
    const conv = makeConv({
      id: 'c1',
      unread_count: 3,
      last_message_id: 'msg-old',
      last_message_at: '2026-12-24T09:00:00.000Z',
      last_message_preview: 'Yesterday message',
      latest_unread_message_id: 'msg-old',
      latest_unread_at: '2026-12-24T09:00:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Yesterday message',
    });

    const first = evaluateChatNotifications({
      watermark: wm,
      conversations: [conv],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });
    expect(first).toEqual([]);

    // Next poll with no new message still produces no notification
    const second = evaluateChatNotifications({
      watermark: wm,
      conversations: [conv],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });
    expect(second).toEqual([]);
  });

  it('notifies for new DM and group messages with sender attribution, decoded text, and privacy masking', () => {
    const wm = createChatNotificationWatermark();
    const dm = makeConv({ id: 'dm1', last_message_at: '2026-12-24T09:00:00.000Z', last_message_id: 'm0' });
    const grp = makeConv({
      id: 'grp1',
      type: 'group',
      name: 'Engineering',
      last_message_at: '2026-12-24T09:00:00.000Z',
      last_message_id: 'g0',
    });

    evaluateChatNotifications({
      watermark: wm,
      conversations: [dm, grp],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });

    const dmUpdated = makeConv({
      ...dm,
      unread_count: 1,
      last_message_id: 'm1',
      last_message_at: '2026-12-24T09:01:00.000Z',
      last_message_preview: 'Review &lt;PR #42&gt;',
      latest_unread_message_id: 'm1',
      latest_unread_at: '2026-12-24T09:01:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Review &lt;PR #42&gt;',
    });
    const grpUpdated = makeConv({
      ...grp,
      unread_count: 1,
      last_message_id: 'g1',
      last_message_at: '2026-12-24T09:01:05.000Z',
      last_message_preview: 'Standup in 5m',
      latest_unread_message_id: 'g1',
      latest_unread_at: '2026-12-24T09:01:05.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Standup in 5m',
    });

    const events = evaluateChatNotifications({
      watermark: wm,
      conversations: [dmUpdated, grpUpdated],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      conversationId: 'dm1',
      title: 'Alice',
      body: 'Review <PR #42>',
      silent: false,
      showPreviews: true,
    });
    expect(events[1]).toMatchObject({
      conversationId: 'grp1',
      title: 'Engineering',
      body: 'Alice: Standup in 5m',
      silent: false,
      showPreviews: true,
    });

    // When show_previews is false, hides sensitive body and sender preview
    const grpHidden = makeConv({
      ...grpUpdated,
      unread_count: 2,
      last_message_id: 'g2',
      last_message_at: '2026-12-24T09:02:00.000Z',
      latest_unread_message_id: 'g2',
      latest_unread_at: '2026-12-24T09:02:00.000Z',
      latest_unread_preview: 'Secret payroll numbers',
    });
    const masked = evaluateChatNotifications({
      watermark: wm,
      conversations: [dmUpdated, grpHidden],
      currentUserEmail: 'bob@orga.com',
      prefs: { dnd_enabled: false, show_previews: false, sound_enabled: false },
      isActivelyViewingConversation: () => false,
    });
    expect(masked).toHaveLength(1);
    expect(masked[0]).toMatchObject({
      conversationId: 'grp1',
      title: 'Engineering',
      body: 'New message received',
      silent: true,
      showPreviews: false,
    });
  });

  it('suppresses notifications when actively viewing the conversation, but notifies when window is unfocused', () => {
    const wm = createChatNotificationWatermark();
    const conv = makeConv({ id: 'dm1', last_message_at: '2026-12-24T09:00:00.000Z', last_message_id: 'm0' });
    evaluateChatNotifications({
      watermark: wm,
      conversations: [conv],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: (id) => id === 'dm1',
    });

    // Actively viewing dm1 -> suppressed
    const m1 = makeConv({
      ...conv,
      unread_count: 1,
      last_message_id: 'm1',
      last_message_at: '2026-12-24T09:01:00.000Z',
      latest_unread_message_id: 'm1',
      latest_unread_at: '2026-12-24T09:01:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Seen live',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [m1],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: (id) => id === 'dm1',
      }),
    ).toEqual([]);

    // User switches away (unfocused / minimized) and new message m2 arrives in same conversation -> notifies!
    const m2 = makeConv({
      ...conv,
      unread_count: 1,
      last_message_id: 'm2',
      last_message_at: '2026-12-24T09:02:00.000Z',
      latest_unread_message_id: 'm2',
      latest_unread_at: '2026-12-24T09:02:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Are you there?',
    });
    const unfocusedEvents = evaluateChatNotifications({
      watermark: wm,
      conversations: [m2],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });
    expect(unfocusedEvents).toHaveLength(1);
    expect(unfocusedEvents[0].body).toBe('Are you there?');
  });

  it('advances watermarks under DND and mute so disabling them later never floods stale notifications', () => {
    const wm = createChatNotificationWatermark();
    const conv = makeConv({ id: 'dm1', last_message_at: '2026-12-24T09:00:00.000Z', last_message_id: 'm0' });
    evaluateChatNotifications({
      watermark: wm,
      conversations: [conv],
      currentUserEmail: 'bob@orga.com',
      prefs: { ...DEFAULT_PREFS, dnd_enabled: true },
      isActivelyViewingConversation: () => false,
    });

    // Message arrives while DND is ON -> suppressed
    const mDuringDnd = makeConv({
      ...conv,
      unread_count: 1,
      last_message_id: 'm-dnd',
      last_message_at: '2026-12-24T09:05:00.000Z',
      latest_unread_message_id: 'm-dnd',
      latest_unread_at: '2026-12-24T09:05:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Sent during DND',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [mDuringDnd],
        currentUserEmail: 'bob@orga.com',
        prefs: { ...DEFAULT_PREFS, dnd_enabled: true },
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // User turns DND OFF -> MUST NOT notify for m-dnd!
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [mDuringDnd],
        currentUserEmail: 'bob@orga.com',
        prefs: { ...DEFAULT_PREFS, dnd_enabled: false },
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // Same for muted conversation -> unmuting later MUST NOT notify for message received while muted
    const mDuringMute = makeConv({
      ...mDuringDnd,
      is_muted: true,
      unread_count: 2,
      last_message_id: 'm-muted',
      last_message_at: '2026-12-24T09:10:00.000Z',
      latest_unread_message_id: 'm-muted',
      latest_unread_at: '2026-12-24T09:10:00.000Z',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [mDuringMute],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [{ ...mDuringMute, is_muted: false }],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);
  });

  it('enforces org notification_policy (disabled, mentions_only) and per-conversation notification_pref', () => {
    const wm = createChatNotificationWatermark();
    const grp = makeConv({
      id: 'grp1',
      type: 'group',
      name: 'Ops',
      last_message_at: '2026-12-24T09:00:00.000Z',
      last_message_id: 'g0',
    });
    evaluateChatNotifications({
      watermark: wm,
      conversations: [grp],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      orgPolicy: 'mentions_only',
      isActivelyViewingConversation: () => false,
    });

    // Non-mention message under mentions_only policy -> suppressed
    const regularMsg = makeConv({
      ...grp,
      unread_count: 1,
      last_message_id: 'g1',
      last_message_at: '2026-12-24T09:01:00.000Z',
      latest_unread_message_id: 'g1',
      latest_unread_at: '2026-12-24T09:01:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'General chatter',
      latest_unread_mentioned_me: false,
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [regularMsg],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        orgPolicy: 'mentions_only',
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // Mention arrives -> notifies!
    const mentionMsg = makeConv({
      ...regularMsg,
      unread_count: 2,
      last_message_id: 'g2',
      last_message_at: '2026-12-24T09:02:00.000Z',
      latest_unread_message_id: 'g2',
      latest_unread_at: '2026-12-24T09:02:00.000Z',
      latest_unread_mentioned_me: true,
      latest_mention_message_id: 'g2',
      latest_mention_at: '2026-12-24T09:02:00.000Z',
      latest_mention_sender_name: 'Alice',
      latest_mention_preview: '@bob please review',
    });
    const mentionEvents = evaluateChatNotifications({
      watermark: wm,
      conversations: [mentionMsg],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      orgPolicy: 'mentions_only',
      isActivelyViewingConversation: () => false,
    });
    expect(mentionEvents).toHaveLength(1);
    expect(mentionEvents[0].body).toBe('Alice: @bob please review');

    // Org policy disabled -> suppresses even mentions
    const mentionDisabled = makeConv({
      ...mentionMsg,
      unread_count: 3,
      last_message_id: 'g3',
      last_message_at: '2026-12-24T09:03:00.000Z',
      latest_unread_message_id: 'g3',
      latest_unread_at: '2026-12-24T09:03:00.000Z',
      latest_mention_message_id: 'g3',
      latest_mention_at: '2026-12-24T09:03:00.000Z',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [mentionDisabled],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        orgPolicy: 'disabled',
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // Per-conversation notification_pref = 'none' suppresses even under orgPolicy = 'all'
    const prefNone = makeConv({
      ...mentionDisabled,
      my_notification_pref: 'none',
      unread_count: 4,
      last_message_id: 'g4',
      last_message_at: '2026-12-24T09:04:00.000Z',
      latest_unread_message_id: 'g4',
      latest_unread_at: '2026-12-24T09:04:00.000Z',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [prefNone],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        orgPolicy: 'all',
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);
  });

  it('is immune to out-of-order stale poll responses and never notifies for self-sent messages', () => {
    const wm = createChatNotificationWatermark();
    const base = makeConv({ id: 'dm1', last_message_at: '2026-12-24T09:00:00.000Z', last_message_id: 'm0' });
    evaluateChatNotifications({
      watermark: wm,
      conversations: [base],
      currentUserEmail: 'bob@orga.com',
      prefs: DEFAULT_PREFS,
      isActivelyViewingConversation: () => false,
    });

    const m2 = makeConv({
      ...base,
      unread_count: 1,
      last_message_id: 'm2',
      last_message_at: '2026-12-24T09:02:00.000Z',
      latest_unread_message_id: 'm2',
      latest_unread_at: '2026-12-24T09:02:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'Second',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [m2],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toHaveLength(1);

    // Older out-of-order payload arrives -> MUST NOT re-trigger or roll watermark backwards
    const staleM1 = makeConv({
      ...base,
      unread_count: 1,
      last_message_id: 'm1',
      last_message_at: '2026-12-24T09:01:00.000Z',
      latest_unread_message_id: 'm1',
      latest_unread_at: '2026-12-24T09:01:00.000Z',
      latest_unread_sender_email: 'alice@orga.com',
      latest_unread_sender_name: 'Alice',
      latest_unread_preview: 'First (stale)',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [staleM1],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // Re-receiving m2 after staleM1 MUST NOT duplicate
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [m2],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);

    // Self-sent message never notifies
    const selfMsg = makeConv({
      ...base,
      unread_count: 1,
      last_message_id: 'm3',
      last_message_at: '2026-12-24T09:03:00.000Z',
      latest_unread_message_id: 'm3',
      latest_unread_at: '2026-12-24T09:03:00.000Z',
      latest_unread_sender_email: 'bob@orga.com',
    });
    expect(
      evaluateChatNotifications({
        watermark: wm,
        conversations: [selfMsg],
        currentUserEmail: 'bob@orga.com',
        prefs: DEFAULT_PREFS,
        isActivelyViewingConversation: () => false,
      }),
    ).toEqual([]);
  });
});

describe('Windows taskbar overlay unread badge PNG generator', () => {
  it('generates valid 16x16 RGBA PNG buffers for single digits and 9+ overflow', () => {
    const png1 = createUnreadBadgePng(1);
    const png5 = createUnreadBadgePng(5);
    const png10 = createUnreadBadgePng(10);
    const png99 = createUnreadBadgePng(99);

    for (const buf of [png1, png5, png10, png99]) {
      // Standard PNG signature
      expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
      // IHDR chunk: width = 16, height = 16, bitDepth = 8, colorType = 6 (RGBA)
      expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect(buf.readUInt32BE(16)).toBe(16);
      expect(buf.readUInt32BE(20)).toBe(16);
      expect(buf[24]).toBe(8);
      expect(buf[25]).toBe(6);
    }

    expect(png1.equals(png5)).toBe(false);
    expect(png10.equals(png99)).toBe(true); // Both render "9+"
  });
});
