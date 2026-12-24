import { ArrowLeft, Bell, BellOff, FolderOpen, Maximize2, Minimize2, Phone, Search, Users, Video } from 'lucide-react';
import type { ChatConversation } from '@shared/chat';
import type { ChatCall, ChatCallType } from '@shared/chatCalls';
import { EmployeeAvatar } from './EmployeeAvatar';

export function ChatHeader({
  conversation,
  currentUserId,
  typingUsers,
  expanded,
  searchOpen = false,
  activeRightPanel = 'none',
  activeCallForConv = null,
  inCall = false,
  allowCalls = true,
  allowVideoCalls = true,
  onStartCall,
  onJoinCall,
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
  searchOpen?: boolean;
  activeRightPanel?: 'none' | 'members' | 'files';
  activeCallForConv?: ChatCall | null;
  inCall?: boolean;
  allowCalls?: boolean;
  allowVideoCalls?: boolean;
  onStartCall?: (callType: ChatCallType) => void;
  onJoinCall?: (callId: string, withVideo: boolean) => void;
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
          : other?.presence === 'away'
            ? 'Away'
            : 'Offline';

  return (
    <div
      className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2.5"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            title="Back to conversations"
            aria-label="Back to conversations"
            className="dt-icon-btn h-7 w-7 md:hidden"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        {conversation.type === 'group' ? (
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border"
            style={{
              background: 'var(--dt-accent-soft)',
              borderColor: 'var(--dt-border)',
              color: 'var(--dt-accent-text)',
            }}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
        ) : (
          <EmployeeAvatar name={title} status={other?.presence ?? 'offline'} size="sm" />
        )}
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-[var(--dt-text)]">{title}</p>
          <p className="truncate text-[11px] text-[var(--dt-text-muted)]">{subtitle}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {activeCallForConv && allowCalls && !inCall && onJoinCall ? (
          <button
            type="button"
            onClick={() => onJoinCall(activeCallForConv.id, activeCallForConv.call_type === 'video' && allowVideoCalls)}
            title="Join ongoing call"
            className="mr-1 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden="true" />
            <span>
              Join ({activeCallForConv.participants.filter((p) => p.status === 'joined').length})
            </span>
          </button>
        ) : (
          allowCalls &&
          onStartCall && (
            <>
              <button
                type="button"
                disabled={inCall}
                onClick={() => onStartCall('audio')}
                title={inCall ? 'Already in a call' : 'Start voice call'}
                aria-label="Start voice call"
                className="dt-icon-btn h-7 w-7 disabled:opacity-40"
              >
                <Phone className="h-3.5 w-3.5" />
              </button>
              {allowVideoCalls && (
                <button
                  type="button"
                  disabled={inCall}
                  onClick={() => onStartCall('video')}
                  title={inCall ? 'Already in a call' : 'Start video call'}
                  aria-label="Start video call"
                  className="dt-icon-btn h-7 w-7 disabled:opacity-40"
                >
                  <Video className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )
        )}
        <button
          type="button"
          onClick={onToggleSearch}
          title="Search messages"
          aria-label="Search messages"
          data-active={searchOpen}
          className="dt-icon-btn h-7 w-7"
        >
          <Search className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onOpenSharedFiles}
          title="Shared files"
          aria-label="Shared files"
          data-active={activeRightPanel === 'files'}
          className="dt-icon-btn h-7 w-7"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
        {conversation.type === 'group' && (
          <button
            type="button"
            onClick={onOpenMembers}
            title="Group members"
            aria-label="Group members"
            data-active={activeRightPanel === 'members'}
            className="dt-icon-btn h-7 w-7"
          >
            <Users className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleMute}
          title={conversation.is_muted ? 'Unmute conversation' : 'Mute conversation'}
          aria-label={conversation.is_muted ? 'Unmute conversation' : 'Mute conversation'}
          data-active={Boolean(conversation.is_muted)}
          className="dt-icon-btn h-7 w-7"
        >
          {conversation.is_muted ? (
            <BellOff className="h-3.5 w-3.5 text-amber-500" />
          ) : (
            <Bell className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          title={expanded ? 'Compact view' : 'Expand window'}
          aria-label={expanded ? 'Compact view' : 'Expand window'}
          className="dt-icon-btn h-7 w-7"
        >
          {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}
