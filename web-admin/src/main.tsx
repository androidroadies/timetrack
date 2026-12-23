import { auditDevice, auditDeviceKey, filterAuditLogs, formatActionLabel } from './audit';
import { AlertsPage } from './AlertsPage';
import { DailyOverview } from './DailyOverview';
import { DevicesPage } from './DevicesPage';
import { EmployeeDetailDrawer } from './EmployeeDetailDrawer';
import { ReportPage } from './ReportPage';
import { WorkSchedulePage } from './attendance/WorkSchedulePage';
import { AttendanceReportsPage } from './attendance/AttendanceReportsPage';
import { BreakManagementPage } from './attendance/BreakManagementPage';
import { LeaveManagementPage } from './attendance/LeaveManagementPage';
import { AttendanceSettingsPage } from './attendance/AttendanceSettingsPage';
import { SuperAdminPage } from './SuperAdminPage';
import { TimelinePage } from './TimelinePage';
import { Pagination } from './components';
import { ZoomableScreenshot } from './ZoomableScreenshot';
import { macWebsiteBlockProfile } from './macWebsiteBlockProfile';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { loginErrorMessage } from '../../src/shared/loginError';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity as ActivityIcon,
  AlertCircle,
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  Images,
  Menu,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  configured,
  readSession,
  saveSession,
  type Activity,
  type ApplicationLog,
  type Dashboard,
  type Device,
  type GalleryResponse,
  type Log,
  type Segment,
  type Session,
  type Shot,
  type User,
} from './api';
import skyTrackLogo from './logo.svg';
import './style.css';

type Tab = 'Overview' | 'Employees' | 'Devices' | 'Timeline' | 'Gallery' | 'Reports' | 'Alerts' | 'Settings' | 'Audit log' | 'Attendance' | 'Work Schedule' | 'Breaks' | 'Leaves' | 'Attendance Settings';
type Theme = 'dark' | 'light';

const THEME_KEY = 'skytrack.admin.theme';
const LATEST_RELEASE_PAGE = 'https://github.com/androidroadies/timetrack/releases/latest';
const LATEST_RELEASE_API = 'https://api.github.com/repos/androidroadies/timetrack/releases/latest';

function MacDownloadLinks({
  armUrl,
  intelUrl,
  large = true,
}: {
  armUrl: string | null;
  intelUrl: string | null;
  large?: boolean;
}) {
  const className = large ? 'btn btn-secondary btn-lg' : 'btn btn-secondary';
  const iconSize = large ? 16 : 14;
  return <>
    <a className={className} href={armUrl ?? LATEST_RELEASE_PAGE} target="_blank" rel="noreferrer">
      <Download size={iconSize} />
      <span>Mac · Apple silicon</span>
    </a>
    <a className={className} href={intelUrl ?? LATEST_RELEASE_PAGE} target="_blank" rel="noreferrer">
      <Download size={iconSize} />
      <span>Mac · Intel</span>
    </a>
  </>;
}

const NAV_ITEMS: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'Overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'Attendance', label: 'Attendance', icon: Clock },
  { id: 'Work Schedule', label: 'Work Schedule', icon: Clock },
  { id: 'Breaks', label: 'Breaks', icon: Clock },
  { id: 'Leaves', label: 'Leaves', icon: FileText },
  { id: 'Employees', label: 'Employees', icon: Users },
  { id: 'Devices', label: 'Devices', icon: Monitor },
  { id: 'Timeline', label: 'Timeline', icon: Clock },
  { id: 'Gallery', label: 'Gallery', icon: Images },
  { id: 'Reports', label: 'Reports', icon: FileText },
  { id: 'Alerts', label: 'Alerts', icon: Bell },
  { id: 'Settings', label: 'Settings', icon: SettingsIcon },
  { id: 'Attendance Settings', label: 'Attendance Policy', icon: SettingsIcon },
  { id: 'Audit log', label: 'Employee audit', icon: FileText },
];

const WEEK_DAYS = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

function LandingPreview() {
  return (
    <div className="workspace-preview" aria-label="Illustrative workspace preview">
      <div className="preview-topbar">
        <span className="preview-dots" aria-hidden="true"><i /><i /><i /></span>
        <span>Workspace overview</span>
        <span className="preview-label">Preview</span>
      </div>
      <div className="preview-body">
        <div className="preview-heading">
          <div><span className="preview-kicker">TEAM DASHBOARD</span><strong>Activity overview</strong></div>
          <span className="preview-period"><Clock size={13} /> Today</span>
        </div>
        <div className="preview-metrics">
          <div><span><Users size={14} /> Online</span><strong>12</strong></div>
          <div><span><ActivityIcon size={14} /> Active time</span><strong>86h 24m</strong></div>
          <div><span><Camera size={14} /> Captures</span><strong>148</strong></div>
        </div>
        <div className="preview-chart">
          <div><strong>Team activity</strong><span><i /> Active</span></div>
          <svg viewBox="0 0 500 90" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="preview-fill" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#7773ff" stopOpacity=".38" /><stop offset="1" stopColor="#7773ff" stopOpacity="0" /></linearGradient></defs>
            <path className="preview-gridline" d="M0 18H500 M0 48H500 M0 78H500" />
            <path fill="url(#preview-fill)" d="M0 74 C20 74 28 56 48 60 S78 67 100 48 S130 31 150 42 S180 58 200 43 S232 24 250 34 S277 43 300 31 S330 19 350 27 S381 43 400 25 S427 14 450 19 S480 11 500 5 L500 90 L0 90Z" />
            <path fill="none" stroke="#8783ff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" d="M0 74 C20 74 28 56 48 60 S78 67 100 48 S130 31 150 42 S180 58 200 43 S232 24 250 34 S277 43 300 31 S330 19 350 27 S381 43 400 25 S427 14 450 19 S480 11 500 5" />
          </svg>
          <div className="preview-axis"><span>9 AM</span><span>11 AM</span><span>1 PM</span><span>3 PM</span><span>5 PM</span></div>
        </div>
      </div>
    </div>
  );
}

function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function dateKey(zone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return [part('year'), part('month'), part('day')].join('-');
}

function shiftDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function duration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function activityPercent(activeInput: number, monitored: number, idle: number) {
  const total = monitored + idle;
  if (total <= 0) return '—';
  return `${Math.min(100, Math.round((activeInput / total) * 100))}%`;
}

function stamp(value: string | null | undefined, zone: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    timeZone: zone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function timeOnly(value: string | null | undefined, zone: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(undefined, {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0).toUpperCase())
    .join('') || '?';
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

type BadgeTone = 'positive' | 'warning' | 'danger' | 'accent' | 'neutral';

function Badge({ tone = 'neutral', dot = false, children }: { tone?: BadgeTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={`badge ${tone === 'neutral' ? '' : tone}`}>
      {dot && <span className="badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

function slugifyOrgName(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [showPassword, setShowPassword] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [signupOrgName, setSignupOrgName] = useState('');
  const [signupOrgSlug, setSignupOrgSlug] = useState('');
  const [signupSlugEdited, setSignupSlugEdited] = useState(false);
  const [session, setSession] = useState<Session | null>(readSession);
  const [selectedOrg, setSelectedOrg] = useState<import('./api').Organization | null>(null);
  const [tab, setTab] = useState<Tab>('Overview');
  const [panelUser, setPanelUser] = useState<{ user: User; date?: string } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem('skytrack.sidebarPinned') !== 'false';
    } catch {
      return true;
    }
  });
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const mobileNavToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileNavOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        mobileNavToggle.current?.focus();
      }
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [mobileNavOpen]);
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
  const [logQuery, setLogQuery] = useState('');
  const [logActionFilter, setLogActionFilter] = useState('all');
  const [logDeviceFilter, setLogDeviceFilter] = useState<{ key: string; label: string } | null>(null);

  // Gallery state
  const [selected, setSelected] = useState('');
  const [date, setDate] = useState(dateKey());
  const [shots, setShots] = useState<Shot[]>([]);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [galleryActivities, setGalleryActivities] = useState<Activity[]>([]);
const GALLERY_AVATAR_COLORS = [
  '#e11d48',
  '#d97706',
  '#059669',
  '#0284c7',
  '#4f46e5',
  '#7c3aed',
  '#0d9488',
  '#ea580c',
];

function getGalleryInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function getGalleryAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return GALLERY_AVATAR_COLORS[Math.abs(hash) % GALLERY_AVATAR_COLORS.length] ?? '#0284c7';
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: Array<{ name: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(localHeader, 30).set(nameBytes);

    const localBytes = new Uint8Array(localHeader);
    localParts.push(localBytes, entry.data);

    const centralHeader = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(centralHeader, 46).set(nameBytes);

    centralParts.push(new Uint8Array(centralHeader));
    offset += localBytes.length + size;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endRecord = new ArrayBuffer(22);
  const ev = new DataView(endRecord);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, new Uint8Array(endRecord)] as BlobPart[], {
    type: 'application/zip',
  });
}

