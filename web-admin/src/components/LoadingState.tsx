import { Loader2 } from 'lucide-react';

interface LoadingStateProps {
  message?: string;
  size?: number;
  className?: string;
}

/**
 * Consistent centered loading indicator for panels, tables, and drawers.
 */
export function LoadingState({
  message = 'Loading…',
  size = 20,
  className = '',
}: LoadingStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-[10px] py-[32px] px-[16px] muted ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      <Loader2 size={size} className="animate-spin" aria-hidden="true" />
      {message && <span className="text-[13px]">{message}</span>}
    </div>
  );
}
