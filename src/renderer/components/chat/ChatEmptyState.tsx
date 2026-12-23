import { MessageSquare } from 'lucide-react';

export function ChatEmptyState({
  title = 'Select a conversation',
  subtitle = 'Start a direct message or create a group with colleagues in your organisation.',
}: {
  title?: string;
  subtitle?: string;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-400">
        <MessageSquare className="h-5 w-5" />
      </div>
      <p className="text-sm font-medium text-zinc-200">{title}</p>
      <p className="max-w-xs text-xs text-zinc-500">{subtitle}</p>
    </div>
  );
}