async function downloadImageUrl(url: string, fileName: string): Promise<void> {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

  const [galleryLoaded, setGalleryLoaded] = useState(false);
  const [galleryUserSearch, setGalleryUserSearch] = useState('');
  const [galleryUserPage, setGalleryUserPage] = useState(0);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [flaggingShotId, setFlaggingShotId] = useState<string | null>(null);
  const [galleryShotFilter, setGalleryShotFilter] = useState<'all' | 'flagged' | 'flagged_by_me'>('all');
  const [galleryAppLogs, setGalleryAppLogs] = useState<ApplicationLog[]>([]);
  const galleryRequest = useRef(0);

  // Audit logs & modals
  const [logs, setLogs] = useState<Log[]>([]);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [lightboxUserId, setLightboxUserId] = useState<string | null>(null);
  const [appDownload, setAppDownload] = useState<{ url: string; version: string | null; armUrl: string | null; intelUrl: string | null }>({
    url: LATEST_RELEASE_PAGE,
    version: null,
    armUrl: null,
    intelUrl: null,
  });

  const token = session?.token;
  const zone = data?.settings.timezone ?? 'Asia/Kolkata';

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
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch { /* ignore storage errors */ }
  }, [theme]);

  const call = useCallback(async <T,>(action: string, payload: Record<string, unknown> = {}) => {
    try {
      const scopedPayload = selectedOrg ? { ...payload, organizationId: selectedOrg.id } : payload;
      return await api<T>(action, token, scopedPayload);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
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
  const openEmployee = (user: User, date?: string) => setPanelUser({ user, date });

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
    const result = await call<Dashboard>('dashboard', { includeUsage: true, date: overviewDate || undefined });
    if (request !== dashboardRequest.current) return;
    setData(result);
    setSelected(prev => prev || result.users.find(u => u.role === 'employee')?.user_id || result.users[0]?.user_id || '');
  }, [call, overviewDate]);

  useEffect(() => {
    if (token) void run(refresh);
  }, [token, refresh, run]);

  const [logRefresh, setLogRefresh] = useState(0);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!token || tab !== 'Audit log') return;
    let active = true;
    setLoadingLogs(true);
    setError('');
    void call<{ logs: Log[] }>('logs', { eventAction: logActionFilter })
      .then(result => {
        if (active) setLogs(result.logs);
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : 'Request failed');
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => { active = false; };
  }, [token, tab, call, logActionFilter, logRefresh]);

  useEffect(() => {
    if (!token || !autoRefresh || (tab !== 'Overview' && tab !== 'Audit log')) return;
    const timer = setInterval(() => {
      if (tab === 'Overview') void refresh().catch(() => undefined);
      else if (!loadingLogs) setLogRefresh(value => value + 1);
    }, 30_000);
    return () => clearInterval(timer);
  }, [token, autoRefresh, tab, refresh, loadingLogs]);

  // Keyboard shortcuts for Lightbox & Modals
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (previewIndex !== null) setPreviewIndex(null);
        else if (editing) { setEditing(null); setError(''); }
        return;
      }
      if (previewIndex !== null) {
        if (e.key === 'ArrowLeft') setPreviewIndex(i => (i !== null && i > 0 ? i - 1 : i));
        if (e.key === 'ArrowRight') setPreviewIndex(i => (i !== null && i < shots.length - 1 ? i + 1 : i));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewIndex, editing, shots.length]);

  function switchAuthMode(mode: 'login' | 'signup') {
    setAuthMode(mode);
    setError('');
    setShowPassword(false);
  }

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await run(async () => {
      const next = await api<Session>('login', undefined, {
        email: form.get('email'),
        password: form.get('password'),
      });
      saveSession(next);
      setSession(next);
      setTab('Overview');
    });
  }

  async function signupOrganization(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    await run(async () => {
      const next = await api<Session>('signup_organization', undefined, {
        name: signupOrgName.trim(),
        slug: signupOrgSlug.trim().toLowerCase(),
        adminName: String(form.get('adminName') ?? '').trim(),
        adminEmail: String(form.get('adminEmail') ?? '').trim(),
        adminPassword: String(form.get('adminPassword') ?? ''),
        timezone,
      });
      saveSession(next);
      setSession(next);
      setTab('Overview');
      setSignupOrgName('');
      setSignupOrgSlug('');
      setSignupSlugEdited(false);
      setAuthMode('login');
    });
  }

  async function logout() {
    await run(async () => {
      try {
        await call('logout');
      } finally {
        galleryRequest.current++;
        dashboardRequest.current++;
        setOverviewDate('');
        saveSession(null);
        setSession(null);
        setData(null);
        setShots([]);
        setLogs([]);
        setEditing(null);
        setPreviewIndex(null);
      }
    });
  }

  const resetGallery = useCallback(() => {
    galleryRequest.current++;
    setShots([]);
    setCount(0);
    setSegments([]);
    setGalleryActivities([]);
    setGalleryAppLogs([]);
    setGalleryLoaded(false);
    setPreviewIndex(null);
  }, []);

  const loadGalleryFor = useCallback(async (userId: string, targetDate: string, nextPage = 0) => {
    const request = ++galleryRequest.current;
    if (!userId) {
      setError('Select an employee first.');
      return;
    }
    await run(async () => {
      const result = await call<GalleryResponse>('gallery', {
        userId,
        date: targetDate,
        page: nextPage,
      });
      if (request !== galleryRequest.current) return;
      setShots(result.items);
      setCount(result.count);
      setPage(nextPage);
      setSegments(result.segments);
      setGalleryActivities(result.activities ?? []);
      setGalleryAppLogs(result.applicationLogs ?? []);
      setGalleryLoaded(true);
      setPreviewIndex(null);
    });
  }, [call, run]);

  function navigate(next: Tab) {
    setTab(next);
    setError('');
    setNotice('');
    setPreviewIndex(null);
  }

  function openEmployeeGallery(userId: string) {
    const todayDate = dateKey(zone);
    setSelected(userId);
    setDate(todayDate);
    setTab('Gallery');
    setError('');
    setNotice('');
    setPreviewIndex(null);
    void loadGalleryFor(userId, todayDate, 0);
  }

  async function saveUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      await call('save_user', {
        userId: editing && editing !== 'new' ? editing.user_id : undefined,
        name: f.get('name'),
        email: f.get('email'),
        role: f.get('role'),
        status: f.get('status'),
        password: f.get('password'),
      });
      setEditing(null);
      await refresh();
      setNotice('User account saved.');
    });
  }

  async function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const numericKeys = [
      'screenshot_interval_seconds',
      'screenshot_quality',
      'screenshot_max_width',
      'sync_interval_seconds',
      'retention_days',
      'idle_timeout_seconds',
    ];
    const settings = {
      ...Object.fromEntries(numericKeys.map(k => [k, Number(f.get(k))])),
      working_hours_start: f.get('working_hours_start'),
      working_hours_end: f.get('working_hours_end'),
      working_days: f.getAll('working_days'),
      enforce_working_hours: f.has('enforce_working_hours'),
      ...(f.has('blocked_urls') && {
        blocked_urls: String(f.get('blocked_urls')).split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      }),
    };
    await run(async () => {
      await call('save_settings', { settings });
      await refresh();
      setNotice('Workspace settings updated.');
    });
  }

  async function downloadMacWebsiteBlockProfile() {
    await run(async () => {
      const { settings } = await call<{ settings: Dashboard['settings'] }>('settings');
      if (!settings.blocked_urls) throw new Error('The workspace blocklist is unavailable.');
      const profile = await macWebsiteBlockProfile(settings.organization_id, settings.blocked_urls);
      const url = URL.createObjectURL(new Blob([profile], { type: 'application/x-apple-aspen-config' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'sky-track-website-blocking.mobileconfig';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  const users = data?.users ?? [];
  const userMap = useMemo(() => new Map(users.map(u => [u.user_id, u])), [users]);
  const employees = useMemo(() => users.filter(u => u.role === 'employee'), [users]);
  const devices = data?.devices ?? [];
  const today = dateKey(zone);
  const selectedOverviewDate = overviewDate || today;
  const activity = useMemo(() => (data?.activities ?? []).filter(a => a.local_date === selectedOverviewDate), [data?.activities, selectedOverviewDate]);
  const onlineWindow = Math.max(180, (data?.settings.sync_interval_seconds ?? 60) * 3) * 1000;

  const isUserOnline = useCallback(
    (id: string) => devices.some(d => d.user_id === id && Date.now() - Date.parse(d.last_seen) < onlineWindow),
    [devices, onlineWindow],
  );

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
      if (!q) return true;
      return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    });
  }, [users, userQuery, userRoleFilter, userStatusFilter]);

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
  const userPage = useTablePage(filteredUsers, userQuery, userRoleFilter, userStatusFilter);
  const segmentPage = useTablePage(segments, selected, date);
  const logPage = useTablePage(filteredLogs, logQuery, logActionFilter, logDeviceKey);
  const hasAuditFilters = Boolean(logQuery.trim() || logActionFilter !== 'all' || logDeviceKey);

  const gallerySummary = useMemo(() => {
    return galleryActivities.reduce(
      (acc, a) => ({
        monitored: acc.monitored + (a.monitored_seconds ?? 0),
        idle: acc.idle + (a.idle_seconds ?? 0),
        paused: acc.paused + (a.manual_pause_seconds ?? 0),
        shots: acc.shots + (a.screenshots_count ?? 0),
      }),
      { monitored: 0, idle: 0, paused: 0, shots: 0 },
    );
  }, [galleryActivities]);

  const totalSegmentSeconds = useMemo(
    () => segments.reduce((sum, s) => sum + Math.max(0, s.duration_seconds ?? 0), 0),
    [segments],
  );

  if (session && session.user.role === 'super_admin' && !selectedOrg) {
    return (
      <SuperAdminPage
        session={session}
        onSelectOrg={org => setSelectedOrg(org)}
        onLogout={() => void logout()}
      />
    );
  }

  if (!session) {
    return (
      <div className="landing-page">
        <header className="landing-nav">
          <div className="landing-nav-inner">
            <a className="landing-brand" href="#top">
              <img src={skyTrackLogo} alt="Sky Track" className="brand-logo" />
              <div className="landing-brand-text">
                <strong>Sky Track</strong>
                <small>Workforce Time &amp; Activity Monitor</small>
              </div>
            </a>

            <nav className="landing-links" aria-label="Landing navigation">
              <a href="#features">Features</a>
              <a href="#how-it-works">How it works</a>
              <a href="#download">Download</a>
              <a href="#admin-login" onClick={() => switchAuthMode('login')}>Admin Login</a>
              <a href="#admin-login" onClick={() => switchAuthMode('signup')}>Create Organization</a>
            </nav>

            <div className="landing-nav-actions">
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
                aria-label="Toggle color theme"
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </button>
              <a
                className="btn btn-primary"
                href="#download"
              >
                <Download size={14} />
                <span>Get desktop app</span>
              </a>
            </div>
          </div>
        </header>

        <main id="top" className="landing-container">
          <section className="landing-hero">
            <div className="hero-copy">
              <span className="hero-pill">
                <span className="hero-pill-dot" aria-hidden="true" />
                <span>Windows and macOS Desktop App · {appDownload.version ?? 'Latest Release'}</span>
              </span>

              <h1 className="hero-title">
                A clearer view of <span>your team’s work.</span>
              </h1>

              <p className="hero-desc">
                Bring check-ins, active and idle time, and scheduled screenshots together in one
                workspace. Built for teams working across locations.
              </p>

              <div className="hero-actions" id="download">
                <a
                  className="btn btn-primary btn-lg"
                  href={appDownload.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={16} />
                  <span>
                    Download for Windows
                  </span>
                </a>
                <MacDownloadLinks armUrl={appDownload.armUrl} intelUrl={appDownload.intelUrl} />
                <a
                  className="release-link"
                  href={LATEST_RELEASE_PAGE}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={15} />
                  <span>Release notes</span>
                </a>
              </div>

              <div className="hero-meta"><CheckCircle2 size={14} /> Windows &amp; macOS · Automatic updates</div>
              <LandingPreview />
            </div>

            <div className="login-card" id="admin-login">
              <div className="auth-mode-tabs" role="tablist" aria-label="Workspace access mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'login'}
                  className={authMode === 'login' ? 'auth-mode-tab active' : 'auth-mode-tab'}
                  onClick={() => switchAuthMode('login')}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'signup'}
                  className={authMode === 'signup' ? 'auth-mode-tab active' : 'auth-mode-tab'}
                  onClick={() => switchAuthMode('signup')}
                >
                  Create organization
                </button>
              </div>
              <div className="login-brand">
                <span className="login-icon">{authMode === 'signup' ? <UserPlus size={23} /> : <ShieldCheck size={23} />}</span>
                <div>
                  <p className="eyebrow">{authMode === 'signup' ? 'NEW WORKSPACE' : 'WORKSPACE ACCESS'}</p>
                  <h1>{authMode === 'signup' ? 'Create Organization' : 'Admin Console'}</h1>
                </div>
              </div>
              <p className="login-sub">
                {authMode === 'signup'
                  ? 'Set up a dedicated workspace for your team and sign in as the organization administrator.'
                  : 'Sign in with your administrator credentials to manage your workspace.'}
              </p>
              {!configured && (
                <div className="banner banner-error mb-[16px]">
                  <span>Supabase configuration is missing. Set the web build environment variables.</span>
                </div>
              )}
              {error && (
                <div className="banner banner-error mb-[16px]" role="alert">
                  <span className="banner-content"><AlertCircle size={16} /> {loginErrorMessage(error)}</span>
                </div>
              )}
              {authMode === 'login' ? (
                <form key="login" className="login-form" onSubmit={login}>
                  <label className="field">
                    <span className="field-label">Email</span>
                    <input className="input" name="email" type="email" autoComplete="username" placeholder="admin@company.com" required />
                  </label>
                  <label className="field">
                    <span className="field-label">Password</span>
                    <span className="password-field">
                      <input className="input" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={128} />
                      <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}><Eye size={16} /></button>
                    </span>
                  </label>
                  <button className="btn btn-primary btn-full" disabled={busy || !configured}>
                    {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} />
                  </button>
                </form>
              ) : (
                <form key="signup" className="login-form" onSubmit={signupOrganization}>
                  <label className="field">
                    <span className="field-label">Organization name</span>
                    <input
                      className="input"
                      name="name"
                      value={signupOrgName}
                      onChange={e => {
                        const nextName = e.target.value;
                        setSignupOrgName(nextName);
                        if (!signupSlugEdited) setSignupOrgSlug(slugifyOrgName(nextName));
                      }}
                      placeholder="Acme Corp"
                      maxLength={120}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Organization code</span>
                    <input
                      className="input"
                      name="slug"
                      value={signupOrgSlug}
                      onChange={e => {
                        setSignupSlugEdited(true);
                        setSignupOrgSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
                      }}
                      placeholder="acme-corp"
                      pattern="[a-z0-9][a-z0-9_-]{1,62}"
                      title="2–63 lowercase letters, numbers, hyphens, or underscores"
                      minLength={2}
                      maxLength={63}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Your name</span>
                    <input className="input" name="adminName" autoComplete="name" placeholder="Alex Morgan" maxLength={100} required />
                  </label>
                  <label className="field">
                    <span className="field-label">Work email</span>
                    <input className="input" name="adminEmail" type="email" autoComplete="email" placeholder="alex@company.com" maxLength={254} required />
                  </label>
                  <label className="field">
                    <span className="field-label">Password</span>
                    <span className="password-field">
                      <input
                        className="input"
                        name="adminPassword"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="At least 12 characters"
                        minLength={12}
                        maxLength={128}
                        required
                      />
                      <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}><Eye size={16} /></button>
                    </span>
                  </label>
                  <button className="btn btn-primary btn-full" disabled={busy || !configured}>
                    {busy ? 'Creating organization…' : 'Create organization'} <ArrowRight size={16} />
                  </button>
                </form>
              )}
              <div className="login-download">
                <LockKeyhole size={16} />
                <span>Employee access is available in the <a href="#download">desktop app</a>.</span>
              </div>
            </div>
          </section>

          <section id="features" className="landing-section">
            <div className="landing-section-head">
              <p className="eyebrow">FEATURES</p>
              <h2>Everything your team needs in one place</h2>
              <p>Built for transparent attendance, accurate active-vs-idle separation, and simple workspace administration.</p>
            </div>

            <div className="features-grid">
              <article className="feature-card">
                <span className="feature-icon"><Clock size={18} /></span>
                <h3>Simple Check-In &amp; Out</h3>
                <p>Employees sign in once on the desktop app and check in or out with a single click, with work-schedule support.</p>
              </article>

              <article className="feature-card">
                <span className="feature-icon"><ActivityIcon size={18} /></span>
                <h3>1-Min Mouse &amp; Keyboard Audit</h3>
                <p>Verifies mouse and keyboard activity every minute without logging keystrokes, automatically separating idle periods.</p>
              </article>

              <article className="feature-card">
                <span className="feature-icon"><Camera size={18} /></span>
                <h3>Smart Screenshot Capture</h3>
                <p>Multi-monitor captures at configurable intervals and quality, automatically skipping excluded sensitive apps.</p>
              </article>

              <article className="feature-card">
                <span className="feature-icon"><ShieldCheck size={18} /></span>
                <h3>Live Admin Workspace</h3>
                <p>View live online devices, daily active totals, screenshot timelines, user accounts, and employee audit history.</p>
              </article>
            </div>
          </section>

          <section id="how-it-works" className="landing-section">
            <div className="landing-section-head">
              <p className="eyebrow">GET STARTED</p>
              <h2>Up and running in three steps</h2>
            </div>

            <div className="steps-grid">
              <article className="step-card">
                <span className="step-num">01</span>
                <h3>Download &amp; Install</h3>
                <p>Download the Windows installer (.exe) or the macOS installer (.dmg) for your Mac.</p>
              </article>

              <article className="step-card">
                <span className="step-num">02</span>
                <h3>Sign In</h3>
                <p>Launch Sky Track and sign in with the email and password provisioned by your workspace administrator.</p>
              </article>

              <article className="step-card">
                <span className="step-num">03</span>
                <h3>Check In &amp; Monitor</h3>
                <p>Click Check in to begin tracking active work, idle breaks, and scheduled screenshots automatically.</p>
              </article>
            </div>
          </section>

          <section className="download-banner">
            <div>
              <h2>Ready to install Sky Track?</h2>
              <p>Get the latest desktop installer{appDownload.version ? ` (${appDownload.version})` : ''} or manage your team in the Admin Console above.</p>
            </div>
            <div className="hero-actions" style={{ marginTop: 0 }}>
              <a
                className="btn btn-primary btn-lg"
                href={appDownload.url}
                target="_blank"
                rel="noreferrer"
              >
                <Download size={16} />
                <span>Download Windows Installer</span>
              </a>
              <MacDownloadLinks armUrl={appDownload.armUrl} intelUrl={appDownload.intelUrl} />
              <a className="btn btn-secondary btn-lg" href="#admin-login" onClick={() => switchAuthMode('login')}>
                <span>Admin Sign In</span>
              </a>
              <a className="btn btn-secondary btn-lg" href="#admin-login" onClick={() => switchAuthMode('signup')}>
                <span>Create Organization</span>
              </a>
            </div>
          </section>
        </main>

        <footer className="landing-footer">
          <div className="landing-footer-inner">
            <span>Sky Track · Workforce Time &amp; Activity Monitor</span>
            <span>{appDownload.version ? `Latest desktop build: ${appDownload.version}` : 'Windows and macOS Desktop Client & Web Admin'}</span>
          </div>
        </footer>
      </div>
    );
  }

  const onlineCount = employees.filter(e => isUserOnline(e.user_id)).length;
  const previewShot = previewIndex !== null ? shots[previewIndex] ?? null : null;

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
            onClick={() => { setSelectedOrg(null); setData(null); }}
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
            <small>{tab}</small>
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
      {mobileNavOpen && <div className="sidebar-backdrop" onClick={() => setMobileNavOpen(false)} />}
      <aside
        id="workspace-sidebar"
        className={`sidebar ${mobileNavOpen ? 'open' : ''} ${!sidebarPinned ? 'collapsed' : ''} ${!sidebarPinned && sidebarHovered ? 'hover-open' : ''}`}
        onMouseEnter={() => { if (!sidebarPinned) setSidebarHovered(true); }}
        onMouseLeave={() => setSidebarHovered(false)}
      >
        <button
          type="button"
          className="sidebar-pin-btn"
          onClick={() => {
            const next = !sidebarPinned;
            setSidebarPinned(next);
            try {
              localStorage.setItem('skytrack.sidebarPinned', String(next));
            } catch {
              // ignore storage errors
            }
            if (!next) setSidebarHovered(false);
          }}
          title={sidebarPinned ? 'Collapse sidebar' : 'Pin sidebar open'}
          aria-label={sidebarPinned ? 'Collapse sidebar' : 'Pin sidebar open'}
          aria-pressed={sidebarPinned}
        >
          {sidebarPinned ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
        </button>
        <div className="sidebar-brand">
          <img src={skyTrackLogo} alt="Sky Track" className="brand-logo" />
          <div>
            <strong>Sky Track</strong>
            <small>Admin Console</small>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${tab === id ? 'active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => { navigate(id); setMobileNavOpen(false); }}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="theme-switch"
            onClick={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
            aria-label="Toggle color theme"
          >
            <span className="theme-switch-label">
              {theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
              <span>{theme === 'dark' ? 'Dark theme' : 'Light theme'}</span>
            </span>
            <span className="muted" style={{ fontSize: 11 }}>Switch</span>
          </button>

          <div className="account-card">
            <div className="account-meta">
              <strong>{session.user.name}</strong>
              <small>{session.user.email}</small>
            </div>
            <button type="button" className="signout-btn" onClick={() => void logout()} disabled={busy}>
              <LogOut size={14} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <div className="page-container">
          <header className="page-header">
            <div className="flex flex-col gap-[4px]">
              {tab !== 'Timeline' && <p className="eyebrow">ADMIN WORKSPACE</p>}
              <h1>{tab}</h1>
            </div>

            <div className="flex flex-wrap items-center gap-[8px] [@media(max-width:600px)]:grid [@media(max-width:600px)]:w-full [@media(max-width:600px)]:grid-cols-2">
              <span className="pill-meta tabular col-span-2 [@media(min-width:361px)_and_(max-width:600px)]:col-span-1">
                <Clock size={14} className="shrink-0" />
                <span className="min-w-0 whitespace-normal wrap-anywhere">{today} · {zone}</span>
              </span>
              {(tab === 'Overview' || tab === 'Audit log') && (
                <label className="auto-refresh-toggle col-span-2 [@media(min-width:361px)_and_(max-width:600px)]:col-span-1">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={e => setAutoRefresh(e.target.checked)}
                  />
                  <span>Auto-refresh (30s)</span>
                </label>
              )}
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
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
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
            </div>
          </header>

          {error && (
            <div className="banner banner-error" role="alert">
              <span className="banner-content"><AlertCircle size={16} /> {error}</span>
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setError('')} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}

          {notice && (
            <div className="banner banner-success" role="status">
              <span className="banner-content"><CheckCircle2 size={16} /> {notice}</span>
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setNotice('')} aria-label="Dismiss notice">
                <X size={14} />
              </button>
            </div>
          )}

          {!data && (
            <div className="empty-state">
              <strong>{busy ? 'Loading workspace…' : 'Workspace data unavailable'}</strong>
              <p>{busy ? 'Fetching users, devices, and today’s activity metrics.' : 'Try clicking Refresh to reload workspace data.'}</p>
            </div>
          )}

          {data && tab === 'Overview' && (
            <>
              <div className="overview-date-bar">
                <nav className="overview-views" aria-label="Overview views">
                  {([
                    ['summary', 'Daily overview'],
                    ['breakdown', 'Daily breakdown'],
                    ['trends', 'Work trends'],
                    ['devices', 'Device status'],
                    ['log', 'Activity log'],
                  ] as const).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={overviewView === id} onClick={() => setOverviewView(id)}>{label}</button>
                  ))}
                </nav>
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
                  employees={employees} activities={activity} usage={data.usage}
                  segments={data.segments} settings={data.settings}
                  date={selectedOverviewDate} view={overviewView} duration={duration}
                  initials={initials} openEmployee={openEmployee}
                />
              )}

              {overviewView === 'devices' && (
              <section className="panel">
                <div className="flex flex-wrap items-center justify-between gap-[12px]">
                  <div className="panel-title">
                    <h2>Device status</h2>
                    <p>{onlineCount} employees synced recently · Live device data</p>
                  </div>

                  <div className="toolbar">
                    <div className="input-with-icon toolbar-grow">
                      <Search size={15} />
                      <input
                        className="input"
                        type="search"
                        placeholder="Search employee, device, or OS…"
                        value={deviceQuery}
                        onChange={e => setDeviceQuery(e.target.value)}
                      />
                    </div>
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
                </div>

                {!filteredDevices.length ? (
                  <div className="empty-state">
                    <strong>{devices.length ? 'No matching devices' : 'No device activity synced yet'}</strong>
                    <p>
                      {devices.length
                        ? 'Try clearing your search or status filter.'
                        : 'Devices will appear here as employees sign in and check in from the Sky Track desktop app.'}
                    </p>
                  </div>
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
                <div className="flex flex-wrap items-center justify-between gap-[12px]">
                  <div className="panel-title">
                    <h2>Activity &amp; idle log</h2>
                    <p>Active sessions and inactivity periods synced for {selectedOverviewDate}.</p>
                  </div>
                </div>

                {!(data.segments ?? []).length ? (
                  <div className="empty-state">
                    <strong>No activity or idle logs for this date</strong>
                    <p>Active and idle segments will appear here automatically every minute while employees are checked in.</p>
                  </div>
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
                          const devName = devices.find(d => d.device_id === s.device_id)?.device_name ?? s.device_id;
                          return (
                            <tr key={s.id}>
                              <td>{empName}</td>
                              <td>{devName}</td>
                              <td>
                                <Badge tone={segmentTone(s.type)} dot>{segmentLabel(s.type)}</Badge>
                              </td>
                              <td className="tabular">{timeOnly(s.start_at, zone)}</td>
                              <td className="tabular">{s.end_at ? timeOnly(s.end_at, zone) : 'Open'}</td>
                              <td className="num">{s.duration_seconds !== undefined ? duration(s.duration_seconds) : '—'}</td>
                              <td>{s.reason ?? '—'}</td>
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

          {data && tab === 'Devices' && (
            <DevicesPage
              devices={devices}
              users={users}
              onlineWindow={onlineWindow}
              deviceStatusInfo={deviceStatusInfo}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && tab === 'Timeline' && (
            <TimelinePage
              today={today}
              users={users}
              loadGallery={loadEmployeeGallery}
              onFlagShot={(screenshotId, flagged) =>
                call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>('flag_screenshot', { screenshotId, flagged })
              }
              onOpenLightbox={(shot, list, appLogs, userId) => {
                const nextShots = list && list.length > 0 ? list : [shot];
                setShots(nextShots);
                if (appLogs) setGalleryAppLogs(appLogs);
                setLightboxUserId(userId ?? null);
                const idx = nextShots.findIndex(s => s.id === shot.id);
                setPreviewIndex(idx >= 0 ? idx : 0);
              }}
              onSelectEmployee={openEmployee}
            />
          )}
          {data && tab === 'Attendance' && <AttendanceReportsPage token={session.token} organizationId={session.user.organization_id} />}
          {data && tab === 'Work Schedule' && <WorkSchedulePage token={session.token} organizationId={session.user.organization_id} employees={users} />}
          {data && tab === 'Breaks' && <BreakManagementPage token={session.token} organizationId={session.user.organization_id} />}
          {data && tab === 'Leaves' && <LeaveManagementPage token={session.token} organizationId={session.user.organization_id} employees={users} />}
          {data && tab === 'Attendance Settings' && <AttendanceSettingsPage token={session.token} organizationId={session.user.organization_id} />}
          {data && tab === 'Reports' && <ReportPage today={today} users={users}
            load={async (startDate, endDate, userId) => (await call<{ rows: Activity[] }>('report', { startDate, endDate, userId })).rows}
            onSelectEmployee={openEmployee} />}
          {data && tab === 'Alerts' && <AlertsPage users={users} today={today} call={call} />}

          {data && tab === 'Employees' && (
            <section className="panel">
              <div className="flex flex-wrap items-center justify-between gap-[12px]">
                <div className="panel-title">
                  <h2>Workspace users</h2>
                  <p>{users.length} total accounts · {employees.length} employees</p>
                </div>

                <div className="toolbar">
                  <div className="input-with-icon toolbar-grow">
                    <Search size={15} />
                    <input
                      className="input"
                      type="search"
                      placeholder="Search name or email…"
                      value={userQuery}
                      onChange={e => setUserQuery(e.target.value)}
                    />
                  </div>
                  <select
                    className="select toolbar-select"
                    aria-label="Filter role"
                    value={userRoleFilter}
                    onChange={e => setUserRoleFilter(e.target.value)}
                  >
                    <option value="all">All roles</option>
                    <option value="employee">Employee</option>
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
                  <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
                    <UserPlus size={15} />
                    <span>Add user</span>
                  </button>
                </div>
              </div>

              {!filteredUsers.length ? (
                <div className="empty-state">
                  <strong>No users match your filters</strong>
                  <p>Adjust your search or filter selections, or add a new user account.</p>
                </div>
              ) : (
                <TableFrame label="Users" pagination={userPage}>
                  <table>
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Role</th>
                        <th>Live status</th>
                        <th>Account</th>
                        <th>Last sign in</th>
                        <th className="actions-col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userPage.items.map(u => {
                        const latestDevice = devices
                          .filter(d => d.user_id === u.user_id)
                          .sort((a, b) => Date.parse(b.last_seen) - Date.parse(a.last_seen))[0];
                        const live = latestDevice
                          ? deviceStatusInfo(latestDevice, onlineWindow)
                          : { label: 'Offline', tone: 'neutral' as const, key: 'offline' };
                        return (
                        <tr key={u.user_id}>
                          <td>
                            <div className="user-cell">
                              <span className="avatar">{initials(u.name)}</span>
                              <div className="user-cell-text">
                                <button type="button" className="emp-link-btn user-cell-name" onClick={() => openEmployee(u)}>{u.name}</button>
                                <span className="user-cell-sub">{u.email}</span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <Badge tone={u.role === 'admin' ? 'accent' : 'neutral'}>
                              {u.role === 'admin' ? 'Admin' : 'Employee'}
                            </Badge>
                          </td>
                          <td>
                            <div className="flex flex-col items-start gap-[2px]">
                              <Badge tone={live.tone} dot>
                                {live.label}
                              </Badge>
                              {'reason' in live && live.reason && (
                                <span className="muted text-[11px]" title={live.reason}>
                                  {live.reason}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <Badge tone={u.status === 'active' ? 'positive' : 'danger'} dot>
                              {u.status === 'active' ? 'Active' : 'Suspended'}
                            </Badge>
                          </td>
                          <td className="tabular">{stamp(u.last_login_at, zone)}</td>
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
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => { setError(''); setEditing(u); }}
                              >
                                <Pencil size={13} />
                                <span>Edit</span>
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

          {data && tab === 'Gallery' && (() => {
            const q = galleryUserSearch.trim().toLowerCase();
            const filteredUsers = q
              ? users.filter(
                  u =>
                    u.name.toLowerCase().includes(q) ||
                    u.user_id.toLowerCase().includes(q) ||
                    u.role.toLowerCase().includes(q),
                )
              : users;
            const usersPerPage = 10;
            const totalUserPages = Math.max(1, Math.ceil(filteredUsers.length / usersPerPage));
            const safeUserPage = Math.min(galleryUserPage, totalUserPages - 1);
            const pagedUsers = filteredUsers.slice(
              safeUserPage * usersPerPage,
              (safeUserPage + 1) * usersPerPage,
            );

            return (
            <section className="panel">
              <div className="gallery-layout">
                {/* Users selection sidebar */}
                <aside className="gallery-users-sidebar">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      borderBottom: '1px solid var(--border, #e2e8f0)',
                      fontSize: 13,
                      fontWeight: 600,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Users size={15} />
                      Users
                    </span>
                    <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                      {filteredUsers.length} / {users.length}
                    </span>
                  </div>

                  <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border, #e2e8f0)' }}>
                    <div style={{ position: 'relative' }}>
                      <Search
                        size={14}
                        style={{
                          position: 'absolute',
                          left: 10,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          opacity: 0.5,
                          pointerEvents: 'none',
                        }}
                      />
                      <input
                        className="input"
                        type="text"
                        value={galleryUserSearch}
                        onChange={e => {
                          setGalleryUserSearch(e.target.value);
                          setGalleryUserPage(0);
                        }}
                        placeholder="Search users..."
                        style={{ paddingLeft: 30, width: '100%', fontSize: 12, height: 32 }}
                      />
                    </div>
                  </div>

                  <div style={{ maxHeight: 460, overflowY: 'auto' }}>
                    {pagedUsers.length === 0 ? (
                      <div className="muted" style={{ padding: '20px 12px', textAlign: 'center', fontSize: 12 }}>
                        No matching users
                      </div>
                    ) : (
                      pagedUsers.map(u => {
                        const isSelected = u.user_id === selected;
                        return (
                          <button
                            key={u.user_id}
                            type="button"
                            onClick={() => {
                              setSelected(u.user_id);
                              resetGallery();
                              void loadGalleryFor(u.user_id, date, 0);
                            }}
                            style={{
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '9px 12px',
                              border: 'none',
                              borderBottom: '1px solid var(--border, #f1f5f9)',
                              background: isSelected ? 'rgba(14, 165, 233, 0.1)' : 'transparent',
                              color: 'inherit',
                              textAlign: 'left',
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                width: 30,
                                height: 30,
                                borderRadius: '50%',
                                background: getGalleryAvatarColor(u.name || u.user_id),
                                color: '#fff',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 11,
                                fontWeight: 700,
                                flexShrink: 0,
                              }}
                            >
                              {getGalleryInitials(u.name || u.user_id)}
                            </span>
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontSize: 13,
                                  fontWeight: isSelected ? 700 : 500,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {u.name}
                              </div>
                              <div className="muted" style={{ fontSize: 11 }}>
                                {u.role}
                              </div>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {totalUserPages > 1 && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        borderTop: '1px solid var(--border, #e2e8f0)',
                        fontSize: 12,
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-secondary btn-icon"
                        disabled={safeUserPage <= 0}
                        onClick={() => setGalleryUserPage(p => Math.max(0, p - 1))}
                        aria-label="Previous users page"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span className="muted tabular">
                        {safeUserPage + 1} / {totalUserPages}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-icon"
                        disabled={safeUserPage >= totalUserPages - 1}
                        onClick={() => setGalleryUserPage(p => Math.min(totalUserPages - 1, p + 1))}
                        aria-label="Next users page"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </aside>

                {/* Main gallery content */}
                <div className="gallery-main">
              <form
                className="gallery-filters"
                onSubmit={e => {
                  e.preventDefault();
                  void loadGalleryFor(selected, date, 0);
                }}
              >

                <div className="field">
                  <span className="field-label">Date</span>
                  <div className="date-nav">
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      title="Previous day"
                      aria-label="Previous day"
                      onClick={() => {
                        const prevDate = shiftDate(date, -1);
                        setDate(prevDate);
                        resetGallery();
                        if (selected) void loadGalleryFor(selected, prevDate, 0);
                      }}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <input
                      className="input tabular"
                      type="date"
                      value={date}
                      required
                      onChange={e => {
                        const nextDate = e.target.value;
                        setDate(nextDate);
                        resetGallery();
                        if (selected && nextDate) void loadGalleryFor(selected, nextDate, 0);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      title="Next day"
                      aria-label="Next day"
                      onClick={() => {
                        const nextDate = shiftDate(date, 1);
                        setDate(nextDate);
                        resetGallery();
                        if (selected) void loadGalleryFor(selected, nextDate, 0);
                      }}
                    >
                      <ChevronRight size={16} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        const todayDate = dateKey(zone);
                        setDate(todayDate);
                        resetGallery();
                        if (selected) void loadGalleryFor(selected, todayDate, 0);
                      }}
                    >
                      Today
                    </button>
                  </div>
                </div>

                {galleryLoaded && (
                  <div className="shot-filter-tabs" role="tablist" aria-label="Filter screenshots">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={galleryShotFilter === 'all'}
                      className={galleryShotFilter === 'all' ? 'active' : ''}
                      onClick={() => setGalleryShotFilter('all')}
                    >
                      All Screenshots
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={galleryShotFilter === 'flagged'}
                      className={galleryShotFilter === 'flagged' ? 'active' : ''}
                      onClick={() => setGalleryShotFilter('flagged')}
                    >
                      Flagged
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={galleryShotFilter === 'flagged_by_me'}
                      className={galleryShotFilter === 'flagged_by_me' ? 'active' : ''}
                      onClick={() => setGalleryShotFilter('flagged_by_me')}
                    >
                      Flagged By Me
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={downloadingAll || shots.filter(s => Boolean(s.url)).length === 0}
                  onClick={() => {
                    const downloadable = shots.filter(s => Boolean(s.url));
                    if (downloadable.length === 0) return;
                    setDownloadingAll(true);
                    void (async () => {
                      try {
                        const entries: Array<{ name: string; data: Uint8Array }> = [];
                        for (let i = 0; i < downloadable.length; i++) {
                          const s = downloadable[i]!;
                          if (!s.url) continue;
                          const res = await fetch(s.url);
                          if (!res.ok) continue;
                          const buf = await res.arrayBuffer();
                          entries.push({
                            name: `screenshot-${date}-${i + 1}-${s.id}.png`,
                            data: new Uint8Array(buf),
                          });
                        }
                        if (entries.length === 0) {
                          setError('Failed to fetch screenshots for zip download.');
                          return;
                        }
                        const zipBlob = buildZipBlob(entries);
                        const objectUrl = URL.createObjectURL(zipBlob);
                        const a = document.createElement('a');
                        a.href = objectUrl;
                        a.download = `screenshots-${date}.zip`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(objectUrl);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Failed to create zip download.');
                      } finally {
                        setDownloadingAll(false);
                      }
                    })();
                  }}
                >
                  <Download size={15} />
                  <span>{downloadingAll ? 'Downloading...' : 'Download All'}</span>
                </button>
              </form>

              {galleryLoaded && (
                <div className="summary-strip">
                  <div className="summary-tile">
                    <span>Active time</span>
                    <strong>{duration(gallerySummary.monitored)}</strong>
                  </div>
                  <div className="summary-tile">
                    <span>Idle time</span>
                    <strong>{duration(gallerySummary.idle)}</strong>
                  </div>
                  <div className="summary-tile">
                    <span>Manual pause</span>
                    <strong>{duration(gallerySummary.paused)}</strong>
                  </div>
                  <div className="summary-tile">
                    <span>Screenshots</span>
                    <strong>{count}</strong>
                  </div>
                </div>
              )}



              {(() => {
                const filteredGalleryShots = shots.filter(s => {
                  if (galleryShotFilter === 'flagged') return Boolean(s.is_flagged);
                  if (galleryShotFilter === 'flagged_by_me') {
                    return Boolean(s.is_flagged && s.flagged_by);
                  }
                  return true;
                });
                return filteredGalleryShots.length > 0 ? (
                <div className="gallery-grid">
                  {filteredGalleryShots.map((s, idx) => (
                    <button
                      type="button"
                      className="shot-card"
                      key={s.id}
                      onClick={() => setPreviewIndex(idx)}
                      disabled={!s.url}
                    >
                      <div className="shot-thumb">
                        {s.url ? (
                          <img src={s.url} alt={`Screenshot from ${s.device_name}`} loading="lazy" />
                        ) : (
                          <span>Image unavailable</span>
                        )}
                      </div>
                      <div className="shot-meta">
                        <div>
                          <div className="shot-time">{timeOnly(s.captured_at, zone)}</div>
                          <div className="shot-sub">{s.device_name}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <Badge tone="neutral">Display {s.monitor}</Badge>
                          <span
                            role="button"
                            tabIndex={0}
                            title={s.is_flagged ? 'Flagged (protected from removal)' : 'Flag screenshot (never remove)'}
                            aria-label={s.is_flagged ? 'Unflag screenshot' : 'Flag screenshot'}
                            className={`shot-action-btn${s.is_flagged ? ' flagged' : ''}`}
                            onClick={e => {
                              e.stopPropagation();
                              if (flaggingShotId === s.id) return;
                              setFlaggingShotId(s.id);
                              void call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>(
                                'flag_screenshot',
                                { screenshotId: s.id, flagged: !s.is_flagged },
                              )
                                .then(res => {
                                  setShots(prev =>
                                    prev.map(item =>
                                      item.id === s.id
                                        ? { ...item, is_flagged: res.is_flagged, flagged_by: res.flagged_by }
                                        : item,
                                    ),
                                  );
                                })
                                .catch(err => setError(err instanceof Error ? err.message : 'Failed to flag screenshot.'))
                                .finally(() => setFlaggingShotId(null));
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                (e.currentTarget as HTMLSpanElement).click();
                              }
                            }}
                          >
                            <Flag size={14} fill={s.is_flagged ? 'currentColor' : 'none'} />
                          </span>
                          {s.url && (
                            <span
                              role="button"
                              tabIndex={0}
                              title="Download screenshot"
                              aria-label="Download screenshot"
                              onClick={e => {
                                e.stopPropagation();
                                if (s.url) void downloadImageUrl(s.url, `screenshot-${date}-${s.id}.png`);
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (s.url) void downloadImageUrl(s.url, `screenshot-${date}-${s.id}.png`);
                                }
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: 4,
                                borderRadius: 6,
                                cursor: 'pointer',
                              }}
                            >
                              <Download size={14} />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <strong>
                    {galleryLoaded
                      ? galleryShotFilter === 'all'
                        ? 'No screenshots for this date'
                        : 'No flagged screenshots for this filter'
                      : 'Select an employee and date'}
                  </strong>
                  <p>
                    {galleryLoaded
                      ? galleryShotFilter === 'all'
                        ? 'No uploaded screenshots were found for the selected employee and date.'
                        : 'Try switching back to All Screenshots.'
                      : 'Choose an employee above to view their captured screenshots and daily activity timeline.'}
                  </p>
                </div>
              );
              })()}

              {count > 0 && (
                <Pagination
                  page={page + 1}
                  totalPages={Math.max(1, Math.ceil(count / 24))}
                  totalItems={count}
                  itemLabel="screenshots"
                  onPageChange={(nextPage) => void loadGalleryFor(selected, date, nextPage - 1)}
                />
              )}

                </div>
              </div>
            </section>
            );
          })()}

          {data && tab === 'Settings' && (
            <form onSubmit={saveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="settings-grid">
                <section className="settings-card">
                  <div className="settings-card-head">
                    <h2>Capture &amp; quality</h2>
                    <p>Configure how frequently screenshots are captured and compressed.</p>
                  </div>
                  <div className="fields-grid">
                    <label className="field">
                      <span className="field-label">Screenshot interval (sec)</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="screenshot_interval_seconds"
                        min={30}
                        max={3600}
                        defaultValue={data.settings.screenshot_interval_seconds}
                        required
                      />
                      <span className="field-hint">30 – 3600 seconds</span>
                    </label>
                    <label className="field">
                      <span className="field-label">JPEG quality</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="screenshot_quality"
                        min={30}
                        max={100}
                        defaultValue={data.settings.screenshot_quality}
                        required
                      />
                      <span className="field-hint">30 – 100</span>
                    </label>
                    <label className="field">
                      <span className="field-label">Maximum width (px)</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="screenshot_max_width"
                        min={800}
                        max={3840}
                        defaultValue={data.settings.screenshot_max_width}
                        required
                      />
                      <span className="field-hint">800 – 3840 px</span>
                    </label>
                  </div>
                </section>

                <section className="settings-card">
                  <div className="settings-card-head">
                    <h2>Activity, sync &amp; retention</h2>
                    <p>Control idle detection thresholds, heartbeat interval, and storage retention.</p>
                  </div>
                  <div className="fields-grid">
                    <label className="field">
                      <span className="field-label">Idle timeout (sec)</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="idle_timeout_seconds"
                        min={60}
                        max={3600}
                        defaultValue={data.settings.idle_timeout_seconds ?? 60}
                        required
                      />
                      <span className="field-hint">60 – 3600 seconds</span>
                    </label>
                    <label className="field">
                      <span className="field-label">Sync interval (sec)</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="sync_interval_seconds"
                        min={15}
                        max={1800}
                        defaultValue={data.settings.sync_interval_seconds}
                        required
                      />
                      <span className="field-hint">15 – 1800 seconds</span>
                    </label>
                    <label className="field">
                      <span className="field-label">Screenshot and activity retention (days)</span>
                      <input
                        className="input tabular"
                        type="number"
                        name="retention_days"
                        min={1}
                        max={3650}
                        defaultValue={data.settings.retention_days}
                        required
                      />
                      <span className="field-hint">1 – 3650 days</span>
                    </label>
                  </div>
                </section>

                {data.settings.blocked_urls !== undefined && (
                  <section className="settings-card full-span">
                    <div className="settings-card-head">
                      <h2>Website blocking</h2>
                      <p>Windows applies the saved rules to Chrome, Edge, and Firefox after Sky Track syncs. Firefox may need a restart.</p>
                    </div>
                    <label className="field">
                      <span className="field-label">Blocked sites</span>
                      <textarea
                        className="input"
                        name="blocked_urls"
                        rows={5}
                        style={{ minHeight: 120, resize: 'vertical' }}
                        defaultValue={data.settings.blocked_urls.join('\n')}
                        placeholder={'example.com\nhttps://example.org/games/'}
                      />
                      <span className="field-hint">
                        Enter up to 40 lines. A domain includes its subdomains. An HTTP(S) URL blocks the matching path prefix on that host.
                      </span>
                    </label>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void downloadMacWebsiteBlockProfile()}>
                      <Download size={15} />
                      Download macOS profile
                    </button>
                    <p className="field-hint">
                      Deploy the profile to managed Macs on macOS 15.2 or later for Chrome, Edge, Firefox, and Safari.
                      Save your changes before downloading and redeploy the profile after edits. Safari’s filter can also block adult content.
                      For Safari, add non-www subdomains as separate entries. If Macs already have an Apple web filter profile, combine the rules in MDM.
                    </p>
                  </section>
                )}

                <section className="settings-card full-span">
                  <div className="settings-card-head">
                    <h2>Work schedule</h2>
                    <p>Define active working hours and days for optional schedule enforcement.</p>
                  </div>

                  <div className="fields-grid three-col">
                    <label className="field">
                      <span className="field-label">Working hours start</span>
                      <input
                        className="input tabular"
                        type="time"
                        name="working_hours_start"
                        defaultValue={data.settings.working_hours_start}
                        required
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Working hours end</span>
                      <input
                        className="input tabular"
                        type="time"
                        name="working_hours_end"
                        defaultValue={data.settings.working_hours_end}
                        required
                      />
                    </label>
                    <div className="field">
                      <span className="field-label">Workspace timezone</span>
                      <input className="input" type="text" value={zone} disabled readOnly />
                    </div>
                  </div>

                  <div className="field">
                    <span className="field-label">Working days</span>
                    <div className="days-grid">
                      {WEEK_DAYS.map(d => (
                        <label key={d.id} className="day-chip">
                          <input
                            type="checkbox"
                            name="working_days"
                            value={d.id}
                            defaultChecked={data.settings.working_days.includes(d.id)}
                          />
                          <span>{d.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      name="enforce_working_hours"
                      defaultChecked={data.settings.enforce_working_hours}
                    />
                    <span>Enforce working hours (only permit monitoring during scheduled hours and days)</span>
                  </label>
                </section>
              </div>

              <div className="settings-footer">
                <button className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save settings'}
                </button>
              </div>
            </form>
          )}

          {data && tab === 'Audit log' && (
            <section className="panel">
              {logs.some(l => !l.user_id) && (
                <div className="banner banner-error" role="alert" style={{ marginBottom: 14 }}>
                  <span className="banner-content">
                    <AlertCircle size={16} />
                    <span>
                      The Supabase <code>admin-api</code> backend is still serving an older schema (admin access logs). Deploy the latest Supabase migration and Edge Function to see employee audit events.
                    </span>
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-[12px]">
                <div className="panel-title">
                  <h2>Employee audit</h2>
                  <p>Search covers the latest 500 entries for the selected event. {filteredLogs.length} matches across all pages.</p>
                </div>

                <div className="toolbar">
                  <div className="input-with-icon toolbar-grow">
                    <Search size={15} />
                    <input
                      className="input"
                      type="search"
                      placeholder="Filter by employee, device, action, or details…"
                      value={logQuery}
                      onChange={e => setLogQuery(e.target.value)}
                    />
                  </div>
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
              </div>

              {loadingLogs && !filteredLogs.length ? (
                <div className="empty-state" role="status">Loading audit entries…</div>
              ) : !filteredLogs.length ? (
                <div className="empty-state">
                  <strong>{hasAuditFilters ? 'No matching employee audit entries' : 'No employee audit entries yet'}</strong>
                  <p>{hasAuditFilters ? 'Try adjusting your search or filters.' : 'Employee sign-ins, check-ins, active mouse/keyboard checks, idle periods, and check-outs will appear here.'}</p>
                </div>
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
                            <td>{devName}</td>
                            <td><Badge tone={auditActionTone(l.action)} dot>{formatActionLabel(l.action)}</Badge></td>
                            <td>{l.details ?? '—'}</td>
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
        <div className="overlay" onClick={() => { setEditing(null); setError(''); }}>
          <section
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={editing === 'new' ? 'Add user' : 'Edit user'}
            onClick={e => e.stopPropagation()}
          >
            <div className="dialog-head">
              <h2>{editing === 'new' ? 'Add user' : 'Edit user'}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => { setEditing(null); setError(''); }}
                aria-label="Close dialog"
              >
                <X size={16} />
              </button>
            </div>

            <form className="dialog-form" onSubmit={saveUser}>
              <label className="field">
                <span className="field-label">Full name</span>
                <input
                  className="input"
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={editing === 'new' ? '' : editing.name}
                />
              </label>

              <label className="field">
                <span className="field-label">Email</span>
                <input
                  className="input"
                  name="email"
                  type="email"
                  required
                  defaultValue={editing === 'new' ? '' : editing.email}
                />
              </label>

              <div className="fields-grid">
                <label className="field">
                  <span className="field-label">Role</span>
                  <select className="select" name="role" defaultValue={editing === 'new' ? 'employee' : editing.role}>
                    <option value="employee">Employee</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Status</span>
                  <select className="select" name="status" defaultValue={editing === 'new' ? 'active' : editing.status}>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">
                  {editing === 'new' ? 'Password' : 'New password (optional)'}
                </span>
                <input
                  className="input"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required={editing === 'new'}
                  placeholder={editing === 'new' ? 'Minimum 12 characters' : 'Leave blank to keep current'}
                />
                <span className="field-hint">Must be 12–128 characters.</span>
              </label>

              {error && (
                <div className="banner banner-error" role="alert">
                  <span className="banner-content"><AlertCircle size={15} /> {error}</span>
                </div>
              )}

              <div className="dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { setEditing(null); setError(''); }}
                >
                  Cancel
                </button>
                <button className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save user'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {previewShot && previewIndex !== null && (
        <div className="overlay" onClick={() => setPreviewIndex(null)}>
          <section
            className="lightbox"
            role="dialog"
            aria-modal="true"
            aria-label="Screenshot preview"
            onClick={e => e.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <h2>
                  {users.find(u => u.user_id === (lightboxUserId ?? selected))?.name
                    ? `${users.find(u => u.user_id === (lightboxUserId ?? selected))?.name} | `
                    : ''}
                  {stamp(previewShot.captured_at, zone)}
                </h2>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  <Monitor size={12} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {previewShot.device_name} · Display {previewShot.monitor}
                  {previewShot.width && previewShot.height ? ` · ${previewShot.width}×${previewShot.height}` : ''}
                </p>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className={`btn btn-secondary btn-sm${previewShot.is_flagged ? ' flagged' : ''}`}
                  title={previewShot.is_flagged ? 'Flagged (protected from removal)' : 'Flag screenshot (never remove)'}
                  disabled={flaggingShotId === previewShot.id}
                  onClick={() => {
                    if (flaggingShotId === previewShot.id) return;
                    setFlaggingShotId(previewShot.id);
                    void call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>(
                      'flag_screenshot',
                      { screenshotId: previewShot.id, flagged: !previewShot.is_flagged },
                    )
                      .then(res => {
                        setShots(prev =>
                          prev.map(item =>
                            item.id === previewShot.id
                              ? { ...item, is_flagged: res.is_flagged, flagged_by: res.flagged_by }
                              : item,
                          ),
                        );
                      })
                      .catch(err => setError(err instanceof Error ? err.message : 'Failed to flag screenshot.'))
                      .finally(() => setFlaggingShotId(null));
                  }}
                >
                  <Flag size={14} fill={previewShot.is_flagged ? 'currentColor' : 'none'} />
                  <span>{previewShot.is_flagged ? 'Flagged' : 'Flag'}</span>
                </button>
                {previewShot.url && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    title="Download screenshot"
                    onClick={() => {
                      if (previewShot.url) {
                        void downloadImageUrl(previewShot.url, `screenshot-${date}-${previewShot.id}.png`);
                      }
                    }}
                  >
                    <Download size={14} />
                    <span>Download</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={previewIndex <= 0}
                  onClick={() => setPreviewIndex(i => (i !== null && i > 0 ? i - 1 : i))}
                >
                  <ChevronLeft size={14} />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={previewIndex >= shots.length - 1}
                  onClick={() => setPreviewIndex(i => (i !== null && i < shots.length - 1 ? i + 1 : i))}
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPreviewIndex(null)}
                >
                  <X size={14} />
                  <span>Close</span>
                </button>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 16,
                alignItems: 'stretch',
              }}
            >
              <div className="lightbox-stage" style={{ flex: 1, minWidth: 0 }}>
                {previewShot.url ? (
                  <ZoomableScreenshot src={previewShot.url} alt={`Screenshot from ${previewShot.device_name}`} />
                ) : (
                  <span className="muted">Image unavailable</span>
                )}
              </div>

              <aside
                style={{
                  width: 300,
                  flexShrink: 0,
                  border: '1px solid var(--border, #e2e8f0)',
                  borderRadius: 10,
                  background: 'var(--surface, #ffffff)',
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: 520,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '10px 14px',
                    borderBottom: '1px solid var(--border, #e2e8f0)',
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  Application Logs
                </div>
                <div style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
                  {(() => {
                    const shotMs = Date.parse(previewShot.captured_at);
                    const matching = galleryAppLogs.filter(log => {
                      if (log.device_id !== previewShot.device_id) return false;
                      const startMs = Date.parse(log.window_start);
                      const endMs = Date.parse(log.window_end);
                      return Number.isFinite(shotMs) && shotMs >= startMs && shotMs <= endMs;
                    });
                    const list = matching.length > 0
                      ? matching
                      : galleryAppLogs.filter(log => log.device_id === previewShot.device_id).slice(0, 20);
                    if (list.length === 0) {
                      return (
                        <div className="muted" style={{ padding: '20px 14px', fontSize: 12, textAlign: 'center' }}>
                          No application logs for this window
                        </div>
                      );
                    }
                    return list.map(log => (
                      <div
                        key={log.id}
                        style={{
                          padding: '8px 14px',
                          borderBottom: '1px solid var(--border, #f1f5f9)',
                          fontSize: 12,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <strong style={{ fontSize: 12.5 }}>{log.app_name}</strong>
                          <span className="muted tabular" style={{ fontSize: 11 }}>
                            {duration(log.duration_seconds)}
                          </span>
                        </div>
                        {log.url && (
                          <div className="muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {log.url}
                          </div>
                        )}
                        {log.window_title && (
                          <div className="muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {log.window_title}
                          </div>
                        )}
                      </div>
                    ));
                  })()}
                </div>
              </aside>
            </div>

            <div className="lightbox-foot">
              <span className="tabular">
                Screenshot {previewIndex + 1} of {shots.length} on this page
              </span>
              <span className="muted">Use ← / → arrow keys to navigate, Esc to close</span>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 20px',
                borderTop: '1px solid var(--border, #e2e8f0)',
                background: 'var(--surface, #ffffff)',
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
                <span>
                  <strong style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>Device: </strong>
                  <strong>{previewShot.device_name}</strong>
                </span>
                <span>
                  <strong style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>Display: </strong>
                  <strong>{previewShot.monitor}</strong>
                </span>
                {previewShot.width && previewShot.height && (
                  <span>
                    <strong style={{ color: 'var(--text-muted, #64748b)', fontWeight: 500 }}>Resolution: </strong>
                    <strong>{previewShot.width}×{previewShot.height}</strong>
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Badge tone={previewShot.is_flagged ? 'warning' : 'neutral'}>
                  {previewShot.is_flagged ? 'Flagged (Protected)' : 'Standard'}
                </Badge>
                <span className="muted tabular">
                  {previewIndex + 1} / {shots.length}
                </span>
              </div>
            </div>
          </section>
        </div>
      )}
      {panelUser && data && (
        <EmployeeDetailDrawer
          key={JSON.stringify([data.settings.organization_id, panelUser.user.user_id, panelUser.date ?? selectedOverviewDate])}
          user={panelUser.user}
          date={panelUser.date ?? selectedOverviewDate}
          devices={devices}
          activities={data.activities}
          loadGallery={loadEmployeeGallery}
          liveScreenCall={call}
          onClose={() => setPanelUser(null)}
        />
      )}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
