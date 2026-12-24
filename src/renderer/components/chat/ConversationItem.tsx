import { Archive, AtSign, BellOff, Phone, Pin } from 'lucide-react';
import { decodeChatText, type ChatConversation } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';
import { GroupAvatar } from './GroupAvatar';
import { conversationTitle, otherMember, shortTimestamp } from './chatFormat';
import { UnreadBadge } from './UnreadBadge';

export function ConversationItem({
  conversation,
  currentUserId,
  selected,
  hasActiveCall = false,
  avatarUrl,
  typingUsers = [],
  onSelect,
}: {
  conversation: ChatConversation;
  currentUserId: string;
  selected: boolean;
  hasActiveCall?: boolean;
  avatarUrl?: string;
  typingUsers?: string[];
  onSelect: () => void;
}) {
  const title = conversationTitle(conversation, currentUserId);
  const timeLabel = conversation.last_message_at ? shortTimestamp(conversation.last_message_at) : '';

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors"
      style={
        selected
          ? { background: 'var(--dt-accent-soft)', color: 'var(--dt-text)' }
          : { color: 'var(--dt-text-secondary)' }
      }
    >
      {conversation.type === 'group' ? (
        <GroupAvatar url={avatarUrl} />
      ) : (
        <EmployeeAvatar name={title} status={otherMember(conversation, currentUserId)?.presence ?? 'offline'} />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="truncate text-xs font-semibold text-[var(--dt-text)]">{title}</span>
          <span className="shrink-0 text-[10px] text-[var(--dt-text-muted)]">{timeLabel}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-1.5">
          <span className="truncate text-[11px] text-[var(--dt-text-secondary)]">
            {typingUsers.length > 0
              ? <em className="text-[var(--dt-accent-text)]">{typingUsers.join(', ')} typing…</em>
              : decodeChatText(conversation.last_message_preview || 'No messages yet')}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {hasActiveCall && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-500"
                title="Active call in progress"
              >
                <Phone className="h-2.5 w-2.5 animate-pulse" aria-hidden="true" />
                Live
              </span>
            )}
            {conversation.is_pinned && <Pin className="h-3 w-3 text-[var(--dt-text-muted)]" aria-hidden="true" />}
            {conversation.is_muted && <BellOff className="h-3 w-3 text-[var(--dt-text-muted)]" aria-hidden="true" />}
            {conversation.archived_at && <Archive className="h-3 w-3 text-[var(--dt-text-muted)]" aria-label="Archived" />}
            {conversation.latest_mention_message_id && (conversation.unread_count ?? 0) > 0 && (
              <AtSign className="h-3 w-3 text-[var(--dt-accent-text)]" aria-label="You were mentioned" />
            )}
            <UnreadBadge count={conversation.unread_count ?? 0} />
          </div>
        </div>
      </div>
    </button>
  );
}
