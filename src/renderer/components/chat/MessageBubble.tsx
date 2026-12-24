import { useState } from 'react';
import { decodeChatNotificationText } from '@shared/chatNotifications';
import { Check, CheckCheck, Copy, Forward, Pencil, Phone, PhoneMissed, Pin, Reply, Smile, Trash2, Video } from 'lucide-react';
import type { ChatAttachment, ChatMessage } from '@shared/chat';
import { MessageAttachment } from './MessageAttachment';

const QUICK_REACTIONS = ['👍', '✅', '❤️', '🎉', '👀'];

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
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const isDeleted = Boolean(message.deleted_at);
  const isRead = (message.receipts ?? []).some((r) => Boolean(r.read_at));
  const isDelivered = (message.receipts ?? []).some((r) => Boolean(r.delivered_at));

  if (message.message_type === 'system' && !isDeleted) {
    const lower = message.content.toLowerCase();
    const isMissed = lower.includes('missed') || lower.includes('declined');
    const isVideo = lower.includes('video');
    return (
      <div className="flex justify-center py-0.5">
        <div
          className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium"
          style={{
            background: 'var(--dt-elevated)',
            borderColor: 'var(--dt-border)',
            color: isMissed ? 'var(--dt-danger-text)' : 'var(--dt-text-secondary)',
          }}
        >
          {isMissed ? (
            <PhoneMissed className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : isVideo ? (
            <Video className="h-3 w-3 shrink-0 text-[var(--dt-accent-text)]" aria-hidden="true" />
          ) : lower.includes('call') ? (
            <Phone className="h-3 w-3 shrink-0 text-emerald-500" aria-hidden="true" />
          ) : null}
          <span>{message.content}</span>
          <span className="text-[10px] text-[var(--dt-text-muted)]">· {time}</span>
        </div>
      </div>
    );
  }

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

  const bubbleStyle = message.is_announcement
    ? {
        background: 'var(--dt-warning-bg)',
        border: '1px solid var(--dt-warning-border)',
        color: 'var(--dt-warning-text)',
      }
    : isOwn
      ? {
          background: 'var(--dt-accent)',
          color: '#ffffff',
        }
      : {
          background: 'var(--dt-surface)',
          border: '1px solid var(--dt-border)',
          color: 'var(--dt-text)',
        };

  return (
    <div
      className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
      onMouseLeave={() => setReactPickerOpen(false)}
    >
      {!isOwn && (
        <span className="mb-1 px-1 text-[11px] font-medium text-[var(--dt-text-muted)]">
          {senderName}
        </span>
      )}
      <div
        className={`relative max-w-[86%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-xs ${
          isOwn ? 'rounded-br-md' : 'rounded-bl-md'
        }`}
        style={bubbleStyle}
      >
        {message.is_pinned && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
            <Pin className="h-3 w-3" aria-hidden="true" /> Pinned
          </div>
        )}
        {message.forwarded_from_id && !isDeleted && (
          <div className="mb-1 flex items-center gap-1 text-[10px] italic opacity-75">
            <Forward className="h-3 w-3" aria-hidden="true" /> Forwarded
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
              aria-label="Edit message"
              className="rounded-lg bg-black/25 px-2.5 py-1.5 text-xs text-white focus:outline-none"
            />
            <div className="flex justify-end gap-2 text-[11px]">
              <button type="button" onClick={() => setEditing(false)} className="opacity-80 hover:opacity-100">
                Cancel
              </button>
              <button type="button" onClick={submitEdit} className="font-semibold underline">
                Save
              </button>
            </div>
          </div>
        ) : (
          <p className={`whitespace-pre-wrap break-words ${isDeleted ? 'italic opacity-65' : ''}`}>
            {isDeleted ? 'This message was deleted.' : decodeChatNotificationText(message.content)}
          </p>
        )}

        {!isDeleted &&
          (message.attachments ?? []).map((att) => (
            <MessageAttachment
              key={att.id}
              attachment={att}
              inverted={isOwn}
              onDownload={onDownloadAttachment}
            />
          ))}

        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-75">
          {message.edited_at && <span>edited</span>}
          <span>{time}</span>
          {isOwn &&
            (isRead ? (
              <span title="Read" className="inline-flex text-sky-200">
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
          <div
            className="absolute -top-3.5 right-1 z-10 hidden items-center gap-0.5 rounded-lg border p-0.5 shadow-lg group-focus-within:flex group-hover:flex"
            style={{
              background: 'var(--dt-elevated)',
              borderColor: 'var(--dt-border-strong)',
            }}
          >
            {reactPickerOpen ? (
              QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact?.(message.id, emoji);
                    setReactPickerOpen(false);
                  }}
                  aria-label={`React with ${emoji}`}
                  className="rounded px-1 py-0.5 text-xs hover:bg-[var(--dt-surface-hover)]"
                >
                  {emoji}
                </button>
              ))
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setReactPickerOpen(true)}
                  className="dt-icon-btn h-6 w-6"
                  title="React"
                  aria-label="React to message"
                >
                  <Smile className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onReply?.(message)}
                  className="dt-icon-btn h-6 w-6"
                  title="Reply"
                  aria-label="Reply to message"
                >
                  <Reply className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onForward?.(message)}
                  className="dt-icon-btn h-6 w-6"
                  title="Forward"
                  aria-label="Forward message"
                >
                  <Forward className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(message.content)}
                  className="dt-icon-btn h-6 w-6"
                  title="Copy"
                  aria-label="Copy message"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onPin?.(message.id)}
                  className="dt-icon-btn h-6 w-6"
                  title="Pin"
                  aria-label="Pin message"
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
                      className="dt-icon-btn h-6 w-6"
                      title="Edit"
                      aria-label="Edit message"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete?.(message.id)}
                      className="dt-icon-btn h-6 w-6 text-rose-500 hover:text-rose-400"
                      title="Delete"
                      aria-label="Delete message"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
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
              className="rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors"
              style={{
                background: 'var(--dt-surface)',
                borderColor: 'var(--dt-border)',
                color: 'var(--dt-text)',
              }}
            >
              {emoji} {count > 1 ? count : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
