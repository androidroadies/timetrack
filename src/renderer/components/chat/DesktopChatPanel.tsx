import { useMemo, useState, type DragEvent } from 'react';
import {
  sanitizeChatText,
  validateChatAttachment,
  type ChatAttachment,
  type ChatConversation,
  type ChatEmployee,
  type ChatMessage,
  type ChatUploadProgressItem,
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
  SharedFilesPanel,
} from './index';

export function DesktopChatPanel({
  currentUserId,
  organizationId,
  employees,
  conversations,
  messagesByConv,
  onSendMessage,
  onCreateGroup,
  onCreateDirect,
  onUnreadCountChange,
}: {
  currentUserId: string;
  organizationId: string;
  employees: ChatEmployee[];
  conversations: ChatConversation[];
  messagesByConv: Record<string, ChatMessage[]>;
  onSendMessage: (conversationId: string, content: string, replyToId?: string | null) => Promise<void> | void;
  onCreateGroup: (payload: { name: string; description: string; memberIds: string[] }) => Promise<void> | void;
  onCreateDirect: (employeeId: string) => Promise<string | void> | void;
  onUnreadCountChange?: (total: number) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(conversations[0]?.id ?? null);
  const [searchQuery, setSearchQuery] = useState('');
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [msgSearchQuery, setMsgSearchQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [rightPanel, setRightPanel] = useState<'none' | 'members' | 'files'>('none');
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [uploads, setUploads] = useState<ChatUploadProgressItem[]>([]);
  const [uploadError, setUploadError] = useState('');

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const orgEmployees = useMemo(
    () => employees.filter((e) => e.organization_id === organizationId && e.id !== currentUserId),
    [employees, organizationId, currentUserId],
  );

  const messages = useMemo(() => {
    if (!selectedId) return [];
    const list = messagesByConv[selectedId] ?? [];
    if (!msgSearchQuery.trim()) return list;
    const q = msgSearchQuery.toLowerCase();
    return list.filter((m) => m.content.toLowerCase().includes(q));
  }, [messagesByConv, selectedId, msgSearchQuery]);

  const sharedAttachments = useMemo<ChatAttachment[]>(() => {
    return messages.flatMap((m) => m.attachments ?? []);
  }, [messages]);

  function handleSelectFiles(files: FileList) {
    setUploadError('');
    const nextUploads: ChatUploadProgressItem[] = [];
    for (const file of Array.from(files)) {
      const check = validateChatAttachment({
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type,
      });
      if (!check.valid) {
        setUploadError(check.reason);
        continue;
      }
      nextUploads.push({
        id: crypto.randomUUID(),
        fileName: file.name,
        fileSize: file.size,
        progress: 100,
        status: 'completed',
      });
    }
    if (nextUploads.length > 0) {
      setUploads((prev) => [...prev, ...nextUploads]);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleSelectFiles(e.dataTransfer.files);
    }
  }

  return (
    <div className="w-full space-y-2" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      {uploadError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {uploadError}
        </div>
      )}

      {newDmOpen && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-200">
            <span>Start Direct Message (Same Organisation)</span>
            <button type="button" onClick={() => setNewDmOpen(false)} className="text-zinc-400 hover:text-white">
              Close
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {orgEmployees.length === 0 ? (
              <span className="text-xs text-zinc-500">No other active employees in your organisation.</span>
            ) : (
              orgEmployees.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={async () => {
                    const id = await onCreateDirect(emp.id);
                    if (typeof id === 'string') setSelectedId(id);
                    setNewDmOpen(false);
                  }}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-sky-500"
                >
                  {emp.name}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      <ChatLayout
        expanded={expanded}
        hasSelection={Boolean(selectedConv)}
        sidebar={
          <ConversationList
            conversations={conversations}
            employees={orgEmployees}
            currentUserId={currentUserId}
            selectedId={selectedId}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelect={(id) => {
              setSelectedId(id);
              onUnreadCountChange?.(0);
            }}
            onStartDirect={async (empId) => {
              const id = await onCreateDirect(empId);
              if (typeof id === 'string') setSelectedId(id);
            }}
            onNewMessage={() => setNewDmOpen((v) => !v)}
            onCreateGroup={() => setGroupModalOpen(true)}
          />
        }
        main={
          selectedConv ? (
            <>
              <ChatHeader
                conversation={selectedConv}
                currentUserId={currentUserId}
                typingUsers={[]}
                expanded={expanded}
                onBack={!expanded ? () => setSelectedId(null) : undefined}
                onToggleExpand={() => setExpanded((v) => !v)}
                onToggleMute={() => undefined}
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
              <div className="flex-1 space-y-3 overflow-y-auto p-3">
                {messages.length === 0 ? (
                  <ChatEmptyState title="No messages yet" subtitle="Say hello to start the conversation." />
                ) : (
                  messages.map((m) => (
                    <MessageBubble
                      key={m.id}
                      message={m}
                      isOwn={m.sender_id === currentUserId}
                      senderName={m.sender?.name ?? 'Colleague'}
                      onReply={setReplyTo}
                    />
                  ))
                )}
              </div>
              <FileUploadProgress
                items={uploads}
                onCancel={(id) => setUploads((prev) => prev.filter((u) => u.id !== id))}
                onRetry={() => undefined}
              />
              <MessageComposer
                replyTo={replyTo}
                onClearReply={() => setReplyTo(null)}
                onSend={async (text) => {
                  const clean = sanitizeChatText(text);
                  if (!clean) return;
                  await onSendMessage(selectedConv.id, clean, replyTo?.id ?? null);
                  setReplyTo(null);
                }}
                onSelectFiles={handleSelectFiles}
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
              canManage={false}
              onClose={() => setRightPanel('none')}
            />
          ) : rightPanel === 'files' ? (
            <SharedFilesPanel
              attachments={sharedAttachments}
              onClose={() => setRightPanel('none')}
            />
          ) : undefined
        }
      />

      <GroupCreationModal
        open={groupModalOpen}
        employees={orgEmployees}
        onClose={() => setGroupModalOpen(false)}
        onCreate={onCreateGroup}
      />
    </div>
  );
}
