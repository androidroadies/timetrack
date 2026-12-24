import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { ChatAttachment, ChatSharedFile } from '@shared/chat';
import { parseChatError } from '@shared/chatErrors';
import { MessageAttachment } from './MessageAttachment';
import { PanelMessage, SidePanel } from './SidePanel';
import { shortTimestamp } from './chatFormat';

export function SharedFilesPanel({
  conversationId,
  refreshKey,
  loadFiles,
  onClose,
  onDownload,
}: {
  conversationId: string;
  /** Changes when the conversation gets a new message, so a newly shared file appears. */
  refreshKey: string | null;
  loadFiles: (conversationId: string, query: string, before?: string) => Promise<{ results: ChatSharedFile[]; hasMore: boolean }>;
  onClose: () => void;
  onDownload: (att: ChatAttachment) => void;
}) {
  const [query, setQuery] = useState('');
  const [files, setFiles] = useState<ChatSharedFile[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      loadFiles(conversationId, query.trim())
        .then((res) => {
          if (!current) return;
          setFiles(res.results);
          setHasMore(res.hasMore);
          setError('');
        })
        .catch((err) => { if (current) setError(parseChatError(err, 'Could not load files').message); });
    }, query ? 300 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [conversationId, loadFiles, query, refreshKey]);

  async function loadMore() {
    const last = files?.[files.length - 1];
    if (!last) return;
    try {
      const res = await loadFiles(conversationId, query.trim(), last.created_at);
      setFiles((prev) => [...(prev ?? []), ...res.results]);
      setHasMore(res.hasMore);
    } catch (err) {
      setError(parseChatError(err, 'Could not load files').message);
    }
  }

  return (
    <SidePanel title="Shared files" onClose={onClose}>
      <div className="relative p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]" aria-hidden="true" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by file name…"
          aria-label="Search shared files"
          className="dt-input w-full py-1.5 pl-8 pr-2 text-xs"
        />
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {error && <PanelMessage>{error}</PanelMessage>}
        {!error && files === null && <PanelMessage>Loading files…</PanelMessage>}
        {!error && files?.length === 0 && (
          <PanelMessage>{query.trim() ? 'No files match your search.' : 'No shared files yet.'}</PanelMessage>
        )}
        {files?.map((file) => (
          <div key={file.id}>
            <MessageAttachment attachment={file} onDownload={onDownload} />
            <p className="truncate px-1 pt-0.5 text-[10px] text-[var(--dt-text-muted)]">
              {file.uploader_name} · {shortTimestamp(file.created_at)}
            </p>
          </div>
        ))}
        {hasMore && (
          <button type="button" onClick={() => void loadMore()} className="dt-btn-secondary w-full rounded-lg py-1 text-[11px]">
            Show older files
          </button>
        )}
      </div>
    </SidePanel>
  );
}
