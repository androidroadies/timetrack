import { Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertCircle, Forward, MessageSquarePlus, UploadCloud, WifiOff, X } from 'lucide-react';
import type {
  ChatAttachment,
  ChatConversation,
  ChatEmployee,
  ChatMessage,
  ChatNotificationPreferences,
  ChatOrgSettings,
  ChatUploadProgressItem,
} from '@shared/chat';
import type { ChatCall, ChatCallType } from '@shared/chatCalls';
import { ChatEmptyState } from './ChatEmptyState';
import { ChatHeader } from './ChatHeader';
import { ChatLayout } from './ChatLayout';
import { ConversationList } from './ConversationList';
import { FileUploadProgress } from './FileUploadProgress';
import { MessageBubble } from './MessageBubble';
import { MessageComposer } from './MessageComposer';
import { MessageSearch } from './MessageSearch';

const GroupCreationModal = lazy(() =>
  import('./GroupCreationModal').then((m) => ({ default: m.GroupCreationModal })),
);
const GroupMemberList = lazy(() =>
  import('./GroupMemberList').then((m) => ({ default: m.GroupMemberList })),
);
const NotificationSettings = lazy(() =>
  import('./NotificationSettings').then((m) => ({ default: m.NotificationSettings })),
);
const SharedFilesPanel = lazy(() =>
  import('./SharedFilesPanel').then((m) => ({ default: m.SharedFilesPanel })),
);

