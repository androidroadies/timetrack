import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { ZoomableScreenshot } from './ZoomableScreenshot';
import { AlertBanner, Modal, SearchInput, SegmentedControl } from './components';
import { formatTimeOnly, getZonedHourAndMinutes } from './formatters';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Flag,
} from 'lucide-react';
import type { ApplicationLog, GalleryResponse, Segment, Shot, User } from './api';

type TimelinePageProps = {
  refreshKey?: number;
  today: string;
  timezone?: string;
  users: User[];
  loadGallery: (userId: string, date: string) => Promise<GalleryResponse>;
  onFlagShot?: (screenshotId: string, flagged: boolean) => Promise<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>;
  onOpenLightbox?: (shot: Shot, shots?: Shot[], appLogs?: ApplicationLog[], userId?: string) => void;
  onSelectEmployee?: (user: User, date: string) => void;
};

type EmployeeDayData = {
  userId: string;
  shots: Shot[];
  segments: Segment[];
  applicationLogs: ApplicationLog[];
  loading: boolean;
  error?: string;
};

type SelectedCell = {
  user: User;
  hour: number;
};

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MAX_CONCURRENT_REQUESTS = 6;

function formatHourShort(hour: number): string {
  if (hour === 0) return '12a';
  if (hour < 12) return `${hour}a`;
  if (hour === 12) return '12p';
  return `${hour - 12}p`;
}

function formatHourRange(hour: number): string {
  const fmt = (h: number) => {
    const normalized = ((h % 24) + 24) % 24;
    if (normalized === 0) return '12:00 AM';
    if (normalized < 12) return `${normalized}:00 AM`;
    if (normalized === 12) return '12:00 PM';
    return `${normalized - 12}:00 PM`;
  };
  return `${fmt(hour)} – ${fmt(hour + 1)}`;
}

