import { Download, FileText, FolderOpen, X } from 'lucide-react';
import type { ChatAttachment } from '@shared/chat';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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
    <div
      className="flex h-full w-64 max-w-full shrink-0 flex-col border-l"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-2.5"
        style={{ borderColor: 'var(--dt-border)' }}
      >
        <span className="text-xs font-semibold text-[var(--dt-text)]">Shared Files ({attachments.length})</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close shared files panel"
          className="dt-icon-btn h-6 w-6"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {attachments.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl border"
              style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
            >
              <FolderOpen className="h-4 w-4 text-[var(--dt-text-muted)]" aria-hidden="true" />
            </div>
            <p className="text-xs text-[var(--dt-text-muted)]">No shared files yet.</p>
          </div>
        ) : (
          attachments.map((att) => {
            const sizeLabel = formatBytes(att.file_size);
            return (
              <div
                key={att.id}
                className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors hover:bg-[var(--dt-surface-hover)]"
                style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-[var(--dt-accent-text)]" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[var(--dt-text)]">{att.file_name}</p>
                    {sizeLabel && <p className="text-[10px] text-[var(--dt-text-muted)]">{sizeLabel}</p>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDownload?.(att)}
                  title={`Download ${att.file_name}`}
                  aria-label={`Download ${att.file_name}`}
                  className="dt-icon-btn h-7 w-7 shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
