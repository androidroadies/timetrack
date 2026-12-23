import { ArrowLeft, Bell, BellOff, FolderOpen, Maximize2, Minimize2, Search, Users } from 'lucide-react';
import type { ChatConversation } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';

export function ChatHeader({
  conversation,
  currentUserId,
  typingUsers,
  expanded,
  onToggleExpand,
  onBack,
  onToggleMute,
  onToggleSearch,
  onOpenSharedFiles,
  onOpenMembers,
}: {
  conversation: ChatConversation;
  currentUserId: string;
  typingUsers: string[];
  expanded: boolean;
  onToggleExpand: () => void;
  onBack?: () => void;
  onToggleMute: () => void;
  onToggleSearch: () => void;
  onOpenSharedFiles: () => void;
  onOpenMembers: () => void;
}) {
  const other =
    conversation.type === 'direct'
      ? conversation.members?.find((m) => m.employee_id !== currentUserId)?.employee
      : undefined;

  const title =
    conversation.type === 'group'
      ? conversation.name || 'Group Chat'
      : other?.name || other?.email || 'Direct Message';

  const subtitle =
    typingUsers.length > 0
      ? `${typingUsers.join(', ')} typing…`
      : conversation.type === 'group'
        ? `${conversation.members?.length ?? 0} members`
        : other?.presence === 'online'
          ? 'Online'
          : 'Offline';

  return (
    <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            title="Back to conversations"
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 md:hidden"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        {conversation.type === 'group' ? (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-sky-400">
            <Users className="h-4 w-4" />
          </div>
        ) : (
          <EmployeeAvatar name={title} status={other?.presence ?? 'offline'} size="sm" />
        )}
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-zinc-100">{title}</p>
          <p className="truncate text-[11px] text-zinc-400">{subtitle}</p>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleSearch}
          title="Search messages"
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onOpenSharedFiles}
          title="Shared files"
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
        >
          <FolderOpen className="h-4 w-4" />
        </button>
        {conversation.type === 'group' && (
          <button
            type="button"
            onClick={onOpenMembers}
            title="Group members"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <Users className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleMute}
          title={conversation.is_muted ? 'Unmute' : 'Mute'}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
        >
          {conversation.is_muted ? <BellOff className="h-4 w-4 text-amber-400" /> : <Bell className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          title={expanded ? 'Compact view' : 'Expand window'}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
        >
          {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}
