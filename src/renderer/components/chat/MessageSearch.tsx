import { useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { decodeChatText, type ChatSearchResult } from '@shared/chat';
import { parseChatError } from '@shared/chatErrors';
import { shortTimestamp } from './chatFormat';

export type SearchMessages = (
  query: string, conversationId?: string, before?: string,
) => Promise<{ results: ChatSearchResult[]; hasMore: boolean }>;

/** Runs the search on the server, so it covers the whole history and not only what is loaded. */
export function useMessageSearch(search: SearchMessages, rawQuery: string, conversationId?: string) {
  const query = rawQuery.trim();
  const [state, setState] = useState<{ query: string; results: ChatSearchResult[]; hasMore: boolean; error: string }>(
    { query: '', results: [], hasMore: false, error: '' },
  );
  const active = query.length >= 2;
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = window.setTimeout(() => {
      search(query, conversationId)
        .then((res) => { if (current) setState({ query, results: res.results, hasMore: res.hasMore, error: '' }); })
        .catch((err) => { if (current) setState({ query, results: [], hasMore: false, error: parseChatError(err, 'Search failed').message }); });
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [active, conversationId, query, search]);

  const ready = active && state.query === query;
  return {
    active,
    loading: active && !ready,
    results: ready ? state.results : [],
    hasMore: ready && state.hasMore,
    error: ready ? state.error : '',
    loadMore: async () => {
      const last = state.results[state.results.length - 1];
      if (!last) return;
      try {
        const res = await search(query, conversationId, last.created_at);
        setState((prev) => (prev.query === query ? { ...prev, results: [...prev.results, ...res.results], hasMore: res.hasMore } : prev));
      } catch (err) {
        setState((prev) => ({ ...prev, error: parseChatError(err, 'Search failed').message }));
      }
    },
  };
}

export function SearchResultList({
  search,
  titleOf,
  onOpen,
}: {
  search: ReturnType<typeof useMessageSearch>;
  titleOf?: (conversationId: string) => string;
  onOpen: (result: ChatSearchResult) => void;
}) {
  return (
    <div className="space-y-0.5">
      {search.loading && (
        <p className="flex items-center gap-1.5 px-2 py-2 text-[11px] text-[var(--dt-text-muted)]">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Searching…
        </p>
      )}
      {search.error && <p role="alert" className="px-2 py-2 text-[11px] text-[var(--dt-danger-text)]">{search.error}</p>}
      {!search.loading && !search.error && search.results.length === 0 && (
        <p className="px-2 py-2 text-[11px] text-[var(--dt-text-muted)]">No messages found.</p>
      )}
      {search.results.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpen(r)}
          className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-[var(--dt-surface-hover)]"
        >
          <span className="flex justify-between gap-2 text-[10px] text-[var(--dt-text-muted)]">
            <span className="truncate">{titleOf ? `${r.sender_name} · ${titleOf(r.conversation_id)}` : r.sender_name}</span>
            <span className="shrink-0">{shortTimestamp(r.created_at)}</span>
          </span>
          <span className="line-clamp-2 break-words text-xs text-[var(--dt-text)]">{decodeChatText(r.content)}</span>
        </button>
      ))}
      {search.hasMore && (
        <button type="button" onClick={() => void search.loadMore()} className="dt-btn-ghost w-full rounded-lg py-1 text-[11px]">
          Show more
        </button>
      )}
    </div>
  );
}

export function MessageSearch({
  conversationId,
  search,
  onOpen,
  onClose,
}: {
  conversationId: string;
  search: SearchMessages;
  onOpen: (result: ChatSearchResult) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const results = useMessageSearch(search, query, conversationId);
  return (
    <div className="border-b" style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}>
      <div className="flex items-center gap-2 px-3 py-1.5">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--dt-text-muted)]" aria-hidden="true" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
          placeholder="Search this conversation…"
          aria-label="Search this conversation"
          autoFocus
          className="flex-1 bg-transparent text-xs text-[var(--dt-text)] placeholder:text-[var(--dt-text-muted)] focus:outline-none"
        />
        <button type="button" onClick={onClose} aria-label="Close message search" className="dt-icon-btn h-6 w-6">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {results.active && (
        <div className="max-h-52 overflow-y-auto border-t p-1.5" style={{ borderColor: 'var(--dt-border)' }}>
          <SearchResultList search={results} onOpen={onOpen} />
        </div>
      )}
    </div>
  );
}
