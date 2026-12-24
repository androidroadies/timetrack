import { BellOff, Phone, Pin, Users } from 'lucide-react';
import type { ChatConversation } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';
import { UnreadBadge } from './UnreadBadge';

export function ConversationItem({
  conversation,
  currentUserId,
  selected,
  hasActiveCall = false,
  onSelect,
}: {
  conversation: ChatConversation;
  currentUserId: string;
  selected: boolean;
  hasActiveCall?: boolean;
  onSelect: () => void;
}) {
  const otherMember =
    conversation.type === 'direct'
      ? conversation.members?.find((m) => m.employee_id !== currentUserId)?.employee
      : undefined;

  const title =
    conversation.type === 'group'
      ? conversation.name || 'Unnamed Group'
      : otherMember?.name || otherMember?.email || 'Direct Message';

  const timeLabel = conversation.last_message_at
    ? new Date(conversation.last_message_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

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
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border"
          style={{
            background: 'var(--dt-accent-soft)',
            borderColor: 'var(--dt-border)',
            color: 'var(--dt-accent-text)',
          }}
        >
          <Users className="h-4 w-4" aria-hidden="true" />
        </div>
      ) : (
        <EmployeeAvatar name={title} status={otherMember?.presence ?? 'offline'} />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="truncate text-xs font-semibold text-[var(--dt-text)]">{title}</span>
          <span className="shrink-0 text-[10px] text-[var(--dt-text-muted)]">{timeLabel}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-1.5">
          <span className="truncate text-[11px] text-[var(--dt-text-secondary)]">
            {conversation.last_message_preview || 'No messages yet'}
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
            <UnreadBadge count={conversation.unread_count ?? 0} />
          </div>
        </div>
      </div>
    </button>
  );
}
