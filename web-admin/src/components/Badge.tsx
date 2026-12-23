import type { ReactNode } from 'react';

export type BadgeTone = 'positive' | 'warning' | 'danger' | 'neutral' | 'accent';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
  title?: string;
}

/**
 * Consistent status pill / badge used across tables, drawers, and cards.
 */
export function Badge({ tone = 'neutral', children, className = '', title }: BadgeProps) {
  return (
    <span className={`badge ${tone} ${className}`.trim()} title={title}>
      {children}
    </span>
  );
}
