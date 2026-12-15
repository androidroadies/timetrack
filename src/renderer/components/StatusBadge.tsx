import type { DriveConnectionStatus, MonitoringStatus } from '@shared/types';

export function MonitoringStatusBadge({ status }: { status: MonitoringStatus }) {
  const styles: Record<MonitoringStatus, { bg: string; dot: string; label: string }> = {
    monitoring: {
      bg: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      dot: 'bg-emerald-500 animate-pulse',
      label: 'Monitoring',
    },
    paused_manual: {
      bg: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      dot: 'bg-amber-500',
      label: 'Paused',
    },
    paused_system: {
      bg: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
      dot: 'bg-indigo-500',
      label: 'System Paused',
    },
    idle: {
      bg: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      dot: 'bg-slate-400',
      label: 'Idle',
    },
  };

  const cfg = styles[status];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${cfg.bg}`}
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

export function DriveStatusBadge({ status }: { status: DriveConnectionStatus }) {
  const styles: Record<DriveConnectionStatus, { bg: string; label: string }> = {
    connected: {
      bg: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
      label: 'Drive Connected',
    },
    offline: {
      bg: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      label: 'Offline Mode',
    },
    auth_revoked: {
      bg: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      label: 'Auth Revoked',
    },
    connecting: {
      bg: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
      label: 'Connecting...',
    },
    unconfigured: {
      bg: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
      label: 'Disconnected',
    },
  };

  const cfg = styles[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.bg}`}
    >
      {cfg.label}
    </span>
  );
}
