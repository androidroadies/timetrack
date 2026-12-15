import type { ReactNode } from 'react';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon?: ReactNode;
  accent?: 'default' | 'emerald' | 'amber' | 'sky' | 'rose';
}

const ACCENT_MAP = {
  default: 'border-slate-200 dark:border-slate-800',
  emerald: 'border-emerald-200 dark:border-emerald-900/60',
  amber: 'border-amber-200 dark:border-amber-900/60',
  sky: 'border-sky-200 dark:border-sky-900/60',
  rose: 'border-rose-200 dark:border-rose-900/60',
};

export function StatCard({
  title,
  value,
  subtitle,
  icon,
  accent = 'default',
}: StatCardProps) {
  return (
    <div
      className={`rounded-2xl border bg-white p-4 shadow-sm transition dark:bg-slate-900 ${ACCENT_MAP[accent]}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </span>
        {icon && (
          <div className="rounded-lg bg-slate-100 p-2 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {icon}
          </div>
        )}
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
        {value}
      </div>
      {subtitle && (
        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtitle}</div>
      )}
    </div>
  );
}
