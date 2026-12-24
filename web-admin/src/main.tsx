import { auditDevice, auditDeviceKey, filterAuditLogs, formatActionLabel } from './audit';
import { DailyOverview } from './DailyOverview';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { lazyWithRetry } from './utils/lazyWithRetry';

const AlertsPage = lazyWithRetry(() => import('./AlertsPage').then(m => ({ default: m.AlertsPage })));
const AlertRulesTab = lazyWithRetry(() => import('./alerts/AlertRulesTab').then(m => ({ default: m.AlertRulesTab })));
const DevicesPage = lazyWithRetry(() => import('./DevicesPage').then(m => ({ default: m.DevicesPage })));
const EmployeeDetailDrawer = lazyWithRetry(() => import('./EmployeeDetailDrawer').then(m => ({ default: m.EmployeeDetailDrawer })));
const GalleryPage = lazyWithRetry(() => import('./GalleryPage').then(m => ({ default: m.GalleryPage })));
const LandingPage = lazyWithRetry(() => import('./LandingPage').then(m => ({ default: m.LandingPage })));
const ReportPage = lazyWithRetry(() => import('./ReportPage').then(m => ({ default: m.ReportPage })));
const ScreenshotLightbox = lazyWithRetry(() => import('./ScreenshotLightbox').then(m => ({ default: m.ScreenshotLightbox })));
const SettingsPage = lazyWithRetry(() => import('./SettingsPage').then(m => ({ default: m.SettingsPage })));
const WorkSchedulePage = lazyWithRetry(() => import('./attendance/WorkSchedulePage').then(m => ({ default: m.WorkSchedulePage })));
const AttendanceReportsPage = lazyWithRetry(() => import('./attendance/AttendanceReportsPage').then(m => ({ default: m.AttendanceReportsPage })));
const BreakManagementPage = lazyWithRetry(() => import('./attendance/BreakManagementPage').then(m => ({ default: m.BreakManagementPage })));
const LeaveManagementPage = lazyWithRetry(() => import('./attendance/LeaveManagementPage').then(m => ({ default: m.LeaveManagementPage })));
const AttendanceSettingsPage = lazyWithRetry(() => import('./attendance/AttendanceSettingsPage').then(m => ({ default: m.AttendanceSettingsPage })));
const AdminCommunicationPage = lazyWithRetry(() => import('./communication/AdminCommunicationPage').then(m => ({ default: m.AdminCommunicationPage })));
const SuperAdminPage = lazyWithRetry(() => import('./SuperAdminPage').then(m => ({ default: m.SuperAdminPage })));
const TeamsPage = lazyWithRetry(() => import('./teams/TeamsPage').then(m => ({ default: m.TeamsPage })));
const TimelinePage = lazyWithRetry(() => import('./TimelinePage').then(m => ({ default: m.TimelinePage })));

import {
  AlertBanner,
  Badge,
  type BadgeTone,
  ConfirmDialog,
  EmptyState,
  ErrorBoundary,
  LoadingState,
  Modal,
  PanelHeader,
  SearchInput,
  SegmentedControl,
} from './components';
import {
  LATEST_RELEASE_API,
  LATEST_RELEASE_PAGE,
  MacDownloadLinks,
  type AppDownloadInfo,
} from './components/MacDownloadLinks';
import {
  formatDurationSeconds,
  formatTimeOnly,
  formatTimestamp,
  getInitials,
  getLocalDateString,
} from './formatters';
import {
  ADMIN_NAV_GROUPS,
  filterNavGroups,
  Sidebar,
  SidebarFooter,
  SidebarHeader,
  type AdminRoute,
} from './components/sidebar';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Images,
  Menu,
  Pencil,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  configured,
  onApiUnauthorized,
  readSession,
  saveSession,
  type Activity,
  type ApplicationLog,
  type Dashboard,
  type Device,
  type GalleryResponse,
  type Log,
  type Organization,
  type Session,
  type Shot,
  type TeamSummary,
  type User,
} from './api';
import { ShiftTimingField } from './attendance/ShiftTimingField';
import { NEW_TIMING, newShiftPayload } from './attendance/shiftTiming';
import skyTrackLogo from './logo.svg';
import './style.css';

type Tab = AdminRoute;
type Theme = 'dark' | 'light';

interface LightboxState {
  shots: Shot[];
  index: number;
  appLogs: ApplicationLog[];
  userId: string | null;
  onShotFlagged?: (shotId: string, isFlagged: boolean, flaggedBy: string | null) => void;
}

const adminRoutes = ADMIN_NAV_GROUPS.flatMap(group =>
  group.items.flatMap(item => [item, ...(item.children ?? [])]),
);

// Menu entries that only open a submenu have no page of their own. Links to them lead to this one.
const SUBMENU_PAGES: Partial<Record<Tab, Tab>> = {
  Reports: 'Reports/Working Hours',
  Settings: 'Settings/Monitoring',
};

function readAdminRoute(): Tab {
  const route = adminRoutes.find(item => '#' + encodeURIComponent(item.id) === window.location.hash)?.id ?? 'Overview';
  return SUBMENU_PAGES[route] ?? route;
}

const ATTENDANCE_REPORTS = {
  daily: 'Reports/Daily Attendance',
  monthly: 'Reports/Monthly Attendance',
  checkin: 'Reports/Check-In / Check-Out',
  overtime: 'Reports/Overtime Report',
} as const satisfies Record<string, Tab>;

const THEME_KEY = 'skytrack.admin.theme';

function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function dateKey(zone = 'Asia/Kolkata') {
  return getLocalDateString(new Date(), zone);
}

function shiftDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function duration(seconds: number) {
  return formatDurationSeconds(seconds);
}

function activityPercent(activeInput: number, monitored: number, idle: number) {
  const total = monitored + idle;
  if (total <= 0) return '—';
  return `${Math.min(100, Math.round((activeInput / total) * 100))}%`;
}

function stamp(value: string | null | undefined, zone: string) {
  return formatTimestamp(value, zone);
}

function timeOnly(value: string | null | undefined, zone: string) {
  return formatTimeOnly(value, zone, true);
}

function initials(name: string) {
  return getInitials(name);
}

function deviceStatusInfo(device: Device, onlineWindowMs: number) {
  const isOnline = Date.now() - Date.parse(device.last_seen) < onlineWindowMs;
  if (!isOnline) return { label: 'Offline', tone: 'neutral' as const, key: 'offline' };
  if (device.status === 'monitoring') {
    return device.is_idle
      ? { label: 'Idle', tone: 'warning' as const, key: 'idle' }
      : { label: 'Active', tone: 'positive' as const, key: 'active' };
  }
  if (device.status === 'paused_manual') {
    return { label: 'Manual pause', tone: 'neutral' as const, key: 'paused', reason: device.pause_reason || null };
  }
  if (device.status === 'paused_system') return { label: 'System pause', tone: 'neutral' as const, key: 'paused' };
  if (device.status === 'idle') return { label: 'Checked out', tone: 'neutral' as const, key: 'checked_out' };
  return { label: device.status, tone: 'neutral' as const, key: 'other' };
}

function segmentLabel(type: string) {
  if (type === 'monitoring') return 'Active';
  if (type === 'idle') return 'Idle';
  if (type === 'paused_manual') return 'Manual pause';
  if (type === 'paused_system') return 'System pause';
  return type;
}

function segmentTone(type: string): BadgeTone {
  if (type === 'monitoring') return 'positive';
  if (type === 'idle') return 'warning';
  return 'neutral';
}

function auditActionTone(action: string): BadgeTone {
  if (action === 'check_in' || action === 'activity_resumed' || action === 'employee_active') return 'positive';
  if (action === 'idle_started' || action === 'injected_mouse_detected') return 'warning';
  if (action === 'sign_in') return 'accent';
  return 'neutral';
}

