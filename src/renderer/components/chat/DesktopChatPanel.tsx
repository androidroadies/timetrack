import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertCircle, Clock, Forward, MessageSquarePlus, ShieldCheck, UploadCloud, WifiOff, X } from 'lucide-react';
import type { ChatEmployee, ChatMessage, ChatNotificationPreferences, ChatReplyPreview } from '@shared/chat';
import type { ChatCall, ChatCallType } from '@shared/chatCalls';
import type { useDesktopChat } from '../../hooks/useDesktopChat';
import { ChatDialog, ChatNotice } from './ChatDialog';
import { ChatEmptyState } from './ChatEmptyState';
import { ChatHeader } from './ChatHeader';
import { ChatLayout } from './ChatLayout';
import { ConversationList } from './ConversationList';
import { FileUploadProgress } from './FileUploadProgress';
import type { MessageActions } from './MessageBubble';
import { MessageComposer } from './MessageComposer';
import { MessageList } from './MessageList';
import { MessageSearch } from './MessageSearch';
import { conversationTitle } from './chatFormat';

const GroupCreationModal = lazy(() => import('./GroupCreationModal').then((m) => ({ default: m.GroupCreationModal })));
const GroupMemberList = lazy(() => import('./GroupMemberList').then((m) => ({ default: m.GroupMemberList })));
const NotificationSettings = lazy(() => import('./NotificationSettings').then((m) => ({ default: m.NotificationSettings })));
const PinnedMessagesPanel = lazy(() => import('./PinnedMessagesPanel').then((m) => ({ default: m.PinnedMessagesPanel })));
const SharedFilesPanel = lazy(() => import('./SharedFilesPanel').then((m) => ({ default: m.SharedFilesPanel })));

type RightPanel = 'none' | 'members' | 'files' | 'pinned';
type OpenDialog = 'new_group' | 'notifications' | 'new_message' | null;

