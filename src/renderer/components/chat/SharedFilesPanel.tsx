import { Download, FileText, X } from 'lucide-react';
import type { ChatAttachment } from '@shared/chat';

export function SharedFilesPanel({
  attachments,
  onClose,
  onDownload,
}: {
  attachments: ChatAttachment[];
  onClose: () => void;
  onDownload?: (att: ChatAttachment) => void;
}) {
  return (
    <div className="flex h-full w-64 flex-col border-l border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
        <span className="text-xs font-semibold text-zinc-100">Shared Files ({attachments.length})</span>
        <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:text-zinc-100">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {attachments.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500">No shared files yet.</p>
        ) : (
          attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-sky-400" />
                <span className="truncate text-zinc-200">{att.file_name}</span>
              </div>
              <button
                type="button"
                onClick={() => onDownload?.(att)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
