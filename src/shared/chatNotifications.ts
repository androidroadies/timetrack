import type { ChatConversation, ChatNotificationPreferences, ChatOrgSettings } from './chat';

export interface ChatNotificationEvent {
  conversationId: string;
  messageId: string | null;
  title: string;
  body: string;
  silent: boolean;
  showPreviews: boolean;
}

export interface ChatNotificationWatermark {
  bootstrapped: boolean;
  lastSeenAtByConv: Map<string, string>;
  seenMessageIds: Set<string>;
  seenMentionIds: Set<string>;
  /** Conversations in the previous sync, to notice when someone adds this employee to a group. */
  knownConversationIds: Set<string>;
}

const MAX_SEEN_IDS = 2000;

export function createChatNotificationWatermark(): ChatNotificationWatermark {
  return {
    bootstrapped: false,
    lastSeenAtByConv: new Map(),
    seenMessageIds: new Set(),
    seenMentionIds: new Set(),
    knownConversationIds: new Set(),
  };
}

export function resetChatNotificationWatermark(state: ChatNotificationWatermark): void {
  state.bootstrapped = false;
  state.lastSeenAtByConv.clear();
  state.seenMessageIds.clear();
  state.seenMentionIds.clear();
  state.knownConversationIds.clear();
}

function trackSeenId(set: Set<string>, id: string | null | undefined): void {
  if (!id) return;
  if (set.size >= MAX_SEEN_IDS) {
    const first = set.values().next().value;
    if (first !== undefined) set.delete(first);
  }
  set.add(id);
}

/**
 * Decode sanitized chat text entities (`&lt;`, `&gt;`) for plain-text OS notifications.
 */
