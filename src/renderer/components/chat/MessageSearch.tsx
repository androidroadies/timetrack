import { Search, X } from 'lucide-react';

export function MessageSearch({
  query,
  onChange,
  onClose,
  resultCount,
}: {
  query: string;
  onChange: (q: string) => void;
  onClose: () => void;
  resultCount: number;
}) {
  return (
    <div
      className="flex items-center gap-2 border-b px-3 py-1.5"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
    >
      <Search className="h-3.5 w-3.5 shrink-0 text-[var(--dt-text-muted)]" aria-hidden="true" />
      <input
        type="text"
        value={query}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search in conversation…"
        aria-label="Search in conversation"
        autoFocus
        className="flex-1 bg-transparent text-xs text-[var(--dt-text)] placeholder:text-[var(--dt-text-muted)] focus:outline-none"
      />
      {query && (
        <span className="text-[11px] text-[var(--dt-text-muted)]">
          {resultCount} {resultCount === 1 ? 'match' : 'matches'}
        </span>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close message search"
        className="dt-icon-btn h-6 w-6"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
