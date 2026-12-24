import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  chatMimeType,
  isDesktopChatEnabled,
  sanitizeChatText,
  validateChatAttachment,
  type ChatAttachment,
  type ChatAvailability,
  type ChatConversation,
  type ChatEmployee,
  type ChatMessage,
  type ChatNotificationPreferences,
  type ChatOrgSettings,
  type ChatOutboxItem,
  type ChatReplyPreview,
  type ChatSearchResult,
  type ChatSharedFile,
  type ChatUploadProgressItem,
  type ChatUploadRequest,
} from '@shared/chat';
import { isRetryableChatStatus, parseChatError } from '@shared/chatErrors';
import {
  compareIsoTimestamps,
  createChatNotificationWatermark,
  evaluateChatNotifications,
  resetChatNotificationWatermark,
} from '@shared/chatNotifications';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';
import type { ChatCall } from '@shared/chatCalls';

const NEVER_CONNECTED: ChatAvailability = { canSend: true, reason: null };
const MAX_PARALLEL_UPLOADS = 3;
/** Download links are valid for 60 minutes; keeping one a while avoids reloading images on every refresh. */
const IMAGE_LINK_REUSE_MS = 45 * 60_000;

const errorText = (err: unknown, fallback: string) => parseChatError(err, fallback).message;

export interface SendMessageOptions {
  replyTo?: ChatReplyPreview | null;
  mentions?: string[];
  isAnnouncement?: boolean;
}

export interface InAppChatNotification {
  id: string;
  conversationId: string;
  title: string;
  body: string;
  createdAt: number;
}

type BootstrapResponse = {
  me: ChatEmployee;
  orgSettings: ChatOrgSettings;
  myPermissions: {
    chat_enabled: boolean;
    can_create_groups: boolean;
    can_share_files: boolean;
    can_make_calls?: boolean;
    dnd_enabled: boolean;
    show_previews: boolean;
    sound_enabled: boolean;
  };
  employees: ChatEmployee[];
  conversations: ChatConversation[];
  totalUnread: number;
  typingByConv: Record<string, string[]>;
  activeCallsByConv?: Record<string, ChatCall>;
  incomingCalls?: ChatCall[];
  availability?: ChatAvailability;
};

function playNotificationChime(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 400);
  } catch {
    // Ignore Web Audio hardware/autoplay errors
  }
}

