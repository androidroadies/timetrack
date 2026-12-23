import { Download, FileText } from 'lucide-react';
import type { ChatAttachment } from '@shared/chat';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageAttachment({
  attachment,
  onDownload,
}: {
  attachment: ChatAttachment;
  onDownload?: (attachment: ChatAttachment) => void;
}) {
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(attachment.file_ext.toLowerCase());

  return (
    <div className="mt-1.5 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/80">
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
          <FileText className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="min-w-0">
            <p className="truncate font-medium text-zinc-200">{attachment.file_name}</p>
            <p className="text-[11px] text-zinc-500">{formatBytes(attachment.file_size)}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDownload?.(attachment)}
          className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          title="Download"
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
