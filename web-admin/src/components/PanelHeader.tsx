import type { ReactNode } from 'react';

interface PanelHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
}

/**
 * Consistent section/panel header with title, optional subtitle, and right-aligned actions.
 */
export function PanelHeader({ title, subtitle, actions, className = '' }: PanelHeaderProps) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-[12px] ${className}`.trim()}>
      <div className="panel-title">
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}
