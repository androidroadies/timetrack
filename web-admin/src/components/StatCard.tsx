import type { ReactNode } from 'react';

interface StatCardProps {
  label: string;
  value: ReactNode;
  sublabel?: string;
  icon?: ReactNode;
  className?: string;
}

/**
 * Consistent compact KPI / metric card used in summary grids.
 */
export function StatCard({ label, value, sublabel, icon, className = '' }: StatCardProps) {
  return (
    <div className={`stat-card-compact ${className}`.trim()}>
      <div className="flex items-center justify-between gap-[8px]">
        <span className="muted text-[12px] font-medium leading-snug">{label}</span>
        {icon && <span className="shrink-0 leading-none">{icon}</span>}
      </div>
      <div className="flex items-baseline gap-[8px]">
        <span className="text-[18px] font-semibold tabular leading-tight">{value}</span>
        {sublabel && <span className="muted truncate text-[11px]" title={sublabel}>{sublabel}</span>}
      </div>
    </div>
  );
}
