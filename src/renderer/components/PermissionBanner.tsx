import { AlertTriangle, Lock, RefreshCw, Settings, WifiOff } from 'lucide-react';
import type { AuthStateDTO, MonitorRuntimeState } from '@shared/types';
import { getDesktopApi } from '../services/desktopApi';

interface PermissionBannerProps {
  auth: AuthStateDTO;
  monitor: MonitorRuntimeState | null;
  onRefreshAuth: () => Promise<void>;
}

export function PermissionBanner({
  auth,
  monitor,
  onRefreshAuth,
}: PermissionBannerProps) {
  const macPerm = monitor?.macScreenPermission ?? auth.macScreenPermission;
  const needsMacPerm =
    macPerm === 'denied' || macPerm === 'restricted' || macPerm === 'not-determined';

  return (
    <div className="space-y-3">
      {needsMacPerm && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="font-semibold">
                macOS Screen Recording Permission ({macPerm})
              </div>
              <div className="text-xs opacity-90">
                Grant Screen Recording permission in System Settings so authorized monitoring
                sessions can capture screenshots.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void getDesktopApi().system.openMacScreenPrefs()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
            >
              <Settings className="h-3.5 w-3.5" />
              Open System Settings
            </button>
            <button
              type="button"
              onClick={() => void onRefreshAuth()}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/60 px-2.5 py-1.5 text-xs font-medium hover:bg-amber-500/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-check
            </button>
          </div>
        </div>
      )}

      {!auth.isolationVerified && auth.isolationWarning && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div>
            <div className="font-semibold">Drive Folder Isolation Required</div>
            <div className="text-xs opacity-90">{auth.isolationWarning}</div>
          </div>
        </div>
      )}

      {monitor?.driveStatus === 'offline' && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              Google Drive is currently unreachable. Captured screenshots are encrypted locally and
              will upload automatically when connectivity returns ({monitor.pendingUploadsCount}{' '}
              pending).
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