export function DesktopChatPanel({
  currentUserId,
  employees,
  conversations,
  selectedId,
  messagesByConv,
  hasMoreByConv,
  typingByConv,
  activeCallsByConv = {},
  orgSettings,
  notificationPrefs,
  canCreateGroups = true,
  canMakeCalls = true,
  inCall = false,
  uploads,
  loading,
  connected,
  error,
  expanded,
  onToggleExpand,
  onSelectConversation,
  onStartCall,
  onJoinCall,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePinMessage,
  onToggleMuteConversation,
  onCreateGroup,
  onCreateDirect,
  onUploadFiles,
  onDismissUpload,
  onDownloadAttachment,
  onTyping,
  onManageGroupMember,
  onUpdateNotificationPrefs,
  onTestNotification,
  onLoadOlderMessages,
}: {
  currentUserId: string;
  employees: ChatEmployee[];
  conversations: ChatConversation[];
  selectedId: string | null;
  messagesByConv: Record<string, ChatMessage[]>;
  hasMoreByConv: Record<string, boolean>;
  typingByConv: Record<string, string[]>;
  activeCallsByConv?: Record<string, ChatCall>;
  orgSettings: ChatOrgSettings | null;
  notificationPrefs: ChatNotificationPreferences;
  canCreateGroups?: boolean;
  canMakeCalls?: boolean;
  inCall?: boolean;
  uploads: ChatUploadProgressItem[];
  loading: boolean;
  connected: boolean;
  error: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectConversation: (id: string | null) => void;
  onStartCall?: (conversationId: string, callType: ChatCallType) => Promise<void> | void;
  onJoinCall?: (callId: string, withVideo: boolean) => Promise<void> | void;
  onSendMessage: (
    conversationId: string,
    content: string,
    opts?: { replyToId?: string | null; forwardedFromId?: string | null },
  ) => Promise<void> | void;
  onEditMessage: (conversationId: string, messageId: string, content: string) => Promise<void> | void;
  onDeleteMessage: (conversationId: string, messageId: string) => Promise<void> | void;
  onToggleReaction: (conversationId: string, messageId: string, emoji: string) => Promise<void> | void;
  onTogglePinMessage: (conversationId: string, messageId: string) => Promise<void> | void;
  onToggleMuteConversation: (conversationId: string, muted: boolean) => Promise<void> | void;
  onCreateGroup: (payload: { name: string; description: string; memberIds: string[] }) => Promise<void> | void;
  onCreateDirect: (employeeEmail: string) => Promise<string | null | void> | void;
  onUploadFiles: (conversationId: string, files: FileList | File[]) => Promise<void> | void;
  onDismissUpload: (id: string) => void;
  onDownloadAttachment: (att: ChatAttachment) => Promise<void> | void;
  onTyping: (conversationId: string) => void;
  onManageGroupMember: (
    conversationId: string,
    memberAction: 'add' | 'remove' | 'set_role' | 'transfer_owner' | 'leave',
    targetEmail?: string,
    role?: 'admin' | 'member',
  ) => Promise<void> | void;
  onUpdateNotificationPrefs: (next: ChatNotificationPreferences) => Promise<void> | void;
  onTestNotification?: () => Promise<boolean>;
  onLoadOlderMessages: (conversationId: string) => Promise<void> | void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [msgSearchQuery, setMsgSearchQuery] = useState('');
  const [rightPanel, setRightPanel] = useState<'none' | 'members' | 'files'>('none');
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [dmFilter, setDmFilter] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const myMembership = useMemo(
    () => selectedConv?.members?.find((m) => m.employee_id.toLowerCase() === currentUserId.toLowerCase()),
    [selectedConv, currentUserId],
  );
  const canManageGroup = myMembership?.role === 'owner' || myMembership?.role === 'admin';

  const messages = useMemo(() => {
    if (!selectedId) return [];
    const list = messagesByConv[selectedId] ?? [];
    if (!msgSearchQuery.trim()) return list;
    const q = msgSearchQuery.toLowerCase();
    return list.filter((m) => m.content.toLowerCase().includes(q));
  }, [messagesByConv, selectedId, msgSearchQuery]);

  const sharedAttachments = useMemo<ChatAttachment[]>(() => {
    return (selectedId ? messagesByConv[selectedId] ?? [] : []).flatMap((m) => m.attachments ?? []);
  }, [messagesByConv, selectedId]);

  const filteredDmEmployees = useMemo(() => {
    const q = dmFilter.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) => e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q),
    );
  }, [employees, dmFilter]);

  useEffect(() => {
    setRightPanel('none');
    setMsgSearchOpen(false);
    setMsgSearchQuery('');
    setReplyTo(null);
  }, [selectedId]);

  const lastMsgId = messages.length > 0 ? messages[messages.length - 1]?.id ?? null : null;
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedId, lastMsgId]);

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!selectedConv) return;
    dragDepthRef.current += 1;
    if (e.dataTransfer.types?.includes('Files')) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (selectedConv && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void onUploadFiles(selectedConv.id, e.dataTransfer.files);
    }
  }

  return (
    <div
      className="relative flex min-h-0 w-full flex-1 flex-col gap-2"
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && selectedConv && (
        <div
          className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed backdrop-blur-[2px]"
          style={{
            borderColor: 'var(--dt-accent)',
            background: 'var(--dt-accent-soft)',
          }}
        >
          <UploadCloud className="h-7 w-7 text-[var(--dt-accent-text)]" aria-hidden="true" />
          <p className="text-xs font-semibold text-[var(--dt-text)]">Drop files to share in this chat</p>
        </div>
      )}

      {!connected && (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs"
          style={{
            background: 'var(--dt-warning-bg)',
            borderColor: 'var(--dt-warning-border)',
            color: 'var(--dt-warning-text)',
          }}
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Reconnecting to organisation chat…</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
          style={{
            background: 'var(--dt-danger-bg)',
            borderColor: 'var(--dt-danger-border)',
            color: 'var(--dt-danger-text)',
          }}
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{error}</span>
        </div>
      )}

      {orgSettings && !orgSettings.chat_enabled && (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
          style={{
            background: 'var(--dt-warning-bg)',
            borderColor: 'var(--dt-warning-border)',
            color: 'var(--dt-warning-text)',
          }}
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Chat is currently disabled by your organisation administrator.</span>
        </div>
      )}

      {notifOpen && (
        <Suspense fallback={null}>
          <NotificationSettings
            prefs={notificationPrefs}
            orgPolicy={orgSettings?.notification_policy}
            onChange={(next) => void onUpdateNotificationPrefs(next)}
            onTestNotification={onTestNotification}
            onClose={() => setNotifOpen(false)}
          />
        </Suspense>
      )}

      {newDmOpen && (
        <div
          className="rounded-xl border p-3"
          style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
        >
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--dt-text)]">
            <span className="inline-flex items-center gap-1.5">
              <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--dt-accent-text)]" aria-hidden="true" />
              Start Direct Message
            </span>
            <button
              type="button"
              onClick={() => setNewDmOpen(false)}
              aria-label="Close direct message picker"
              className="dt-icon-btn h-6 w-6"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={dmFilter}
            onChange={(e) => setDmFilter(e.target.value)}
            placeholder="Filter colleagues by name or email…"
            aria-label="Filter colleagues by name or email"
            className="dt-input mb-2 w-full px-2.5 py-1.5 text-xs"
          />
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {filteredDmEmployees.length === 0 ? (
              <span className="text-xs text-[var(--dt-text-muted)]">
                {loading ? 'Loading colleagues…' : 'No matching active employees in your organisation.'}
              </span>
            ) : (
              filteredDmEmployees.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={async () => {
                    await onCreateDirect(emp.email);
                    setNewDmOpen(false);
                    setDmFilter('');
                  }}
                  className="dt-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
                >
                  {emp.name}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {forwardMsg && (
        <div
          className="rounded-xl border p-3"
          style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
        >
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--dt-text)]">
            <span className="inline-flex items-center gap-1.5">
              <Forward className="h-3.5 w-3.5 text-[var(--dt-accent-text)]" aria-hidden="true" />
              Forward message
            </span>
            <button
              type="button"
              onClick={() => setForwardMsg(null)}
              aria-label="Cancel forwarding"
              className="dt-icon-btn h-6 w-6"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
            {conversations.map((c) => {
              const other =
                c.type === 'direct'
                  ? c.members?.find((m) => m.employee_id !== currentUserId)?.employee
                  : undefined;
              const label = c.type === 'group' ? c.name || 'Group' : other?.name || other?.email || 'Direct';
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={async () => {
                    await onSendMessage(c.id, forwardMsg.content, { forwardedFromId: forwardMsg.id });
                    setForwardMsg(null);
                  }}
                  className="dt-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <ChatLayout
        expanded={expanded}
        hasSelection={Boolean(selectedConv)}
        onDismissRightPanel={() => setRightPanel('none')}
        sidebar={
          <ConversationList
            conversations={conversations}
            employees={employees}
            activeCallsByConv={activeCallsByConv}
            currentUserId={currentUserId}
            selectedId={selectedId}
            searchQuery={searchQuery}
            loading={loading}
            canCreateGroups={canCreateGroups && (orgSettings?.allow_group_creation ?? true)}
            onSearchChange={setSearchQuery}
            onSelect={(id) => onSelectConversation(id)}
            onStartDirect={(empEmail) => void onCreateDirect(empEmail)}
            onNewMessage={() => {
              setNotifOpen(false);
              setNewDmOpen((v) => !v);
            }}
            onCreateGroup={() => setGroupModalOpen(true)}
            onToggleNotifications={() => {
              setNewDmOpen(false);
              setNotifOpen((v) => !v);
            }}
          />
        }
        main={
          selectedConv ? (
            <>
              <ChatHeader
                conversation={selectedConv}
                currentUserId={currentUserId}
                typingUsers={typingByConv[selectedConv.id] ?? []}
                expanded={expanded}
                searchOpen={msgSearchOpen}
                activeRightPanel={rightPanel}
                activeCallForConv={activeCallsByConv[selectedConv.id] ?? null}
                inCall={inCall}
                allowCalls={
                  canMakeCalls &&
                  (orgSettings?.chat_enabled ?? true) &&
                  (orgSettings?.allow_calls ?? true) &&
                  !selectedConv.archived_at
                }
                allowVideoCalls={orgSettings?.allow_video_calls ?? true}
                onStartCall={(callType) => void onStartCall?.(selectedConv.id, callType)}
                onJoinCall={(callId, withVideo) => void onJoinCall?.(callId, withVideo)}
                onBack={() => onSelectConversation(null)}
                onToggleExpand={onToggleExpand}
                onToggleMute={() => void onToggleMuteConversation(selectedConv.id, !selectedConv.is_muted)}
                onToggleSearch={() => setMsgSearchOpen((v) => !v)}
                onOpenSharedFiles={() => setRightPanel((p) => (p === 'files' ? 'none' : 'files'))}
                onOpenMembers={() => setRightPanel((p) => (p === 'members' ? 'none' : 'members'))}
              />
              {msgSearchOpen && (
                <MessageSearch
                  query={msgSearchQuery}
                  onChange={setMsgSearchQuery}
                  onClose={() => {
                    setMsgSearchOpen(false);
                    setMsgSearchQuery('');
                  }}
                  resultCount={messages.length}
                />
              )}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                {hasMoreByConv[selectedConv.id] && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => void onLoadOlderMessages(selectedConv.id)}
                      className="dt-btn-secondary rounded-lg px-3 py-1 text-[11px] font-medium"
                    >
                      Load older messages
                    </button>
                  </div>
                )}
                {messages.length === 0 ? (
                  <ChatEmptyState title="No messages yet" subtitle="Say hello to start the conversation." />
                ) : (
                  messages.map((m) => (
                    <MessageBubble
                      key={m.id}
                      message={m}
                      isOwn={m.sender_id.toLowerCase() === currentUserId.toLowerCase()}
                      senderName={m.sender?.name ?? m.sender_id}
                      onReply={setReplyTo}
                      onForward={setForwardMsg}
                      onEdit={(msgId, next) => void onEditMessage(selectedConv.id, msgId, next)}
                      onDelete={(msgId) => void onDeleteMessage(selectedConv.id, msgId)}
                      onReact={(msgId, emoji) => void onToggleReaction(selectedConv.id, msgId, emoji)}
                      onPin={(msgId) => void onTogglePinMessage(selectedConv.id, msgId)}
                      onDownloadAttachment={(att) => void onDownloadAttachment(att)}
                    />
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
              <FileUploadProgress
                items={uploads}
                onCancel={onDismissUpload}
                onRetry={onDismissUpload}
              />
              <MessageComposer
                replyTo={replyTo}
                onClearReply={() => setReplyTo(null)}
                disabled={orgSettings ? !orgSettings.chat_enabled : false}
                onTyping={() => onTyping(selectedConv.id)}
                onSend={async (text) => {
                  await onSendMessage(selectedConv.id, text, { replyToId: replyTo?.id ?? null });
                  setReplyTo(null);
                }}
                onSelectFiles={(files) => void onUploadFiles(selectedConv.id, files)}
              />
            </>
          ) : (
            <ChatEmptyState />
          )
        }
        rightPanel={
          rightPanel === 'members' && selectedConv ? (
            <Suspense fallback={null}>
              <GroupMemberList
                members={selectedConv.members ?? []}
                availableEmployees={employees}
                canManage={canManageGroup}
                onClose={() => setRightPanel('none')}
                onAddMember={(email) => void onManageGroupMember(selectedConv.id, 'add', email)}
                onRemoveMember={(email) => void onManageGroupMember(selectedConv.id, 'remove', email)}
                onToggleAdmin={(email, role) => void onManageGroupMember(selectedConv.id, 'set_role', email, role)}
                onLeaveGroup={() => void onManageGroupMember(selectedConv.id, 'leave')}
              />
            </Suspense>
          ) : rightPanel === 'files' ? (
            <Suspense fallback={null}>
              <SharedFilesPanel
                attachments={sharedAttachments}
                onClose={() => setRightPanel('none')}
                onDownload={(att) => void onDownloadAttachment(att)}
              />
            </Suspense>
          ) : undefined
        }
      />

      {groupModalOpen && (
        <Suspense fallback={null}>
          <GroupCreationModal
            open={groupModalOpen}
            employees={employees}
            onClose={() => setGroupModalOpen(false)}
            onCreate={onCreateGroup}
          />
        </Suspense>
      )}
    </div>
  );
}
