import { BellOff, Pin, Users } from 'lucide-react';
import type { ChatConversation } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';
import { UnreadBadge } from './UnreadBadge';

export function ConversationItem({
  conversation,
  currentUserId,
  selected,
  onSelect,
}: {
  conversation: ChatConversation;
  currentUserId: string;
  selected: boolean;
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
      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
        selected ? 'bg-zinc-800/90 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'
      }`}
    >
      {conversation.type === 'group' ? (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-sky-400 ring-1 ring-zinc-700">
          <Users className="h-4 w-4" />
        </div>
      ) : (
        <EmployeeAvatar name={title} status={otherMember?.presence ?? 'offline'} />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1">
          <span className="truncate text-xs font-semibold text-zinc-100">{title}</span>
          <span className="shrink-0 text-[10px] text-zinc-500">{timeLabel}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-1">
          <span className="truncate text-[11px] text-zinc-400">
            {conversation.last_message_preview || 'No messages yet'}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {conversation.is_pinned && <Pin className="h-3 w-3 text-zinc-500" />}
            {conversation.is_muted && <BellOff className="h-3 w-3 text-zinc-500" />}
            <UnreadBadge count={conversation.unread_count ?? 0} />
          </div>
        </div>
      </div>
    </button>
  );
}
