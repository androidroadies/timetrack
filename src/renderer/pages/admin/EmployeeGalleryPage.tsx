import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import {
  formatDisplayTime,
  formatDurationHms,
  getLocalDateParts,
} from '@shared/time';
import type {
  AdminGalleryItem,
  AdminGalleryResult,
  ApprovedUserEntry,
} from '@shared/types';
import { getDesktopApi } from '../../services/desktopApi';

const ScreenshotLightbox = lazy(() =>
  import('../../components/ScreenshotLightbox').then((m) => ({ default: m.ScreenshotLightbox })),
);

const MAX_THUMB_CACHE_ENTRIES = 48;

const AVATAR_COLORS = [
  'bg-rose-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-sky-500',
  'bg-indigo-500',
  'bg-violet-500',
  'bg-teal-500',
  'bg-orange-500',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length] ?? 'bg-sky-500';
}

function triggerDataUrlDownload(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

const USERS_PAGE_SIZE = 10;

interface LazyThumbnailProps {
  item: AdminGalleryItem;
  userId: string;
  cachedUrl?: string;
  onLoaded: (fileId: string, url: string) => void;
}

function LazyThumbnail({ item, userId, cachedUrl, onLoaded }: LazyThumbnailProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [url, setUrl] = useState<string | undefined>(cachedUrl);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (cachedUrl) {
      setUrl(cachedUrl);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setLoading(true);
        getDesktopApi()
          .admin.getScreenshotData(item.google_drive_file_id, userId)
          .then((dataUrl) => {
            if (!cancelled) {
              setUrl(dataUrl);
              onLoaded(item.google_drive_file_id, dataUrl);
            }
          })
          .catch(() => {
            if (!cancelled) setFailed(true);
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      },
      { rootMargin: '120px' },
    );

    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [cachedUrl, item.google_drive_file_id, userId, onLoaded]);

  return (
    <div
      ref={containerRef}
      className="flex aspect-video w-full items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-950"
    >
      {url ? (
        <img
          src={url}
          alt={item.file_name}
          className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
        />
      ) : loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-sky-500" />
      ) : failed ? (
        <span className="text-[11px] text-rose-500">Preview unavailable</span>
      ) : (
        <span className="text-[11px] text-slate-400">Queued thumbnail...</span>
      )}
    </div>
  );
}

interface EmployeeGalleryPageProps {
  initialUserId: string | null;
  timeZone: string;
}

