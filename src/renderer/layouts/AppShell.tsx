import { useState, type ReactNode } from 'react';
import {
  Activity,
  Camera,
  ChevronDown,
  ChevronRight,
  Clock,
  LogOut,
  Moon,
  PieChart,
  Settings,
  Shield,
  Sun,
  Users,
} from 'lucide-react';
import type { AuthStateDTO, ThemePreference } from '@shared/types';
import { useClock } from '../hooks/useClock';

export type AppRoute =
  | 'employee_dashboard'
  | 'settings'
  | 'admin_overview'
  | 'admin_gallery'
  | 'admin_management';

interface AppShellProps {
  auth: AuthStateDTO;
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  theme: ThemePreference;
  resolvedDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  timeZone: string;
  children: ReactNode;
}

function HeaderClock({ timeZone }: { timeZone: string }) {
  const clock = useClock(timeZone);
  return (
    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
      <Clock className="h-3.5 w-3.5 text-sky-500" />
      <span className="font-medium text-slate-700 dark:text-slate-200">{clock.formatted}</span>
      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] dark:bg-slate-800">
        {clock.timeZone}
      </span>
    </div>
  );
}

export function AppShell({
  auth,
  activeRoute,
  onNavigate,
  resolvedDark,
  onToggleTheme,
  onLogout,
  timeZone,
  children,
}: AppShellProps) {
  const isAdmin = auth.driveRoleVerified === 'admin';
  const user = auth.user;

  type NavItem = { id: AppRoute; label: string; icon: ReactNode; adminOnly?: boolean };
  type NavEntry =
    | { type: 'item'; item: NavItem }
    | { type: 'group'; id: string; label: string; icon: ReactNode; items: NavItem[] };

  const navEntries: NavEntry[] = [
    {
      type: 'item',
      item: {
        id: 'employee_dashboard',
        label: 'My Monitoring',
        icon: <Activity className="h-4 w-4" />,
      },
    },
    {
      type: 'group',
      id: 'reports',
      label: 'Reports',
      icon: <PieChart className="h-4 w-4" />,
      items: [
        {
          id: 'admin_overview',
          label: 'Admin Overview',
          icon: <Shield className="h-4 w-4" />,
          adminOnly: true,
        },
        {
          id: 'admin_gallery',
          label: 'Screenshot Gallery',
          icon: <Camera className="h-4 w-4" />,
          adminOnly: true,
        },
      ],
    },
    {
      type: 'item',
      item: {
        id: 'admin_management',
        label: 'Users & Security',
        icon: <Users className="h-4 w-4" />,
        adminOnly: true,
      },
    },
    {
      type: 'item',
      item: {
        id: 'settings',
        label: 'Settings',
        icon: <Settings className="h-4 w-4" />,
      },
    },
  ];

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    reports: true,
  });

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const visibleEntries = navEntries
    .map((entry) => {
      if (entry.type === 'item') {
        return !entry.item.adminOnly || isAdmin ? entry : null;
      }
      const items = entry.items.filter((item) => !item.adminOnly || isAdmin);
      return items.length > 0 ? { ...entry, items } : null;
    })
    .filter((entry): entry is NavEntry => entry !== null);

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 font-bold text-white shadow-sm">
            EM
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">Employee Monitor</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Google Drive Sync
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {visibleEntries.map((entry) => {
            if (entry.type === 'item') {
              const { item } = entry;
              const active = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            }

            const isExpanded = Boolean(expandedGroups[entry.id]);
            const hasActiveChild = entry.items.some((item) => item.id === activeRoute);

            return (
              <div key={entry.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(entry.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                    hasActiveChild && !isExpanded
                      ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {entry.icon}
                    {entry.label}
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {isExpanded && (
                  <div className="space-y-1 pl-4">
                    {entry.items.map((item) => {
                      const active = activeRoute === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onNavigate(item.id)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                            active
                              ? 'bg-sky-600 text-white shadow-sm'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                          }`}
                        >
                          {item.icon}
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {(user?.name || 'U').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{user?.name}</div>
              <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                {user?.user_id} • {isAdmin ? 'Admin' : 'Employee'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 dark:border-slate-800 dark:bg-slate-900">
          <HeaderClock timeZone={timeZone} />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              title="Toggle light/dark theme"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {resolvedDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {resolvedDark ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
