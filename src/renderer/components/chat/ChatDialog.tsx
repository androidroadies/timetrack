import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** The one dialog used by chat: groups, reports and confirmations. Shows the error when `onSubmit` rejects. */
export function ChatDialog({
  title,
  icon,
  submitLabel,
  busyLabel = 'Saving…',
  danger = false,
  submitDisabled = false,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  icon?: ReactNode;
  submitLabel: string;
  busyLabel?: string;
  danger?: boolean;
  submitDisabled?: boolean;
  onSubmit: () => Promise<void> | void;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!formRef.current?.contains(document.activeElement)) formRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
      if (e.key !== 'Tab' || !formRef.current) return;
      const items = [...formRef.current.querySelectorAll<HTMLElement>('button, input, textarea, select')]
        .filter((el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || !formRef.current.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || submitDisabled) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <form
        ref={formRef}
        tabIndex={-1}
        onSubmit={(e) => void submit(e)}
        className="flex max-h-full w-full max-w-md flex-col rounded-2xl border p-4 text-[var(--dt-text)] shadow-2xl focus:outline-none"
        style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
      >
        <div className="mb-3 flex items-center justify-between border-b pb-2.5" style={{ borderColor: 'var(--dt-border)' }}>
          <div className="flex min-w-0 items-center gap-2">
            {icon && (
              <div
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
              >
                {icon}
              </div>
            )}
            <h3 id={titleId} className="truncate text-sm font-semibold">{title}</h3>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="dt-icon-btn h-7 w-7">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto text-xs">{children}</div>
        {error && <ChatNotice tone="danger" className="mt-3">{error}</ChatNotice>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="dt-btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || submitDisabled}
            className={`${danger ? 'dt-btn-danger' : 'dt-btn-primary'} rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50`}
          >
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ChatNotice({
  tone,
  icon,
  className = '',
  children,
}: {
  tone: 'danger' | 'warning' | 'info';
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const style = tone === 'info'
    ? { background: 'var(--dt-elevated)', borderColor: 'var(--dt-border)', color: 'var(--dt-text-secondary)' }
    : { background: `var(--dt-${tone}-bg)`, borderColor: `var(--dt-${tone}-border)`, color: `var(--dt-${tone}-text)` };
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs ${className}`}
      style={style}
    >
      {icon}
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}
