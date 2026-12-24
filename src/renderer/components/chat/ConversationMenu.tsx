import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, BellOff, Check, FolderOpen, MailOpen, MoreVertical, Pin, PinOff } from 'lucide-react';
import type { ChatConversation, ChatNotificationPref } from '@shared/chat';

export interface ConversationPrefsPatch {
  muted?: boolean;
  pinned?: boolean;
  markUnread?: boolean;
  notificationPref?: ChatNotificationPref;
}

const NOTIFICATION_OPTIONS: Array<[ChatNotificationPref, string]> = [
  ['all', 'All messages'], ['mentions', 'Only when I am mentioned'], ['none', 'Nothing'],
];

export function ConversationMenu({
  conversation,
  onChangePrefs,
  onOpenPinned,
  onOpenFiles,
}: {
  conversation: ChatConversation;
  onChangePrefs: (patch: ConversationPrefsPatch) => void;
  onOpenPinned: () => void;
  onOpenFiles: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item = (icon: ReactNode, label: string, action: () => void, checked?: boolean) => (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      onClick={() => { setOpen(false); action(); }}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--dt-text)] hover:bg-[var(--dt-surface-hover)]"
    >
      <span className="flex h-3.5 w-3.5 items-center justify-center text-[var(--dt-text-muted)]">{icon}</span>
      {label}
    </button>
  );
  const pref = conversation.my_notification_pref ?? 'all';

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Conversation options"
        aria-label="Conversation options"
        aria-haspopup="menu"
        aria-expanded={open}
        data-active={open}
        className="dt-icon-btn h-7 w-7"
      >
        <MoreVertical className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl border p-1 shadow-xl"
          style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border-strong)' }}
        >
          {item(<FolderOpen className="h-3.5 w-3.5" />, 'Shared files', onOpenFiles)}
          {item(<Pin className="h-3.5 w-3.5" />, 'Pinned messages', onOpenPinned)}
          <div className="my-1 border-t" style={{ borderColor: 'var(--dt-border)' }} />
          {item(
            conversation.is_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />,
            conversation.is_pinned ? 'Unpin conversation' : 'Pin conversation to top',
            () => onChangePrefs({ pinned: !conversation.is_pinned }),
          )}
          {item(<MailOpen className="h-3.5 w-3.5" />, 'Mark as unread', () => onChangePrefs({ markUnread: true }))}
          {item(
            conversation.is_muted ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />,
            conversation.is_muted ? 'Unmute' : 'Mute',
            () => onChangePrefs({ muted: !conversation.is_muted }),
          )}
          <div className="my-1 border-t" style={{ borderColor: 'var(--dt-border)' }} />
          <p className="px-2 py-1 text-[10px] font-semibold text-[var(--dt-text-muted)]">Notify me about</p>
          {NOTIFICATION_OPTIONS
            .filter(([value]) => value !== 'mentions' || conversation.type === 'group' || pref === 'mentions')
            .map(([value, label]) => (
              <div key={value}>
                {item(pref === value ? <Check className="h-3.5 w-3.5" /> : null, label, () => onChangePrefs({ notificationPref: value }), pref === value)}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
