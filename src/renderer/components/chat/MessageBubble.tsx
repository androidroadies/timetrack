import { Check, CheckCheck, Copy, Pin, Reply, Smile, Trash2 } from 'lucide-react';
import type { ChatAttachment, ChatMessage } from '@shared/chat';
import { MessageAttachment } from './MessageAttachment';

export function MessageBubble({
  message,
  isOwn,
  senderName,
  onReply,
  onReact,
  onDelete,
  onPin,
  onDownloadAttachment,
}: {
  message: ChatMessage;
  isOwn: boolean;
  senderName: string;
  onReply?: (message: ChatMessage) => void;
  onReact?: (messageId: string, emoji: string) => void;
  onDelete?: (messageId: string) => void;
  onPin?: (messageId: string) => void;
  onDownloadAttachment?: (attachment: ChatAttachment) => void;
}) {
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const isDeleted = Boolean(message.deleted_at);
  const isRead = (message.receipts ?? []).some((r) => Boolean(r.read_at));

  return (
    <div className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
      {!isOwn && (
        <span className="mb-0.5 px-1 text-[11px] font-medium text-zinc-400">{senderName}</span>
      )}
      <div
        className={`relative max-w-[82%] rounded-2xl px-3 py-2 text-xs ${
          isOwn
            ? 'bg-sky-600 text-white'
            : 'border border-zinc-800 bg-zinc-900 text-zinc-100'
        }`}
      >
        {message.is_pinned && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
            <Pin className="h-3 w-3" /> Pinned
          </div>
        )}
        <p className={`whitespace-pre-wrap break-words ${isDeleted ? 'italic opacity-60' : ''}`}>
          {isDeleted ? 'This message was deleted.' : message.content}
        </p>

        {!isDeleted &&
          (message.attachments ?? []).map((att) => (
            <MessageAttachment
              key={att.id}
              attachment={att}
              onDownload={onDownloadAttachment}
            />
          ))}

        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-75">
          {message.edited_at && <span>edited</span>}
          <span>{time}</span>
          {isOwn && (isRead ? <CheckCheck className="h-3 w-3" /> : <Check className="h-3 w-3" />)}
        </div>

        {!isDeleted && (
          <div className="absolute -top-3 right-1 hidden items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 shadow-lg group-hover:flex">
            <button
              type="button"
              onClick={() => onReact?.(message.id, '👍')}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="React"
            >
              <Smile className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onReply?.(message)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="Reply"
            >
              <Reply className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(message.content)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="Copy"
            >
              <Copy className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onPin?.(message.id)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="Pin"
            >
              <Pin className="h-3 w-3" />
            </button>
            {isOwn && (
              <button
                type="button"
                onClick={() => onDelete?.(message.id)}
                className="rounded p-1 text-rose-400 hover:bg-zinc-800"
                title="Delete"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {(message.reactions ?? []).length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1 px-1">
          {(message.reactions ?? []).map((r) => (
            <span
              key={r.id}
              className="rounded-full border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200"
            >
              {r.emoji}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
