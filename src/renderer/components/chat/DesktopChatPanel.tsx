import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type {
  ChatAttachment,
  ChatConversation,
  ChatEmployee,
  ChatMessage,
  ChatNotificationPreferences,
  ChatOrgSettings,
  ChatUploadProgressItem,
} from '@shared/chat';
import {
  ChatEmptyState,
  ChatHeader,
  ChatLayout,
  ConversationList,
  FileUploadProgress,
  GroupCreationModal,
  GroupMemberList,
  MessageBubble,
  MessageComposer,
  MessageSearch,
  NotificationSettings,
  SharedFilesPanel,
} from './index';

export function DesktopChatPanel({
  currentUserId,
  employees,
  conversations,
  selectedId,
  messagesByConv,
  hasMoreByConv,
  typingByConv,
  orgSettings,
  notificationPrefs,
  canCreateGroups = true,
  uploads,
  loading,
  connected,
  error,
  expanded,
  onToggleExpand,
  onSelectConversation,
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
  onLoadOlderMessages,
}: {
  currentUserId: string;
  employees: ChatEmployee[];
  conversations: ChatConversation[];
  selectedId: string | null;
  messagesByConv: Record<string, ChatMessage[]>;
  hasMoreByConv: Record<string, boolean>;
  typingByConv: Record<string, string[]>;
  orgSettings: ChatOrgSettings | null;
  notificationPrefs: ChatNotificationPreferences;
  canCreateGroups?: boolean;
  uploads: ChatUploadProgressItem[];
  loading: boolean;
  connected: boolean;
  error: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectConversation: (id: string | null) => void;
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
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedId, messages.length]);

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (selectedConv && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void onUploadFiles(selectedConv.id, e.dataTransfer.files);
    }
  }

  return (
    <div
      className="flex min-h-0 w-full flex-1 flex-col gap-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {!connected && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
          Reconnecting to organisation chat…
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {orgSettings && !orgSettings.chat_enabled && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Chat is currently disabled by your organisation administrator.
        </div>
      )}

      {notifOpen && (
        <NotificationSettings
          prefs={notificationPrefs}
          onChange={(next) => void onUpdateNotificationPrefs(next)}
        />
      )}

      {newDmOpen && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-200">
            <span>Start Direct Message (Same Organisation)</span>
            <button type="button" onClick={() => setNewDmOpen(false)} className="text-zinc-400 hover:text-white">
              Close
            </button>
          </div>
          <input
            type="text"
            value={dmFilter}
            onChange={(e) => setDmFilter(e.target.value)}
            placeholder="Filter colleagues by name or email…"
            className="mb-2 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {filteredDmEmployees.length === 0 ? (
              <span className="text-xs text-zinc-500">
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
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-indigo-500 hover:text-white"
                >
                  {emp.name}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {forwardMsg && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-200">
            <span>Forward message within your organisation</span>
            <button type="button" onClick={() => setForwardMsg(null)} className="text-zinc-400 hover:text-white">
              Cancel
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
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
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-indigo-500"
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
        sidebar={
          <ConversationList
            conversations={conversations}
            employees={employees}
            currentUserId={currentUserId}
            selectedId={selectedId}
            searchQuery={searchQuery}
            loading={loading}
            canCreateGroups={canCreateGroups && (orgSettings?.allow_group_creation ?? true)}
            onSearchChange={setSearchQuery}
            onSelect={(id) => onSelectConversation(id)}
            onStartDirect={(empEmail) => void onCreateDirect(empEmail)}
            onNewMessage={() => setNewDmOpen((v) => !v)}
            onCreateGroup={() => setGroupModalOpen(true)}
            onToggleNotifications={() => setNotifOpen((v) => !v)}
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
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1 text-[11px] text-zinc-400 hover:text-zinc-100"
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
          ) : rightPanel === 'files' ? (
            <SharedFilesPanel
              attachments={sharedAttachments}
              onClose={() => setRightPanel('none')}
              onDownload={(att) => void onDownloadAttachment(att)}
            />
          ) : undefined
        }
      />

      <GroupCreationModal
        open={groupModalOpen}
        employees={employees}
        onClose={() => setGroupModalOpen(false)}
        onCreate={onCreateGroup}
      />
    </div>
  );
}
