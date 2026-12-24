const GROUPS: Array<[string, string[]]> = [
  ['Smileys', ['😀', '😄', '😁', '😂', '🤣', '😊', '🙂', '😉', '😍', '😘', '😎', '🤩', '🤔', '🤨', '😐', '😅', '😬', '🙄', '😴', '😢', '😭', '😡', '🤯', '😱', '🥳', '🤗', '🤫', '🤒']],
  ['Gestures', ['👍', '👎', '👌', '✌️', '🤞', '🤝', '👏', '🙌', '🙏', '💪', '👋', '✋', '👉', '👈', '👆', '👇', '👀', '🫡']],
  ['Work', ['✅', '❌', '⚠️', '❓', '❗', '💡', '📌', '📎', '📅', '⏰', '📈', '📉', '📝', '📣', '💻', '📞', '🔒', '🔧', '🚀', '🎯', '🏆', '☕']],
  ['Hearts and party', ['❤️', '🧡', '💛', '💚', '💙', '💜', '💯', '🔥', '⭐', '✨', '🎉', '🎊', '🎂', '🌸', '🌟', '☀️']],
];

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  return (
    <div
      role="group"
      aria-label="Emoji"
      className="mb-2 max-h-40 overflow-y-auto rounded-lg border p-2"
      style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border)' }}
    >
      {GROUPS.map(([name, emojis]) => (
        <div key={name} className="mb-1.5 last:mb-0">
          <p className="px-1 text-[10px] font-semibold text-[var(--dt-text-muted)]">{name}</p>
          <div className="flex flex-wrap">
            {emojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onPick(emoji)}
                aria-label={`Insert ${emoji}`}
                className="h-7 w-7 rounded text-base leading-none hover:bg-[var(--dt-surface-hover)]"
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
