import type { ReactNode } from 'react';

export type BannerTone = 'error' | 'warning' | 'info' | 'success';

interface AlertBannerProps {
  tone?: BannerTone;
  children: ReactNode;
  className?: string;
}

const TONE_CLASS: Record<BannerTone, string> = {
  error: 'banner-error',
  warning: 'banner-warning',
  info: 'banner-info',
  success: 'banner-success',
};

/**
 * Consistent inline status/error banner used across admin pages.
 */
export function AlertBanner({ tone = 'error', children, className = '' }: AlertBannerProps) {
  return (
    <p
      className={`banner ${TONE_CLASS[tone]} ${className}`.trim()}
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
    >
      {children}
    </p>
  );
}