export function decodeChatNotificationText(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compares two ISO-8601 timestamps with microsecond precision (handling Postgres 6-digit
 * fractional seconds vs JS 3-digit milliseconds cleanly).
 */
export function compareIsoTimestamps(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;

  const msA = Date.parse(a);
  const msB = Date.parse(b);
  if (Number.isFinite(msA) && Number.isFinite(msB)) {
    if (msA !== msB) return msA < msB ? -1 : 1;
    const subA = extractSubMillisecondMicros(a);
    const subB = extractSubMillisecondMicros(b);
    if (subA !== subB) return subA < subB ? -1 : 1;
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function extractSubMillisecondMicros(iso: string): number {
  const match = /\.(\d+)/.exec(iso);
  const frac = match?.[1];
  if (!frac) return 0;
  const padded = frac.padEnd(6, '0').slice(0, 6);
  // First 3 digits are milliseconds (already compared by Date.parse); compare remaining 3 (microseconds)
  return Number.parseInt(padded.slice(3, 6), 10) || 0;
}

function updateMonotonicTimestamp(map: Map<string, string>, convId: string, candidate: string | null | undefined): void {
  if (!candidate) return;
  const prev = map.get(convId);
  if (!prev || compareIsoTimestamps(candidate, prev) > 0) {
    map.set(convId, candidate);
  }
}

export function evaluateChatNotifications(params: {
  watermark: ChatNotificationWatermark;
  conversations: ChatConversation[];
  currentUserEmail: string;
  prefs: ChatNotificationPreferences;
  orgPolicy?: ChatOrgSettings['notification_policy'] | null;
  isActivelyViewingConversation: (conversationId: string) => boolean;
}): ChatNotificationEvent[] {
  const {
    watermark,
    conversations,
    currentUserEmail,
    prefs,
    orgPolicy = 'all',
    isActivelyViewingConversation,
  } = params;

  const me = currentUserEmail.trim().toLowerCase();

  const previouslyKnown = watermark.knownConversationIds;
  watermark.knownConversationIds = new Set(conversations.map((c) => c.id));

  // First sync establishes baseline watermarks without firing historical unread notifications
  if (!watermark.bootstrapped) {
    for (const c of conversations) {
      updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.last_message_at);
      updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.latest_unread_at);
      updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.latest_mention_at);
      trackSeenId(watermark.seenMessageIds, c.last_message_id);
      trackSeenId(watermark.seenMessageIds, c.latest_unread_message_id);
      trackSeenId(watermark.seenMentionIds, c.latest_mention_message_id);
    }
    watermark.bootstrapped = true;
    return [];
  }

  const events: ChatNotificationEvent[] = [];
  const dnd = Boolean(prefs.dnd_enabled);
  const showPreviews = prefs.show_previews !== false;
  const soundEnabled = prefs.sound_enabled !== false;

  for (const c of conversations) {
    const prevAt = watermark.lastSeenAtByConv.get(c.id);
    const candidateAt = c.latest_unread_at || c.last_message_at || null;
    const candidateMsgId = c.latest_unread_message_id || c.last_message_id || null;
    const mentionMsgId = c.latest_mention_message_id || null;
    const mentionAt = c.latest_mention_at || null;

    // Determine whether there is a genuinely new message or mention BEFORE advancing watermarks
    const hasUnseenMsgById = Boolean(
      candidateMsgId && !watermark.seenMessageIds.has(candidateMsgId),
    );
    const hasNewerTimestamp = Boolean(
      candidateAt && (!prevAt || compareIsoTimestamps(candidateAt, prevAt) > 0),
    );
    // If backend returned an explicit message ID, require that ID to be unseen and not older than prevAt
    const isNewMessage = candidateMsgId
      ? hasUnseenMsgById && (!prevAt || !candidateAt || compareIsoTimestamps(candidateAt, prevAt) >= 0)
      : hasNewerTimestamp;

    const isNewMention = Boolean(
      mentionMsgId
        ? !watermark.seenMentionIds.has(mentionMsgId) &&
            (!prevAt || !mentionAt || compareIsoTimestamps(mentionAt, prevAt) >= 0)
        : Boolean(c.latest_unread_mentioned_me) && isNewMessage,
    );

    // ALWAYS advance watermarks (even under DND, mute, or disabled policy) so turning DND/mute off
    // later never triggers a flood of stale historical notifications.
    updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.last_message_at);
    updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.latest_unread_at);
    updateMonotonicTimestamp(watermark.lastSeenAtByConv, c.id, c.latest_mention_at);
    trackSeenId(watermark.seenMessageIds, c.last_message_id);
    trackSeenId(watermark.seenMessageIds, c.latest_unread_message_id);
    trackSeenId(watermark.seenMentionIds, c.latest_mention_message_id);

    // Suppression checks (strict precedence)
    if (orgPolicy === 'disabled') continue;
    if (dnd) continue;
    if (c.is_muted) continue;

    const convPref = c.my_notification_pref ?? 'all';
    if (convPref === 'none') continue;

    if (c.type === 'group' && !previouslyKnown.has(c.id) && (c.created_by ?? '').toLowerCase() !== me) {
      if (isActivelyViewingConversation(c.id)) continue;
      events.push({
        conversationId: c.id,
        messageId: null,
        title: showPreviews ? decodeChatNotificationText(c.name || 'Group Chat') : 'Sky Track Chat',
        body: showPreviews ? 'You were added to this group' : 'You were added to a group',
        silent: !soundEnabled,
        showPreviews: true,
      });
      continue;
    }

    const unreadCount = c.unread_count ?? 0;
    if (unreadCount <= 0) continue;

    const mentionsOnly = orgPolicy === 'mentions_only' || convPref === 'mentions';
    if (mentionsOnly ? !isNewMention : !isNewMessage) continue;

    const senderEmail = (
      c.latest_unread_sender_email ||
      c.last_message_sender_email ||
      ''
    )
      .trim()
      .toLowerCase();
    if (senderEmail && senderEmail === me) continue;

    if (isActivelyViewingConversation(c.id)) continue;

    const other =
      c.type === 'direct'
        ? c.members?.find((m) => m.employee_id.toLowerCase() !== me)?.employee
        : undefined;

    const senderName =
      (mentionsOnly ? c.latest_mention_sender_name : null) ||
      c.latest_unread_sender_name ||
      c.last_message_sender_name ||
      other?.name ||
      other?.email ||
      null;

    const title =
      c.type === 'group'
        ? c.name || 'Group Chat'
        : senderName || 'New Message';

    const rawPreview =
      (mentionsOnly ? c.latest_mention_preview : null) ||
      c.latest_unread_preview ||
      c.last_message_preview ||
      'New message';

    const cleanPreview = decodeChatNotificationText(rawPreview) || 'New message';
    const body = !showPreviews
      ? 'New message received'
      : c.type === 'group' && senderName
        ? `${senderName}: ${cleanPreview}`
        : cleanPreview;

    events.push({
      conversationId: c.id,
      messageId: mentionsOnly ? (mentionMsgId ?? candidateMsgId) : candidateMsgId,
      title,
      body,
      silent: !soundEnabled,
      showPreviews,
    });
  }

  return events;
}
