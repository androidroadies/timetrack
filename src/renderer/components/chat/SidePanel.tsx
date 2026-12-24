import type { ReactNode } from 'react';
import { X } from 'lucide-react';

/** Frame shared by the group details, shared files and pinned messages panels. */
export function SidePanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex h-full w-72 max-w-full shrink-0 flex-col border-l"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      <div className="flex items-center justify-between border-b px-3 py-2.5" style={{ borderColor: 'var(--dt-border)' }}>
        <span className="truncate text-xs font-semibold text-[var(--dt-text)]">{title}</span>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="dt-icon-btn h-6 w-6">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {children}
    </section>
  );
}

export function PanelMessage({ children }: { children: ReactNode }) {
  return <p className="px-3 py-8 text-center text-xs text-[var(--dt-text-muted)]">{children}</p>;
}
