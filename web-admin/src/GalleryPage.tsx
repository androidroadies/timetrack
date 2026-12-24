import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Flag, Users } from 'lucide-react';
import type { Activity, ApplicationLog, GalleryResponse, Shot, User } from './api';
import { Badge, EmptyState, Pagination, SearchInput, SegmentedControl } from './components';
import { formatDurationSeconds, formatTimeOnly, getInitials, getLocalDateString } from './formatters';
import { buildZipBlob, downloadImageUrl, getGalleryAvatarColor } from './utils/zipDownload';

function shiftDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

interface GalleryPageProps {
  users: User[];
  zone: string;
  currentUserId: string;
  canFlag: boolean;
  initialUserId?: string;
  initialDate?: string;
  autoLoadSeq: number;
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  run: (fn: () => Promise<void>) => Promise<void>;
  onOpenLightbox: (
    shots: Shot[],
    index: number,
    appLogs: ApplicationLog[],
    userId: string,
    onShotFlagged: (shotId: string, isFlagged: boolean, flaggedBy: string | null) => void,
  ) => void;
  onError: (message: string) => void;
}

export function GalleryPage({
  users,
  zone,
  currentUserId,
  canFlag,
  initialUserId,
  initialDate,
  autoLoadSeq,
  call,
  run,
  onOpenLightbox,
  onError,
}: GalleryPageProps) {
  const defaultUser = useMemo(
    () => initialUserId || users.find(u => u.role === 'employee')?.user_id || users[0]?.user_id || '',
    [initialUserId, users],
  );
  const [selected, setSelected] = useState(defaultUser);
  const [date, setDate] = useState(() => initialDate || getLocalDateString(new Date(), zone));
  const [shots, setShots] = useState<Shot[]>([]);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [galleryAdminId, setGalleryAdminId] = useState<string | null>(null);
  const [galleryActivities, setGalleryActivities] = useState<Activity[]>([]);
  const [galleryAppLogs, setGalleryAppLogs] = useState<ApplicationLog[]>([]);
  const [galleryLoaded, setGalleryLoaded] = useState(false);
  const [galleryUserSearch, setGalleryUserSearch] = useState('');
  const [galleryUserPage, setGalleryUserPage] = useState(0);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [flaggingShotId, setFlaggingShotId] = useState<string | null>(null);
  const [galleryShotFilter, setGalleryShotFilter] = useState<'all' | 'flagged' | 'flagged_by_me'>('all');
  const galleryRequest = useRef(0);
  const lastAutoLoadSeq = useRef(0);

  const resetGallery = useCallback(() => {
    galleryRequest.current++;
    setShots([]);
    setCount(0);
    setGalleryActivities([]);
    setGalleryAppLogs([]);
    setGalleryLoaded(false);
  }, []);

  const loadGalleryFor = useCallback(async (userId: string, targetDate: string, nextPage = 0) => {
    const request = ++galleryRequest.current;
    if (!userId) {
      onError('Select an employee first.');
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
      if (result.currentAdminId) setGalleryAdminId(result.currentAdminId);
      setGalleryActivities(result.activities ?? []);
      setGalleryAppLogs(result.applicationLogs ?? []);
      setGalleryLoaded(true);
    });
  }, [call, onError, run]);

  useEffect(() => {
    if (autoLoadSeq > 0 && autoLoadSeq !== lastAutoLoadSeq.current && initialUserId) {
      lastAutoLoadSeq.current = autoLoadSeq;
      const targetDate = initialDate || getLocalDateString(new Date(), zone);
      setSelected(initialUserId);
      setDate(targetDate);
      void loadGalleryFor(initialUserId, targetDate, 0);
    }
  }, [autoLoadSeq, initialUserId, initialDate, zone, loadGalleryFor]);

  useEffect(() => {
    if (selected && !users.some(u => u.user_id === selected)) {
      setSelected(users.find(u => u.role === 'employee')?.user_id ?? users[0]?.user_id ?? '');
      resetGallery();
    }
  }, [users, selected, resetGallery]);

  const gallerySummary = useMemo(
    () =>
      galleryActivities.reduce(
        (acc, a) => ({
          monitored: acc.monitored + (a.monitored_seconds ?? 0),
          idle: acc.idle + (a.idle_seconds ?? 0),
          paused: acc.paused + (a.manual_pause_seconds ?? 0),
          shots: acc.shots + (a.screenshots_count ?? 0),
        }),
        { monitored: 0, idle: 0, paused: 0, shots: 0 },
      ),
    [galleryActivities],
  );

  const q = galleryUserSearch.trim().toLowerCase();
  const filteredUsers = useMemo(
    () =>
      q
        ? users.filter(
            u =>
              u.name.toLowerCase().includes(q) ||
              u.user_id.toLowerCase().includes(q) ||
              u.role.toLowerCase().includes(q),
          )
        : users,
    [users, q],
  );
  const usersPerPage = 10;
  const totalUserPages = Math.max(1, Math.ceil(filteredUsers.length / usersPerPage));
  const safeUserPage = Math.min(galleryUserPage, totalUserPages - 1);
  const pagedUsers = filteredUsers.slice(
    safeUserPage * usersPerPage,
    (safeUserPage + 1) * usersPerPage,
  );

  const currentAdmin = galleryAdminId ?? currentUserId;
  const filteredGalleryShots = useMemo(
    () =>
      shots.filter(s => {
        if (galleryShotFilter === 'flagged') return Boolean(s.is_flagged);
        if (galleryShotFilter === 'flagged_by_me') {
          return Boolean(s.is_flagged && currentAdmin && s.flagged_by === currentAdmin);
        }
        return true;
      }),
    [shots, galleryShotFilter, currentAdmin],
  );

  const handleShotUpdated = useCallback((shotId: string, isFlagged: boolean, flaggedBy: string | null) => {
    setShots(prev =>
      prev.map(item => (item.id === shotId ? { ...item, is_flagged: isFlagged, flagged_by: flaggedBy } : item)),
    );
  }, []);

  return (
    <section className="panel">
      <div className="gallery-layout">
        <aside className="gallery-users-sidebar" aria-label="Screenshot employees">
          <div className="gallery-users-header">
            <span className="inline-flex items-center gap-2"><Users size={15} /> Users</span>
            <span className="muted tabular">{filteredUsers.length} / {users.length}</span>
          </div>
          <div className="gallery-users-search">
            <SearchInput
              value={galleryUserSearch}
              onChange={value => {
                setGalleryUserSearch(value);
                setGalleryUserPage(0);
              }}
              placeholder="Search users..."
            />
          </div>
          <div className="gallery-users-list">
            {pagedUsers.length === 0 ? (
              <p className="muted py-4 text-center">No matching users</p>
            ) : (
              pagedUsers.map(u => (
                <button
                  key={u.user_id}
                  type="button"
                  className="gallery-user"
                  aria-pressed={u.user_id === selected}
                  onClick={() => {
                    setSelected(u.user_id);
                    resetGallery();
                    void loadGalleryFor(u.user_id, date, 0);
                  }}
                >
                  <span className="gallery-user-avatar" style={{ background: getGalleryAvatarColor(u.name || u.user_id) }}>
                    {getInitials(u.name || u.user_id)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold" title={u.name}>{u.name}</span>
                    <span className="muted block text-xs">{u.role}</span>
                  </span>
                </button>
              ))
            )}
          </div>
          {totalUserPages > 1 && (
            <div className="gallery-users-pager">
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-sm"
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
                className="btn btn-secondary btn-icon btn-sm"
                disabled={safeUserPage >= totalUserPages - 1}
                onClick={() => setGalleryUserPage(p => Math.min(totalUserPages - 1, p + 1))}
                aria-label="Next users page"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </aside>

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
                  aria-label="Gallery date"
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
                    const todayDate = getLocalDateString(new Date(), zone);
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
              <SegmentedControl
                ariaLabel="Filter screenshots"
                options={[
                  { value: 'all', label: 'All Screenshots' },
                  { value: 'flagged', label: 'Flagged' },
                  { value: 'flagged_by_me', label: 'Flagged By Me' },
                ]}
                value={galleryShotFilter}
                onChange={setGalleryShotFilter}
              />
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
                      onError('Failed to fetch screenshots for zip download.');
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
                    onError(err instanceof Error ? err.message : 'Failed to create zip download.');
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
                <strong>{formatDurationSeconds(gallerySummary.monitored)}</strong>
              </div>
              <div className="summary-tile">
                <span>Idle time</span>
                <strong>{formatDurationSeconds(gallerySummary.idle)}</strong>
              </div>
              <div className="summary-tile">
                <span>Manual pause</span>
                <strong>{formatDurationSeconds(gallerySummary.paused)}</strong>
              </div>
              <div className="summary-tile">
                <span>Screenshots</span>
                <strong>{count}</strong>
              </div>
            </div>
          )}

          {filteredGalleryShots.length > 0 ? (
            <div className="gallery-grid">
              {filteredGalleryShots.map((s, idx) => (
                <article className={`shot-card${s.is_flagged ? ' is-flagged' : ''}`} key={s.id}>
                  <button
                    type="button"
                    className="shot-thumb-btn"
                    onClick={() => onOpenLightbox(filteredGalleryShots, idx, galleryAppLogs, selected, handleShotUpdated)}
                    disabled={!s.url}
                    aria-label={`View screenshot captured at ${formatTimeOnly(s.captured_at, zone, true)} from ${s.device_name}`}
                  >
                    <div className="shot-thumb">
                      {s.url ? (
                        <img src={s.url} alt={`Screenshot from ${s.device_name}`} loading="lazy" />
                      ) : (
                        <span>Image unavailable</span>
                      )}
                    </div>
                  </button>
                  <div className="shot-meta">
                    <div className="min-w-0">
                      <div className="shot-time">{formatTimeOnly(s.captured_at, zone, true)}</div>
                      <div className="shot-sub truncate" title={s.device_name}>{s.device_name}</div>
                    </div>
                    <div className="shot-card-actions">
                      <Badge tone="neutral">Display {s.monitor}</Badge>
                      {canFlag && (
                        <button
                          type="button"
                          title={s.is_flagged ? 'Flagged (protected from removal)' : 'Flag screenshot (never remove)'}
                          aria-label={s.is_flagged ? 'Unflag screenshot' : 'Flag screenshot'}
                          aria-pressed={Boolean(s.is_flagged)}
                          disabled={flaggingShotId === s.id}
                          className={`shot-action-btn${s.is_flagged ? ' flagged' : ''}`}
                          onClick={() => {
                            if (flaggingShotId === s.id) return;
                            setFlaggingShotId(s.id);
                            void call<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>(
                              'flag_screenshot',
                              { screenshotId: s.id, flagged: !s.is_flagged },
                            )
                              .then(res => handleShotUpdated(s.id, res.is_flagged, res.flagged_by))
                              .catch(err => onError(err instanceof Error ? err.message : 'Failed to flag screenshot.'))
                              .finally(() => setFlaggingShotId(null));
                          }}
                        >
                          <Flag size={14} fill={s.is_flagged ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      {s.url && (
                        <button
                          type="button"
                          title="Download screenshot"
                          aria-label="Download screenshot"
                          className="shot-action-btn"
                          onClick={() => {
                            if (s.url) void downloadImageUrl(s.url, `screenshot-${date}-${s.id}.png`);
                          }}
                        >
                          <Download size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              title={
                galleryLoaded
                  ? galleryShotFilter === 'all'
                    ? 'No screenshots for this date'
                    : 'No flagged screenshots for this filter'
                  : 'Select an employee and date'
              }
              description={
                galleryLoaded
                  ? galleryShotFilter === 'all'
                    ? 'No uploaded screenshots were found for the selected employee and date.'
                    : 'Try switching back to All Screenshots.'
                  : 'Choose an employee from the list to view their captured screenshots and daily activity timeline.'
              }
            />
          )}

          {count > 0 && (
            <Pagination
              page={page + 1}
              totalPages={Math.max(1, Math.ceil(count / 24))}
              totalItems={count}
              itemLabel="screenshots"
              onPageChange={nextPage => void loadGalleryFor(selected, date, nextPage - 1)}
            />
          )}
        </div>
      </div>
    </section>
  );
}
