import { useState } from 'react';
import { Users } from 'lucide-react';

const SIZES = { sm: 'h-8 w-8', md: 'h-9 w-9', lg: 'h-14 w-14' };

export function GroupAvatar({ url, size = 'md' }: { url?: string | null; size?: keyof typeof SIZES }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full border ${SIZES[size]}`}
      style={{ background: 'var(--dt-accent-soft)', borderColor: 'var(--dt-border)', color: 'var(--dt-accent-text)' }}
    >
      {url && url !== failedUrl
        ? <img src={url} alt="" className="h-full w-full object-cover" onError={() => setFailedUrl(url)} />
        : <Users className={size === 'lg' ? 'h-6 w-6' : 'h-4 w-4'} aria-hidden="true" />}
    </div>
  );
}
