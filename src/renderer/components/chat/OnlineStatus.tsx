import type { ChatPresenceStatus } from '@shared/chat';

export function OnlineStatus({ status = 'offline', size = 'sm' }: { status?: ChatPresenceStatus; size?: 'sm' | 'md' }) {
  const color =
    status === 'online'
      ? 'bg-emerald-500'
      : status === 'away'
        ? 'bg-amber-400'
        : 'bg-slate-500';
  const dim = size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  return (
    <span
      title={status}
      aria-label={status}
      className={`inline-block rounded-full ${color} ${dim}`}
      style={{ boxShadow: '0 0 0 2px var(--dt-surface)' }}
    />
  );
}