function shiftDate(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateStr;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function segmentOverlapHours(seg: Segment, timeZone: string): Map<number, number> {
  const map = new Map<number, number>();
  const startMs = Date.parse(seg.start_at);
  const endMs = seg.end_at ? Date.parse(seg.end_at) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return map;
  const startHM = getZonedHourAndMinutes(seg.start_at, timeZone);
  if (!startHM) return map;
  const totalSec = Math.min(86400, (endMs - startMs) / 1000);
  let remaining = totalSec;
  let hour = startHM.hour;
  let offsetInHour = startHM.minute * 60;
  while (remaining > 0 && hour < 24) {
    const capacity = Math.max(60, 3600 - offsetInHour);
    const slice = Math.min(remaining, capacity);
    map.set(hour, (map.get(hour) ?? 0) + slice);
    remaining -= slice;
    hour += 1;
    offsetInHour = 0;
  }
  return map;
}

function segmentTone(type: string): 'active' | 'idle' | 'manual_pause' | 'system_pause' {
  const t = type.toLowerCase();
  if (t === 'active' || t === 'monitored' || t === 'monitoring') return 'active';
  if (t === 'idle') return 'idle';
  if (t === 'system_pause' || t === 'paused_system') return 'system_pause';
  return 'manual_pause';
}

export function TimelinePage({
  today,
  timezone = 'Asia/Kolkata',
  refreshKey,
  users,
  loadGallery,
  onFlagShot,
  onOpenLightbox,
  onSelectEmployee,
}: TimelinePageProps) {
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const [dayData, setDayData] = useState<Record<string, EmployeeDayData>>({});
  const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
  const [shotFilter, setShotFilter] = useState<'all' | 'flagged' | 'flagged_by_me'>('all');
  const [currentAdminId, setCurrentAdminId] = useState<string | null>(null);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [previewShot, setPreviewShot] = useState<Shot | null>(null);
  const batchCounter = useRef(0);

  const activeUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter(u => u.status === 'active')
      .filter(u => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, search]);

  const timelinePage = useTablePage(activeUsers, search, date);
  // Only the rows on screen are loaded: printing lists every row and must not request them all
  const visibleUsers = activeUsers.slice(timelinePage.start, timelinePage.start + timelinePage.pageSize);
  const visibleUserIdsKey = visibleUsers.map(u => u.user_id).join(',');
  const visibleUsersRef = useRef<User[]>(visibleUsers);
  visibleUsersRef.current = visibleUsers;

  const fetchAllForDate = useCallback(async (targetDate: string, targetUsers: User[]) => {
    const requestId = ++batchCounter.current;
    if (targetUsers.length === 0) {
      setDayData({});
      return;
    }
    setDayData(prev => {
      const next = { ...prev };
      for (const u of targetUsers) {
        next[u.user_id] = { userId: u.user_id, shots: [], segments: [], applicationLogs: [], loading: true };
      }
      return next;
    });

    let cursor = 0;
    async function worker() {
      while (cursor < targetUsers.length) {
        if (requestId !== batchCounter.current) return;
        const u = targetUsers[cursor++]!;
        try {
          const res = await loadGallery(u.user_id, targetDate);
          if (requestId !== batchCounter.current) return;
          if (res.currentAdminId) setCurrentAdminId(res.currentAdminId);
          setDayData(prev => ({
            ...prev,
            [u.user_id]: {
              userId: u.user_id,
              shots: res.items ?? [],
              segments: res.segments ?? [],
              applicationLogs: res.applicationLogs ?? [],
              loading: false,
            },
          }));
        } catch (err) {
          if (requestId !== batchCounter.current) return;
          setDayData(prev => ({
            ...prev,
            [u.user_id]: {
              userId: u.user_id,
              shots: [],
              segments: [],
              applicationLogs: [],
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to load',
            },
          }));
        }
      }
    }

    const workers = Array.from({ length: Math.min(MAX_CONCURRENT_REQUESTS, targetUsers.length) }, () => worker());
    await Promise.all(workers);
  }, [loadGallery]);

  useEffect(() => {
    setDayData({});
  }, [date]);

  useEffect(() => {
    void fetchAllForDate(date, visibleUsersRef.current);
  }, [date, visibleUserIdsKey, fetchAllForDate, refreshKey]);

  // Precompute hourly buckets per employee once per data update for snappy rendering
  const hourlySummaries = useMemo(() => {
    const byUser = new Map<string, Array<{ activeSec: number; idleSec: number; manualPausedSec: number; systemPausedSec: number; shotCount: number }>>();
    for (const [userId, emp] of Object.entries(dayData)) {
      const buckets = HOURS.map(() => ({ activeSec: 0, idleSec: 0, manualPausedSec: 0, systemPausedSec: 0, shotCount: 0 }));
      for (const seg of emp.segments) {
        const tone = segmentTone(seg.type);
        for (const [h, sec] of segmentOverlapHours(seg, timezone).entries()) {
          const b = buckets[h];
          if (!b) continue;
          if (tone === 'active') b.activeSec += sec;
          else if (tone === 'idle') b.idleSec += sec;
          else if (tone === 'system_pause') b.systemPausedSec += sec;
          else b.manualPausedSec += sec;
        }
      }
      for (const shot of emp.shots) {
        const hm = getZonedHourAndMinutes(shot.captured_at, timezone);
        if (hm && buckets[hm.hour]) buckets[hm.hour]!.shotCount += 1;
      }
      byUser.set(userId, buckets);
    }
    return byUser;
  }, [dayData, timezone]);

  const modalDetails = useMemo(() => {
    if (!selectedCell) return null;
    const empData = dayData[selectedCell.user.user_id];
    const shots = (empData?.shots ?? []).filter(s => {
      const hm = getZonedHourAndMinutes(s.captured_at, timezone);
      return hm !== null && hm.hour === selectedCell.hour;
    });
    const appLogs = (empData?.applicationLogs ?? []).filter(log => {
      const startHM = getZonedHourAndMinutes(log.window_start, timezone);
      const endHM = getZonedHourAndMinutes(log.window_end, timezone);
      if (!startHM || !endHM) return false;
      return startHM.hour <= selectedCell.hour && endHM.hour >= selectedCell.hour;
    });
    return { shots, appLogs };
  }, [selectedCell, dayData, timezone]);

  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <div className="timeline-date-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm btn-icon"
            onClick={() => setDate(d => shiftDate(d, -1))}
            title="Previous day"
            aria-label="Previous day"
          >
            <ChevronLeft size={16} />
          </button>
          <input
            type="date"
            className="input input-sm"
            aria-label="Timeline date"
            value={date}
            max={today}
            onChange={e => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm btn-icon"
            onClick={() => setDate(d => (d < today ? shiftDate(d, 1) : d))}
            disabled={date >= today}
            title="Next day"
            aria-label="Next day"
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setDate(today)}
            disabled={date === today}
          >
            Today
          </button>
        </div>

        <div className="timeline-search-controls">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Filter employees..."
            ariaLabel="Filter timeline employees"
            iconSize={14}
            className="timeline-search-input"
          />
        </div>
      </div>

      {actionError && (
        <AlertBanner tone="error" onDismiss={() => setActionError('')} className="mb-3">
          {actionError}
        </AlertBanner>
      )}

      <div className="timeline-legend-bar">
        <span className="legend-item"><span className="legend-dot active" /> Active</span>
        <span className="legend-item"><span className="legend-dot idle" /> Idle</span>
        <span className="legend-item"><span className="legend-dot paused" /> Paused</span>
        <span className="legend-item"><span className="legend-dot empty" /> No activity</span>
        <span className="legend-hint">Click any hour block to view screenshots &amp; activity details</span>
      </div>

      <TableFrame label="Employee timeline" pagination={timelinePage}>
        <div className="timeline-matrix-wrap" tabIndex={0} role="region" aria-label="Employee hourly timeline">
          <table className="timeline-matrix">
            <thead>
              <tr>
                <th className="timeline-emp-col">Employee</th>
                {HOURS.map(h => (
                  <th key={h} className="timeline-hour-col" title={formatHourRange(h)}>
                    {formatHourShort(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {timelinePage.items.length === 0 ? (
                <tr>
                  <td colSpan={25} className="timeline-empty-row">
                    No active employees match your filter.
                  </td>
                </tr>
              ) : (
                timelinePage.items.map(user => {
                  const emp = dayData[user.user_id];
                  const buckets = hourlySummaries.get(user.user_id);
                  return (
                    <tr key={user.user_id}>
                      <td className="timeline-emp-cell">
                        <button
                          type="button"
                          className="emp-link-btn timeline-emp-name"
                          onClick={() => onSelectEmployee?.(user, date)}
                        >
                          {user.name}
                        </button>
                        <div className="timeline-emp-email">{user.email}</div>
                        {emp?.error && (
                          <div className="text-[11px] text-[var(--danger-text)]" title={emp.error}>
                            Load failed — click Refresh
                          </div>
                        )}
                      </td>
                    {HOURS.map(hour => {
                      const b = buckets?.[hour];
                      const activeSec = b?.activeSec ?? 0;
                      const idleSec = b?.idleSec ?? 0;
                      const manualPausedSec = b?.manualPausedSec ?? 0;
                      const systemPausedSec = b?.systemPausedSec ?? 0;
                      const pausedSec = manualPausedSec + systemPausedSec;
                      const totalSec = activeSec + idleSec + pausedSec;
                      const hasActivity = totalSec > 0 || (b?.shotCount ?? 0) > 0;

                      let cellTone = 'empty';
                      let status = 'No activity';
                      if (hasActivity) {
                        if (activeSec >= idleSec && activeSec >= pausedSec) {
                          cellTone = 'active';
                          status = 'Active';
                        } else if (idleSec >= pausedSec) {
                          cellTone = 'idle';
                          status = 'Idle';
                        } else {
                          cellTone = 'paused';
                          status = systemPausedSec > manualPausedSec ? 'System pause' : 'Manual pause';
                        }
                      }

                      const label = `${user.name} · ${formatHourRange(hour)} · ${status}`;

                      return (
                        <td key={hour} className="timeline-hour-cell">
                          <button
                            type="button"
                            className={`timeline-slot tone-${cellTone} ${emp?.loading ? 'loading' : ''}`}
                            onClick={() => setSelectedCell({ user, hour })}
                            aria-label={label}
                            title={label}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </TableFrame>

      {selectedCell && modalDetails && (
        <Modal
          open
          onClose={() => setSelectedCell(null)}
          title={selectedCell.user.name}
          subtitle={`${date} · ${formatHourRange(selectedCell.hour)}`}
          size="lg"
        >
          <div className="timeline-modal-body">
            <section className="timeline-modal-section">
              <div className="timeline-shots-header">
                <h4>Screenshots</h4>
                <SegmentedControl
                  ariaLabel="Filter screenshots"
                  options={[
                    { value: 'all', label: 'All Screenshots' },
                    { value: 'flagged', label: 'Flagged' },
                    { value: 'flagged_by_me', label: 'Flagged By Me' },
                  ]}
                  value={shotFilter}
                  onChange={setShotFilter}
                />
              </div>
              {(() => {
                const filteredShots = modalDetails.shots.filter(shot => {
                  if (shotFilter === 'flagged') return Boolean(shot.is_flagged);
                  if (shotFilter === 'flagged_by_me') {
                    return Boolean(shot.is_flagged && currentAdminId && shot.flagged_by === currentAdminId);
                  }
                  return true;
                });
                if (filteredShots.length === 0) {
                  return (
                    <div className="empty-shots-box">
                      <Camera size={24} aria-hidden="true" />
                      <span>
                        {shotFilter === 'all'
                          ? 'No screenshots captured during this hour.'
                          : 'No flagged screenshots match this filter.'}
                      </span>
                    </div>
                  );
                }
                return (
                  <div className="timeline-shots-grid">
                    {filteredShots.map(shot => {
                      const timeLabel = formatTimeOnly(shot.captured_at, timezone);
                      return (
                        <article key={shot.id} className={`timeline-shot-card${shot.is_flagged ? ' is-flagged' : ''}`}>
                          <button
                            type="button"
                            className="timeline-shot-open"
                            onClick={() => (onOpenLightbox ? onOpenLightbox(shot, filteredShots, modalDetails.appLogs, selectedCell.user.user_id) : setPreviewShot(shot))}
                            aria-label={`Open screenshot captured at ${timeLabel} from ${shot.device_name}`}
                          >
                            {shot.url ? (
                              <img src={shot.url} alt={`Screenshot at ${timeLabel}`} loading="lazy" />
                            ) : (
                              <div className="shot-placeholder">No preview</div>
                            )}
                          </button>
                          <div className="timeline-shot-meta">
                            <div className="timeline-shot-info">
                              <span className="tabular">{timeLabel}</span>
                              <span>{shot.device_name}</span>
                            </div>
                            <div className="timeline-shot-actions">
                              {onFlagShot && (
                                <button
                                  type="button"
                                  className={`shot-action-btn${shot.is_flagged ? ' flagged' : ''}`}
                                  title={shot.is_flagged ? 'Unflag (keep forever)' : 'Flag (never remove)'}
                                  aria-label={shot.is_flagged ? 'Unflag screenshot' : 'Flag screenshot'}
                                  disabled={flaggingId === shot.id}
                                  onClick={async () => {
                                    if (!selectedCell) return;
                                    setFlaggingId(shot.id);
                                    setActionError('');
                                    try {
                                      const res = await onFlagShot(shot.id, !shot.is_flagged);
                                      setDayData(prev => {
                                        const cur = prev[selectedCell.user.user_id];
                                        if (!cur) return prev;
                                        return {
                                          ...prev,
                                          [selectedCell.user.user_id]: {
                                            ...cur,
                                            shots: cur.shots.map(s =>
                                              s.id === shot.id
                                                ? { ...s, is_flagged: res.is_flagged, flagged_by: res.flagged_by }
                                                : s
                                            ),
                                          },
                                        };
                                      });
                                      setPreviewShot(prev =>
                                        prev && prev.id === shot.id
                                          ? { ...prev, is_flagged: res.is_flagged, flagged_by: res.flagged_by }
                                          : prev
                                      );
                                    } catch (err) {
                                      setActionError(err instanceof Error ? err.message : 'Failed to flag screenshot.');
                                    } finally {
                                      setFlaggingId(null);
                                    }
                                  }}
                                >
                                  <Flag size={15} fill={shot.is_flagged ? 'currentColor' : 'none'} />
                                </button>
                              )}
                              {shot.url && (
                                <a
                                  href={shot.url}
                                  download={`screenshot-${shot.id}.png`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="shot-action-btn"
                                  title="Download"
                                  aria-label="Download screenshot"
                                >
                                  <Download size={15} />
                                </a>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                );
              })()}
            </section>
          </div>
        </Modal>
      )}

      {previewShot && (
        <Modal
          open
          onClose={() => setPreviewShot(null)}
          title={previewShot.device_name}
          subtitle={formatTimeOnly(previewShot.captured_at, timezone)}
          size="lg"
        >
          {previewShot.url ? (
            <ZoomableScreenshot
              key={previewShot.id}
              src={previewShot.url}
              alt={`Screenshot at ${formatTimeOnly(previewShot.captured_at, timezone)}`}
            />
          ) : (
            <p className="muted">Image unavailable</p>
          )}
        </Modal>
      )}
    </div>
  );
}
