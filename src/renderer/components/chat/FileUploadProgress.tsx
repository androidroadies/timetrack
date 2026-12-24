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
    <div
      className="space-y-1.5 border-t px-3 py-2"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
          style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-[var(--dt-text)]">{item.fileName}</span>
              <span className="text-[11px] text-[var(--dt-text-muted)]">
                {item.status === 'failed' ? 'Failed' : `${item.progress}%`}
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full" style={{ background: 'var(--dt-border)' }}>
              <div
                className="h-full transition-all"
                style={{
                  width: `${item.progress}%`,
                  background: item.status === 'failed' ? '#e11d48' : 'var(--dt-accent)',
                }}
              />
            </div>
          </div>
          {item.status === 'uploading' && (
            <button
              type="button"
              onClick={() => onCancel(item.id)}
              className="dt-icon-btn h-6 w-6"
              title="Cancel upload"
              aria-label={`Cancel upload of ${item.fileName}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {item.status === 'failed' && (
            <button
              type="button"
              onClick={() => onRetry(item.id)}
              className="dt-icon-btn h-6 w-6 text-amber-500"
              title="Retry upload"
              aria-label={`Retry upload of ${item.fileName}`}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