export function useDesktopChat(params: {
  bridge: SupabaseDesktopApi;
  userEmail: string | null;
  activeTab: 'time_tracking' | 'chat';
  onNotificationOpenConversation: (conversationId: string) => void;
}) {
  const { bridge, userEmail, activeTab, onNotificationOpenConversation } = params;
  const normalizedMe = userEmail ? userEmail.trim().toLowerCase() : null;

  const [employees, setEmployees] = useState<ChatEmployee[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<string, boolean>>({});
  const [typingByConv, setTypingByConv] = useState<Record<string, string[]>>({});
  const [activeCallsByConv, setActiveCallsByConv] = useState<Record<string, ChatCall>>({});
  const [incomingCalls, setIncomingCalls] = useState<ChatCall[]>([]);
  const [orgSettings, setOrgSettings] = useState<ChatOrgSettings | null>(null);
  const [myPermissions, setMyPermissions] = useState<BootstrapResponse['myPermissions'] | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(true);
  const [chatError, setChatError] = useState('');
  const [transfers, setTransfers] = useState<ChatUploadProgressItem[]>([]);
  const [outbox, setOutbox] = useState<ChatOutboxItem[]>([]);
  const [sendingIds, setSendingIds] = useState<ReadonlySet<string>>(new Set());
  const [availability, setAvailability] = useState<ChatAvailability>(NEVER_CONNECTED);
  const [groupAvatars, setGroupAvatars] = useState<Record<string, string>>({});
  const [inAppNotifications, setInAppNotifications] = useState<InAppChatNotification[]>([]);

  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = selectedConversationId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const chatEnabled = isDesktopChatEnabled(orgSettings, myPermissions);
  const chatEnabledRef = useRef(chatEnabled);
  chatEnabledRef.current = chatEnabled;
  const messagesByConvRef = useRef<Record<string, ChatMessage[]>>({});
  messagesByConvRef.current = messagesByConv;
  const windowFocusedRef = useRef<boolean>(
    typeof document !== 'undefined' ? !document.hidden && document.hasFocus() : true,
  );
  const watermarkRef = useRef(createChatNotificationWatermark());
  const syncSeqRef = useRef(0);
  const syncFailedRef = useRef(false);
  const lastSentUnreadRef = useRef<number | null>(null);
  const typingTimerRef = useRef<number>(0);

  const publishUnreadCount = useCallback(
    (count: number) => {
      const safe = Math.max(0, Math.floor(count));
      if (lastSentUnreadRef.current === safe) return;
      lastSentUnreadRef.current = safe;
      void bridge.chatSetUnreadCount(safe).catch(() => undefined);
    },
    [bridge],
  );
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const outboxRef = useRef<ChatOutboxItem[]>([]);
  const outboxOwnerRef = useRef<string | null>(null);
  const flushingRef = useRef(false);
  const deliveredRef = useRef<Map<string, string>>(new Map());
  const imageLinksRef = useRef<Map<string, { url: string; since: number }>>(new Map());
  const avatarKeysRef = useRef<Map<string, { key: string; since: number }>>(new Map());
  const uploadFilesRef = useRef<Map<string, { file: File; request: ChatUploadRequest }>>(new Map());
  const uploadQueueRef = useRef<string[]>([]);
  const runningUploadsRef = useRef(0);
  const sessionRef = useRef<string | null>(null);
  sessionRef.current = normalizedMe;

  const updateOutbox = useCallback((change: (items: ChatOutboxItem[]) => ChatOutboxItem[]) => {
    outboxRef.current = change(outboxRef.current);
    setOutbox(outboxRef.current);
    void bridge.chatSaveOutbox(outboxRef.current).catch(() => undefined);
  }, [bridge]);

  /** Adds or refreshes messages, keeping objects that did not change so their bubbles do not re-render. */
  const mergeMessages = useCallback((conversationId: string, incoming: ChatMessage[], mode: 'latest' | 'older' | 'add', hasMore?: boolean) => {
    const now = Date.now();
    const fresh = incoming.map((m) => !m.attachments?.length ? m : {
      ...m,
      attachments: m.attachments.map((a) => {
        if (!a.signed_url) return a;
        const known = imageLinksRef.current.get(a.id);
        if (known && now - known.since < IMAGE_LINK_REUSE_MS) return { ...a, signed_url: known.url };
        imageLinksRef.current.set(a.id, { url: a.signed_url, since: now });
        return a;
      }),
    });
    const existing = messagesByConvRef.current[conversationId] ?? [];
    const oldestIncoming = fresh[0]?.created_at;
    const newestExisting = existing[existing.length - 1]?.created_at;
    const newestIncoming = fresh[fresh.length - 1]?.created_at;
    // After a long time offline the newest page may not reach what is loaded: start again rather than hide a gap
    const gap = mode === 'latest' && hasMore === true && Boolean(oldestIncoming && newestExisting) &&
      compareIsoTimestamps(newestExisting, oldestIncoming) < 0;
    const kept = gap ? [] : mode === 'latest'
      // Older pages stay, and so does a message sent while this page was on its way
      ? existing.filter((m) => !oldestIncoming || compareIsoTimestamps(m.created_at, oldestIncoming) < 0 || compareIsoTimestamps(m.created_at, newestIncoming) > 0)
      : existing;
    const previous = new Map(existing.map((m) => [m.id, m]));
    const byId = new Map(kept.map((m) => [m.id, m]));
    for (const m of fresh) {
      const before = previous.get(m.id);
      byId.set(m.id, before && JSON.stringify(before) === JSON.stringify(m) ? before : m);
    }
    const next = [...byId.values()].sort((a, b) => compareIsoTimestamps(a.created_at, b.created_at) || a.id.localeCompare(b.id));
    if (hasMore !== undefined && (mode === 'older' || existing.length === 0 || gap)) {
      setHasMoreByConv((prev) => (prev[conversationId] === hasMore ? prev : { ...prev, [conversationId]: hasMore }));
    }
    if (next.length === existing.length && next.every((m, i) => m === existing[i])) return;
    messagesByConvRef.current = { ...messagesByConvRef.current, [conversationId]: next };
    setMessagesByConv(messagesByConvRef.current);
  }, []);

  /** Sends waiting messages one at a time, in the order they were written. */
  const flushOutbox = useCallback(async () => {
    const owner = sessionRef.current;
    if (flushingRef.current || !owner || outboxOwnerRef.current !== owner) return;
    flushingRef.current = true;
    try {
      for (;;) {
        const item = outboxRef.current.find((i) => !i.error);
        if (!item || sessionRef.current !== owner) return;
        setSendingIds(new Set([item.clientMessageId]));
        try {
          const res = await bridge.chat<{ message: ChatMessage; idempotent?: boolean }>('send_message', {
            conversationId: item.conversationId,
            content: item.content,
            clientMessageId: item.clientMessageId,
            replyToId: item.replyTo?.id ?? null,
            mentions: item.mentions,
            messageType: item.isAnnouncement ? 'announcement' : 'text',
          });
          if (sessionRef.current !== owner) return;
          if (res.message) mergeMessages(item.conversationId, [{ ...res.message, reply_to: res.message.reply_to ?? item.replyTo }], 'add');
          updateOutbox((items) => items.filter((i) => i.clientMessageId !== item.clientMessageId));
        } catch (err) {
          if (sessionRef.current !== owner) return;
          const { status, message } = parseChatError(err, 'Could not send');
          // No connection, rate limit or server trouble: keep the message and try again on the next successful sync
          if (isRetryableChatStatus(status)) return;
          updateOutbox((items) => items.map((i) => (i.clientMessageId === item.clientMessageId ? { ...i, error: message } : i)));
        }
      }
    } finally {
      flushingRef.current = false;
      setSendingIds(new Set());
    }
  }, [bridge, mergeMessages, updateOutbox]);

  const loadGroupAvatars = useCallback(async (list: ChatConversation[]) => {
    const now = Date.now();
    const wanted = list.filter((c) => {
      const known = avatarKeysRef.current.get(c.id);
      return c.avatar_key && (known?.key !== c.avatar_key || now - known.since > IMAGE_LINK_REUSE_MS);
    }).slice(0, 50);
    const removed = list.filter((c) => !c.avatar_key && avatarKeysRef.current.has(c.id));
    if (!wanted.length && !removed.length) return;
    const avatars = wanted.length
      ? (await bridge.chat<{ avatars: Record<string, string | null> }>('get_group_avatars', { conversationIds: wanted.map((c) => c.id) })).avatars
      : {};
    for (const c of wanted) avatarKeysRef.current.set(c.id, { key: c.avatar_key!, since: now });
    for (const c of removed) avatarKeysRef.current.delete(c.id);
    setGroupAvatars((prev) => {
      const next = { ...prev };
      for (const c of removed) delete next[c.id];
      for (const [id, url] of Object.entries(avatars)) if (url) next[id] = url;
      return next;
    });
  }, [bridge]);

  const dismissInAppNotification = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setInAppNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushInAppNotification = useCallback((item: Omit<InAppChatNotification, 'id' | 'createdAt'>) => {
    const id = crypto.randomUUID();
    const entry: InAppChatNotification = { ...item, id, createdAt: Date.now() };
    setInAppNotifications((prev) => [...prev.slice(-2), entry]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setInAppNotifications((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
    toastTimersRef.current.set(id, timer);
  }, []);

  const isWindowVisibleAndFocused = useCallback(() => {
    const domFocused =
      typeof document === 'undefined' ? true : !document.hidden && document.hasFocus();
    return windowFocusedRef.current && domFocused;
  }, []);

  const isActivelyViewingConversation = useCallback(
    (conversationId: string) => {
      return (
        activeTabRef.current === 'chat' &&
        activeConvRef.current === conversationId &&
        isWindowVisibleAndFocused()
      );
    },
    [isWindowVisibleAndFocused],
  );

  const markConversationRead = useCallback(
    async (conversationId: string, upToCreatedAt?: string) => {
      if (!normalizedMe) return;
      const payload: Record<string, unknown> = { conversationId };
      if (upToCreatedAt) payload.upToCreatedAt = upToCreatedAt;
      await bridge.chat('mark_read', payload).catch(() => undefined);
      setConversations((prev) => {
        let nextTotal = 0;
        const next = prev.map((c) => {
          if (c.id === conversationId) {
            return { ...c, unread_count: 0, mark_unread: false };
          }
          nextTotal += c.unread_count ?? 0;
          return c;
        });
        setTotalUnread(nextTotal);
        publishUnreadCount(nextTotal);
        return next;
      });
      setInAppNotifications((prev) => prev.filter((t) => t.conversationId !== conversationId));
    },
    [bridge, normalizedMe, publishUnreadCount],
  );

  const syncBootstrap = useCallback(
    async (silent = true) => {
      if (!normalizedMe) return;
      const reqSeq = ++syncSeqRef.current;
      if (!silent) setLoading(true);
      try {
        const res = await bridge.chat<BootstrapResponse>('bootstrap', {});
        // Discard out-of-order responses from slower earlier requests
        if (reqSeq < syncSeqRef.current) return;

        setConnected(true);
        // Only a failed sync is resolved by a successful one; other errors stay until the user has seen them
        if (syncFailedRef.current) {
          syncFailedRef.current = false;
          setChatError('');
        }
        setEmployees(res.employees ?? []);
        setConversations(res.conversations ?? []);
        setOrgSettings(res.orgSettings ?? null);
        setMyPermissions(res.myPermissions ?? null);
        setAvailability(res.availability ?? NEVER_CONNECTED);
        const enabled = isDesktopChatEnabled(res.orgSettings, res.myPermissions);
        if (!enabled) {
          setSelectedConversationId(null);
          for (const timer of toastTimersRef.current.values()) {
            window.clearTimeout(timer);
          }
          toastTimersRef.current.clear();
          setInAppNotifications([]);
        }
        // Removed from the open conversation (or it was deleted): close it and forget its messages
        const available = new Set((res.conversations ?? []).map((c) => c.id));
        setSelectedConversationId((prev) => (prev && !available.has(prev) ? null : prev));
        if (Object.keys(messagesByConvRef.current).some((id) => !available.has(id))) {
          messagesByConvRef.current = Object.fromEntries(Object.entries(messagesByConvRef.current).filter(([id]) => available.has(id)));
          setMessagesByConv(messagesByConvRef.current);
        }
        setTypingByConv(res.typingByConv ?? {});
        setActiveCallsByConv(enabled ? (res.activeCallsByConv ?? {}) : {});
        setIncomingCalls(enabled ? (res.incomingCalls ?? []) : []);
        const unread = enabled ? (res.totalUnread ?? 0) : 0;
        setTotalUnread(unread);
        publishUnreadCount(unread);

        if (!enabled) {
          return;
        }

        // This app now holds these updates, so tell the server they were delivered
        const arrived = (res.conversations ?? []).filter((c) =>
          c.latest_unread_at && compareIsoTimestamps(c.latest_unread_at, deliveredRef.current.get(c.id)) > 0).slice(0, 30);
        if (arrived.length) {
          void bridge.chat('mark_delivered', {
            items: arrived.map((c) => ({ conversationId: c.id, upToCreatedAt: c.latest_unread_at })),
          }).then(() => {
            for (const c of arrived) deliveredRef.current.set(c.id, c.latest_unread_at!);
          }).catch(() => undefined);
        }
        void loadGroupAvatars(res.conversations ?? []).catch(() => undefined);
        void flushOutbox();

        // Evaluate desktop & in-app notifications respecting org policy, DND, mute, mentions, and window focus
        const prefs = res.myPermissions;
        const notifEvents = evaluateChatNotifications({
          watermark: watermarkRef.current,
          conversations: res.conversations ?? [],
          currentUserEmail: normalizedMe,
          prefs: {
            dnd_enabled: Boolean(prefs?.dnd_enabled),
            show_previews: prefs?.show_previews !== false,
            sound_enabled: prefs?.sound_enabled !== false,
          },
          orgPolicy: res.orgSettings?.notification_policy ?? 'all',
          isActivelyViewingConversation,
        });

        if (notifEvents.length > 0) {
          const focused = isWindowVisibleAndFocused();
          let playedFocusedChime = false;
          for (const ev of notifEvents) {
            if (focused) {
              pushInAppNotification({
                conversationId: ev.conversationId,
                title: ev.title,
                body: ev.body,
              });
              if (!ev.silent && !playedFocusedChime) {
                playNotificationChime();
                playedFocusedChime = true;
              }
            }
            void bridge
              .chatNotify({
                title: ev.title,
                body: ev.body,
                conversationId: ev.conversationId,
                // When focused, we already played the clean in-app chime above to avoid double-chime
                silent: focused ? true : ev.silent,
                showPreviews: ev.showPreviews,
                flashTaskbar: !focused,
              })
              .then((shown) => {
                if (!shown && !focused && !ev.silent && !playedFocusedChime) {
                  playNotificationChime();
                  playedFocusedChime = true;
                }
              })
              .catch(() => {
                if (!focused && !ev.silent && !playedFocusedChime) {
                  playNotificationChime();
                  playedFocusedChime = true;
                }
              });
          }
        }

      } catch (err) {
        if (reqSeq < syncSeqRef.current) return;
        setConnected(false);
        // The "reconnecting" banner already explains a lost connection
        if (!silent && !isRetryableChatStatus(parseChatError(err).status)) {
          syncFailedRef.current = true;
          setChatError(errorText(err, 'Unable to connect to chat'));
        }
      } finally {
        if (!silent && reqSeq === syncSeqRef.current) setLoading(false);
      }
    },
    [bridge, normalizedMe, isActivelyViewingConversation, isWindowVisibleAndFocused, pushInAppNotification, publishUnreadCount, flushOutbox, loadGroupAvatars],
  );

  const fetchMessages = useCallback(
    async (conversationId: string, opts?: { before?: string; markRead?: boolean }) => {
      if (!normalizedMe) return;
      const owner = normalizedMe;
      try {
        const res = await bridge.chat<{ messages: ChatMessage[]; hasMore?: boolean }>('list_messages', {
          conversationId,
          limit: 50,
          before: opts?.before,
        });
        if (sessionRef.current !== owner) return;
        const incoming = res.messages ?? [];
        mergeMessages(conversationId, incoming, opts?.before ? 'older' : 'latest', res.hasMore ?? incoming.length >= 50);

        if (opts?.markRead) {
          const latestCreatedAt = incoming.length > 0 ? incoming[incoming.length - 1]?.created_at : undefined;
          await markConversationRead(conversationId, latestCreatedAt);
        }
      } catch (err) {
        const { status, message } = parseChatError(err, 'Failed to load messages');
        if (isRetryableChatStatus(status)) setConnected(false);
        else setChatError(message);
      }
    },
    [bridge, normalizedMe, markConversationRead, mergeMessages],
  );

  // Track Electron + DOM window focus/visibility so background/minimized windows never silently mark messages read
  useEffect(() => {
    const handleFocusReturn = () => {
      const focused = typeof document === 'undefined' ? true : !document.hidden && document.hasFocus();
      windowFocusedRef.current = focused;
      if (focused && activeTabRef.current === 'chat' && activeConvRef.current) {
        const list = messagesByConvRef.current[activeConvRef.current] ?? [];
        const latestAt = list.length > 0 ? list[list.length - 1]?.created_at : undefined;
        void markConversationRead(activeConvRef.current, latestAt);
      }
    };
    const handleBlur = () => {
      windowFocusedRef.current = false;
    };
    const handleVisibility = () => {
      const focused = !document.hidden && document.hasFocus();
      windowFocusedRef.current = focused;
      if (focused && activeTabRef.current === 'chat' && activeConvRef.current) {
        const list = messagesByConvRef.current[activeConvRef.current] ?? [];
        const latestAt = list.length > 0 ? list[list.length - 1]?.created_at : undefined;
        void markConversationRead(activeConvRef.current, latestAt);
      }
    };

    window.addEventListener('focus', handleFocusReturn);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibility);
    const unsubFocus = bridge.onWindowFocusChange?.((focused) => {
      windowFocusedRef.current = focused;
      if (focused && activeTabRef.current === 'chat' && activeConvRef.current) {
        const list = messagesByConvRef.current[activeConvRef.current] ?? [];
        const latestAt = list.length > 0 ? list[list.length - 1]?.created_at : undefined;
        void markConversationRead(activeConvRef.current, latestAt);
      }
    });

    return () => {
      window.removeEventListener('focus', handleFocusReturn);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibility);
      unsubFocus?.();
    };
  }, [bridge, markConversationRead]);

  // Clean up any pending in-app notification dismiss timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Reset ALL user-scoped chat state & offline retry queue on logout / user switch
  useEffect(() => {
    outboxRef.current = [];
    outboxOwnerRef.current = null;
    setOutbox([]);
    messagesByConvRef.current = {};
    setMessagesByConv({});
    setSelectedConversationId(null);
    setHasMoreByConv({});
    setTypingByConv({});
    setTransfers([]);
    setGroupAvatars({});
    setAvailability(NEVER_CONNECTED);
    uploadFilesRef.current.clear();
    uploadQueueRef.current = [];
    deliveredRef.current.clear();
    imageLinksRef.current.clear();
    avatarKeysRef.current.clear();
    setChatError('');
    if (!normalizedMe) {
      syncSeqRef.current += 1;
      setEmployees([]);
      setConversations([]);
      setTotalUnread(0);
      setOrgSettings(null);
      setMyPermissions(null);
      setActiveCallsByConv({});
      setIncomingCalls([]);
      setInAppNotifications([]);
      resetChatNotificationWatermark(watermarkRef.current);
      publishUnreadCount(0);
      return;
    }
    let current = true;
    void bridge.chatLoadOutbox().catch(() => []).then((saved) => {
      if (!current) return;
      // Anything written while the saved list was loading goes after it
      outboxRef.current = [...saved, ...outboxRef.current];
      outboxOwnerRef.current = normalizedMe;
      setOutbox(outboxRef.current);
      return syncBootstrap(false);
    });
    return () => { current = false; };
  }, [bridge, normalizedMe, syncBootstrap, publishUnreadCount]);

  useEffect(() => bridge.onChatTransferProgress(({ id, percent }) => {
    setTransfers((prev) => prev.map((t) => (t.id === id && t.status === 'uploading' ? { ...t, progress: percent } : t)));
  }), [bridge]);

  // Background polling for real-time updates using in-flight-guarded setTimeout & background backoff
  useEffect(() => {
    if (!normalizedMe) return;
    let alive = true;
    let timer: number | null = null;
    const schedule = () => {
      if (!alive) return;
      if (timer !== null) window.clearTimeout(timer);
      const visible = isWindowVisibleAndFocused();
      const delay = !visible ? 8000 : !chatEnabledRef.current ? 10000 : activeTab === 'chat' ? 3500 : 5000;
      timer = window.setTimeout(() => {
        void syncBootstrap(true).finally(schedule);
      }, delay);
    };
    const onVisChange = () => {
      if (isWindowVisibleAndFocused()) {
        if (timer !== null) window.clearTimeout(timer);
        void syncBootstrap(true).finally(schedule);
      }
    };
    schedule();
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('focus', onVisChange);
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('focus', onVisChange);
    };
  }, [normalizedMe, activeTab, syncBootstrap, isWindowVisibleAndFocused]);

  // Active conversation message polling — single source of truth, slows down when the window is not in use
  useEffect(() => {
    if (!normalizedMe || !selectedConversationId || activeTab !== 'chat') return;
    let alive = true;
    let timer: number | null = null;
    let inFlight = false;

    const runFetch = () => {
      if (!alive || inFlight) return;
      inFlight = true;
      void fetchMessages(selectedConversationId, {
        markRead: isActivelyViewingConversation(selectedConversationId),
      }).finally(() => {
        inFlight = false;
        if (!alive) return;
        if (timer !== null) window.clearTimeout(timer);
        // Beside another window it still updates: new messages arrive through the sync below, receipts here
        timer = window.setTimeout(runFetch, isWindowVisibleAndFocused() ? 2500 : 15000);
      });
    };

    const onReturn = () => {
      if (alive && isWindowVisibleAndFocused()) {
        if (timer !== null) window.clearTimeout(timer);
        runFetch();
      }
    };

    runFetch();
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [normalizedMe, selectedConversationId, activeTab, fetchMessages, isActivelyViewingConversation, isWindowVisibleAndFocused]);

  // The regular sync noticed a new message in the open conversation: load it now instead of at the next poll
  const selectedLatestId = conversations.find((c) => c.id === selectedConversationId)?.last_message_id ?? null;
  useEffect(() => {
    if (!selectedConversationId || !selectedLatestId || activeTabRef.current !== 'chat') return;
    const list = messagesByConvRef.current[selectedConversationId];
    if (!list || list.some((m) => m.id === selectedLatestId)) return;
    void fetchMessages(selectedConversationId, { markRead: isActivelyViewingConversation(selectedConversationId) });
  }, [selectedConversationId, selectedLatestId, fetchMessages, isActivelyViewingConversation]);

  useEffect(() => {
    if (activeTab === 'chat' && normalizedMe) void syncBootstrap(true);
  }, [activeTab, normalizedMe, syncBootstrap]);

  // Handle native desktop notification clicks & tray "Open Chat"
  useEffect(() => {
    if (!bridge.onOpenChatConversation) return;
    return bridge.onOpenChatConversation((convId) => {
      onNotificationOpenConversation(convId);
      if (convId && convId !== '__test__') {
        setSelectedConversationId(convId);
      }
    });
  }, [bridge, onNotificationOpenConversation]);

  const selectConversation = useCallback((conversationId: string | null) => {
    setSelectedConversationId(conversationId);
  }, []);

  const openFromInAppNotification = useCallback(
    (toast: InAppChatNotification) => {
      dismissInAppNotification(toast.id);
      onNotificationOpenConversation(toast.conversationId);
      setSelectedConversationId(toast.conversationId);
    },
    [dismissInAppNotification, onNotificationOpenConversation],
  );

  const startDirectMessage = useCallback(
    async (employeeEmail: string): Promise<string | null> => {
      setChatError('');
      try {
        const res = await bridge.chat<{ conversation: ChatConversation }>('create_direct_conversation', {
          targetEmail: employeeEmail,
        });
        const convId = res.conversation?.id ?? null;
        await syncBootstrap(true);
        if (convId) {
          setSelectedConversationId(convId);
        }
        return convId;
      } catch (err) {
        setChatError(errorText(err, 'Could not start conversation'));
        return null;
      }
    },
    [bridge, syncBootstrap],
  );

  const uploadGroupPicture = useCallback(async (conversationId: string, file: File) => {
    const check = validateChatAttachment({
      fileName: file.name, fileSize: file.size, mimeType: '',
      allowedExtensions: ['jpg', 'jpeg', 'png', 'webp'], maxFileSizeBytes: 5 * 1024 * 1024,
    });
    if (!check.valid) throw new Error(check.reason);
    const id = crypto.randomUUID();
    await bridge.chatUploadFile(id, {
      conversationId, clientMessageId: id, fileName: file.name, mimeType: chatMimeType(file.name, file.type), purpose: 'group_avatar',
    }, await file.arrayBuffer());
  }, [bridge]);

  const createGroup = useCallback(
    async ({ picture, ...payload }: { name: string; description: string; memberIds: string[]; picture?: File | null }) => {
      setChatError('');
      let conversationId: string;
      try {
        const res = await bridge.chat<{ conversation: ChatConversation }>('create_group_conversation', payload);
        conversationId = res.conversation.id;
      } catch (err) {
        throw new Error(errorText(err, 'Could not create group'));
      }
      // The group exists from here on, so a rejected picture must not look like a failed group
      if (picture) await uploadGroupPicture(conversationId, picture).catch((err) => setChatError(errorText(err, 'Could not save the group picture')));
      await syncBootstrap(true);
      setSelectedConversationId(conversationId);
    },
    [bridge, syncBootstrap, uploadGroupPicture],
  );

  const sendMessage = useCallback(
    (conversationId: string, rawContent: string, opts?: SendMessageOptions) => {
      const content = sanitizeChatText(rawContent);
      if (!content || !normalizedMe) return;
      setChatError('');
      updateOutbox((items) => [...items, {
        conversationId,
        clientMessageId: crypto.randomUUID(),
        content,
        createdAt: new Date().toISOString(),
        replyTo: opts?.replyTo ?? null,
        mentions: opts?.mentions ?? [],
        isAnnouncement: Boolean(opts?.isAnnouncement),
      }]);
      void flushOutbox().then(() => syncBootstrap(true));
    },
    [normalizedMe, updateOutbox, flushOutbox, syncBootstrap],
  );

  const retryMessage = useCallback((clientMessageId: string) => {
    updateOutbox((items) => items.map(({ error: _error, ...item }) =>
      item.clientMessageId === clientMessageId || !_error ? item : { ...item, error: _error }));
    void flushOutbox();
  }, [updateOutbox, flushOutbox]);

  const discardMessage = useCallback((clientMessageId: string) => {
    updateOutbox((items) => items.filter((i) => i.clientMessageId !== clientMessageId));
  }, [updateOutbox]);

  const forwardMessage = useCallback(async (messageId: string, conversationId: string): Promise<boolean> => {
    setChatError('');
    try {
      const res = await bridge.chat<{ message: ChatMessage }>('forward_message', {
        messageId, conversationId, clientMessageId: crypto.randomUUID(),
      });
      if (res.message && messagesByConvRef.current[conversationId]) mergeMessages(conversationId, [res.message], 'add');
      void syncBootstrap(true);
      return true;
    } catch (err) {
      setChatError(errorText(err, 'Could not forward message'));
      return false;
    }
  }, [bridge, mergeMessages, syncBootstrap]);

  const editMessage = useCallback(
    async (conversationId: string, messageId: string, content: string) => {
      setChatError('');
      try {
        await bridge.chat('edit_message', { messageId, content: sanitizeChatText(content) });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(errorText(err, 'Could not edit message'));
      }
    },
    [bridge, fetchMessages],
  );

  const deleteMessage = useCallback(
    async (conversationId: string, messageId: string) => {
      setChatError('');
      try {
        await bridge.chat('delete_message', { messageId });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(errorText(err, 'Could not delete message'));
      }
    },
    [bridge, fetchMessages],
  );

  const toggleReaction = useCallback(
    async (conversationId: string, messageId: string, emoji: string) => {
      try {
        await bridge.chat('toggle_reaction', { messageId, emoji });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(errorText(err, 'Could not update reaction'));
      }
    },
    [bridge, fetchMessages],
  );

  const togglePinMessage = useCallback(
    async (conversationId: string, messageId: string, pinned: boolean) => {
      try {
        await bridge.chat('toggle_pin_message', { messageId, pinned });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(errorText(err, 'Could not pin message'));
      }
    },
    [bridge, fetchMessages],
  );

  const updateConversationPrefs = useCallback(
    async (
      conversationId: string,
      patch: { muted?: boolean; pinned?: boolean; markUnread?: boolean; notificationPref?: string },
    ) => {
      try {
        await bridge.chat('update_conversation_prefs', { conversationId, ...patch });
        // Leaving it open would mark it read again straight away
        if (patch.markUnread) setSelectedConversationId((prev) => (prev === conversationId ? null : prev));
        await syncBootstrap(true);
      } catch (err) {
        setChatError(errorText(err, 'Could not update conversation settings'));
      }
    },
    [bridge, syncBootstrap],
  );

  const notifyTyping = useCallback(
    (conversationId: string) => {
      const now = Date.now();
      if (now - typingTimerRef.current < 2500) return;
      typingTimerRef.current = now;
      void bridge
        .chat('update_presence', { status: 'online', typingConversationId: conversationId })
        .catch(() => undefined);
    },
    [bridge],
  );

  const patchTransfer = useCallback((id: string, patch: Partial<ChatUploadProgressItem>) => {
    setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const dismissTransfer = useCallback((id: string) => {
    uploadFilesRef.current.delete(id);
    uploadQueueRef.current = uploadQueueRef.current.filter((queued) => queued !== id);
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pumpUploads = useCallback(() => {
    while (runningUploadsRef.current < MAX_PARALLEL_UPLOADS && uploadQueueRef.current.length > 0) {
      const id = uploadQueueRef.current.shift()!;
      const entry = uploadFilesRef.current.get(id);
      if (!entry) continue;
      runningUploadsRef.current += 1;
      void (async () => {
        try {
          const data = await entry.file.arrayBuffer().catch(() => {
            throw new Error(`Could not read "${entry.file.name}".`);
          });
          if (!uploadFilesRef.current.has(id)) return;
          const res = await bridge.chatUploadFile(id, entry.request, data);
          if (!uploadFilesRef.current.has(id)) return;
          if (res.cancelled) return dismissTransfer(id);
          if (res.message) mergeMessages(entry.request.conversationId, [res.message], 'add');
          uploadFilesRef.current.delete(id);
          patchTransfer(id, { status: 'completed', progress: 100 });
          window.setTimeout(() => dismissTransfer(id), 1800);
          void syncBootstrap(true);
        } catch (err) {
          const { status, message } = parseChatError(err, 'Upload failed');
          patchTransfer(id, { status: 'failed', error: message, canRetry: isRetryableChatStatus(status) || status === 403 });
        } finally {
          runningUploadsRef.current -= 1;
          pumpUploads();
        }
      })();
    }
  }, [bridge, dismissTransfer, mergeMessages, patchTransfer, syncBootstrap]);

  const uploadFiles = useCallback(
    (conversationId: string, files: FileList | File[]) => {
      setChatError('');
      const rejected: string[] = [];
      const accepted: ChatUploadProgressItem[] = [];
      for (const file of Array.from(files)) {
        const check = validateChatAttachment({
          fileName: file.name,
          fileSize: file.size,
          mimeType: '',
          allowedExtensions: orgSettings?.allowed_file_types,
          maxFileSizeBytes: orgSettings?.max_file_size_bytes,
        });
        if (!check.valid) {
          rejected.push(`${file.name}: ${check.reason}`);
          continue;
        }
        const id = crypto.randomUUID();
        uploadFilesRef.current.set(id, {
          file,
          request: { conversationId, clientMessageId: id, fileName: file.name, mimeType: chatMimeType(file.name, file.type) },
        });
        uploadQueueRef.current.push(id);
        accepted.push({ id, conversationId, kind: 'upload', fileName: file.name, fileSize: file.size, progress: 0, status: 'uploading' });
      }
      if (rejected.length) setChatError(rejected.join(' '));
      if (accepted.length) setTransfers((prev) => [...prev, ...accepted]);
      pumpUploads();
    },
    [orgSettings, pumpUploads],
  );

  const retryUpload = useCallback((id: string) => {
    if (!uploadFilesRef.current.has(id)) return;
    patchTransfer(id, { status: 'uploading', progress: 0, error: undefined });
    uploadQueueRef.current.push(id);
    pumpUploads();
  }, [patchTransfer, pumpUploads]);

  const cancelTransfer = useCallback((id: string) => {
    void bridge.chatCancelTransfer(id).catch(() => undefined);
    dismissTransfer(id);
  }, [bridge, dismissTransfer]);

  const downloadAttachment = useCallback(
    async (att: ChatAttachment) => {
      setChatError('');
      const id = crypto.randomUUID();
      const base = { id, conversationId: att.conversation_id, kind: 'download' as const, fileName: att.file_name, fileSize: att.file_size };
      // Shown once bytes arrive, so nothing appears while the save dialog is open
      const stop = bridge.onChatTransferProgress((progress) => {
        if (progress.id !== id) return;
        stop();
        setTransfers((prev) => [...prev, { ...base, progress: progress.percent, status: 'uploading' }]);
      });
      try {
        await bridge.chatDownloadAttachment(id, att.id, att.file_name);
      } catch (err) {
        setChatError(errorText(err, 'Download failed'));
      } finally {
        stop();
        dismissTransfer(id);
      }
    },
    [bridge, dismissTransfer],
  );

  const updateGroup = useCallback(async (
    conversationId: string,
    { picture, ...patch }: { name?: string; description?: string; archived?: boolean; removeAvatar?: boolean; deleteGroup?: boolean; picture?: File | null },
  ) => {
    try {
      if (Object.keys(patch).length) await bridge.chat('update_group', { conversationId, ...patch });
      if (picture) await uploadGroupPicture(conversationId, picture);
    } catch (err) {
      throw new Error(errorText(err, 'Could not update the group'));
    }
    if (patch.deleteGroup) setSelectedConversationId((prev) => (prev === conversationId ? null : prev));
    await syncBootstrap(true);
  }, [bridge, syncBootstrap, uploadGroupPicture]);

  const reportMessage = useCallback(async (messageId: string, reason: string) => {
    try {
      await bridge.chat('report_message', { messageId, reason });
    } catch (err) {
      throw new Error(errorText(err, 'Could not send the report'));
    }
  }, [bridge]);

  const listPinnedMessages = useCallback(async (conversationId: string) =>
    (await bridge.chat<{ messages: ChatMessage[] }>('list_pinned_messages', { conversationId })).messages, [bridge]);

  const searchMessages = useCallback((query: string, conversationId?: string, before?: string) =>
    bridge.chat<{ results: ChatSearchResult[]; hasMore: boolean }>('search_messages', { query, conversationId, before, limit: 30 }), [bridge]);

  const listSharedFiles = useCallback((conversationId: string, query: string, before?: string) =>
    bridge.chat<{ results: ChatSharedFile[]; hasMore: boolean }>('list_shared_files', { conversationId, query, before, limit: 30 }), [bridge]);

  /** Loads older pages until the message is on screen. Returns false when it is no longer available. */
  const revealMessage = useCallback(async (conversationId: string, messageId: string, createdAt: string): Promise<boolean> => {
    const loaded = () => messagesByConvRef.current[conversationId] ?? [];
    if (!loaded().length) await fetchMessages(conversationId);
    for (let page = 0; page < 100; page++) {
      const list = loaded();
      if (list.some((m) => m.id === messageId)) return true;
      const oldest = list[0]?.created_at;
      if (!oldest || compareIsoTimestamps(oldest, createdAt) < 0) return false;
      await fetchMessages(conversationId, { before: oldest });
      if (loaded()[0]?.created_at === oldest) return false;
    }
    return false;
  }, [fetchMessages]);

  const manageGroupMember = useCallback(
    async (
      conversationId: string,
      memberAction: 'add' | 'remove' | 'set_role' | 'transfer_owner' | 'leave',
      targetEmail?: string,
      role?: 'admin' | 'member',
    ) => {
      setChatError('');
      try {
        await bridge.chat('manage_group_member', {
          conversationId,
          memberAction,
          targetEmail,
          role,
        });
        if (memberAction === 'leave') {
          setSelectedConversationId(null);
        }
        await syncBootstrap(true);
      } catch (err) {
        setChatError(errorText(err, 'Could not update group membership'));
      }
    },
    [bridge, syncBootstrap],
  );

  const updateNotificationPrefs = useCallback(
    async (next: ChatNotificationPreferences) => {
      const previous = myPermissions;
      setMyPermissions((prev) =>
        prev
          ? { ...prev, ...next }
          : {
              chat_enabled: true,
              can_create_groups: true,
              can_share_files: true,
              ...next,
            },
      );
      try {
        const res = await bridge.chat<{ permissions: BootstrapResponse['myPermissions'] }>(
          'update_notification_prefs',
          { ...next },
        );
        if (res.permissions) setMyPermissions(res.permissions);
      } catch (err) {
        setMyPermissions(previous);
        setChatError(errorText(err, 'Could not save notification preferences'));
      }
    },
    [bridge, myPermissions],
  );

  const sendTestNotification = useCallback(async (): Promise<boolean> => {
    const soundEnabled = myPermissions?.sound_enabled !== false;
    const showPreviews = myPermissions?.show_previews !== false;
    if (soundEnabled) {
      playNotificationChime();
    }
    try {
      return await bridge.chatNotify({
        title: 'Sky Track Chat',
        body: 'Desktop chat notifications are working.',
        conversationId: activeConvRef.current || '__test__',
        silent: true,
        showPreviews,
        flashTaskbar: false,
      });
    } catch {
      return false;
    }
  }, [bridge, myPermissions]);

  const loadOlderMessages = useCallback(
    async (conversationId: string) => {
      const list = messagesByConvRef.current[conversationId] ?? [];
      const oldest = list[0]?.created_at;
      if (!oldest) return;
      await fetchMessages(conversationId, { before: oldest });
    },
    [fetchMessages],
  );

  // What the user sees: confirmed messages followed by the ones still waiting on this computer
  const visibleMessagesByConv = useMemo(() => {
    if (!outbox.length || !normalizedMe) return messagesByConv;
    const next = { ...messagesByConv };
    for (const item of outbox) {
      const list = next[item.conversationId] ?? [];
      if (list.some((m) => m.client_message_id === item.clientMessageId && m.sender_id === normalizedMe)) continue;
      next[item.conversationId] = [...list, {
        id: `local-${item.clientMessageId}`,
        conversation_id: item.conversationId,
        organization_id: '',
        sender_id: normalizedMe,
        client_message_id: item.clientMessageId,
        content: item.content,
        message_type: item.isAnnouncement ? 'announcement' : 'text',
        reply_to_id: item.replyTo?.id ?? null,
        reply_to: item.replyTo,
        forwarded_from_id: null,
        mentions: item.mentions,
        is_pinned: false,
        is_announcement: item.isAnnouncement,
        edited_at: null,
        deleted_at: null,
        created_at: item.createdAt,
        local_status: item.error ? 'failed' : sendingIds.has(item.clientMessageId) ? 'sending' : 'waiting',
        local_error: item.error,
      }];
    }
    return next;
  }, [messagesByConv, normalizedMe, outbox, sendingIds]);

  const refresh = useCallback(() => {
    return syncBootstrap(false);
  }, [syncBootstrap]);

  const refreshConversationMessages = useCallback(
    (conversationId: string) => {
      void syncBootstrap(true);
      void fetchMessages(conversationId, { markRead: isActivelyViewingConversation(conversationId) });
    },
    [fetchMessages, isActivelyViewingConversation, syncBootstrap],
  );

  return {
    chatEnabled,
    employees,
    conversations,
    messagesByConv: visibleMessagesByConv,
    hasMoreByConv,
    typingByConv,
    activeCallsByConv,
    incomingCalls,
    orgSettings,
    myPermissions,
    selectedConversationId,
    totalUnread,
    loading,
    connected,
    chatError,
    transfers,
    availability,
    groupAvatars,
    inAppNotifications,
    setChatError,
    dismissTransfer,
    retryUpload,
    cancelTransfer,
    dismissInAppNotification,
    openFromInAppNotification,
    refresh,
    refreshConversationMessages,
    selectConversation,
    startDirectMessage,
    createGroup,
    sendMessage,
    retryMessage,
    discardMessage,
    forwardMessage,
    updateGroup,
    reportMessage,
    listPinnedMessages,
    searchMessages,
    listSharedFiles,
    revealMessage,
    editMessage,
    deleteMessage,
    toggleReaction,
    togglePinMessage,
    updateConversationPrefs,
    notifyTyping,
    uploadFiles,
    downloadAttachment,
    manageGroupMember,
    updateNotificationPrefs,
    sendTestNotification,
    loadOlderMessages,
  };
}
