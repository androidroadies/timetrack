import { useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { Megaphone, Paperclip, Send, Smile, X } from 'lucide-react';
import { MAX_CHAT_MESSAGE_LENGTH, decodeChatText, sanitizeChatText, type ChatEmployee, type ChatReplyPreview } from '@shared/chat';
import { EmojiPicker } from './EmojiPicker';
import { EmployeeAvatar } from './EmployeeAvatar';

/** The "@name" being typed right before the cursor, if any. */
function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const match = /(?:^|\s)@([^\s@]{0,40})$/.exec(text.slice(0, cursor));
  return match ? { start: cursor - match[1]!.length - 1, query: match[1]!.toLowerCase() } : null;
}

export function MessageComposer({
  initialText = '',
  onDraftChange,
  mentionable = [],
  replyTo,
  onClearReply,
  onSend,
  onSelectFiles,
  onTyping,
  canAnnounce = false,
  canShareFiles = true,
  disabledReason,
}: {
  initialText?: string;
  onDraftChange?: (text: string) => void;
  mentionable?: ChatEmployee[];
  replyTo: ChatReplyPreview | null;
  onClearReply: () => void;
  onSend: (text: string, opts: { mentions: string[]; isAnnouncement: boolean }) => void;
  onSelectFiles: (files: FileList | File[]) => void;
  onTyping?: () => void;
  canAnnounce?: boolean;
  canShareFiles?: boolean;
  /** When set, nothing can be sent and the reason is shown in place of the input. */
  disabledReason?: string | null;
}) {
  const [text, setText] = useState(initialText);
  const [cursor, setCursor] = useState(initialText.length);
  const [showEmoji, setShowEmoji] = useState(false);
  const [announce, setAnnounce] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionsClosed, setMentionsClosed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const nextCursorRef = useRef<number | null>(null);

  const mention = mentionsClosed ? null : mentionAt(text, cursor);
  const suggestions = useMemo(() => {
    if (!mention) return [];
    return mentionable.filter((e) =>
      e.name.toLowerCase().split(/\s+/).some((part) => part.startsWith(mention.query)) ||
      e.email.toLowerCase().startsWith(mention.query)).slice(0, 6);
  }, [mention, mentionable]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 120)}px`;
    if (nextCursorRef.current !== null) {
      input.focus();
      input.setSelectionRange(nextCursorRef.current, nextCursorRef.current);
      nextCursorRef.current = null;
    }
  }, [text]);

  function change(next: string, nextCursor: number) {
    setText(next);
    setCursor(nextCursor);
    setMentionIndex(0);
    setMentionsClosed(false);
    onDraftChange?.(next);
  }

  function insert(value: string, from: number, to: number) {
    nextCursorRef.current = from + value.length;
    change(text.slice(0, from) + value + text.slice(to), from + value.length);
  }

  function pickMention(employee: ChatEmployee) {
    if (mention) insert(`@${employee.name} `, mention.start, cursor);
  }

  // Counted the way the server stores it, so a long message is never cut off silently
  const tooLong = sanitizeChatText(text).length > MAX_CHAT_MESSAGE_LENGTH;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || tooLong || disabledReason) return;
    const lower = trimmed.toLowerCase();
    onSend(trimmed, {
      mentions: mentionable.filter((m) => lower.includes(`@${m.name.toLowerCase()}`)).map((m) => m.email),
      isAnnouncement: announce && canAnnounce,
    });
    change('', 0);
    setShowEmoji(false);
    setAnnounce(false);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (suggestions.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(suggestions[mentionIndex] ?? suggestions[0]!);
        return;
      }
      if (e.key === 'Escape') {
        setMentionsClosed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) submit(e);
  }

  function handlePaste(e: ClipboardEvent) {
    if (!canShareFiles || e.clipboardData.files.length === 0) return;
    e.preventDefault();
    onSelectFiles(e.clipboardData.files);
  }

  if (disabledReason) {
    return (
      <p
        role="status"
        className="shrink-0 border-t px-3 py-3 text-center text-xs text-[var(--dt-text-secondary)]"
        style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
      >
        {disabledReason}
      </p>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="relative shrink-0 border-t p-2.5"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Mention a colleague"
          className="absolute bottom-full left-2.5 right-2.5 z-20 mb-1 rounded-xl border p-1 shadow-lg"
          style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border-strong)' }}
        >
          {suggestions.map((e, i) => (
            <li
              key={e.email}
              role="option"
              aria-selected={i === mentionIndex}
              onMouseDown={(event) => { event.preventDefault(); pickMention(e); }}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-[var(--dt-text)] hover:bg-[var(--dt-surface-hover)]"
              style={i === mentionIndex ? { background: 'var(--dt-accent-soft)' } : undefined}
            >
              <EmployeeAvatar name={e.name} size="sm" /> <span className="truncate">{e.name}</span>
            </li>
          ))}
        </ul>
      )}

      {replyTo && (
        <div
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border-l-2 px-2.5 py-1.5 text-[11px] text-[var(--dt-text-secondary)]"
          style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-accent)' }}
        >
          <span className="min-w-0">
            <span className="block truncate font-semibold">Replying to {replyTo.sender_name}</span>
            <span className="block truncate">{decodeChatText(replyTo.preview ?? '')}</span>
          </span>
          <button type="button" onClick={onClearReply} aria-label="Cancel reply" className="dt-icon-btn h-5 w-5">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showEmoji && (
        <EmojiPicker
          onPick={(emoji) => insert(emoji, inputRef.current?.selectionStart ?? text.length, inputRef.current?.selectionEnd ?? text.length)}
        />
      )}
      {announce && canAnnounce && (
        <p className="mb-1.5 text-[11px] text-[var(--dt-warning-text)]">This will be posted as an announcement to the whole group.</p>
      )}
      {tooLong && (
        <p role="alert" className="mb-1.5 text-[11px] text-[var(--dt-danger-text)]">
          This message is too long. The limit is {MAX_CHAT_MESSAGE_LENGTH.toLocaleString()} characters.
        </p>
      )}

      <div className="flex items-end gap-1">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          aria-label="Choose files to share"
          onChange={(e) => {
            if (e.target.files?.length) onSelectFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        {canShareFiles && (
          <button type="button" onClick={() => fileInputRef.current?.click()} title="Attach files" aria-label="Attach files" className="dt-icon-btn h-8 w-8 shrink-0">
            <Paperclip className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowEmoji((v) => !v)}
          title="Emoji"
          aria-label="Emoji"
          aria-expanded={showEmoji}
          data-active={showEmoji}
          className="dt-icon-btn h-8 w-8 shrink-0"
        >
          <Smile className="h-4 w-4" />
        </button>
        {canAnnounce && (
          <button
            type="button"
            onClick={() => setAnnounce((v) => !v)}
            title="Post as announcement"
            aria-label="Post as announcement"
            aria-pressed={announce}
            data-active={announce}
            className="dt-icon-btn h-8 w-8 shrink-0"
          >
            <Megaphone className="h-4 w-4" />
          </button>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => {
            change(e.target.value, e.target.selectionStart);
            if (e.target.value.trim()) onTyping?.();
          }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder="Write a message…"
          aria-label="Message"
          title="Enter to send, Shift+Enter for a new line"
          className="dt-input min-h-[34px] flex-1 resize-none px-3 py-2 text-xs leading-snug"
        />
        <button
          type="submit"
          disabled={!text.trim() || tooLong}
          title="Send message"
          aria-label="Send message"
          className="dt-btn-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-xl disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
    </form>
  );
}
