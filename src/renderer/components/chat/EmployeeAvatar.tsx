import type { ChatPresenceStatus } from '@shared/chat';
import { OnlineStatus } from './OnlineStatus';

export function EmployeeAvatar({
  name,
  status,
  size = 'md',
}: {
  name: string;
  status?: ChatPresenceStatus;
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

  const dims =
    size === 'sm' ? 'h-7 w-7 text-[11px]' : size === 'lg' ? 'h-10 w-10 text-sm' : 'h-9 w-9 text-xs';

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center">
      <div
        className={`flex items-center justify-center rounded-full bg-zinc-800 font-semibold text-zinc-100 ring-1 ring-zinc-700 ${dims}`}
      >
        {initials}
      </div>
      {status && (
        <span className="absolute -bottom-0.5 -right-0.5">
          <OnlineStatus status={status} />
        </span>
      )}
    </div>
  );
}
