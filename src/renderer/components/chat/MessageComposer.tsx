import { Paperclip, Send, Smile, X } from 'lucide-react';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ChatMessage } from '@shared/chat';

const QUICK_EMOJIS = ['👍', '✅', '🎉', '❤️', '🙏', '👀'];

export function MessageComposer({
  replyTo,
  onClearReply,
  onSend,
  onSelectFiles,
  onTyping,
  disabled,
}: {
  replyTo: ChatMessage | null;
  onClearReply: () => void;
  onSend: (text: string) => Promise<void> | void;
  onSelectFiles: (files: FileList) => void;
  onTyping?: () => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function submitMessage() {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    setText('');
    setShowEmoji(false);
    await onSend(trimmed);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitMessage();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 border-t p-2.5"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      {replyTo && (
        <div
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            background: 'var(--dt-elevated)',
            borderColor: 'var(--dt-border)',
            color: 'var(--dt-text-secondary)',
          }}
        >
          <span className="truncate">Replying to: {replyTo.content}</span>
          <button
            type="button"
            onClick={onClearReply}
            aria-label="Cancel reply"
            className="dt-icon-btn h-5 w-5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showEmoji && (
        <div
          className="mb-2 flex gap-1 rounded-lg border p-1.5"
          style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border)' }}
        >
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => setText((prev) => `${prev}${emoji}`)}
              aria-label={`Insert ${emoji}`}
              className="rounded px-1.5 py-0.5 text-sm hover:bg-[var(--dt-surface-hover)]"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-end gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onSelectFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled}
          title="Attach file"
          aria-label="Attach file"
          className="dt-icon-btn h-8 w-8 shrink-0 disabled:opacity-40"
        >
          <Paperclip className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowEmoji((v) => !v)}
          disabled={disabled}
          title="Emoji"
          aria-label="Toggle emoji picker"
          data-active={showEmoji}
          className="dt-icon-btn h-8 w-8 shrink-0 disabled:opacity-40"
        >
          <Smile className="h-4 w-4" />
        </button>
        <textarea
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onTyping?.();
          }}
          onKeyDown={handleKeyDown}
          placeholder="Write a message… (Enter to send)"
          aria-label="Message input"
          disabled={disabled}
          className="dt-input max-h-24 min-h-[34px] flex-1 resize-none px-3 py-2 text-xs leading-snug disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!text.trim() || disabled}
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
