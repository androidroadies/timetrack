import { useState } from 'react';
import { Check, CheckCheck, Copy, Forward, Pencil, Pin, Reply, Smile, Trash2 } from 'lucide-react';
import type { ChatAttachment, ChatMessage } from '@shared/chat';
import { MessageAttachment } from './MessageAttachment';

export function MessageBubble({
  message,
  isOwn,
  senderName,
  onReply,
  onEdit,
  onForward,
  onReact,
  onDelete,
  onPin,
  onDownloadAttachment,
}: {
  message: ChatMessage;
  isOwn: boolean;
  senderName: string;
  onReply?: (message: ChatMessage) => void;
  onEdit?: (messageId: string, nextContent: string) => void;
  onForward?: (message: ChatMessage) => void;
  onReact?: (messageId: string, emoji: string) => void;
  onDelete?: (messageId: string) => void;
  onPin?: (messageId: string) => void;
  onDownloadAttachment?: (attachment: ChatAttachment) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const isDeleted = Boolean(message.deleted_at);
  const isRead = (message.receipts ?? []).some((r) => Boolean(r.read_at));
  const isDelivered = (message.receipts ?? []).some((r) => Boolean(r.delivered_at));

  // Group reactions by emoji with count
  const reactionCounts = new Map<string, number>();
  for (const r of message.reactions ?? []) {
    reactionCounts.set(r.emoji, (reactionCounts.get(r.emoji) ?? 0) + 1);
  }

  function submitEdit() {
    const clean = draft.trim();
    if (clean && clean !== message.content) {
      onEdit?.(message.id, clean);
    }
    setEditing(false);
  }

  return (
    <div className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
      {!isOwn && (
        <span className="mb-0.5 px-1 text-[11px] font-medium text-zinc-400">{senderName}</span>
      )}
      <div
        className={`relative max-w-[85%] rounded-2xl px-3 py-2 text-xs ${
          message.is_announcement
            ? 'border border-amber-500/40 bg-amber-950/50 text-amber-100'
            : isOwn
              ? 'bg-indigo-600 text-white'
              : 'border border-zinc-800 bg-zinc-900 text-zinc-100'
        }`}
      >
        {message.is_pinned && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
            <Pin className="h-3 w-3" /> Pinned
          </div>
        )}
        {message.forwarded_from_id && !isDeleted && (
          <div className="mb-1 flex items-center gap-1 text-[10px] italic opacity-75">
            <Forward className="h-3 w-3" /> Forwarded
          </div>
        )}

        {editing ? (
          <div className="flex flex-col gap-1.5">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitEdit();
                if (e.key === 'Escape') setEditing(false);
              }}
              autoFocus
              className="rounded-lg bg-black/40 px-2 py-1 text-xs text-white focus:outline-none"
            />
            <div className="flex justify-end gap-1.5 text-[10px]">
              <button type="button" onClick={() => setEditing(false)} className="opacity-80 hover:opacity-100">
                Cancel
              </button>
              <button type="button" onClick={submitEdit} className="font-semibold underline">
                Save
              </button>
            </div>
          </div>
        ) : (
          <p className={`whitespace-pre-wrap break-words ${isDeleted ? 'italic opacity-60' : ''}`}>
            {isDeleted ? 'This message was deleted.' : message.content}
          </p>
        )}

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
          {isOwn &&
            (isRead ? (
              <span title="Read" className="inline-flex text-sky-300">
                <CheckCheck className="h-3 w-3" />
              </span>
            ) : isDelivered ? (
              <span title="Delivered" className="inline-flex">
                <CheckCheck className="h-3 w-3" />
              </span>
            ) : (
              <span title="Sent" className="inline-flex">
                <Check className="h-3 w-3" />
              </span>
            ))}
        </div>

        {!isDeleted && !editing && (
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
              onClick={() => onForward?.(message)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              title="Forward"
            >
              <Forward className="h-3 w-3" />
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
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(message.content);
                    setEditing(true);
                  }}
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  title="Edit"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete?.(message.id)}
                  className="rounded p-1 text-rose-400 hover:bg-zinc-800"
                  title="Delete"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {reactionCounts.size > 0 && (
        <div className="mt-1 flex flex-wrap gap-1 px-1">
          {[...reactionCounts.entries()].map(([emoji, count]) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact?.(message.id, emoji)}
              className="rounded-full border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-zinc-600"
            >
              {emoji} {count > 1 ? count : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
