import type { ChatPresenceStatus } from '@shared/chat';
import { OnlineStatus } from './OnlineStatus';

const AVATAR_PALETTE = [
  { bg: 'rgba(59, 130, 246, 0.2)', text: '#60a5fa' },
  { bg: 'rgba(16, 185, 129, 0.2)', text: '#34d399' },
  { bg: 'rgba(139, 92, 246, 0.2)', text: '#a78bfa' },
  { bg: 'rgba(245, 158, 11, 0.2)', text: '#fbbf24' },
  { bg: 'rgba(236, 72, 153, 0.2)', text: '#f472b6' },
  { bg: 'rgba(6, 182, 212, 0.2)', text: '#22d3ee' },
];

function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0]!;
}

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
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

  const dims =
    size === 'sm' ? 'h-8 w-8 text-[11px]' : size === 'lg' ? 'h-10 w-10 text-sm' : 'h-9 w-9 text-xs';
  const tone = avatarTone(name);

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center">
      <div
        className={`flex items-center justify-center rounded-full font-bold ${dims}`}
        style={{
          background: tone.bg,
          color: tone.text,
          border: '1px solid var(--dt-border)',
        }}
      >
        {initials}
      </div>
      {status && (
        <span className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center">
          <OnlineStatus status={status} />
        </span>
      )}
    </div>
  );
}