export function EmployeeGalleryPage({
  initialUserId,
  timeZone,
}: EmployeeGalleryPageProps) {
  const [employees, setEmployees] = useState<ApprovedUserEntry[]>([]);
  const [selectedUserId, setSelectedUserId] = useState(initialUserId ?? '');
  const [date, setDate] = useState(() => getLocalDateParts(new Date(), timeZone).dateKey);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [deviceId, setDeviceId] = useState('ALL');
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<'grid' | 'timeline'>('grid');
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [gallery, setGallery] = useState<AdminGalleryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [thumbCache, setThumbCache] = useState<Record<string, string>>({});
  const [userSearch, setUserSearch] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    if (initialUserId) {
      setSelectedUserId(initialUserId);
      setPage(1);
    }
  }, [initialUserId]);

  useEffect(() => {
    void getDesktopApi()
      .admin.listApprovedUsers()
      .then((cfg) => {
        const active = cfg.users.filter((u) => u.status === 'active');
        setEmployees(active);
        setSelectedUserId((prev) => prev || active[0]?.user_id || '');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load approved users.');
      });
  }, []);

  const loadGallery = useCallback(async () => {
    if (!selectedUserId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getDesktopApi().admin.getEmployeeGallery({
        userId: selectedUserId,
        date,
        startTime: startTime || undefined,
        endTime: endTime || undefined,
        deviceId: deviceId !== 'ALL' ? deviceId : undefined,
        page,
        pageSize: 24,
      });
      setGallery(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load screenshots from Google Drive.');
    } finally {
      setLoading(false);
    }
  }, [selectedUserId, date, startTime, endTime, deviceId, page]);

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  useEffect(() => {
    setThumbCache({});
    setLightboxIndex(null);
  }, [selectedUserId, date]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    const tick = () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      void loadGallery().finally(() => {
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
  }, [autoRefresh, loadGallery]);

  const putThumbCache = useCallback((fileId: string, url: string) => {
    setThumbCache((prev) => {
      if (prev[fileId] === url) return prev;
      const keys = Object.keys(prev);
      const next: Record<string, string> = {};
      const start = Math.max(0, keys.length - (MAX_THUMB_CACHE_ENTRIES - 1));
      for (let i = start; i < keys.length; i++) {
        const k = keys[i]!;
        next[k] = prev[k]!;
      }
      next[fileId] = url;
      return next;
    });
  }, []);

  const handleThumbLoaded = useCallback((fileId: string, url: string) => {
    putThumbCache(fileId, url);
  }, [putThumbCache]);

  const openInDrive = async (item: AdminGalleryItem) => {
    try {
      await getDesktopApi().system.openExternalUrl(item.drive_web_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open Google Drive link.');
    }
  };

  const getOrFetchScreenshotUrl = useCallback(
    async (item: AdminGalleryItem): Promise<string> => {
      const cached = thumbCache[item.google_drive_file_id];
      if (cached) return cached;
      const dataUrl = await getDesktopApi().admin.getScreenshotData(
        item.google_drive_file_id,
        selectedUserId,
      );
      putThumbCache(item.google_drive_file_id, dataUrl);
      return dataUrl;
    },
    [thumbCache, selectedUserId, putThumbCache],
  );

  const downloadScreenshot = useCallback(
    async (item: AdminGalleryItem) => {
      setDownloadingId(item.id);
      try {
        const dataUrl = await getOrFetchScreenshotUrl(item);
        triggerDataUrlDownload(dataUrl, item.file_name || `screenshot-${item.id}.png`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to download screenshot.');
      } finally {
        setDownloadingId(null);
      }
    },
    [getOrFetchScreenshotUrl],
  );

  const downloadAllVisible = useCallback(async () => {
    if (!gallery || gallery.items.length === 0) return;
    const items = gallery.items;
    setBulkProgress({ done: 0, total: items.length });
    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const dataUrl = await getOrFetchScreenshotUrl(item);
        triggerDataUrlDownload(dataUrl, item.file_name || `screenshot-${item.id}.png`);
        setBulkProgress({ done: i + 1, total: items.length });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download screenshots.');
    } finally {
      setBulkProgress(null);
    }
  }, [gallery, getOrFetchScreenshotUrl]);

  const filteredEmployees = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.user_id.toLowerCase().includes(q),
    );
  }, [employees, userSearch]);

  const totalUserPages = Math.max(1, Math.ceil(filteredEmployees.length / USERS_PAGE_SIZE));
  const safeUserPage = Math.min(userPage, totalUserPages);
  const pagedEmployees = useMemo(() => {
    const start = (safeUserPage - 1) * USERS_PAGE_SIZE;
    return filteredEmployees.slice(start, start + USERS_PAGE_SIZE);
  }, [filteredEmployees, safeUserPage]);

  const totalPages = gallery ? Math.max(1, Math.ceil(gallery.totalCount / gallery.pageSize)) : 1;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Employee Screenshot Gallery
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lazy-loaded chronological captures retrieved directly from Google Drive.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 accent-sky-600"
            />
            Auto-refresh
          </label>
          <div className="flex rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                viewMode === 'grid'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('timeline')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                viewMode === 'timeline'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Timeline
            </button>
          </div>
          <button
            type="button"
            disabled={!gallery || gallery.items.length === 0 || bulkProgress !== null}
            onClick={() => void downloadAllVisible()}
            title="Download all screenshots on this page"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {bulkProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {bulkProgress
              ? `Downloading ${bulkProgress.done}/${bulkProgress.total}`
              : 'Download All'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadGallery()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        {/* Users Selection Sidebar */}
        <aside className="w-full shrink-0 rounded-2xl border border-slate-200 bg-white shadow-sm lg:w-72 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <Users className="h-4 w-4 text-sky-500" />
              Users
            </div>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {filteredEmployees.length} / {employees.length}
            </span>
          </div>

          <div className="border-b border-slate-200 p-2.5 dark:border-slate-800">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserPage(1);
                }}
                placeholder="Search users..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {pagedEmployees.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                No matching users
              </div>
            ) : (
              pagedEmployees.map((u) => {
                const isSelected = u.user_id === selectedUserId;
                return (
                  <button
                    key={u.user_id}
                    type="button"
                    onClick={() => {
                      setSelectedUserId(u.user_id);
                      setDeviceId('ALL');
                      setPage(1);
                    }}
                    className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition ${
                      isSelected
                        ? 'bg-sky-50 text-sky-900 dark:bg-sky-950/50 dark:text-sky-100'
                        : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${getAvatarColor(
                        u.name || u.user_id,
                      )}`}
                    >
                      {getInitials(u.name || u.user_id)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold">{u.name}</div>
                      <div className="truncate text-[10px] text-slate-400 dark:text-slate-500">
                        {u.user_id}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {totalUserPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-[11px] dark:border-slate-800">
              <button
                type="button"
                disabled={safeUserPage <= 1}
                onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                aria-label="Previous users page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-medium text-slate-500 dark:text-slate-400">
                {safeUserPage} / {totalUserPages}
              </span>
              <button
                type="button"
                disabled={safeUserPage >= totalUserPages}
                onClick={() => setUserPage((p) => Math.min(totalUserPages, p + 1))}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                aria-label="Next users page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </aside>

        {/* Main Gallery Area */}
        <div className="min-w-0 flex-1 space-y-5">
      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Date
          </label>
          <div className="relative mt-1">
            <Calendar className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-8 pr-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            From Time
          </label>
          <input
            type="time"
            value={startTime}
            onChange={(e) => {
              setStartTime(e.target.value);
              setPage(1);
            }}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            To Time
          </label>
          <input
            type="time"
            value={endTime}
            onChange={(e) => {
              setEndTime(e.target.value);
              setPage(1);
            }}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Device
          </label>
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value);
              setPage(1);
            }}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="ALL">All Devices</option>
            {gallery?.availableDevices.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.device_name} ({d.device_id})
              </option>
            ))}
          </select>
        </div>
      </div>

      {gallery && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              <strong>{gallery.employeeName}</strong> ({gallery.date})
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Monitored:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {formatDurationHms(gallery.activitySummary.monitored_seconds)}
              </strong>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Manual Pause:{' '}
              <strong>{formatDurationHms(gallery.activitySummary.manual_pause_seconds)}</strong>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Sleep/Lock Excluded:{' '}
              <strong>{formatDurationHms(gallery.activitySummary.system_pause_seconds)}</strong>
            </span>
          </div>
          <div className="font-semibold text-sky-600 dark:text-sky-400">
            {gallery.totalCount} screenshot(s)
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading && !gallery ? (
        <div className="flex items-center justify-center py-20 text-xs text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-500" />
          Fetching activity &amp; screenshots from Google Drive...
        </div>
      ) : !gallery || gallery.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-400 dark:border-slate-800">
          No screenshots found for the selected employee, date, and filters.
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {gallery.items.map((item, idx) => (
            <div
              key={item.id}
              className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-sky-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-sky-600"
            >
              <button
                type="button"
                onClick={() => setLightboxIndex(idx)}
                className="block w-full text-left"
              >
                <LazyThumbnail
                  item={item}
                  userId={selectedUserId}
                  cachedUrl={thumbCache[item.google_drive_file_id]}
                  onLoaded={handleThumbLoaded}
                />
              </button>
              <div className="flex items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <Clock className="h-3.5 w-3.5 text-sky-500" />
                    {item.display_time}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    <Monitor className="h-3 w-3 shrink-0" />
                    Display {item.monitor} • {item.device_name || item.device_id}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Download screenshot"
                    disabled={downloadingId === item.id}
                    onClick={() => void downloadScreenshot(item)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-sky-400"
                  >
                    {downloadingId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Open in Google Drive"
                    onClick={() => void openInDrive(item)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-800 dark:hover:text-sky-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3 border-l-2 border-slate-200 pl-5 dark:border-slate-800">
          {gallery.items.map((item, idx) => (
            <div
              key={item.id}
              className="relative flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
            >
              <span className="absolute -left-[27px] top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-white bg-sky-500 dark:border-slate-950" />
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="group w-44 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700"
                >
                  <LazyThumbnail
                    item={item}
                    userId={selectedUserId}
                    cachedUrl={thumbCache[item.google_drive_file_id]}
                    onLoaded={handleThumbLoaded}
                  />
                </button>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {formatDisplayTime(item.captured_at, timeZone)}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {item.file_name}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    {item.device_name || item.device_id} • Display {item.monitor}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  Full Preview
                </button>
                <button
                  type="button"
                  disabled={downloadingId === item.id}
                  onClick={() => void downloadScreenshot(item)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {downloadingId === item.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => void openInDrive(item)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Drive
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {gallery && gallery.totalCount > 0 && (
        <div className="flex items-center justify-between border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
          <span className="text-slate-500 dark:text-slate-400">
            Page {gallery.page} of {totalPages} ({gallery.totalCount} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-xl border border-slate-200 px-3 py-1.5 font-medium disabled:opacity-40 dark:border-slate-700"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!gallery.hasMore}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-xl border border-slate-200 px-3 py-1.5 font-medium disabled:opacity-40 dark:border-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {lightboxIndex !== null && (
        <Suspense fallback={null}>
          <ScreenshotLightbox
            items={gallery?.items ?? []}
            index={lightboxIndex}
            targetUserId={selectedUserId}
            timeZone={timeZone}
            onClose={() => setLightboxIndex(null)}
            onChangeIndex={setLightboxIndex}
          />
        </Suspense>
      )}
        </div>
      </div>
    </div>
  );
}
