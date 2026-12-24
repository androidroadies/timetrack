import { useEffect, useState } from 'react';
import {
  Camera,
  Clock,
  CloudUpload,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  Square,
  Timer,
  User,
} from 'lucide-react';
import {
  formatDisplayDateTime,
  formatDisplayTime,
  formatDurationHms,
} from '@shared/time';
import type {
  AuthStateDTO,
  DailyActivityRecord,
  MonitorRuntimeState,
} from '@shared/types';
import { AllUsedAppsCard } from '../../components/AllUsedAppsCard';
import { ConsentModal } from '../../components/ConsentModal';
import { PermissionBanner } from '../../components/PermissionBanner';
import { StatCard } from '../../components/StatCard';
import { DriveStatusBadge, MonitoringStatusBadge } from '../../components/StatusBadge';
import { useClock } from '../../hooks/useClock';
import { getDesktopApi } from '../../services/desktopApi';

interface EmployeeDashboardPageProps {
  auth: AuthStateDTO;
  monitor: MonitorRuntimeState | null;
  intervalSeconds: number;
  timeZone: string;
  busy: boolean;
  error: string | null;
  onAcceptConsent: () => Promise<void>;
  onStart: () => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onStop: () => Promise<void>;
  onSync: () => Promise<void>;
  onLogout: () => Promise<void>;
  onRefreshAuth: () => Promise<void>;
}

function formatCountdown(nextIso: string | null, nowMs: number): string {
  if (!nextIso) return '—';
  const diffSec = Math.max(0, Math.ceil((Date.parse(nextIso) - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function EmployeeDashboardPage({
  auth,
  monitor,
  intervalSeconds,
  timeZone,
  busy,
  error,
  onAcceptConsent,
  onStart,
  onPause,
  onResume,
  onStop,
  onSync,
  onLogout,
  onRefreshAuth,
}: EmployeeDashboardPageProps) {
  const clock = useClock(timeZone);
  const [todayActivity, setTodayActivity] = useState<DailyActivityRecord | null>(null);

  useEffect(() => {
    void getDesktopApi()
      .monitor.getTodayActivity()
      .then(setTodayActivity)
      .catch(() => undefined);
  }, [monitor?.todayScreenshotsCount, monitor?.status]);

  const status = monitor?.status ?? 'idle';
  const canMonitor = auth.isolationVerified && Boolean(auth.employeeFolderId);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <ConsentModal
        open={Boolean(monitor?.consentRequired)}
        intervalSeconds={intervalSeconds}
        busy={busy}
        onAccept={onAcceptConsent}
      />

      <PermissionBanner auth={auth} monitor={monitor} onRefreshAuth={onRefreshAuth} />

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Profile & Live Session Control Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-600/10 text-sky-600 dark:bg-sky-500/20 dark:text-sky-400">
              <User className="h-7 w-7" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  {auth.user?.name}
                </h1>
                <MonitoringStatusBadge status={status} />
                <DriveStatusBadge status={monitor?.driveStatus ?? auth.driveStatus} />
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {auth.user?.user_id} • {auth.user?.email} •{' '}
                {monitor ? `${monitor.deviceName} (${monitor.osName})` : 'Initializing device...'}
              </div>
              <div className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Current Time: {clock.formatted} ({clock.timeZone})
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status === 'idle' && (
              <button
                type="button"
                disabled={busy || !canMonitor || Boolean(monitor?.consentRequired)}
                onClick={() => void onStart()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Start Monitoring
              </button>
            )}

            {status === 'monitoring' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPause()}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Pause className="h-4 w-4" />
                Pause Monitoring
              </button>
            )}

            {(status === 'paused_manual' || status === 'paused_system') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onResume()}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Resume Monitoring
              </button>
            )}

            {status !== 'idle' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onStop()}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
              >
                <Square className="h-4 w-4" />
                Stop Monitoring
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void onSync()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              Sync Now
            </button>

            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </div>

        {monitor?.lastCaptureMessage && (
          <div className="mt-4 rounded-xl bg-slate-100 px-3.5 py-2 text-xs text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
            Status detail: <span className="font-medium">{monitor.lastCaptureMessage}</span>
          </div>
        )}
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Today's Monitored Time"
          value={formatDurationHms(monitor?.todayMonitoredSeconds ?? 0)}
          subtitle={`Manual pause: ${formatDurationHms(monitor?.todayManualPauseSeconds ?? 0)} • Sleep/Lock excluded: ${formatDurationHms(monitor?.todaySystemPauseSeconds ?? 0)}`}
          icon={<Clock className="h-4 w-4" />}
          accent="emerald"
        />
        <StatCard
          title="Today's Screenshots"
          value={monitor?.todayScreenshotsCount ?? 0}
          subtitle={`Last capture: ${formatDisplayTime(monitor?.lastScreenshotAt, timeZone)}`}
          icon={<Camera className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          title="Next Scheduled Capture"
          value={
            status === 'monitoring'
              ? formatCountdown(monitor?.nextScreenshotAt ?? null, clock.now.getTime())
              : 'Paused / Idle'
          }
          subtitle={
            monitor?.nextScreenshotAt
              ? `At ${formatDisplayTime(monitor.nextScreenshotAt, timeZone)}`
              : `Configured interval: ${Math.round(intervalSeconds / 60)}m`
          }
          icon={<Timer className="h-4 w-4" />}
        />
        <StatCard
          title="Pending Uploads"
          value={monitor?.pendingUploadsCount ?? 0}
          subtitle={`${formatBytes(monitor?.pendingUploadsBytes ?? 0)} encrypted queue • Synced: ${formatDisplayTime(monitor?.lastSyncAt, timeZone)}`}
          icon={<CloudUpload className="h-4 w-4" />}
          accent={(monitor?.pendingUploadsCount ?? 0) > 0 ? 'amber' : 'default'}
        />
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Note: Monitored duration reflects active session time (excluding system sleep, screen lock,
        and manual pauses) and is not treated as a measurement of verified productivity.
      </p>

      {/* All Used Apps & URLs */}
      <AllUsedAppsCard items={todayActivity?.app_usage ?? []} />

      {/* Today's Session Timeline & Captures */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Today&apos;s Session Activity Segments
          </h2>
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
            {!todayActivity || todayActivity.segments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No session segments recorded today yet.
              </div>
            ) : (
              [...todayActivity.segments].reverse().map((seg) => (
                <div
                  key={seg.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                >
                  <div>
                    <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">
                      {seg.type.replace('_', ' ')}
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDisplayTime(seg.start_at, timeZone)} →{' '}
                      {seg.end_at ? formatDisplayTime(seg.end_at, timeZone) : 'Active'}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {seg.end_at ? formatDurationHms(seg.duration_seconds) : 'Live'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Today&apos;s Uploaded Captures ({todayActivity?.screenshots.length ?? 0})
          </h2>
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
            {!todayActivity || todayActivity.screenshots.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No screenshots uploaded today yet.
              </div>
            ) : (
              [...todayActivity.screenshots].reverse().map((shot) => (
                <div
                  key={shot.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {shot.file_name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Display {shot.monitor} • Captured{' '}
                      {formatDisplayDateTime(shot.captured_at, timeZone)}
                    </div>
                  </div>
                  <span className="ml-2 shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    {shot.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
