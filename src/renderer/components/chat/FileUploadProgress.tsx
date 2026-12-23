import { RotateCw, X } from 'lucide-react';
import type { ChatUploadProgressItem } from '@shared/chat';

export function FileUploadProgress({
  items,
  onCancel,
  onRetry,
}: {
  items: ChatUploadProgressItem[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1.5 border-t border-zinc-800 bg-zinc-950 px-3 py-2">
      {items.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-zinc-200">{item.fileName}</span>
              <span className="text-[11px] text-zinc-400">
                {item.status === 'failed' ? 'Failed' : `${item.progress}%`}
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className={`h-full transition-all ${item.status === 'failed' ? 'bg-rose-500' : 'bg-sky-500'}`}
                style={{ width: `${item.progress}%` }}
              />
            </div>
          </div>
          {item.status === 'uploading' && (
            <button
              type="button"
              onClick={() => onCancel(item.id)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              title="Cancel upload"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {item.status === 'failed' && (
            <button
              type="button"
              onClick={() => onRetry(item.id)}
              className="rounded p-1 text-amber-400 hover:bg-zinc-800"
              title="Retry upload"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
