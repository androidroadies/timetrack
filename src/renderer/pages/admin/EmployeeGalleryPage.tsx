import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Clock,
  ExternalLink,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  RefreshCw,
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
import { ScreenshotLightbox } from '../../components/ScreenshotLightbox';
import { getDesktopApi } from '../../services/desktopApi';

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
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void loadGallery();
    }, 30_000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadGallery]);

  const handleThumbLoaded = useCallback((fileId: string, url: string) => {
    setThumbCache((prev) => ({ ...prev, [fileId]: url }));
  }, []);

  const openInDrive = async (item: AdminGalleryItem) => {
    await getDesktopApi().admin.recordDriveOpen(item.google_drive_file_id, selectedUserId);
    await getDesktopApi().system.openExternalUrl(item.drive_web_url);
  };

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
            disabled={loading}
            onClick={() => void loadGallery()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Employee
          </label>
          <select
            value={selectedUserId}
            onChange={(e) => {
              setSelectedUserId(e.target.value);
              setDeviceId('ALL');
              setPage(1);
            }}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            {employees.map((u) => (
              <option key={u.user_id} value={u.user_id}>
                {u.name} ({u.user_id})
              </option>
            ))}
          </select>
        </div>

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

      <ScreenshotLightbox
        items={gallery?.items ?? []}
        index={lightboxIndex}
        targetUserId={selectedUserId}
        timeZone={timeZone}
        onClose={() => setLightboxIndex(null)}
        onChangeIndex={setLightboxIndex}
      />
    </div>
  );
}
