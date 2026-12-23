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
    <div className={`panel justify-between ${className}`.trim()} style={{ padding: '10px 14px' }}>
      <div className="flex items-center justify-between gap-[8px]">
        <span className="muted text-[12px]">{label}</span>
        {icon}
      </div>
      <div className="mt-[2px] flex items-baseline gap-[8px]">
        <span className="text-[18px] font-semibold tabular">{value}</span>
        {sublabel && <span className="muted text-[11px]">{sublabel}</span>}
      </div>
    </div>
  );
}