function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [session, setSession] = useState<Session | null>(readSession);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [tab, setTab] = useState<Tab>(readAdminRoute);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  // Unsaved edits on the current page, and where the user was heading when they were asked about them
  const dirtyRef = useRef(false);
  const [pendingRoute, setPendingRoute] = useState<Tab | null>(null);
  const reportDirty = useCallback((dirty: boolean) => { dirtyRef.current = dirty; }, []);

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { if (dirtyRef.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, []);

  useEffect(() => {
    const restoreRoute = () => {
      const next = readAdminRoute();
      if (next === tabRef.current) return;
      if (dirtyRef.current) {
        window.history.pushState(null, '', '#' + encodeURIComponent(tabRef.current));
        setPendingRoute(next);
        return;
      }
      setTab(next);
    };
    window.addEventListener('hashchange', restoreRoute);
    window.addEventListener('popstate', restoreRoute);
    return () => {
      window.removeEventListener('hashchange', restoreRoute);
      window.removeEventListener('popstate', restoreRoute);
    };
  }, []);

  const [panelUser, setPanelUser] = useState<{ user: User; date?: string } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem('skytrack.sidebarPinned') !== 'false';
    } catch {
      return true;
    }
  });
  const mobileNavToggle = useRef<HTMLButtonElement>(null);

  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
    mobileNavToggle.current?.focus();
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    // The page behind the open menu is inert, so it has to close when the window grows past the mobile layout.
    const desktop = window.matchMedia('(min-width: 901px)');
    const closeOnDesktop = () => setMobileNavOpen(false);
    desktop.addEventListener('change', closeOnDesktop);
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') closeMobileNav();
    }
    window.addEventListener('keydown', handleEscape);
    return () => {
      desktop.removeEventListener('change', closeOnDesktop);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [mobileNavOpen, closeMobileNav]);

  const [data, setData] = useState<Dashboard | null>(null);
  const [overviewDate, setOverviewDate] = useState('');
  const [overviewView, setOverviewView] = useState<'summary' | 'breakdown' | 'trends' | 'devices' | 'log'>('summary');
  const dashboardRequest = useRef(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Overview & Employee & Audit filters
  const [deviceQuery, setDeviceQuery] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [userQuery, setUserQuery] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userTeamFilter, setUserTeamFilter] = useState('all');
  const [orgTeams, setOrgTeams] = useState<TeamSummary[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkTeamTargetId, setBulkTeamTargetId] = useState<string>('unassigned');
  const [updatingTeamUserId, setUpdatingTeamUserId] = useState<string | null>(null);
  const [logQuery, setLogQuery] = useState('');
  const [logActionFilter, setLogActionFilter] = useState('all');
  const [logDeviceFilter, setLogDeviceFilter] = useState<{ key: string; label: string } | null>(null);

  // Gallery handoff & Lightbox state (isolated from Gallery page state)
  const [galleryPreset, setGalleryPreset] = useState<{ userId: string; date: string; seq: number }>({
    userId: '',
    date: '',
    seq: 0,
  });
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [flaggingShotId, setFlaggingShotId] = useState<string | null>(null);

  // Audit logs & modals
  const [logs, setLogs] = useState<Log[]>([]);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [newUserRole, setNewUserRole] = useState('employee');
  // A shift made while adding a user is kept, so saving again after an error does not make it twice
  const createdShift = useRef<{ id: string; name: string } | null>(null);
  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [appDownload, setAppDownload] = useState<AppDownloadInfo>({
    url: LATEST_RELEASE_PAGE,
    version: null,
    armUrl: null,
    intelUrl: null,
  });

  const token = session?.token;
  const isManager = session?.user.role === 'manager';
  const zone = data?.settings?.timezone ?? 'Asia/Kolkata';
  const attendanceOrganizationId = selectedOrg?.id ?? session?.user.organization_id;
  const pageTitle = adminRoutes.find(route => route.id === tab)?.label ?? tab;

  useEffect(() => {
    if (!session) return;
    const initialTitle = document.title;
    document.title = session.user.role === 'super_admin' && !selectedOrg ? 'Super Admin · Sky Track' : `${pageTitle} · Sky Track`;
    return () => { document.title = initialTitle; };
  }, [pageTitle, session, selectedOrg]);

  const visibleNavGroups = useMemo(
    () =>
      session
        ? filterNavGroups(ADMIN_NAV_GROUPS, {
            role: session.user.role ?? 'admin',
            isSuperAdmin: session.user.role === 'super_admin',
            hasOrganization: Boolean(session.user.organization_id),
          })
        : [],
    [session],
  );

  const allowedRouteIds = useMemo(
    () =>
      new Set(
        visibleNavGroups.flatMap(g =>
          g.items.flatMap(item => [item.id, ...(item.children?.map(c => c.id) ?? [])]),
        ),
      ),
    [visibleNavGroups],
  );

  // Enforce role-based route authorization on direct hash navigation
  useEffect(() => {
    if (!session) return;
    if (session.user.role === 'super_admin' && !selectedOrg) return;
    if (allowedRouteIds.size > 0 && !allowedRouteIds.has(tab)) {
      const fallback: Tab = 'Overview';
      const hash = '#' + encodeURIComponent(fallback);
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
      setTab(fallback);
    }
  }, [session, selectedOrg, allowedRouteIds, tab]);

  // Centralized 401 session expiry listener covering all sub-pages (Attendance, Chat, SuperAdmin)
  useEffect(() => {
    return onApiUnauthorized(() => {
      dashboardRequest.current++;
      saveSession(null);
      setSession(null);
      setSelectedOrg(null);
      setData(null);
      setPanelUser(null);
      setLightbox(null);
      setEditing(null);
      setDeletingUser(null);
    });
  }, []);

  // Keep manager bulk team target valid (managers cannot assign to Unassigned)
  useEffect(() => {
    if (isManager && (bulkTeamTargetId === 'unassigned' || !bulkTeamTargetId) && orgTeams.length > 0) {
      setBulkTeamTargetId(orgTeams[0]!.id);
    }
  }, [isManager, bulkTeamTargetId, orgTeams]);

  useEffect(() => {
    let active = true;
    fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then(res => (res.ok ? res.json() : null))
      .then((release: { tag_name?: string; assets?: Array<{ name?: string; browser_download_url?: string }> } | null) => {
        if (!active || !release) return;
        const exe = release.assets?.find(a => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.exe'));
        const macAsset = (arch: string) => release.assets?.find(a => a.name?.toLowerCase().endsWith(`-${arch}.dmg`))?.browser_download_url ?? null;
        setAppDownload({
          url: exe?.browser_download_url ?? LATEST_RELEASE_PAGE,
          version: typeof release.tag_name === 'string' ? release.tag_name : null,
          armUrl: macAsset('arm64'),
          intelUrl: macAsset('x64'),
        });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    // Paper is white, so printing always uses the light colours
    const switchToLight = () => { root.dataset.theme = 'light'; };
    const restore = () => { root.dataset.theme = theme; };
    window.addEventListener('beforeprint', switchToLight);
    window.addEventListener('afterprint', restore);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch { /* ignore storage errors */ }
    return () => {
      window.removeEventListener('beforeprint', switchToLight);
      window.removeEventListener('afterprint', restore);
    };
  }, [theme]);

  const call = useCallback(async <T,>(action: string, payload: Record<string, unknown> = {}) => {
    try {
      const scopedPayload = selectedOrg ? { ...payload, organizationId: selectedOrg.id } : payload;
      return await api<T>(action, token, scopedPayload);
    } catch (e) {
      // Only HTTP 401 expires the session; HTTP 403 is a permission denial on a single action.
      if (e instanceof ApiError && e.status === 401) {
        saveSession(null);
        setSession(null);
        setSelectedOrg(null);
        setData(null);
      }
      throw e;
    }
  }, [token, selectedOrg]);

  const loadEmployeeGallery = useCallback(
    (userId: string, targetDate: string) => call<GalleryResponse>('gallery', { userId, date: targetDate, page: 0 }),
    [call],
  );
  const loadOverviewHistory = useCallback(
    (startDate: string, endDate: string) =>
      call<{ rows: Activity[] }>('report', { startDate, endDate }).then(r => r.rows),
    [call],
  );
  const openEmployee = useCallback((user: User, date?: string) => setPanelUser({ user, date }), []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (session?.user.role === 'super_admin' && !selectedOrg) return;
    const request = ++dashboardRequest.current;
    const [result, teamsRes] = await Promise.all([
      call<Dashboard>('dashboard', { includeUsage: true, date: overviewDate || undefined }),
      call<{ teams: TeamSummary[] }>('list_teams').catch(() => ({ teams: [] as TeamSummary[] })),
    ]);
    if (request !== dashboardRequest.current) return;
    setData(result);
    setOrgTeams(teamsRes.teams ?? []);
  }, [call, overviewDate, session?.user.role, selectedOrg]);

  useEffect(() => {
    if (token) void run(refresh);
  }, [token, refresh, run]);

  // Raised by the Refresh button in the page header; pages that load their own data reload with it
  const [refreshKey, setRefreshKey] = useState(0);
  const [logRefresh, setLogRefresh] = useState(0);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsFailed, setLogsFailed] = useState(false);
  const loadingLogsRef = useRef(false);
  loadingLogsRef.current = loadingLogs;

  useEffect(() => {
    if (!token || tab !== 'Audit log') return;
    let active = true;
    setLoadingLogs(true);
    setError('');
    void call<{ logs: Log[] }>('logs', { eventAction: logActionFilter })
      .then(result => {
        if (!active) return;
        setLogs(result.logs);
        setLogsFailed(false);
      })
      .catch(e => {
        if (!active) return;
        setLogsFailed(true);
        setError(e instanceof Error ? e.message : 'Request failed');
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => { active = false; };
  }, [token, tab, call, logActionFilter, logRefresh]);

  useEffect(() => {
    if (!token || !autoRefresh || (tab !== 'Overview' && tab !== 'Audit log')) return;
    let lastTick = Date.now();
    const triggerRefresh = () => {
      if (document.hidden) return;
      lastTick = Date.now();
      if (tab === 'Overview') void refresh().catch(() => undefined);
      else if (!loadingLogsRef.current) setLogRefresh(value => value + 1);
    };
    const timer = setInterval(triggerRefresh, 30_000);
    const onVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastTick >= 30_000) {
        triggerRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [token, autoRefresh, tab, refresh]);

  const handleLogin = useCallback(async (email: FormDataEntryValue | null, password: FormDataEntryValue | null) => {
    await run(async () => {
      const next = await api<Session>('login', undefined, { email, password });
      saveSession(next);
      setSession(next);
      setTab(readAdminRoute());
    });
  }, [run]);

  const handleSignup = useCallback(async (payload: {
    name: string;
    slug: string;
    adminName: string;
    adminEmail: string;
    adminPassword: string;
    timezone: string;
  }) => {
    await run(async () => {
      const next = await api<Session>('signup_organization', undefined, payload);
      saveSession(next);
      setSession(next);
      setTab(readAdminRoute());
    });
  }, [run]);

  async function logout() {
    await run(async () => {
      try {
        await call('logout');
      } finally {
        dashboardRequest.current++;
        setOverviewDate('');
        saveSession(null);
        setSession(null);
        setSelectedOrg(null);
        setData(null);
        setLogs([]);
        setEditing(null);
        setDeletingUser(null);
        setLightbox(null);
        setPanelUser(null);
      }
    });
  }

  function navigate(target: Tab) {
    const next = SUBMENU_PAGES[target] ?? target;
    if (dirtyRef.current && next !== tab) {
      setPendingRoute(next);
      return;
    }
    const hash = '#' + encodeURIComponent(next);
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
    if (next !== tab) window.scrollTo(0, 0);
    setTab(next);
    setError('');
    setNotice('');
    setLightbox(null);
  }

  function openEmployeeGallery(userId: string) {
    const todayDate = dateKey(zone);
    setGalleryPreset(prev => ({ userId, date: todayDate, seq: prev.seq + 1 }));
    navigate('Gallery');
  }

  async function saveUser(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rawTeamId = String(f.get('teamId') ?? '').trim();
    await run(async () => {
      let shiftId = f.get('shiftId');
      if (shiftId === NEW_TIMING) {
        const newShift = newShiftPayload(String(f.get('shiftStart')), String(f.get('shiftEnd')));
        if (createdShift.current?.name !== newShift.name) {
          const { shift } = await call<{ shift: { id: string } }>('save_shift', { ...newShift, organization_id: attendanceOrganizationId });
          createdShift.current = { id: shift.id, name: newShift.name };
        }
        shiftId = createdShift.current.id;
      }
      await call('save_user', {
        userId: editing && editing !== 'new' ? editing.user_id : undefined,
        name: f.get('name'),
        email: f.get('email'),
        employeeCode: String(f.get('employeeCode') ?? '').trim() || null,
        role: f.get('role'),
        status: f.get('status'),
        teamId: rawTeamId || null,
        shiftId: shiftId ?? undefined,
        isHr: f.has('isHr'),
        password: f.get('password'),
      });
      setEditing(null);
      await refresh();
      setNotice('User account saved.');
    });
  }

  async function assignEmployeeTeamInline(userId: string, nextTeamId: string) {
    setUpdatingTeamUserId(userId);
    setError('');
    setNotice('');
    try {
      const res = await call<{ ok: boolean; teamName?: string }>('assign_user_team', {
        userId,
        teamId: nextTeamId === 'unassigned' ? null : nextTeamId,
      });
      await refresh();
      setNotice(`Updated team assignment to ${res.teamName || 'Unassigned'}. Applicable alert rules updated automatically.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update employee team');
    } finally {
      setUpdatingTeamUserId(null);
    }
  }

  async function applyBulkTeamUpdate() {
    if (selectedUserIds.length === 0) return;
    if (isManager && (!bulkTeamTargetId || bulkTeamTargetId === 'unassigned')) return;
    await run(async () => {
      const res = await call<{ ok: boolean; count: number; teamName?: string }>('bulk_update_users_team', {
        userIds: selectedUserIds,
        teamId: bulkTeamTargetId === 'unassigned' ? null : bulkTeamTargetId,
      });
      setSelectedUserIds([]);
      await refresh();
      setNotice(`Updated team for ${res.count} employee(s) to ${res.teamName || 'Unassigned'}.`);
    });
  }

  async function deleteUser() {
    if (!deletingUser) return;
    const target = deletingUser;
    await run(async () => {
      const res = await call<{ ok: boolean; deletedImages?: number }>('delete_user', {
        userId: target.user_id,
      });
      setDeletingUser(null);
      if (panelUser?.user.user_id === target.user_id) setPanelUser(null);
      if (editing && editing !== 'new' && editing.user_id === target.user_id) setEditing(null);
      await refresh();
      const imgCount = res.deletedImages ?? 0;
      setNotice(
        imgCount > 0
          ? `Deleted employee ${target.name} (${target.email}) and ${imgCount} screenshot${imgCount === 1 ? '' : 's'}.`
          : `Deleted employee ${target.name} (${target.email}).`,
      );
    });
  }

  const handleFlagLightboxShot = useCallback((shot: Shot) => {
    if (flaggingShotId === shot.id) return;
    setFlaggingShotId(shot.id);
    void call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>(
      'flag_screenshot',
      { screenshotId: shot.id, flagged: !shot.is_flagged },
    )
      .then(res => {
        setLightbox(prev => {
          if (!prev) return prev;
          prev.onShotFlagged?.(shot.id, res.is_flagged, res.flagged_by);
          return {
            ...prev,
            shots: prev.shots.map(item =>
              item.id === shot.id
                ? { ...item, is_flagged: res.is_flagged, flagged_by: res.flagged_by }
                : item,
            ),
          };
        });
      })
      .catch(err => setError(err instanceof Error ? err.message : 'Failed to flag screenshot.'))
      .finally(() => setFlaggingShotId(null));
  }, [call, flaggingShotId]);

  const users = data?.users ?? [];
  const userMap = useMemo(() => new Map(users.map(u => [u.user_id, u])), [users]);
  const employees = useMemo(() => users.filter(u => u.role === 'employee'), [users]);
  const devices = data?.devices ?? [];
  const today = dateKey(zone);
  const selectedOverviewDate = overviewDate || today;
  const activity = useMemo(() => (data?.activities ?? []).filter(a => a.local_date === selectedOverviewDate), [data?.activities, selectedOverviewDate]);
  const onlineWindow = Math.max(180, (data?.settings?.sync_interval_seconds ?? 60) * 3) * 1000;

  const isUserOnline = useCallback(
    (id: string) => devices.some(d => d.user_id === id && Date.now() - Date.parse(d.last_seen) < onlineWindow),
    [devices, onlineWindow],
  );

  const latestDeviceByUser = useMemo(() => {
    const map = new Map<string, Device>();
    for (const d of devices) {
      const prev = map.get(d.user_id);
      if (!prev || Date.parse(d.last_seen) > Date.parse(prev.last_seen)) {
        map.set(d.user_id, d);
      }
    }
    return map;
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const q = deviceQuery.trim().toLowerCase();
    return devices.filter(d => {
      const user = userMap.get(d.user_id);
      const info = deviceStatusInfo(d, onlineWindow);
      if (deviceFilter !== 'all' && info.key !== deviceFilter) return false;
      if (!q) return true;
      return (
        (user?.name ?? '').toLowerCase().includes(q) ||
        (user?.email ?? '').toLowerCase().includes(q) ||
        d.device_name.toLowerCase().includes(q) ||
        d.os.toLowerCase().includes(q)
      );
    });
  }, [devices, userMap, onlineWindow, deviceQuery, deviceFilter]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    return users.filter(u => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (userStatusFilter !== 'all' && u.status !== userStatusFilter) return false;
      if (userTeamFilter !== 'all') {
        if (userTeamFilter === 'unassigned') {
          if (u.team_id) return false;
        } else if (u.team_id !== userTeamFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.employee_code ?? u.user_id).toLowerCase().includes(q) ||
        (u.team_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, userQuery, userRoleFilter, userStatusFilter, userTeamFilter]);

  const employeeLogs = useMemo(() => logs.filter(l => Boolean(l.user_id)), [logs]);

  const deviceNameById = useMemo(
    () => new Map(devices.map(d => [d.device_id, d.device_name])),
    [devices],
  );

  const logDeviceOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const log of employeeLogs) {
      const key = auditDeviceKey(log);
      const label = auditDevice(log, deviceNameById);
      if (key && label && !options.has(key)) options.set(key, label);
    }
    if (logDeviceFilter && !options.has(logDeviceFilter.key)) {
      options.set(logDeviceFilter.key, logDeviceFilter.label);
    }
    const labelCounts = new Map<string, number>();
    for (const label of options.values()) {
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    }
    return [...options]
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([key, label]) => ({
        key,
        label,
        displayLabel: (labelCounts.get(label) ?? 0) > 1
          ? `${label} (${key.startsWith('id:') ? key.slice(3) : 'name only'})`
          : label,
      }));
  }, [employeeLogs, deviceNameById, logDeviceFilter]);

  const logDeviceKey = logDeviceFilter?.key ?? '';
  const filteredLogs = useMemo(
    () => filterAuditLogs(employeeLogs, logActionFilter, logQuery, userMap, deviceNameById, logDeviceKey),
    [employeeLogs, logActionFilter, logQuery, userMap, deviceNameById, logDeviceKey],
  );

  const devicePage = useTablePage(filteredDevices, deviceQuery, deviceFilter);
  const activityPage = useTablePage(data?.segments ?? [], selectedOverviewDate);
  const userPage = useTablePage(filteredUsers, userQuery, userRoleFilter, userStatusFilter, userTeamFilter);
  const logPage = useTablePage(filteredLogs, logQuery, logActionFilter, logDeviceKey);
  const hasAuditFilters = Boolean(logQuery.trim() || logActionFilter !== 'all' || logDeviceKey);

  if (session && session.user.role === 'super_admin' && !selectedOrg) {
    return (
      <Suspense fallback={<LoadingState message="Loading Super Admin…" />}>
        <SuperAdminPage
          session={session}
          theme={theme}
          onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
          onSelectOrg={org => setSelectedOrg(org)}
          onLogout={() => void logout()}
        />
      </Suspense>
    );
  }

  if (!session) {
    return (
      <Suspense fallback={<LoadingState message="Loading Sky Track…" />}>
        <LandingPage
          theme={theme}
          onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
          appDownload={appDownload}
          configured={configured}
          busy={busy}
          error={error}
          onClearError={() => setError('')}
          onLogin={handleLogin}
          onSignup={handleSignup}
        />
      </Suspense>
    );
  }

  const onlineCount = employees.filter(e => isUserOnline(e.user_id)).length;
  const activeNavGroup = ADMIN_NAV_GROUPS.find(g =>
    g.items.some(item => item.id === tab || item.children?.some(c => c.id === tab)),
  );
  const parentNavItem = activeNavGroup?.items.find(item => item.children?.some(child => child.id === tab));
  // Managers may open a page of a submenu but not the page its parent leads to. The parent link then keeps them here.
  const parentPage = (parentNavItem && SUBMENU_PAGES[parentNavItem.id]) ?? tab;
  const attendanceReportView = (Object.keys(ATTENDANCE_REPORTS) as Array<keyof typeof ATTENDANCE_REPORTS>)
    .find(view => ATTENDANCE_REPORTS[view] === tab);
  const commSection: 'overview' | 'groups' | 'files' | 'settings' | null =
    tab === 'Chat Overview' ? 'overview'
    : tab === 'Groups' ? 'groups'
    : tab === 'Shared Files' ? 'files'
    : tab === 'Chat Settings' ? 'settings'
    : null;

  const selectablePageUsers = isManager
    ? userPage.items.filter(u => u.role !== 'admin')
    : userPage.items;

  const downloadLinks = (
    <>
      <a
        className="btn btn-secondary"
        href={appDownload.url}
        target="_blank"
        rel="noreferrer"
        title={appDownload.version ? `Download Sky Track for Windows (${appDownload.version})` : 'Download Sky Track for Windows'}
      >
        <Download size={14} />
        <span>Windows</span>
      </a>
      <MacDownloadLinks armUrl={appDownload.armUrl} intelUrl={appDownload.intelUrl} large={false} />
    </>
  );

  return (
    <>
      {selectedOrg && (
        <div className="sa-org-banner">
          <span>
            Viewing Organization: <strong>{selectedOrg.name}</strong> ({selectedOrg.slug})
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              dashboardRequest.current++;
              setSelectedOrg(null);
              setData(null);
              setPanelUser(null);
              setLightbox(null);
            }}
          >
            ← Back to Super Admin
          </button>
        </div>
      )}
      <div className="app-shell">
      <div className="mobile-topbar">
        <div className="mobile-topbar-brand">
          <img src={skyTrackLogo} alt="Sky Track" className="brand-logo" />
          <div>
            <strong>Sky Track</strong>
            <small>{pageTitle}</small>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-icon"
          aria-label="Toggle navigation"
          aria-controls="workspace-sidebar"
          aria-expanded={mobileNavOpen}
          ref={mobileNavToggle}
          onClick={() => setMobileNavOpen(v => !v)}
        >
          {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>
      <Sidebar
        groups={visibleNavGroups}
        activeRoute={tab}
        onSelectRoute={navigate}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => { if (mobileNavOpen) closeMobileNav(); }}
        pinned={sidebarPinned}
        onTogglePinned={() => {
          const next = !sidebarPinned;
          setSidebarPinned(next);
          try {
            localStorage.setItem('skytrack.sidebarPinned', String(next));
          } catch {
            // ignore storage errors
          }
        }}
        header={
          <SidebarHeader
            logoSrc={skyTrackLogo}
            title="Sky Track"
            subtitle="Admin Console"
          />
        }
        footer={
          <SidebarFooter
            theme={theme}
            onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
            userName={session.user.name}
            userEmail={session.user.email}
            onLogout={() => void logout()}
            busy={busy}
          />
        }
      />

      <main className="main-area" inert={mobileNavOpen}>
        <div className="page-container">
          <header className="page-header">
            <div className="flex flex-col gap-[4px]">
              {parentNavItem ? (
                <nav className="page-breadcrumb" aria-label="Breadcrumb">
                  <span>{activeNavGroup?.label}</span>
                  <span aria-hidden="true">/</span>
                  <button type="button" className="breadcrumb-link" onClick={() => navigate(allowedRouteIds.has(parentPage) ? parentPage : tab)}>
                    {parentNavItem.label}
                  </button>
                  <span aria-hidden="true">/</span>
                  <span>{pageTitle}</span>
                </nav>
              ) : (
                <p className="eyebrow">{activeNavGroup?.label ?? 'ADMIN WORKSPACE'}</p>
              )}
              <h1>{pageTitle}</h1>
            </div>

            <div className="workspace-header-actions">
              <span className="pill-meta tabular workspace-header-date">
                <Clock size={14} className="shrink-0" />
                <span className="min-w-0 whitespace-normal wrap-anywhere">{today} · {zone}</span>
              </span>
              {(tab === 'Overview' || tab === 'Audit log') && (
                <label className="auto-refresh-toggle">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={e => setAutoRefresh(e.target.checked)}
                  />
                  <span>Auto-refresh (30s)</span>
                </label>
              )}
              <div className="desktop-download-links">{downloadLinks}</div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    // Reloading a page with unsaved edits would throw them away
                    if (!dirtyRef.current) setRefreshKey(value => value + 1);
                    await refresh();
                    if (tab === 'Audit log') {
                      setLogRefresh(value => value + 1);
                    }
                  })
                }
              >
                <RefreshCw size={14} className={busy ? 'spin' : ''} />
                <span>Refresh</span>
              </button>
              <details className="mobile-download-links">
                <summary className="btn btn-secondary"><Download size={14} /> Desktop apps</summary>
                <div>{downloadLinks}</div>
              </details>
            </div>
          </header>

          {error && !editing && !deletingUser && (
            <AlertBanner tone="error" onDismiss={() => setError('')} dismissLabel="Dismiss error">
              {error}
            </AlertBanner>
          )}

          {notice && (
            <AlertBanner tone="success" onDismiss={() => setNotice('')} dismissLabel="Dismiss notice">
              {notice}
            </AlertBanner>
          )}

          {!data && (
            busy ? (
              <section className="panel">
                <LoadingState message="Loading workspace…" />
              </section>
            ) : (
              <EmptyState
                title="Workspace data unavailable"
                description="Try clicking Refresh to reload workspace data."
              />
            )
          )}

          {data && tab === 'Overview' && (
            <>
              <div className="overview-date-bar">
                <SegmentedControl
                  ariaLabel="Overview views"
                  options={[
                    { value: 'summary', label: 'Daily overview' },
                    { value: 'breakdown', label: 'Daily breakdown' },
                    { value: 'trends', label: 'Work trends' },
                    { value: 'devices', label: 'Device status' },
                    { value: 'log', label: 'Activity log' },
                  ]}
                  value={overviewView}
                  onChange={setOverviewView}
                />
                <div className="date-nav">
                  <button type="button" className="btn btn-secondary btn-icon" aria-label="Previous activity day" onClick={() => setOverviewDate(shiftDate(selectedOverviewDate, -1))}><ChevronLeft size={16} /></button>
                  <input className="input" type="date" aria-label="Activity date" value={selectedOverviewDate} max={today} onChange={e => {
                    if (e.currentTarget.validity.valid) setOverviewDate(e.currentTarget.value);
                  }} />
                  <button type="button" className="btn btn-secondary btn-icon" aria-label="Next activity day" disabled={selectedOverviewDate >= today} onClick={() => setOverviewDate(shiftDate(selectedOverviewDate, 1))}><ChevronRight size={16} /></button>
                  <button type="button" className="btn btn-secondary" onClick={() => setOverviewDate('')}>Today</button>
                </div>
              </div>
              {overviewView !== 'devices' && data.date && data.date !== selectedOverviewDate ? (
                <section className="panel" aria-live="polite">{busy ? 'Loading daily activity…' : 'Daily activity is unavailable for this date.'}</section>
              ) : (overviewView === 'summary' || overviewView === 'breakdown' || overviewView === 'trends') && (
                <DailyOverview
                  employees={employees}
                  activities={activity}
                  usage={data.usage}
                  segments={data.segments}
                  settings={data.settings}
                  date={selectedOverviewDate}
                  view={overviewView}
                  duration={duration}
                  initials={initials}
                  openEmployee={openEmployee}
                  loadHistory={loadOverviewHistory}
                  onMetricClick={(metric) => {
                    if (metric === 'present') setOverviewView('breakdown');
                    else if (allowedRouteIds.has('Attendance')) navigate('Attendance');
                  }}
                />
              )}

              {overviewView === 'devices' && (
              <section className="panel">
                <PanelHeader
                  title="Device status"
                  subtitle={`${onlineCount} employees synced recently · Live device data`}
                  actions={
                    <div className="toolbar">
                      <SearchInput
                        value={deviceQuery}
                        onChange={setDeviceQuery}
                        placeholder="Search employee, device, or OS…"
                        className="toolbar-grow"
                      />
                      <select
                        className="select toolbar-select"
                        aria-label="Filter device status"
                        value={deviceFilter}
                        onChange={e => setDeviceFilter(e.target.value)}
                      >
                        <option value="all">All statuses</option>
                        <option value="active">Active</option>
                        <option value="idle">Idle</option>
                        <option value="paused">Paused</option>
                        <option value="checked_out">Checked out</option>
                        <option value="offline">Offline</option>
                      </select>
                    </div>
                  }
                />

                {!filteredDevices.length ? (
                  <EmptyState
                    title={devices.length ? 'No matching devices' : 'No device activity synced yet'}
                    description={
                      devices.length
                        ? 'Try clearing your search or status filter.'
                        : 'Devices will appear here as employees sign in and check in from the Sky Track desktop app.'
                    }
                  />
                ) : (
                  <TableFrame label="Devices" pagination={devicePage}>
                    <table>
                      <thead>
                        <tr>
                          <th>Employee</th>
                          <th>Device</th>
                          <th>Status</th>
                          <th className="num">Active</th>
                          <th className="num">Idle</th>
                          <th className="num">Activity</th>
                          <th>Last input</th>
                          <th className="num">Shots</th>
                          <th>Last seen</th>
                          <th className="actions-col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {devicePage.items.map(d => {
                          const user = userMap.get(d.user_id);
                          const status = deviceStatusInfo(d, onlineWindow);
                          return (
                            <tr key={d.user_id + d.device_id}>
                              <td>
                                <div className="user-cell">
                                  <span className="avatar">{initials(user?.name ?? d.user_id)}</span>
                                  <div className="user-cell-text">
                                    {user ? (
                                      <button type="button" className="emp-link-btn user-cell-name" onClick={() => openEmployee(user)}>
                                        {user.name}
                                      </button>
                                    ) : (
                                      <span className="user-cell-name">{d.user_id}</span>
                                    )}
                                    {user?.email && <span className="user-cell-sub">{user.email}</span>}
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="user-cell-text">
                                  <span className="user-cell-name">{d.device_name}</span>
                                  <span className="user-cell-sub">{d.os}</span>
                                </div>
                              </td>
                              <td>
                                <Badge tone={status.tone} dot>{status.label}</Badge>
                                {'reason' in status && status.reason && (
                                  <div
                                    className="user-cell-sub"
                                    title={status.reason}
                                    style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}
                                  >
                                    {status.reason}
                                  </div>
                                )}
                              </td>
                              <td className="num">{duration(d.monitored_seconds ?? 0)}</td>
                              <td className="num">{duration(d.idle_seconds ?? 0)}</td>
                              <td className="num">{activityPercent(d.active_input_seconds ?? 0, d.monitored_seconds ?? 0, d.idle_seconds ?? 0)}</td>
                              <td className="tabular">{stamp(d.last_input_at ?? null, zone)}</td>
                              <td className="num">{d.screenshots_today ?? 0}</td>
                              <td className="tabular">{stamp(d.last_seen, zone)}</td>
                              <td className="actions-col">
                                <div className="inline-flex items-center justify-end gap-[6px]">
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => openEmployeeGallery(d.user_id)}
                                  >
                                    <Eye size={13} />
                                    <span>Gallery</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableFrame>
                )}
              </section>
              )}

              {overviewView === 'log' && (!data.date || data.date === selectedOverviewDate) && (
              <section className="panel">
                <PanelHeader
                  title="Activity & idle log"
                  subtitle={`Active sessions and inactivity periods synced for ${selectedOverviewDate}.`}
                />

                {!(data.segments ?? []).length ? (
                  <EmptyState
                    title="No activity or idle logs for this date"
                    description="Active and idle segments will appear here automatically every minute while employees are checked in."
                  />
                ) : (
                  <TableFrame label="Daily activity" pagination={activityPage}>
                    <table>
                      <thead>
                        <tr>
                          <th>Employee</th>
                          <th>Device</th>
                          <th>Type</th>
                          <th>Start</th>
                          <th>End</th>
                          <th className="num">Duration</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activityPage.items.map(s => {
                          const empName = (s.user_id ? userMap.get(s.user_id)?.name : undefined) ?? s.user_id ?? '—';
                          const devName = deviceNameById.get(s.device_id) ?? s.device_id;
                          return (
                            <tr key={s.id}>
                              <td><span className="cell-text">{empName}</span></td>
                              <td><span className="cell-text">{devName}</span></td>
                              <td>
                                <Badge tone={segmentTone(s.type)} dot>{segmentLabel(s.type)}</Badge>
                              </td>
                              <td className="tabular">{timeOnly(s.start_at, zone)}</td>
                              <td className="tabular">{s.end_at ? timeOnly(s.end_at, zone) : 'Open'}</td>
                              <td className="num">{s.duration_seconds !== undefined ? duration(s.duration_seconds) : '—'}</td>
                              <td className="table-wrap-cell">{s.reason ?? '—'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableFrame>
                )}
              </section>
              )}
            </>
          )}

          <ErrorBoundary resetKey={tab}>
          <Suspense fallback={<section className="panel"><LoadingState message="Loading module…" /></section>}>
          {data && tab === 'Devices' && allowedRouteIds.has(tab) && (
            <DevicesPage
              devices={devices}
              users={users}
              onlineWindow={onlineWindow}
              timezone={zone}
              deviceStatusInfo={deviceStatusInfo}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && tab === 'Timeline' && allowedRouteIds.has(tab) && (
            <TimelinePage
              refreshKey={refreshKey}
              today={today}
              timezone={zone}
              users={users}
              loadGallery={loadEmployeeGallery}
              onFlagShot={
                !isManager
                  ? (screenshotId, flagged) =>
                      call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>('flag_screenshot', { screenshotId, flagged })
                  : undefined
              }
              onOpenLightbox={(shot, list, appLogs, userId) => {
                const nextShots = list && list.length > 0 ? list : [shot];
                const idx = nextShots.findIndex(s => s.id === shot.id);
                setLightbox({
                  shots: nextShots,
                  index: idx >= 0 ? idx : 0,
                  appLogs: appLogs ?? [],
                  userId: userId ?? null,
                });
              }}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && tab === 'Gallery' && allowedRouteIds.has(tab) && (
            <GalleryPage
              key={data.settings?.organization_id ?? 'default'}
              users={users}
              zone={zone}
              currentUserId={session.user.user_id}
              canFlag={!isManager}
              initialUserId={galleryPreset.userId}
              initialDate={galleryPreset.date}
              autoLoadSeq={galleryPreset.seq}
              call={call}
              run={run}
              onError={setError}
              onOpenLightbox={(nextShots, index, appLogs, userId, onShotFlagged) => {
                setLightbox({ shots: nextShots, index, appLogs, userId, onShotFlagged });
              }}
            />
          )}
          {data && data.settings && tab === 'Settings/Monitoring' && allowedRouteIds.has(tab) && (
            <SettingsPage
              key={data.settings.organization_id}
              settings={data.settings}
              zone={zone}
              busy={busy}
              run={run}
              call={call}
              onSaved={async () => {
                await refresh();
                setNotice('Workspace settings updated.');
              }}
              onNavigateWorkSchedule={() => navigate('Work Schedule')}
              onDirtyChange={reportDirty}
            />
          )}
          {data && tab === 'Attendance' && allowedRouteIds.has(tab) && (
            <AttendanceReportsPage refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Work Schedule' && allowedRouteIds.has(tab) && (
            <WorkSchedulePage refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Breaks' && allowedRouteIds.has(tab) && (
            <BreakManagementPage refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Leaves' && allowedRouteIds.has(tab) && (
            <LeaveManagementPage refreshKey={refreshKey} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Settings/Breaks' && allowedRouteIds.has(tab) && (
            <BreakManagementPage key="break-settings" initialTab="settings" refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} onDirtyChange={reportDirty} />
          )}
          {data && tab === 'Settings/Alert Rules' && allowedRouteIds.has(tab) && (
            <AlertRulesTab refreshKey={refreshKey} teams={orgTeams} users={users} timezone={zone} call={call} />
          )}
          {data && tab === 'Settings/Leave Types' && allowedRouteIds.has(tab) && (
            <LeaveManagementPage key="leave-types" initialTab="types" refreshKey={refreshKey} token={session.token} organizationId={attendanceOrganizationId} employees={users} />
          )}
          {data && tab === 'Attendance Settings' && allowedRouteIds.has(tab) && (
            <AttendanceSettingsPage token={session.token} organizationId={attendanceOrganizationId} onDirtyChange={reportDirty} />
          )}
          {data && commSection && allowedRouteIds.has(tab) && (
            <AdminCommunicationPage section={commSection} refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} onDirtyChange={reportDirty} />
          )}
          {data && tab === 'Reports/Working Hours' && allowedRouteIds.has(tab) && (
            <ReportPage
              today={today}
              users={users}
              load={async (startDate, endDate, userId) => (await call<{ rows: Activity[] }>('report', { startDate, endDate, userId })).rows}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && attendanceReportView && allowedRouteIds.has(tab) && (
            <AttendanceReportsPage
              key="report"
              view={attendanceReportView}
              onViewChange={view => navigate(ATTENDANCE_REPORTS[view])}
              refreshKey={refreshKey}
              timezone={zone}
              token={session.token}
              organizationId={attendanceOrganizationId}
              employees={users}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && tab === 'Reports/Break Report' && allowedRouteIds.has(tab) && (
            <BreakManagementPage key="break-report" refreshKey={refreshKey} timezone={zone} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Reports/Leave Report' && allowedRouteIds.has(tab) && (
            <LeaveManagementPage key="leave-report" initialTab="report" onOpenRequests={() => navigate('Leaves')} refreshKey={refreshKey} token={session.token} organizationId={attendanceOrganizationId} employees={users} onSelectEmployee={openEmployee} />
          )}
          {data && tab === 'Teams' && allowedRouteIds.has(tab) && (
            <TeamsPage
              users={users}
              timezone={zone}
              call={call}
              onSelectEmployee={openEmployee}
              onDataChanged={() => void refresh()}
              refreshKey={refreshKey}
              onOpenAlertRules={() => navigate('Settings/Alert Rules')}
            />
          )}
          {data && tab === 'Alerts' && allowedRouteIds.has(tab) && (
            <AlertsPage
              users={users}
              today={today}
              timezone={zone}
              onOpenRules={() => navigate('Settings/Alert Rules')}
              refreshKey={refreshKey}
              initialTeams={orgTeams}
              userRole={session.user.role}
              call={call}
              onSelectEmployee={openEmployee}
            />
          )}
          </Suspense>
          </ErrorBoundary>

          {data && tab === 'Employees' && allowedRouteIds.has(tab) && (
            <section className="panel">
              <PanelHeader
                title="Workspace users"
                subtitle={`${users.length} total accounts · ${employees.length} employees`}
                actions={
                  <div className="toolbar">
                    <SearchInput
                      value={userQuery}
                      onChange={setUserQuery}
                      placeholder="Search name, email, ID, team…"
                      className="toolbar-grow"
                    />
                    <select
                      className="select toolbar-select"
                      aria-label="Filter team"
                      value={userTeamFilter}
                      onChange={e => setUserTeamFilter(e.target.value)}
                    >
                      <option value="all">All Teams</option>
                      {!isManager && <option value="unassigned">Unassigned</option>}
                      {orgTeams.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="select toolbar-select"
                      aria-label="Filter role"
                      value={userRoleFilter}
                      onChange={e => setUserRoleFilter(e.target.value)}
                    >
                      <option value="all">All roles</option>
                      <option value="employee">Employee</option>
                      <option value="manager">Team Manager</option>
                      <option value="admin">Admin</option>
                    </select>
                    <select
                      className="select toolbar-select"
                      aria-label="Filter status"
                      value={userStatusFilter}
                      onChange={e => setUserStatusFilter(e.target.value)}
                    >
                      <option value="all">All statuses</option>
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                    </select>
                    {!isManager && (
                      <button type="button" className="btn btn-primary" onClick={() => {
                        setError('');
                        setNewUserRole('employee');
                        createdShift.current = null;
                        setEditing('new');
                      }}>
                        <UserPlus size={15} />
                        <span>Add user</span>
                      </button>
                    )}
                  </div>
                }
              />

              {selectedUserIds.length > 0 && (
                <div
                  className="mb-[12px] flex flex-wrap items-center justify-between gap-[10px] rounded-[8px] px-[12px] py-[8px]"
                  style={{ background: 'var(--accent-soft)', border: '1px solid var(--accent)' }}
                >
                  <span className="text-[13px] font-medium">
                    {selectedUserIds.length} employee{selectedUserIds.length === 1 ? '' : 's'} selected for bulk team update
                  </span>
                  <div className="flex flex-wrap items-center gap-[8px]">
                    <select
                      className="select toolbar-select"
                      aria-label="Bulk target team"
                      value={bulkTeamTargetId}
                      onChange={e => setBulkTeamTargetId(e.target.value)}
                    >
                      {!isManager && <option value="unassigned">Unassigned</option>}
                      {orgTeams.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || (isManager && (!bulkTeamTargetId || bulkTeamTargetId === 'unassigned'))}
                      onClick={() => void applyBulkTeamUpdate()}
                    >
                      Apply Team
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedUserIds([])}>
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {!filteredUsers.length ? (
                <EmptyState
                  title="No users match your filters"
                  description="Adjust your search or filter selections, or add a new user account."
                />
              ) : (
                <TableFrame label="Users" pagination={userPage}>
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 34 }}>
                          <input
                            type="checkbox"
                            aria-label="Select all visible employees"
                            disabled={selectablePageUsers.length === 0}
                            checked={
                              selectablePageUsers.length > 0 &&
                              selectablePageUsers.every(u => selectedUserIds.includes(u.user_id))
                            }
                            onChange={e => {
                              if (e.target.checked) {
                                setSelectedUserIds(prev => [...new Set([...prev, ...selectablePageUsers.map(u => u.user_id)])]);
                              } else {
                                const pageIds = new Set(selectablePageUsers.map(u => u.user_id));
                                setSelectedUserIds(prev => prev.filter(id => !pageIds.has(id)));
                              }
                            }}
                          />
                        </th>
                        <th>Employee Name</th>
                        <th>Email</th>
                        <th>Employee ID</th>
                        <th>Team</th>
                        <th>Shift</th>
                        <th>Role</th>
                        <th>Created Date</th>
                        <th>Status</th>
                        <th className="actions-col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userPage.items.map(u => {
                        const latestDevice = latestDeviceByUser.get(u.user_id);
                        const live = latestDevice
                          ? deviceStatusInfo(latestDevice, onlineWindow)
                          : { label: 'Offline', tone: 'neutral' as const, key: 'offline' };
                        const canEditTeam = !isManager || u.role !== 'admin';
                        return (
                        <tr key={u.user_id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${u.name}`}
                              disabled={!canEditTeam}
                              checked={selectedUserIds.includes(u.user_id)}
                              onChange={e => {
                                if (e.target.checked) setSelectedUserIds(prev => [...prev, u.user_id]);
                                else setSelectedUserIds(prev => prev.filter(id => id !== u.user_id));
                              }}
                            />
                          </td>
                          <td>
                            <div className="user-cell">
                              <span className="avatar">{initials(u.name)}</span>
                              <div className="user-cell-text">
                                <button type="button" className="emp-link-btn user-cell-name" onClick={() => openEmployee(u)}>{u.name}</button>
                                <div className="flex items-center gap-[4px]">
                                  <Badge tone={live.tone} dot>{live.label}</Badge>
                                  {'reason' in live && live.reason && (
                                    <span className="muted max-w-[110px] truncate text-[11px]" title={live.reason}>
                                      {live.reason}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="text-[12.5px]"><span className="cell-text">{u.email}</span></td>
                          <td className="mono text-[12px]">{u.employee_code || u.user_id.slice(0, 10)}</td>
                          <td>
                            {canEditTeam ? (
                              <select
                                className="select toolbar-select"
                                style={{ width: 160, height: 32, fontSize: 12.5 }}
                                aria-label={`Assign team for ${u.name}`}
                                disabled={updatingTeamUserId === u.user_id}
                                value={u.team_id || 'unassigned'}
                                onChange={e => void assignEmployeeTeamInline(u.user_id, e.target.value)}
                              >
                                {(!isManager || !u.team_id) && <option value="unassigned">Unassigned</option>}
                                {orgTeams.map(t => (
                                  <option key={t.id} value={t.id}>
                                    {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-[12.5px] muted">{u.team_name || 'Unassigned'}</span>
                            )}
                          </td>
                          <td className="text-[12.5px]"><span className="cell-text">{u.shift_name || 'Default Shift'}</span></td>
                          <td>
                            <div className="flex flex-wrap items-center gap-[4px]">
                              <Badge tone={u.role === 'admin' ? 'accent' : u.role === 'manager' ? 'warning' : 'neutral'}>
                                {u.role === 'admin' ? 'Admin' : u.role === 'manager' ? 'Team Manager' : 'Employee'}
                              </Badge>
                              {u.is_hr && <Badge tone="positive">HR</Badge>}
                            </div>
                          </td>
                          <td className="tabular text-[12.5px]">{stamp(u.created_at, zone)}</td>
                          <td>
                            <Badge tone={u.status === 'active' ? 'positive' : 'danger'} dot>
                              {u.status === 'active' ? 'Active' : 'Suspended'}
                            </Badge>
                          </td>
                          <td className="actions-col">
                            <div className="inline-flex items-center justify-end gap-[6px]">
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => openEmployeeGallery(u.user_id)}
                              >
                                <Images size={13} />
                                <span>Gallery</span>
                              </button>
                              {!isManager && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => { setError(''); setEditing(u); }}
                                >
                                  <Pencil size={13} />
                                  <span>Edit</span>
                                </button>
                              )}
                              {!isManager && u.role === 'employee' && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busy}
                                  aria-label={`Delete ${u.name}`}
                                  onClick={() => { setError(''); setDeletingUser(u); }}
                                >
                                  <Trash2 size={13} />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableFrame>
              )}
            </section>
          )}

          {data && tab === 'Audit log' && allowedRouteIds.has(tab) && (
            <section className="panel">
              {logs.some(l => !l.user_id) && (
                <AlertBanner tone="error">
                  The Supabase <code>admin-api</code> backend is still serving an older schema (admin access logs). Deploy the latest Supabase migration and Edge Function to see employee audit events.
                </AlertBanner>
              )}
              <PanelHeader
                title="Employee audit"
                subtitle={`Search covers the latest 500 entries for the selected event. ${filteredLogs.length} matches across all pages.`}
                actions={
                  <div className="toolbar">
                    <SearchInput
                      value={logQuery}
                      onChange={setLogQuery}
                      placeholder="Filter by employee, device, action, or details…"
                      className="toolbar-grow"
                    />
                    <select
                      className="select toolbar-select"
                      aria-label="Filter audit event"
                      value={logActionFilter}
                      onChange={e => {
                        setLogs([]);
                        setLoadingLogs(true);
                        setLogActionFilter(e.target.value);
                      }}
                    >
                      <option value="all">All events</option>
                      <option value="employee_active">Employee active</option>
                      <option value="injected_mouse_detected">Injected mouse movement</option>
                      <option value="idle_started">Idle started</option>
                      <option value="activity_resumed">Activity resumed</option>
                      <option value="check_in">Check in</option>
                      <option value="check_out">Check out</option>
                      <option value="sign_in">Sign in</option>
                      <option value="sign_out">Sign out</option>
                      <option value="manual_pause">Manual pause</option>
                      <option value="system_pause">System pause</option>
                    </select>
                    <select
                      className="select toolbar-select"
                      aria-label="Filter audit device"
                      value={logDeviceKey}
                      onChange={e => {
                        setLogDeviceFilter(logDeviceOptions.find(option => option.key === e.target.value) ?? null);
                      }}
                    >
                      <option value="">All devices</option>
                      {logDeviceOptions.map(({ key, displayLabel }) => (
                        <option key={key} value={key}>{displayLabel}</option>
                      ))}
                    </select>
                  </div>
                }
              />

              {loadingLogs && !filteredLogs.length ? (
                <LoadingState message="Loading audit entries…" />
              ) : logsFailed && !logs.length ? (
                <EmptyState
                  title="Audit entries could not be loaded"
                  action={<button type="button" className="btn btn-secondary btn-sm" onClick={() => setLogRefresh(value => value + 1)}>Try again</button>}
                />
              ) : !filteredLogs.length ? (
                <EmptyState
                  title={hasAuditFilters ? 'No matching employee audit entries' : 'No employee audit entries yet'}
                  description={hasAuditFilters ? 'Try adjusting your search or filters.' : 'Employee sign-ins, check-ins, active mouse/keyboard checks, idle periods, and check-outs will appear here.'}
                />
              ) : (
                <TableFrame label="Audit logs" pagination={logPage}>
                  <table>
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Employee</th>
                        <th>Device</th>
                        <th>Event</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logPage.items.map(l => {
                        const emp = userMap.get(l.user_id);
                        const devName = auditDevice(l, deviceNameById) ?? '—';
                        return (
                          <tr key={l.id}>
                            <td className="tabular">{stamp(l.timestamp, zone)}</td>
                            <td>
                              {emp ? (
                                <div className="user-cell-text">
                                  <button type="button" className="emp-link-btn user-cell-name" onClick={() => openEmployee(emp)}>{emp.name}</button>
                                  <span className="user-cell-sub">{emp.email}</span>
                                </div>
                              ) : (
                                <span className="mono muted">{l.user_id || '—'}</span>
                              )}
                            </td>
                            <td><span className="cell-text">{devName}</span></td>
                            <td><Badge tone={auditActionTone(l.action)} dot>{formatActionLabel(l.action)}</Badge></td>
                            <td className="table-wrap-cell">{l.details ?? '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableFrame>
              )}
            </section>
          )}
        </div>
      </main>

      {editing && (
        <Modal
          open
          size="sm"
          title={editing === 'new' ? 'Add user' : 'Edit user'}
          onClose={() => { if (!busy) { setEditing(null); setError(''); } }}
        >
          <form className="dialog-form" onSubmit={saveUser}>
            <label className="field">
              <span className="field-label">Full name <span className="required-mark" aria-hidden="true">*</span></span>
              <input
                className="input"
                name="name"
                required
                maxLength={100}
                disabled={busy}
                defaultValue={editing === 'new' ? '' : editing.name}
              />
            </label>

            <label className="field">
              <span className="field-label">Email <span className="required-mark" aria-hidden="true">*</span></span>
              <input
                className="input"
                name="email"
                type="email"
                required
                disabled={busy}
                defaultValue={editing === 'new' ? '' : editing.email}
              />
            </label>

            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Employee ID (optional)</span>
                <input
                  className="input"
                  name="employeeCode"
                  maxLength={40}
                  disabled={busy}
                  placeholder="e.g. EMP-1042"
                  defaultValue={editing === 'new' ? '' : (editing.employee_code ?? '')}
                />
              </label>

              <label className="field">
                <span className="field-label">Assigned Team</span>
                <select
                  className="select"
                  name="teamId"
                  disabled={busy}
                  defaultValue={editing === 'new' ? '' : (editing.team_id ?? '')}
                >
                  {!isManager && <option value="">Unassigned</option>}
                  {orgTeams.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Role</span>
                <select
                  className="select"
                  name="role"
                  disabled={busy}
                  defaultValue={editing === 'new' ? 'employee' : editing.role}
                  onChange={event => setNewUserRole(event.target.value)}
                >
                  <option value="employee">Employee</option>
                  <option value="manager">Team Manager</option>
                  <option value="admin">Admin</option>
                </select>
              </label>

              <label className="field">
                <span className="field-label">Status</span>
                <select className="select" name="status" disabled={busy} defaultValue={editing === 'new' ? 'active' : editing.status}>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </label>
            </div>

            {editing === 'new' && newUserRole === 'employee' && (
              <ShiftTimingField call={call} organizationId={attendanceOrganizationId} disabled={busy} />
            )}

            <label className="checkbox-row text-[13px]">
              <input
                type="checkbox"
                name="isHr"
                disabled={busy}
                defaultChecked={editing === 'new' ? false : Boolean(editing.is_hr)}
              />
              <span>Authorized HR User (eligible to receive HR alert notifications)</span>
            </label>

            <label className="field">
              <span className="field-label">
                {editing === 'new' ? <>Password <span className="required-mark" aria-hidden="true">*</span></> : 'New password (optional)'}
              </span>
              <input
                className="input"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                disabled={busy}
                required={editing === 'new'}
                placeholder={editing === 'new' ? 'Minimum 12 characters' : 'Leave blank to keep current'}
              />
              <span className="field-hint">Must be 12–128 characters.</span>
            </label>

            {error && <AlertBanner tone="error">{error}</AlertBanner>}

            <div className="dialog-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => { setEditing(null); setError(''); }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save user'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDialog
        open={Boolean(pendingRoute)}
        title="Discard unsaved changes?"
        description={`Your unsaved changes on ${pageTitle} will be lost.`}
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onClose={() => setPendingRoute(null)}
        onConfirm={() => {
          if (!pendingRoute) return;
          dirtyRef.current = false;
          setPendingRoute(null);
          navigate(pendingRoute);
        }}
      />

      {deletingUser && (
        <ConfirmDialog
          open
          title="Delete employee"
          tone="danger"
          confirmLabel="Delete employee"
          busy={busy}
          onClose={() => { if (!busy) { setDeletingUser(null); setError(''); } }}
          onConfirm={() => void deleteUser()}
          description={<>
            {error && <AlertBanner tone="error" className="mb-3">{error}</AlertBanner>}
            Are you sure you want to permanently delete{' '}
            <strong className="text-[var(--text)]">{deletingUser.name}</strong> ({deletingUser.email})?
            This will immediately revoke their desktop sessions and permanently remove their activity logs, attendance records, leave records, and{' '}
            <strong className="text-[var(--danger-text)]">all captured screenshots</strong>.
            If you want to keep historical data, suspend the account instead.
          </>}
        />
      )}

      {lightbox && (
        <ErrorBoundary resetKey={lightbox.index} onReset={() => setLightbox(null)}>
          <Suspense fallback={null}>
            <ScreenshotLightbox
              shots={lightbox.shots}
              index={lightbox.index}
              appLogs={lightbox.appLogs}
              userName={lightbox.userId ? userMap.get(lightbox.userId)?.name : undefined}
              timezone={zone}
              canFlag={!isManager}
              flaggingShotId={flaggingShotId}
              onFlagShot={handleFlagLightboxShot}
              onChangeIndex={nextIndex => setLightbox(prev => (prev ? { ...prev, index: nextIndex } : prev))}
              onClose={() => setLightbox(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {panelUser && data && (
        <ErrorBoundary resetKey={panelUser.user.user_id} onReset={() => setPanelUser(null)}>
          <Suspense fallback={null}>
            <EmployeeDetailDrawer
              key={JSON.stringify([data.settings?.organization_id, panelUser.user.user_id, panelUser.date ?? selectedOverviewDate])}
              user={userMap.get(panelUser.user.user_id) ?? panelUser.user}
              date={panelUser.date ?? selectedOverviewDate}
              timezone={zone}
              onlineWindow={onlineWindow}
              devices={devices}
              activities={data.activities}
              teams={orgTeams}
              canLiveScreen={!isManager}
              canUnassignTeam={!isManager}
              onAssignTeam={(userId, nextTeamId) => assignEmployeeTeamInline(userId, nextTeamId)}
              loadGallery={loadEmployeeGallery}
              liveScreenCall={call}
              onClose={() => setPanelUser(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary fullScreen>
    <App />
  </ErrorBoundary>,
);
