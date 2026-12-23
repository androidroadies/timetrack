import type { ChatPresenceStatus } from '@shared/chat';

export function OnlineStatus({ status = 'offline', size = 'sm' }: { status?: ChatPresenceStatus; size?: 'sm' | 'md' }) {
  const color =
    status === 'online'
      ? 'bg-emerald-500'
      : status === 'away'
        ? 'bg-amber-400'
        : 'bg-zinc-600';
  const dim = size === 'md' ? 'h-3 w-3' : 'h-2.5 w-2.5';
  return (
    <span
      title={status}
      className={`inline-block rounded-full ring-2 ring-zinc-950 ${color} ${dim}`}
    />
  );
}
