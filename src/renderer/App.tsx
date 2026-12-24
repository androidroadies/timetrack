import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { DEFAULT_TIMEZONE } from '@shared/constants';
import type { AuthStateDTO, CombinedSettingsPayload } from '@shared/types';
import { useMonitorState } from './hooks/useMonitorState';
import { useTheme } from './hooks/useTheme';
import { AppShell, type AppRoute } from './layouts/AppShell';
import { getDesktopApi } from './services/desktopApi';

const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminManagementPage = lazy(() =>
  import('./pages/admin/AdminManagementPage').then((m) => ({ default: m.AdminManagementPage })),
);
const EmployeeGalleryPage = lazy(() =>
  import('./pages/admin/EmployeeGalleryPage').then((m) => ({ default: m.EmployeeGalleryPage })),
);
const LoginPage = lazy(() =>
  import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const EmployeeDashboardPage = lazy(() =>
  import('./pages/employee/EmployeeDashboardPage').then((m) => ({ default: m.EmployeeDashboardPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/employee/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex h-64 items-center justify-center text-sm text-slate-500 dark:text-slate-400">
      Loading view…
    </div>
  );
}

export function App() {
  const [auth, setAuth] = useState<AuthStateDTO | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [settings, setSettings] = useState<CombinedSettingsPayload | null>(null);
  const [route, setRoute] = useState<AppRoute>('employee_dashboard');
  const [galleryEmployeeId, setGalleryEmployeeId] = useState<string | null>(null);

  const themePreference = settings?.local.theme ?? 'system';
  const resolvedDark = useTheme(themePreference);

  const monitor = useMonitorState(Boolean(auth?.authenticated));

  const loadBootstrap = useCallback(async () => {
    setBootstrapError(null);
    try {
      const api = getDesktopApi();
      const [authState, combinedSettings] = await Promise.all([
        api.auth.getState(),
        api.settings.getAll(),
      ]);
      setAuth(authState);
      setSettings(combinedSettings);
      if (authState.authenticated && authState.driveRoleVerified === 'admin') {
        setRoute((prev) => (prev === 'employee_dashboard' ? 'admin_overview' : prev));
      }
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'Failed to initialize desktop session.');
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const handleAuthUpdated = async (nextAuth: AuthStateDTO) => {
    setAuth(nextAuth);
    const combined = await getDesktopApi().settings.getAll();
    setSettings(combined);
    if (nextAuth.authenticated) {
      await monitor.refresh();
      setRoute(nextAuth.driveRoleVerified === 'admin' ? 'admin_overview' : 'employee_dashboard');
    }
  };

  const handleRefreshAuth = async () => {
    const nextAuth = await getDesktopApi().auth.refreshSession();
    await handleAuthUpdated(nextAuth);
  };

  const handleLogout = async () => {
    const next = await getDesktopApi().auth.signOut();
    setAuth(next);
    setRoute('employee_dashboard');
  };

  const handleToggleTheme = async () => {
    const nextTheme = resolvedDark ? 'light' : 'dark';
    const next = await getDesktopApi().settings.updateLocal({ theme: nextTheme });
    setSettings(next);
  };

  if (!auth) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-slate-50 p-6 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        {bootstrapError ? (
          <>
            <p className="text-rose-600 dark:text-rose-400">{bootstrapError}</p>
            <button
              type="button"
              onClick={() => void loadBootstrap()}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Retry
            </button>
          </>
        ) : (
          'Initializing Employee Monitor...'
        )}
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <LoginPage auth={auth} onAuthUpdated={(n) => void handleAuthUpdated(n)} />
      </Suspense>
    );
  }

  const timeZone = settings?.global.timezone ?? DEFAULT_TIMEZONE;
  const intervalSeconds = settings?.global.screenshot_interval_seconds ?? 300;
  const isAdmin = auth.driveRoleVerified === 'admin';

  // Route guard ensuring non-admin sessions cannot render admin pages
  const effectiveRoute: AppRoute =
    !isAdmin &&
    (route === 'admin_overview' || route === 'admin_gallery' || route === 'admin_management')
      ? 'employee_dashboard'
      : route;

  return (
    <AppShell
      auth={auth}
      activeRoute={effectiveRoute}
      onNavigate={setRoute}
      theme={themePreference}
      resolvedDark={resolvedDark}
      onToggleTheme={() => void handleToggleTheme()}
      onLogout={() => void handleLogout()}
      timeZone={timeZone}
    >
      <Suspense fallback={<RouteLoadingFallback />}>
      {effectiveRoute === 'employee_dashboard' && (
        <EmployeeDashboardPage
          auth={auth}
          monitor={monitor.state}
          intervalSeconds={intervalSeconds}
          timeZone={timeZone}
          busy={monitor.busy}
          error={monitor.error}
          onAcceptConsent={async () => {
            await monitor.acceptConsent();
          }}
          onStart={async () => {
            await monitor.start();
          }}
          onPause={async () => {
            await monitor.pause();
          }}
          onResume={async () => {
            await monitor.resume();
          }}
          onStop={async () => {
            await monitor.stop();
          }}
          onSync={async () => {
            await monitor.triggerSync();
          }}
          onLogout={handleLogout}
          onRefreshAuth={handleRefreshAuth}
        />
      )}

      {effectiveRoute === 'admin_overview' && isAdmin && (
        <AdminDashboardPage
          timeZone={timeZone}
          onSelectEmployeeGallery={(empId) => {
            setGalleryEmployeeId(empId);
            setRoute('admin_gallery');
          }}
        />
      )}

      {effectiveRoute === 'admin_gallery' && isAdmin && (
        <EmployeeGalleryPage initialUserId={galleryEmployeeId} timeZone={timeZone} />
      )}

      {effectiveRoute === 'admin_management' && isAdmin && (
        <AdminManagementPage />
      )}

      {effectiveRoute === 'settings' && (
        <SettingsPage
          settings={settings}
          onSettingsUpdated={(next) => setSettings(next)}
        />
      )}
      </Suspense>
    </AppShell>
  );
}
