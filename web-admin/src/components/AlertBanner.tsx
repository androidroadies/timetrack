import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';

export type BannerTone = 'error' | 'warning' | 'info' | 'success';

interface AlertBannerProps {
  tone?: BannerTone;
  children: ReactNode;
  className?: string;
  onDismiss?: () => void;
  dismissLabel?: string;
  showIcon?: boolean;
}

const TONE_CLASS: Record<BannerTone, string> = {
  error: 'banner-error',
  warning: 'banner-warning',
  info: 'banner-info',
  success: 'banner-success',
};

const TONE_ICON = {
  error: AlertCircle,
  warning: TriangleAlert,
  info: Info,
  success: CheckCircle2,
};

/**
 * Consistent inline status/error banner used across admin pages.
 */
export function AlertBanner({
  tone = 'error',
  children,
  className = '',
  onDismiss,
  dismissLabel,
  showIcon = true,
}: AlertBannerProps) {
  const Icon = TONE_ICON[tone];
  return (
    <div
      className={`banner ${TONE_CLASS[tone]} ${className}`.trim()}
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
    >
      <span className="banner-content">
        {showIcon && <Icon size={16} className="shrink-0" aria-hidden="true" />}
        <span className="min-w-0 flex-1">{children}</span>
      </span>
      {onDismiss && (
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm shrink-0"
          onClick={onDismiss}
          aria-label={dismissLabel ?? `Dismiss ${tone} message`}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
