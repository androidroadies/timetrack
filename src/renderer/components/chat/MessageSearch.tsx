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
    <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900/90 px-3 py-1.5">
      <Search className="h-3.5 w-3.5 text-zinc-400" />
      <input
        type="text"
        value={query}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search in conversation…"
        autoFocus
        className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
      />
      {query && <span className="text-[11px] text-zinc-400">{resultCount} matches</span>}
      <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:text-zinc-100">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
