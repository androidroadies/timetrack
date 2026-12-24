import { MessageSquare } from 'lucide-react';

export function ChatEmptyState({
  title = 'Select a conversation',
  subtitle = 'Start a direct message or create a group with colleagues in your organisation.',
}: {
  title?: string;
  subtitle?: string;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center">
      <div
        className="flex h-12 w-12 items-center justify-center rounded-2xl border"
        style={{
          background: 'var(--dt-accent-soft)',
          borderColor: 'var(--dt-border)',
          color: 'var(--dt-accent-text)',
        }}
      >
        <MessageSquare className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="text-sm font-semibold text-[var(--dt-text)]">{title}</p>
      <p className="max-w-xs text-xs leading-relaxed text-[var(--dt-text-muted)]">{subtitle}</p>
    </div>
  );
}
