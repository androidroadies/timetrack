import { useEffect, useState } from 'react';
import { PinOff } from 'lucide-react';
import { decodeChatText, type ChatMessage } from '@shared/chat';
import { parseChatError } from '@shared/chatErrors';
import { PanelMessage, SidePanel } from './SidePanel';
import { shortTimestamp } from './chatFormat';

export function PinnedMessagesPanel({
  conversationId,
  loadPinned,
  onOpen,
  onUnpin,
  onClose,
}: {
  conversationId: string;
  loadPinned: (conversationId: string) => Promise<ChatMessage[]>;
  onOpen: (message: ChatMessage) => void;
  onUnpin: (messageId: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    loadPinned(conversationId)
      .then((list) => { if (current) setMessages(list); })
      .catch((err) => { if (current) setError(parseChatError(err, 'Could not load pinned messages').message); });
    return () => { current = false; };
  }, [conversationId, loadPinned]);

  return (
    <SidePanel title="Pinned messages" onClose={onClose}>
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {error && <PanelMessage>{error}</PanelMessage>}
        {!error && messages === null && <PanelMessage>Loading…</PanelMessage>}
        {messages?.length === 0 && <PanelMessage>Nothing is pinned yet. Use the pin button on a message to keep it here.</PanelMessage>}
        {messages?.map((m) => (
          <div key={m.id} className="flex items-start gap-1 rounded-xl border p-2" style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}>
            <button type="button" onClick={() => onOpen(m)} className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[10px] text-[var(--dt-text-muted)]">
                {m.sender?.name ?? m.sender_id} · {shortTimestamp(m.created_at)}
              </span>
              <span className="line-clamp-3 break-words text-xs text-[var(--dt-text)]">
                {decodeChatText(m.content) || m.attachments?.[0]?.file_name}
              </span>
            </button>
            <button
              type="button"
              title="Unpin"
              aria-label="Unpin message"
              onClick={() => void Promise.resolve(onUnpin(m.id)).then(() => setMessages((prev) => prev?.filter((x) => x.id !== m.id) ?? null))}
              className="dt-icon-btn h-6 w-6 shrink-0"
            >
              <PinOff className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </SidePanel>
  );
}
