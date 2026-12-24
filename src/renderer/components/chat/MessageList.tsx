import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import type { ChatConversation, ChatMessage } from '@shared/chat';
import { compareIsoTimestamps } from '@shared/chatNotifications';
import { ChatEmptyState } from './ChatEmptyState';
import { MessageBubble, type MessageActions } from './MessageBubble';
import { dayLabel } from './chatFormat';

/** Scrolling history. Follows new messages only while the reader is at the bottom, and keeps the place when older ones load. */
export function MessageList({
  conversation,
  messages,
  currentUserId,
  hasMore,
  loaded,
  highlightId,
  readOnly,
  actions,
  onLoadOlder,
}: {
  conversation: ChatConversation;
  messages: ChatMessage[];
  currentUserId: string;
  hasMore: boolean;
  /** False until the first page has arrived. */
  loaded: boolean;
  highlightId: string | null;
  readOnly: boolean;
  actions: MessageActions;
  onLoadOlder: () => Promise<void> | void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const anchorRef = useRef<{ firstId: string; height: number; top: number } | null>(null);
  const loadingRef = useRef(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [showJump, setShowJump] = useState(false);

  const last = messages[messages.length - 1];
  const firstId = messages[0]?.id ?? null;

  function toBottom() {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = anchorRef.current;
    if (el && anchor && anchor.firstId !== firstId) {
      el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
      anchorRef.current = null;
    }
  }, [firstId]);

  const lastId = last?.id ?? null;
  const lastIsMine = last?.sender_id === currentUserId;
  useLayoutEffect(() => {
    if (atBottomRef.current || lastIsMine) {
      atBottomRef.current = true;
      toBottom();
    } else if (lastId) setShowJump(true);
  }, [lastId, lastIsMine]);

  // Pictures change the height after they load
  useEffect(() => {
    const observer = new ResizeObserver(() => { if (atBottomRef.current) toBottom(); });
    if (contentRef.current) observer.observe(contentRef.current);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!highlightId) return;
    atBottomRef.current = false;
    document.getElementById(`chat-message-${highlightId}`)?.scrollIntoView({ block: 'center' });
  }, [highlightId]);

  async function loadOlder() {
    const el = scrollRef.current;
    if (!el || !firstId || loadingRef.current) return;
    loadingRef.current = true;
    setLoadingOlder(true);
    anchorRef.current = { firstId, height: el.scrollHeight, top: el.scrollTop };
    try {
      await onLoadOlder();
    } finally {
      loadingRef.current = false;
      setLoadingOlder(false);
    }
  }

  const others = useMemo(
    () => (conversation.members ?? []).filter((m) => m.employee_id !== currentUserId),
    [conversation.members, currentUserId],
  );

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          if (atBottomRef.current && showJump) setShowJump(false);
          if (el.scrollTop < 80 && hasMore) void loadOlder();
        }}
        className="h-full overflow-y-auto p-3 pt-5 focus:outline-none"
      >
        <div ref={contentRef} className="space-y-3">
          {hasMore && (
            <div className="flex justify-center">
              <button type="button" disabled={loadingOlder} onClick={() => void loadOlder()} className="dt-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-medium">
                {loadingOlder && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />} Load older messages
              </button>
            </div>
          )}
          {messages.length === 0 && (loaded
            ? <ChatEmptyState title="No messages yet" subtitle="Say hello to start the conversation." />
            : <p className="py-10 text-center text-xs text-[var(--dt-text-muted)]">Loading messages…</p>)}
          {messages.map((m, i) => {
            const label = dayLabel(m.created_at);
            const previous = messages[i - 1];
            return (
              <Fragment key={m.sender_id === currentUserId ? m.client_message_id || m.id : m.id}>
                {(!previous || dayLabel(previous.created_at) !== label) && (
                  <p className="py-1 text-center text-[10px] font-semibold text-[var(--dt-text-muted)]">{label}</p>
                )}
                <MessageBubble
                  message={m}
                  currentUserId={currentUserId}
                  recipientCount={conversation.type === 'direct' ? 1 : others.filter((o) => compareIsoTimestamps(o.joined_at, m.created_at) <= 0).length}
                  highlighted={m.id === highlightId}
                  canDeleteOthers={conversation.type === 'group' && (conversation.my_role === 'owner' || conversation.my_role === 'admin')}
                  readOnly={readOnly}
                  actions={actions}
                />
              </Fragment>
            );
          })}
        </div>
      </div>
      {showJump && (
        <button
          type="button"
          onClick={() => { atBottomRef.current = true; setShowJump(false); toBottom(); }}
          className="dt-btn-primary absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold shadow-lg"
        >
          <ArrowDown className="h-3 w-3" aria-hidden="true" /> New messages
        </button>
      )}
    </div>
  );
}
