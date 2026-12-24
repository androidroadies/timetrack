import { TableFrame, useTablePage } from '@shared/TableFrame';
import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  Clock,
  Eye,
  PauseCircle,
  RefreshCw,
  Search,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  formatDisplayDateTime,
  formatDisplayTime,
  formatDurationHm,
  formatDurationHms,
} from '@shared/time';
import type { AdminDashboardResponse } from '@shared/types';
import { StatCard } from '../../components/StatCard';
import { MonitoringStatusBadge } from '../../components/StatusBadge';
import { getDesktopApi } from '../../services/desktopApi';

interface AdminDashboardPageProps {
  timeZone: string;
  onSelectEmployeeGallery: (userId: string) => void;
}

export function AdminDashboardPage({
  timeZone,
  onSelectEmployeeGallery,
}: AdminDashboardPageProps) {
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getDesktopApi().admin.getDashboard();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    const tick = () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      void loadDashboard().finally(() => {
        inFlight = false;
      });
    };
    const timer = setInterval(tick, 30_000);
    const onVisibility = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autoRefresh, loadDashboard]);

  const filteredEmployees =
    data?.employees.filter((emp) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        emp.name.toLowerCase().includes(q) ||
        emp.user_id.toLowerCase().includes(q) ||
        emp.email.toLowerCase().includes(q) ||
        emp.device_name.toLowerCase().includes(q)
      );
    }) ?? [];

  const employeePage = useTablePage(filteredEmployees, search);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Administrator Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time Google Drive workspace monitoring metrics &amp; device status.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 accent-sky-600"
            />
            Auto-refresh (30s)
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDashboard()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {data && !data.isolationReport.parentProvidesIsolation && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-bold">Drive Isolation Attention Required</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {data.isolationReport.issues.slice(0, 3).map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* 8 Summary Metrics */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard
          title="Total Employees"
          value={data?.summary.totalEmployees ?? 0}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          title="Online Employees"
          value={data?.summary.onlineEmployees ?? 0}
          icon={<Wifi className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          title="Offline Employees"
          value={data?.summary.offlineEmployees ?? 0}
          icon={<WifiOff className="h-4 w-4" />}
        />
        <StatCard
          title="Monitoring Active"
          value={data?.summary.monitoringEmployees ?? 0}
          icon={<Activity className="h-4 w-4" />}
          accent="emerald"
        />
        <StatCard
          title="Paused Employees"
          value={data?.summary.pausedEmployees ?? 0}
          icon={<PauseCircle className="h-4 w-4" />}
          accent="amber"
        />
        <StatCard
          title="Today's Screenshots"
          value={data?.summary.todayTotalScreenshots ?? 0}
          icon={<Camera className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          title="Today's Monitored Hours"
          value={formatDurationHms(data?.summary.todayMonitoredSeconds ?? 0)}
          subtitle="Excludes sleep/lock & pauses"
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          title="Last Synchronization"
          value={
            data?.summary.lastSyncAt
              ? formatDisplayTime(data.summary.lastSyncAt, timeZone)
              : '—'
          }
          subtitle={
            data?.summary.lastSyncAt
              ? formatDisplayDateTime(data.summary.lastSyncAt, timeZone)
              : undefined
          }
          icon={<RefreshCw className="h-4 w-4" />}
        />
      </div>

      {/* Employee List Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Employee Status List
          </h2>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee or device..."
              className="w-full rounded-xl border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <TableFrame desktop label="Employees" pagination={employeePage}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="px-5 py-3">Employee</th>
                <th className="px-5 py-3">Device</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Monitored Time</th>
                <th className="px-5 py-3">Last Screenshot</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-xs text-slate-400"
                  >
                    {loading ? 'Loading employees from Google Drive...' : 'No matching employees found.'}
                  </td>
                </tr>
              ) : (
                employeePage.items.map((emp) => (
                  <tr
                    key={emp.user_id}
                    className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {emp.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {emp.user_id} • {emp.email}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-xs">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {emp.os}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {emp.device_name}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <MonitoringStatusBadge status={emp.status} />
                        <span
                          className={`text-[10px] font-semibold ${
                            emp.online
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {emp.online ? 'Online' : 'Offline'}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {formatDurationHm(emp.monitored_seconds)}
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {emp.screenshots_today} screenshots
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                      {formatDisplayTime(emp.last_screenshot, timeZone)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectEmployeeGallery(emp.user_id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600/10 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500 dark:hover:text-white"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableFrame>
      </div>
    </div>
  );
}