const PICKER_BOX = { borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' };

export function DesktopChatPanel({
  chat,
  currentUserId,
  activeCallsByConv,
  notificationPrefs,
  inCall,
  callError,
  expanded,
  onToggleExpand,
  onStartCall,
  onJoinCall,
}: {
  chat: ReturnType<typeof useDesktopChat>;
  currentUserId: string;
  activeCallsByConv: Record<string, ChatCall>;
  notificationPrefs: ChatNotificationPreferences;
  inCall: boolean;
  callError: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onStartCall: (conversationId: string, callType: ChatCallType) => Promise<void> | void;
  onJoinCall: (callId: string, withVideo: boolean) => Promise<void> | void;
}) {
  const { conversations, employees, orgSettings, myPermissions, availability, selectedConversationId: selectedId } = chat;
  const [searchQuery, setSearchQuery] = useState('');
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [rightPanel, setRightPanel] = useState<RightPanel>('none');
  const [open, setOpen] = useState<OpenDialog>(null);
  const [dmFilter, setDmFilter] = useState('');
  const [replyTo, setReplyTo] = useState<ChatReplyPreview | null>(null);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<ChatMessage | null>(null);
  const [reportMsg, setReportMsg] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [notice, setNotice] = useState('');
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const draftsRef = useRef(new Map<string, string>());

  const selectedConv = useMemo(() => conversations.find((c) => c.id === selectedId) ?? null, [conversations, selectedId]);
  const messages = (selectedId && chat.messagesByConv[selectedId]) || [];
  const archived = Boolean(selectedConv?.archived_at);
  const canShareFiles = (orgSettings?.allow_file_sharing ?? true) && myPermissions?.can_share_files !== false;
  const canCreateGroups = (orgSettings?.allow_group_creation ?? true) && myPermissions?.can_create_groups !== false;
  const isGroupAdmin = selectedConv?.type === 'group' && (selectedConv.my_role === 'owner' || selectedConv.my_role === 'admin');
  const disabledReason = archived
    ? 'This group is archived. You can still read it.'
    : !availability.canSend ? availability.reason ?? 'Chat is closed outside working hours.' : null;

  const mentionable = useMemo<ChatEmployee[]>(
    () => (selectedConv?.type === 'group' ? selectedConv.members ?? [] : [])
      .filter((m) => m.employee_id !== currentUserId).flatMap((m) => (m.employee ? [m.employee] : [])),
    [selectedConv, currentUserId],
  );
  const dmCandidates = useMemo(() => {
    const q = dmFilter.trim().toLowerCase();
    return q ? employees.filter((e) => e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q)) : employees;
  }, [employees, dmFilter]);

  useEffect(() => {
    setRightPanel('none');
    setMsgSearchOpen(false);
    setReplyTo(null);
    setHighlightId(null);
    setNotice('');
  }, [selectedId]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), 2500);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  const { selectConversation, revealMessage } = chat;
  const openMessage = useCallback(async (conversationId: string, messageId: string, createdAt: string) => {
    selectConversation(conversationId);
    const found = await revealMessage(conversationId, messageId, createdAt);
    if (found) setHighlightId(messageId);
    else setNotice('That message is no longer available.');
  }, [selectConversation, revealMessage]);

  // Stable, so bubbles that did not change are not drawn again on every refresh
  const latest = useRef({ chat, openMessage });
  latest.current = { chat, openMessage };
  const actions = useMemo<MessageActions>(() => {
    const now = () => latest.current.chat;
    return {
      onReply: (m) => setReplyTo({
        id: m.id,
        sender_name: m.sender?.name ?? m.sender_id,
        preview: (m.content || m.attachments?.[0]?.file_name || '').slice(0, 120),
      }),
      onEdit: (id, text) => void now().editMessage(selectedId ?? '', id, text),
      onForward: setForwardMsg,
      onReact: (id, emoji) => void now().toggleReaction(selectedId ?? '', id, emoji),
      onDelete: setDeleteMsg,
      onPin: (id, pinned) => void now().togglePinMessage(selectedId ?? '', id, pinned),
      onReport: (m) => { setReportReason(''); setReportMsg(m); },
      onRetry: (id) => now().retryMessage(id),
      onDiscard: (id) => now().discardMessage(id),
      onOpenReply: (m) => {
        if (m.reply_to_id) void latest.current.openMessage(m.conversation_id, m.reply_to_id, '1970-01-01T00:00:00Z');
      },
      onDownloadAttachment: (att) => void now().downloadAttachment(att),
    };
  }, [selectedId]);

  const canDrop = Boolean(selectedConv && canShareFiles && !disabledReason);
  const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes('Files');

  return (
    <div
      className="relative flex min-h-0 w-full flex-1 flex-col gap-2"
      onDragEnter={(e) => {
        e.preventDefault();
        if (!isFileDrag(e)) return;
        dragDepthRef.current += 1;
        if (canDrop) setIsDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault();
        if (!isFileDrag(e)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        if (canDrop && selectedConv && e.dataTransfer.files.length > 0) chat.uploadFiles(selectedConv.id, Array.from(e.dataTransfer.files));
      }}
    >
      {isDragging && (
        <div
          className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed backdrop-blur-[2px]"
          style={{ borderColor: 'var(--dt-accent)', background: 'var(--dt-accent-soft)' }}
        >
          <UploadCloud className="h-7 w-7 text-[var(--dt-accent-text)]" aria-hidden="true" />
          <p className="text-xs font-semibold text-[var(--dt-text)]">Drop files to share in this chat</p>
        </div>
      )}

      {!chat.connected && (
        <ChatNotice tone="warning" icon={<WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}>
          Reconnecting… Messages you write now are sent when you are back online.
        </ChatNotice>
      )}
      {(callError || chat.chatError) && (
        <ChatNotice tone="danger" icon={<AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}>
          <span className="flex items-start gap-2">
            <span className="min-w-0 flex-1">{callError || chat.chatError}</span>
            {!callError && (
              <button type="button" onClick={() => chat.setChatError('')} aria-label="Dismiss error"><X className="h-3.5 w-3.5" /></button>
            )}
          </span>
        </ChatNotice>
      )}
      {notice && (
        <ChatNotice tone="info">
          <span className="flex items-center gap-2">
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
          </span>
        </ChatNotice>
      )}
      {!availability.canSend && (
        <ChatNotice tone="warning" icon={<Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}>
          {availability.reason ?? 'Chat is closed outside working hours.'}
        </ChatNotice>
      )}

      {open === 'notifications' && (
        <Suspense fallback={null}>
          <NotificationSettings
            prefs={notificationPrefs}
            orgPolicy={orgSettings?.notification_policy}
            onChange={(next) => void chat.updateNotificationPrefs(next)}
            onTestNotification={chat.sendTestNotification}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      )}

      {open === 'new_message' && (
        <div className="rounded-xl border p-3" style={PICKER_BOX}>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--dt-text)]">
            <span className="inline-flex items-center gap-1.5">
              <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--dt-accent-text)]" aria-hidden="true" /> New message
            </span>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close new message" className="dt-icon-btn h-6 w-6">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            type="text"
            autoFocus
            value={dmFilter}
            onChange={(e) => setDmFilter(e.target.value)}
            placeholder="Find a colleague by name or email…"
            aria-label="Find a colleague by name or email"
            className="dt-input mb-2 w-full px-2.5 py-1.5 text-xs"
          />
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {dmCandidates.length === 0 && (
              <span className="text-xs text-[var(--dt-text-muted)]">{chat.loading ? 'Loading colleagues…' : 'No matching colleagues.'}</span>
            )}
            {dmCandidates.map((emp) => (
              <button
                key={emp.email}
                type="button"
                onClick={() => {
                  void chat.startDirectMessage(emp.email);
                  setOpen(null);
                  setDmFilter('');
                }}
                className="dt-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
              >
                {emp.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {forwardMsg && (
        <div className="rounded-xl border p-3" style={PICKER_BOX}>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--dt-text)]">
            <span className="inline-flex items-center gap-1.5">
              <Forward className="h-3.5 w-3.5 text-[var(--dt-accent-text)]" aria-hidden="true" /> Forward to
            </span>
            <button type="button" onClick={() => setForwardMsg(null)} aria-label="Cancel forwarding" className="dt-icon-btn h-6 w-6">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
            {conversations.filter((c) => !c.archived_at).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  const id = forwardMsg.id;
                  setForwardMsg(null);
                  void chat.forwardMessage(id, c.id).then((ok) => { if (ok) setNotice(`Forwarded to ${conversationTitle(c, currentUserId)}.`); });
                }}
                className="dt-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
              >
                {conversationTitle(c, currentUserId)}
              </button>
            ))}
          </div>
        </div>
      )}

      <ChatLayout
        expanded={expanded}
        hasSelection={Boolean(selectedConv)}
        onDismissRightPanel={() => setRightPanel('none')}
        sidebar={
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1">
              <ConversationList
                conversations={conversations}
                employees={employees}
                activeCallsByConv={activeCallsByConv}
                currentUserId={currentUserId}
                selectedId={selectedId}
                searchQuery={searchQuery}
                loading={chat.loading}
                canCreateGroups={canCreateGroups}
                groupAvatars={chat.groupAvatars}
                typingByConv={chat.typingByConv}
                searchMessages={chat.searchMessages}
                onOpenResult={(r) => void openMessage(r.conversation_id, r.id, r.created_at)}
                onSearchChange={setSearchQuery}
                onSelect={selectConversation}
                onStartDirect={(email) => void chat.startDirectMessage(email)}
                onNewMessage={() => setOpen((v) => (v === 'new_message' ? null : 'new_message'))}
                onCreateGroup={() => setOpen('new_group')}
                onToggleNotifications={() => setOpen((v) => (v === 'notifications' ? null : 'notifications'))}
              />
            </div>
            {orgSettings && (
              <p
                className="flex items-start gap-1.5 border-t px-3 py-2 text-[10px] leading-snug text-[var(--dt-text-muted)] md:border-r"
                style={PICKER_BOX}
              >
                <ShieldCheck className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {orgSettings.moderation_enabled
                    ? 'Administrators can read a message only after someone reports it, and every view is recorded.'
                    : 'Administrators cannot read your messages in Sky Track.'}
                  {` Messages are deleted after ${orgSettings.message_retention_days} days.`}
                </span>
              </p>
            )}
          </div>
        }
        main={selectedConv ? (
          <>
            <ChatHeader
              conversation={selectedConv}
              currentUserId={currentUserId}
              avatarUrl={chat.groupAvatars[selectedConv.id]}
              typingUsers={chat.typingByConv[selectedConv.id] ?? []}
              expanded={expanded}
              searchOpen={msgSearchOpen}
              membersOpen={rightPanel === 'members'}
              activeCallForConv={activeCallsByConv[selectedConv.id] ?? null}
              inCall={inCall}
              allowCalls={myPermissions?.can_make_calls !== false && (orgSettings?.allow_calls ?? true) && !disabledReason}
              allowVideoCalls={orgSettings?.allow_video_calls ?? true}
              onStartCall={(callType) => void onStartCall(selectedConv.id, callType)}
              onJoinCall={(callId, withVideo) => void onJoinCall(callId, withVideo)}
              onBack={() => selectConversation(null)}
              onToggleExpand={onToggleExpand}
              onChangePrefs={(patch) => void chat.updateConversationPrefs(selectedConv.id, patch)}
              onToggleSearch={() => setMsgSearchOpen((v) => !v)}
              onOpenSharedFiles={() => setRightPanel('files')}
              onOpenPinned={() => setRightPanel('pinned')}
              onOpenMembers={() => setRightPanel((p) => (p === 'members' ? 'none' : 'members'))}
            />
            {msgSearchOpen && (
              <MessageSearch
                conversationId={selectedConv.id}
                search={chat.searchMessages}
                onOpen={(r) => void openMessage(r.conversation_id, r.id, r.created_at)}
                onClose={() => setMsgSearchOpen(false)}
              />
            )}
            <MessageList
              key={`list-${selectedConv.id}`}
              conversation={selectedConv}
              messages={messages}
              currentUserId={currentUserId}
              hasMore={Boolean(chat.hasMoreByConv[selectedConv.id])}
              loaded={chat.hasMoreByConv[selectedConv.id] !== undefined}
              highlightId={highlightId}
              readOnly={Boolean(disabledReason)}
              actions={actions}
              onLoadOlder={() => chat.loadOlderMessages(selectedConv.id)}
            />
            <FileUploadProgress
              items={chat.transfers.filter((t) => t.conversationId === selectedConv.id)}
              onCancel={chat.cancelTransfer}
              onRetry={chat.retryUpload}
              onDismiss={chat.dismissTransfer}
            />
            <MessageComposer
              key={`composer-${selectedConv.id}`}
              initialText={draftsRef.current.get(selectedConv.id)}
              onDraftChange={(text) => draftsRef.current.set(selectedConv.id, text)}
              mentionable={mentionable}
              replyTo={replyTo}
              onClearReply={() => setReplyTo(null)}
              canAnnounce={isGroupAdmin}
              canShareFiles={canShareFiles}
              disabledReason={disabledReason}
              onTyping={() => chat.notifyTyping(selectedConv.id)}
              onSend={(text, opts) => {
                chat.sendMessage(selectedConv.id, text, { replyTo, ...opts });
                setReplyTo(null);
              }}
              onSelectFiles={(files) => chat.uploadFiles(selectedConv.id, files)}
            />
          </>
        ) : <ChatEmptyState />}
        rightPanel={selectedConv && rightPanel !== 'none' ? (
          <Suspense fallback={null}>
            {rightPanel === 'members' && selectedConv.type === 'group' && (
              <GroupMemberList
                conversation={selectedConv}
                avatarUrl={chat.groupAvatars[selectedConv.id]}
                availableEmployees={employees}
                onClose={() => setRightPanel('none')}
                onManageMember={(action, email, role) => chat.manageGroupMember(selectedConv.id, action, email, role)}
                onUpdateGroup={(patch) => chat.updateGroup(selectedConv.id, patch)}
              />
            )}
            {rightPanel === 'files' && (
              <SharedFilesPanel
                conversationId={selectedConv.id}
                refreshKey={messages[messages.length - 1]?.id ?? null}
                loadFiles={chat.listSharedFiles}
                onClose={() => setRightPanel('none')}
                onDownload={(att) => void chat.downloadAttachment(att)}
              />
            )}
            {rightPanel === 'pinned' && (
              <PinnedMessagesPanel
                conversationId={selectedConv.id}
                loadPinned={chat.listPinnedMessages}
                onOpen={(m) => void openMessage(m.conversation_id, m.id, m.created_at)}
                onUnpin={(id) => chat.togglePinMessage(selectedConv.id, id, false)}
                onClose={() => setRightPanel('none')}
              />
            )}
          </Suspense>
        ) : undefined}
      />

      {open === 'new_group' && (
        <Suspense fallback={null}>
          <GroupCreationModal employees={employees} onClose={() => setOpen(null)} onCreate={chat.createGroup} />
        </Suspense>
      )}
      {deleteMsg && (
        <ChatDialog
          title="Delete message"
          submitLabel="Delete"
          busyLabel="Deleting…"
          danger
          onSubmit={() => chat.deleteMessage(deleteMsg.conversation_id, deleteMsg.id)}
          onClose={() => setDeleteMsg(null)}
        >
          <p className="leading-relaxed text-[var(--dt-text-secondary)]">
            This message{deleteMsg.attachments?.length ? ' and its file' : ''} will be deleted for everyone. This cannot be undone.
          </p>
        </ChatDialog>
      )}
      {reportMsg && (
        <ChatDialog
          title="Report message"
          submitLabel="Send report"
          busyLabel="Sending…"
          submitDisabled={!reportReason.trim()}
          onSubmit={async () => {
            await chat.reportMessage(reportMsg.id, reportReason.trim());
            setNotice('Report sent to your administrators.');
          }}
          onClose={() => setReportMsg(null)}
        >
          <p className="leading-relaxed text-[var(--dt-text-secondary)]">
            {orgSettings?.moderation_enabled
              ? 'Your administrators will be able to read this message. The rest of the conversation stays private.'
              : 'Your administrators will see your reason and who sent the message, but not its text.'}
          </p>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">What is wrong with it?</span>
            <textarea autoFocus rows={3} maxLength={500} value={reportReason} onChange={(e) => setReportReason(e.target.value)} className="dt-input w-full resize-none px-3 py-2 text-xs" />
          </label>
        </ChatDialog>
      )}
    </div>
  );
}
