import { memo, useState, type ReactNode } from 'react';
import {
  AlertCircle, Check, CheckCheck, Clock, Copy, Flag, Forward, Megaphone, Pencil, Phone, PhoneMissed, Pin, PinOff,
  Reply, Smile, Trash2, Video,
} from 'lucide-react';
import { decodeChatText, type ChatAttachment, type ChatMessage } from '@shared/chat';
import { MessageAttachment } from './MessageAttachment';
import { messageTime } from './chatFormat';

const QUICK_REACTIONS = ['👍', '✅', '❤️', '😂', '🎉', '👀', '🙏'];

export interface MessageActions {
  onReply: (message: ChatMessage) => void;
  onEdit: (messageId: string, nextContent: string) => void;
  onForward: (message: ChatMessage) => void;
  onReact: (messageId: string, emoji: string) => void;
  onDelete: (message: ChatMessage) => void;
  onPin: (messageId: string, pinned: boolean) => void;
  onReport: (message: ChatMessage) => void;
  onRetry: (clientMessageId: string) => void;
  onDiscard: (clientMessageId: string) => void;
  onOpenReply: (message: ChatMessage) => void;
  onDownloadAttachment: (attachment: ChatAttachment) => void;
}

function DeliveryStatus({ message, recipientCount }: { message: ChatMessage; recipientCount: number }) {
  if (message.local_status) {
    const label = message.local_status === 'sending' ? 'Sending' : message.local_status === 'waiting' ? 'Waiting for connection' : 'Not sent';
    const Icon = message.local_status === 'failed' ? AlertCircle : Clock;
    return <span title={label} aria-label={label} className="inline-flex"><Icon className="h-3 w-3" /></span>;
  }
  const others = (message.receipts ?? []).filter((r) => r.employee_id !== message.sender_id);
  const read = others.filter((r) => r.read_at).length;
  const delivered = others.filter((r) => r.delivered_at).length;
  // In a group the tick changes only when everyone has it; the tooltip shows how far along it is
  const all = (count: number) => recipientCount > 0 && count >= recipientCount;
  const detail = recipientCount > 1 ? ` (read by ${Math.min(read, recipientCount)} of ${recipientCount})` : '';
  const label = (all(read) ? 'Read' : all(delivered) ? 'Delivered' : 'Sent') + detail;
  return (
    <span title={label} aria-label={label} className={`inline-flex ${all(read) ? 'text-sky-200' : ''}`}>
      {all(delivered) ? <CheckCheck className="h-3 w-3" /> : <Check className="h-3 w-3" />}
    </span>
  );
}

