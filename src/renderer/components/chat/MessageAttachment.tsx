import { Download, FileText } from 'lucide-react';
import type { ChatAttachment } from '@shared/chat';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageAttachment({
  attachment,
  inverted = false,
  onDownload,
}: {
  attachment: ChatAttachment;
  inverted?: boolean;
  onDownload?: (attachment: ChatAttachment) => void;
}) {
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(attachment.file_ext.toLowerCase());

  return (
    <div
      className="mt-2 overflow-hidden rounded-xl border"
      style={
        inverted
          ? {
              background: 'rgba(0, 0, 0, 0.22)',
              borderColor: 'rgba(255, 255, 255, 0.2)',
            }
          : {
              background: 'var(--dt-elevated)',
              borderColor: 'var(--dt-border)',
            }
      }
    >
      {isImage && attachment.signed_url && (
        <img
          src={attachment.signed_url}
          alt={attachment.file_name}
          className="max-h-44 w-full object-cover"
          loading="lazy"
        />
      )}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <FileText
            className={`h-4 w-4 shrink-0 ${inverted ? 'text-white/90' : 'text-[var(--dt-accent-text)]'}`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className={`truncate font-medium ${inverted ? 'text-white' : 'text-[var(--dt-text)]'}`}>
              {attachment.file_name}
            </p>
            <p className={`text-[10px] ${inverted ? 'text-white/75' : 'text-[var(--dt-text-muted)]'}`}>
              {formatBytes(attachment.file_size)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDownload?.(attachment)}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
            inverted
              ? 'text-white/85 hover:bg-white/15 hover:text-white'
              : 'dt-icon-btn'
          }`}
          title="Download attachment"
          aria-label={`Download ${attachment.file_name}`}
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
