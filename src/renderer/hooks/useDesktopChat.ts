import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isDesktopChatEnabled,
  sanitizeChatText,
  validateChatAttachment,
  type ChatAttachment,
  type ChatConversation,
  type ChatEmployee,
  type ChatMessage,
  type ChatNotificationPreferences,
  type ChatOrgSettings,
  type ChatUploadProgressItem,
} from '@shared/chat';
import {
  createChatNotificationWatermark,
  evaluateChatNotifications,
  resetChatNotificationWatermark,
} from '@shared/chatNotifications';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';
import type { ChatCall } from '@shared/chatCalls';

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
};

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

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
  const [uploads, setUploads] = useState<ChatUploadProgressItem[]>([]);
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
  const pendingRetryRef = useRef<
    Array<{ conversationId: string; clientMessageId: string; content: string; replyToId?: string | null }>
  >([]);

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
        setChatError('');
        setEmployees(res.employees ?? []);
        setConversations(res.conversations ?? []);
        setOrgSettings(res.orgSettings ?? null);
        setMyPermissions(res.myPermissions ?? null);
        const enabled = isDesktopChatEnabled(res.orgSettings, res.myPermissions);
        if (!enabled) {
          setSelectedConversationId(null);
          for (const timer of toastTimersRef.current.values()) {
            window.clearTimeout(timer);
          }
          toastTimersRef.current.clear();
          setInAppNotifications([]);
          pendingRetryRef.current = [];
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

        // Flush any queued offline messages upon reconnection
        if (pendingRetryRef.current.length > 0) {
          const toRetry = [...pendingRetryRef.current];
          pendingRetryRef.current = [];
          for (const item of toRetry) {
            try {
              await bridge.chat('send_message', item);
            } catch {
              pendingRetryRef.current.push(item);
            }
          }
        }
      } catch (err) {
        if (reqSeq < syncSeqRef.current) return;
        setConnected(false);
        if (!silent) {
          setChatError(err instanceof Error ? err.message : 'Unable to connect to chat');
        }
      } finally {
        if (!silent && reqSeq === syncSeqRef.current) setLoading(false);
      }
    },
    [bridge, normalizedMe, isActivelyViewingConversation, isWindowVisibleAndFocused, pushInAppNotification, publishUnreadCount],
  );

  const fetchMessages = useCallback(
    async (conversationId: string, opts?: { before?: string; markRead?: boolean }) => {
      if (!normalizedMe) return;
      try {
        const res = await bridge.chat<{ messages: ChatMessage[] }>('list_messages', {
          conversationId,
          limit: 50,
          before: opts?.before,
        });
        const incoming = res.messages ?? [];
        setMessagesByConv((prev) => {
          const existing = prev[conversationId] ?? [];
          if (opts?.before) {
            const seen = new Set(existing.map((m) => m.id));
            const prepended = incoming.filter((m) => !seen.has(m.id));
            return { ...prev, [conversationId]: [...prepended, ...existing] };
          }
          // Merge incoming latest window while preserving any older paginated history loaded before it
          const byId = new Map<string, ChatMessage>();
          const oldestIncomingMs =
            incoming.length > 0
              ? Math.min(...incoming.map((m) => Date.parse(m.created_at)))
              : Number.POSITIVE_INFINITY;
          for (const m of existing) {
            if (Date.parse(m.created_at) < oldestIncomingMs) {
              byId.set(m.id, m);
            }
          }
          for (const m of incoming) byId.set(m.id, m);
          return {
            ...prev,
            [conversationId]: [...byId.values()].sort(
              (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
            ),
          };
        });
        if (opts?.before || (messagesByConvRef.current[conversationId]?.length ?? 0) === 0) {
          setHasMoreByConv((prev) => ({ ...prev, [conversationId]: incoming.length >= 50 }));
        }

        if (opts?.markRead) {
          const latestCreatedAt = incoming.length > 0 ? incoming[incoming.length - 1]?.created_at : undefined;
          await markConversationRead(conversationId, latestCreatedAt);
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Failed to load messages');
      }
    },
    [bridge, normalizedMe, markConversationRead],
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
    pendingRetryRef.current = [];
    setHasMoreByConv({});
    setTypingByConv({});
    setUploads([]);
    setChatError('');
    if (!normalizedMe) {
      syncSeqRef.current += 1;
      setEmployees([]);
      setConversations([]);
      setMessagesByConv({});
      setSelectedConversationId(null);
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
    void syncBootstrap(false);
  }, [normalizedMe, syncBootstrap, publishUnreadCount]);

  // Background polling for real-time updates using in-flight-guarded setTimeout & background backoff
  useEffect(() => {
    if (!normalizedMe) return;
    let alive = true;
    let timer: number | null = null;
    const schedule = () => {
      if (!alive) return;
      if (timer !== null) window.clearTimeout(timer);
      const visible = isWindowVisibleAndFocused();
      const delay = !visible ? 15000 : !chatEnabledRef.current ? 10000 : activeTab === 'chat' ? 3500 : 5000;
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

  // Active conversation message polling — single source of truth, pauses when window hidden/blurred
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
        if (isWindowVisibleAndFocused()) {
          timer = window.setTimeout(runFetch, 2500);
        }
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
        setChatError(err instanceof Error ? err.message : 'Could not start conversation');
        return null;
      }
    },
    [bridge, syncBootstrap],
  );

  const createGroup = useCallback(
    async (payload: { name: string; description: string; memberIds: string[] }) => {
      setChatError('');
      try {
        const res = await bridge.chat<{ conversation: ChatConversation }>('create_group_conversation', payload);
        await syncBootstrap(true);
        if (res.conversation?.id) {
          setSelectedConversationId(res.conversation.id);
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Could not create group');
        throw err;
      }
    },
    [bridge, syncBootstrap],
  );

  const sendMessage = useCallback(
    async (
      conversationId: string,
      rawContent: string,
      opts?: { replyToId?: string | null; forwardedFromId?: string | null; isAnnouncement?: boolean },
    ) => {
      const content = sanitizeChatText(rawContent);
      if (!content || !normalizedMe) return;
      const clientMessageId = crypto.randomUUID();
      setChatError('');
      try {
        const res = await bridge.chat<{ message: ChatMessage }>('send_message', {
          conversationId,
          content,
          clientMessageId,
          replyToId: opts?.replyToId ?? null,
          forwardedFromId: opts?.forwardedFromId ?? null,
          messageType: opts?.isAnnouncement ? 'announcement' : 'text',
        });
        if (res.message) {
          setMessagesByConv((prev) => {
            const list = prev[conversationId] ?? [];
            if (list.some((m) => m.id === res.message.id)) return prev;
            return { ...prev, [conversationId]: [...list, res.message] };
          });
        }
        void syncBootstrap(true);
      } catch (err) {
        // Queue for automatic offline recovery
        pendingRetryRef.current.push({
          conversationId,
          clientMessageId,
          content,
          replyToId: opts?.replyToId ?? null,
        });
        setChatError(err instanceof Error ? `${err.message} (will retry automatically)` : 'Failed to send message');
      }
    },
    [bridge, normalizedMe, syncBootstrap],
  );

  const editMessage = useCallback(
    async (conversationId: string, messageId: string, content: string) => {
      setChatError('');
      try {
        await bridge.chat('edit_message', { messageId, content });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Could not edit message');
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
        setChatError(err instanceof Error ? err.message : 'Could not delete message');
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
        setChatError(err instanceof Error ? err.message : 'Could not update reaction');
      }
    },
    [bridge, fetchMessages],
  );

  const togglePinMessage = useCallback(
    async (conversationId: string, messageId: string) => {
      try {
        await bridge.chat('toggle_pin_message', { messageId });
        await fetchMessages(conversationId);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Could not pin message');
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
        await syncBootstrap(true);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Could not update conversation settings');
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

  const uploadFiles = useCallback(
    async (conversationId: string, files: FileList | File[]) => {
      setChatError('');
      for (const file of Array.from(files)) {
        const uploadId = crypto.randomUUID();
        let magicBytes: Uint8Array | undefined;
        let buffer: ArrayBuffer;
        try {
          buffer = await file.arrayBuffer();
          magicBytes = new Uint8Array(buffer.slice(0, 8));
        } catch {
          setChatError(`Could not read file "${file.name}".`);
          continue;
        }

        const check = validateChatAttachment({
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type,
          allowedExtensions: orgSettings?.allowed_file_types,
          maxFileSizeBytes: orgSettings?.max_file_size_bytes,
          magicBytes,
        });

        if (!check.valid) {
          setChatError(check.reason);
          continue;
        }

        setUploads((prev) => [
          ...prev,
          { id: uploadId, fileName: file.name, fileSize: file.size, progress: 25, status: 'uploading' },
        ]);

        try {
          const base64 = arrayBufferToBase64(buffer);
          setUploads((prev) => prev.map((u) => (u.id === uploadId ? { ...u, progress: 65 } : u)));
          const res = await bridge.chat<{ message: ChatMessage }>('upload_attachment', {
            conversationId,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            fileBase64: base64,
            clientMessageId: crypto.randomUUID(),
          });
          setUploads((prev) =>
            prev.map((u) => (u.id === uploadId ? { ...u, progress: 100, status: 'completed' } : u)),
          );
          if (res.message) {
            setMessagesByConv((prev) => {
              const list = prev[conversationId] ?? [];
              return { ...prev, [conversationId]: [...list, res.message] };
            });
          }
          void syncBootstrap(true);
          window.setTimeout(() => {
            setUploads((prev) => prev.filter((u) => u.id !== uploadId));
          }, 1800);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setUploads((prev) =>
            prev.map((u) => (u.id === uploadId ? { ...u, status: 'failed', error: msg } : u)),
          );
          setChatError(msg);
        }
      }
    },
    [bridge, orgSettings, syncBootstrap],
  );

  const downloadAttachment = useCallback(
    async (att: ChatAttachment) => {
      setChatError('');
      try {
        await bridge.chatDownloadAttachment(att.id, att.file_name);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Download failed');
      }
    },
    [bridge],
  );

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
        setChatError(err instanceof Error ? err.message : 'Could not update group membership');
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
        setChatError(err instanceof Error ? err.message : 'Could not save notification preferences');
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
      const list = messagesByConv[conversationId] ?? [];
      const oldest = list[0]?.created_at;
      if (!oldest) return;
      await fetchMessages(conversationId, { before: oldest });
    },
    [messagesByConv, fetchMessages],
  );

  const dismissUpload = useCallback((id: string) => {
    setUploads((prev) => prev.filter((u) => u.id !== id));
  }, []);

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
    messagesByConv,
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
    uploads,
    inAppNotifications,
    setChatError,
    dismissUpload,
    dismissInAppNotification,
    openFromInAppNotification,
    refresh,
    refreshConversationMessages,
    selectConversation,
    startDirectMessage,
    createGroup,
    sendMessage,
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