function SystemMessage({ message }: { message: ChatMessage }) {
  const lower = message.content.toLowerCase();
  const isMissed = lower.includes('missed') || lower.includes('declined');
  const Icon = isMissed ? PhoneMissed : lower.includes('video') ? Video : lower.includes('call') ? Phone : null;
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
        {Icon && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
        <span>{decodeChatText(message.content)}</span>
        <span className="text-[10px] text-[var(--dt-text-muted)]">· {messageTime(message.created_at)}</span>
      </div>
    </div>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  currentUserId,
  recipientCount,
  highlighted = false,
  readOnly = false,
  canDeleteOthers = false,
  actions,
}: {
  message: ChatMessage;
  currentUserId: string;
  /** How many other people should receive this message. */
  recipientCount: number;
  highlighted?: boolean;
  readOnly?: boolean;
  /** Group owners and admins may remove other people's messages. */
  canDeleteOthers?: boolean;
  actions: MessageActions;
}) {
  const [editing, setEditing] = useState(false);
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const isOwn = message.sender_id.toLowerCase() === currentUserId;
  const isDeleted = Boolean(message.deleted_at);
  const isLocal = Boolean(message.local_status);
  const text = decodeChatText(message.content);
  const attachments = message.attachments ?? [];
  // A file without a caption uses its own name as the text; showing both would repeat it
  const showText = isDeleted || !(attachments.length === 1 && (text === attachments[0]!.file_name || !text));

  if (message.message_type === 'system' && !isDeleted) return <SystemMessage message={message} />;

  const reactions = new Map<string, string[]>();
  for (const r of message.reactions ?? []) reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.employee_id]);

  function submitEdit() {
    const clean = draft.trim();
    if (clean && clean !== text) actions.onEdit(message.id, clean);
    setEditing(false);
  }

  const bubbleStyle = message.is_announcement
    ? { background: 'var(--dt-warning-bg)', border: '1px solid var(--dt-warning-border)', color: 'var(--dt-warning-text)' }
    : isOwn
      ? { background: 'var(--dt-accent)', color: '#ffffff' }
      : { background: 'var(--dt-surface)', border: '1px solid var(--dt-border)', color: 'var(--dt-text)' };

  const action = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={`${label} message`}
      className={`dt-icon-btn h-6 w-6 ${danger ? 'text-rose-500 hover:text-rose-400' : ''}`}
    >
      {icon}
    </button>
  );

  return (
    <div
      id={`chat-message-${message.id}`}
      className={`group flex flex-col rounded-lg transition-colors duration-700 ${isOwn ? 'items-end' : 'items-start'}`}
      style={highlighted ? { background: 'var(--dt-accent-soft)' } : undefined}
      onMouseLeave={() => setReactPickerOpen(false)}
    >
      {!isOwn && (
        <span className="mb-1 px-1 text-[11px] font-medium text-[var(--dt-text-muted)]">{message.sender?.name ?? message.sender_id}</span>
      )}
      <div
        className={`relative min-w-[72px] max-w-[86%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-xs ${
          isOwn ? 'rounded-br-md' : 'rounded-bl-md'
        } ${isLocal ? 'opacity-80' : ''}`}
        style={bubbleStyle}
      >
        {message.is_announcement && !isDeleted && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold"><Megaphone className="h-3 w-3" aria-hidden="true" /> Announcement</div>
        )}
        {message.is_pinned && !isDeleted && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold opacity-80"><Pin className="h-3 w-3" aria-hidden="true" /> Pinned</div>
        )}
        {message.forwarded_from_id && !isDeleted && (
          <div className="mb-1 flex items-center gap-1 text-[10px] italic opacity-75"><Forward className="h-3 w-3" aria-hidden="true" /> Forwarded</div>
        )}
        {message.reply_to && !isDeleted && (
          <button
            type="button"
            disabled={message.reply_to.preview === null}
            onClick={() => actions.onOpenReply(message)}
            className="mb-1.5 block w-full rounded-md border-l-2 border-current bg-black/10 px-2 py-1 text-left text-[11px] opacity-85"
          >
            {message.reply_to.preview === null ? <em>Original message is not available</em> : (
              <>
                <span className="block truncate font-semibold">{message.reply_to.sender_name}</span>
                <span className="block truncate">{decodeChatText(message.reply_to.preview)}</span>
              </>
            )}
          </button>
        )}

        {editing ? (
          <div className="flex flex-col gap-1.5">
            <textarea
              value={draft}
              rows={Math.min(6, draft.split('\n').length + 1)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submitEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }}
              autoFocus
              aria-label="Edit message"
              className="w-56 max-w-full resize-none rounded-lg bg-black/25 px-2.5 py-1.5 text-xs text-white focus:outline-none"
            />
            <div className="flex justify-end gap-2 text-[11px]">
              <button type="button" onClick={() => setEditing(false)} className="opacity-80 hover:opacity-100">Cancel</button>
              <button type="button" onClick={submitEdit} className="font-semibold underline">Save</button>
            </div>
          </div>
        ) : showText && (
          <p className={`select-text whitespace-pre-wrap break-words ${isDeleted ? 'italic opacity-65' : ''}`}>
            {isDeleted ? 'This message was deleted.' : text}
          </p>
        )}

        {!isDeleted && attachments.map((att) => (
          <MessageAttachment key={att.id} attachment={att} inverted={isOwn} onDownload={actions.onDownloadAttachment} />
        ))}

        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-75">
          {message.edited_at && !isDeleted && <span>edited</span>}
          <time dateTime={message.created_at} title={new Date(message.created_at).toLocaleString()}>{messageTime(message.created_at)}</time>
          {isOwn && !isDeleted && <DeliveryStatus message={message} recipientCount={recipientCount} />}
        </div>

        {!isDeleted && !editing && !isLocal && !readOnly && (
          <div
            className={`absolute -top-3.5 z-10 hidden items-center gap-0.5 rounded-lg border p-0.5 shadow-lg group-focus-within:flex group-hover:flex ${isOwn ? 'right-1' : 'left-1'}`}
            style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border-strong)' }}
          >
            {reactPickerOpen ? QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => { actions.onReact(message.id, emoji); setReactPickerOpen(false); }}
                aria-label={`React with ${emoji}`}
                className="rounded px-1 py-0.5 text-xs hover:bg-[var(--dt-surface-hover)]"
              >
                {emoji}
              </button>
            )) : (
              <>
                {action('React to', <Smile className="h-3 w-3" />, () => setReactPickerOpen(true))}
                {action('Reply to', <Reply className="h-3 w-3" />, () => actions.onReply(message))}
                {action('Forward', <Forward className="h-3 w-3" />, () => actions.onForward(message))}
                {text && action('Copy', <Copy className="h-3 w-3" />, () => void navigator.clipboard?.writeText(text))}
                {action(
                  message.is_pinned ? 'Unpin' : 'Pin',
                  message.is_pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />,
                  () => actions.onPin(message.id, !message.is_pinned),
                )}
                {isOwn && message.message_type !== 'file' && action('Edit', <Pencil className="h-3 w-3" />, () => { setDraft(text); setEditing(true); })}
                {!isOwn && action('Report', <Flag className="h-3 w-3" />, () => actions.onReport(message))}
                {(isOwn || canDeleteOthers) && action('Delete', <Trash2 className="h-3 w-3" />, () => actions.onDelete(message), true)}
              </>
            )}
          </div>
        )}
      </div>

      {message.local_status === 'failed' && (
        <div role="alert" className="mt-1 flex max-w-[86%] flex-wrap items-center justify-end gap-x-2 px-1 text-[11px] text-[var(--dt-danger-text)]">
          <span className="break-words">Not sent. {message.local_error}</span>
          <button type="button" onClick={() => actions.onRetry(message.client_message_id)} className="font-semibold underline">Try again</button>
          <button type="button" onClick={() => actions.onDiscard(message.client_message_id)} className="underline">Discard</button>
        </div>
      )}

      {reactions.size > 0 && !isDeleted && (
        <div className="mt-1 flex flex-wrap gap-1 px-1">
          {[...reactions.entries()].map(([emoji, people]) => {
            const mine = people.includes(currentUserId);
            return (
              <button
                key={emoji}
                type="button"
                disabled={readOnly}
                onClick={() => actions.onReact(message.id, emoji)}
                aria-pressed={mine}
                aria-label={`${emoji}, ${people.length}`}
                className="rounded-full border px-2 py-0.5 text-[10px] font-medium text-[var(--dt-text)]"
                style={{
                  background: mine ? 'var(--dt-accent-soft)' : 'var(--dt-surface)',
                  borderColor: mine ? 'var(--dt-accent)' : 'var(--dt-border)',
                }}
              >
                {emoji} {people.length > 1 ? people.length : ''}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
