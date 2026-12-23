import { Paperclip, Send, Smile, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    setText('');
    setShowEmoji(false);
    await onSend(trimmed);
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="border-t border-zinc-800 bg-zinc-950 p-2.5">
      {replyTo && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-300">
          <span className="truncate">Replying to: {replyTo.content}</span>
          <button type="button" onClick={onClearReply} className="text-zinc-500 hover:text-zinc-200">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showEmoji && (
        <div className="mb-2 flex gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 p-1.5">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => setText((prev) => `${prev}${emoji}`)}
              className="rounded px-1.5 py-0.5 text-sm hover:bg-zinc-800"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5">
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
          className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 disabled:opacity-50"
        >
          <Paperclip className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowEmoji((v) => !v)}
          disabled={disabled}
          title="Emoji"
          className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 disabled:opacity-50"
        >
          <Smile className="h-4 w-4" />
        </button>
        <input
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onTyping?.();
          }}
          placeholder="Write a message…"
          disabled={disabled}
          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!text.trim() || disabled}
          title="Send"
          className="rounded-xl bg-sky-500 p-2 text-black hover:bg-sky-400 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
