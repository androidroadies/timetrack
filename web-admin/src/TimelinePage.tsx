import { useCallback, useEffect, useMemo, useState } from 'react';
import { ZoomableScreenshot } from './ZoomableScreenshot';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Flag,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { ApplicationLog, GalleryResponse, Segment, Shot, User } from './api';

type TimelinePageProps = {
  today: string;
  users: User[];
  loadGallery: (userId: string, date: string) => Promise<GalleryResponse>;
  onFlagShot?: (screenshotId: string, flagged: boolean) => Promise<{ ok: boolean; id: string; is_flagged: boolean; flagged_by: string | null }>;
  onOpenLightbox?: (shot: Shot) => void;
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

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function summarizeUsage(logs: ApplicationLog[]) {
  const usage = new Map<string, { name: string; type: 'App' | 'Website'; seconds: number }>();
  for (const log of logs) {
    let website = log.url;
    if (website && /^https?:\/\//i.test(website)) {
      try {
        website = new URL(website).hostname;
      } catch {
        website = null;
      }
    }
    const name = website || log.app_name;
    const type = website ? 'Website' : 'App';
    const key = `${type}:${name.toLowerCase()}`;
    const entry = usage.get(key);
    if (entry) entry.seconds += log.duration_seconds;
    else usage.set(key, { name, type, seconds: log.duration_seconds });
  }
  return [...usage.entries()].sort(([, a], [, b]) => b.seconds - a.seconds || a.name.localeCompare(b.name));
}

function shiftDate(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateStr;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function getHourBounds(dateStr: string, hour: number): { startMs: number; endMs: number } {
  const start = new Date(`${dateStr}T00:00:00`);
  start.setHours(hour, 0, 0, 0);
  const startMs = start.getTime();
  return { startMs, endMs: startMs + 3600 * 1000 };
}

function segmentOverlapSeconds(seg: Segment, startMs: number, endMs: number): number {
  const segStart = Date.parse(seg.start_at);
  const segEnd = seg.end_at ? Date.parse(seg.end_at) : Date.now();
  if (Number.isNaN(segStart) || Number.isNaN(segEnd)) return 0;
  const overlap = Math.min(segEnd, endMs) - Math.max(segStart, startMs);
  return overlap > 0 ? overlap / 1000 : 0;
}

function segmentLabel(type: string): string {
  switch (type.toLowerCase()) {
    case 'active':
    case 'monitored':
    case 'monitoring':
      return 'Active';
    case 'idle':
      return 'Idle';
    case 'manual_pause':
    case 'paused':
      return 'Manual pause';
    case 'system_pause':
      return 'System pause';
    default:
      return type.replace(/_/g, ' ');
  }
}

function segmentTone(type: string): 'active' | 'idle' | 'paused' {
  const t = type.toLowerCase();
  if (t === 'active' || t === 'monitored' || t === 'monitoring') return 'active';
  if (t === 'idle') return 'idle';
  return 'paused';
}

export function TimelinePage({ today, users, loadGallery, onFlagShot, onOpenLightbox, onSelectEmployee }: TimelinePageProps) {
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const [dayData, setDayData] = useState<Record<string, EmployeeDayData>>({});
  const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
  const [usagePeriod, setUsagePeriod] = useState<'hour' | 'day'>('hour');
  const [shotFilter, setShotFilter] = useState<'all' | 'flagged' | 'flagged_by_me'>('all');
  const [currentAdminId, setCurrentAdminId] = useState<string | null>(null);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [previewShot, setPreviewShot] = useState<Shot | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const activeUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter(u => u.status === 'active')
      .filter(u => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, search]);

  const fetchAllForDate = useCallback(async (targetDate: string, targetUsers: User[]) => {
    if (targetUsers.length === 0) return;
    setRefreshing(true);
    const initial: Record<string, EmployeeDayData> = {};
    for (const u of targetUsers) {
      initial[u.user_id] = { userId: u.user_id, shots: [], segments: [], applicationLogs: [], loading: true };
    }
    setDayData(initial);

    await Promise.all(
      targetUsers.map(async u => {
        try {
          const res = await loadGallery(u.user_id, targetDate);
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
      }),
    );
    setRefreshing(false);
  }, [loadGallery]);

  useEffect(() => {
    const list = users.filter(u => u.status === 'active');
    void fetchAllForDate(date, list);
  }, [date, users, fetchAllForDate]);

  const modalDetails = useMemo(() => {
    if (!selectedCell) return null;
    const empData = dayData[selectedCell.user.user_id];
    const { startMs, endMs } = getHourBounds(date, selectedCell.hour);

    const shots = (empData?.shots ?? []).filter(s => {
      const t = Date.parse(s.captured_at);
      return !Number.isNaN(t) && t >= startMs && t < endMs;
    });

    const segments = (empData?.segments ?? [])
      .map(seg => ({
        seg,
        overlapSec: segmentOverlapSeconds(seg, startMs, endMs),
      }))
      .filter(item => item.overlapSec > 0);

    let activeSec = 0;
    let idleSec = 0;
    let pausedSec = 0;
    for (const item of segments) {
      const tone = segmentTone(item.seg.type);
      if (tone === 'active') activeSec += item.overlapSec;
      else if (tone === 'idle') idleSec += item.overlapSec;
      else pausedSec += item.overlapSec;
    }

    const dayLogs = empData?.applicationLogs ?? [];
    const appLogs = usagePeriod === 'day' ? dayLogs : dayLogs.filter(log => {
      const s = Date.parse(log.window_start);
      const e = Date.parse(log.window_end);
      return !Number.isNaN(s) && !Number.isNaN(e) && e > startMs && s < endMs;
    });

    return { shots, segments, appLogs, usage: summarizeUsage(appLogs), activeSec, idleSec, pausedSec };
  }, [selectedCell, dayData, date, usagePeriod]);

  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <div className="timeline-date-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setDate(d => shiftDate(d, -1))}
            title="Previous day"
          >
            <ChevronLeft size={16} />
          </button>
          <input
            type="date"
            className="input input-sm"
            value={date}
            max={today}
            onChange={e => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setDate(d => (d < today ? shiftDate(d, 1) : d))}
            disabled={date >= today}
            title="Next day"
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
          <div className="search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              className="input input-sm"
              placeholder="Filter employees..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void fetchAllForDate(date, users.filter(u => u.status === 'active'))}
            disabled={refreshing}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="timeline-legend-bar">
        <span className="legend-item"><span className="legend-dot active" /> Active</span>
        <span className="legend-item"><span className="legend-dot idle" /> Idle</span>
        <span className="legend-item"><span className="legend-dot paused" /> Paused or no activity</span>
        <span className="legend-hint">Click any hour block to view screenshots &amp; activity details</span>
      </div>

      <div className="timeline-matrix-wrap">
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
            {activeUsers.length === 0 ? (
              <tr>
                <td colSpan={25} className="timeline-empty-row">
                  No active employees match your filter.
                </td>
              </tr>
            ) : (
              activeUsers.map(user => {
                const emp = dayData[user.user_id];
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
                    </td>
                    {HOURS.map(hour => {
                      const { startMs, endMs } = getHourBounds(date, hour);
                      const hourSegs = (emp?.segments ?? [])
                        .map(seg => ({ seg, sec: segmentOverlapSeconds(seg, startMs, endMs) }))
                        .filter(x => x.sec > 0);

                      let activeSec = 0;
                      let idleSec = 0;
                      let pausedSec = 0;
                      for (const x of hourSegs) {
                        const tone = segmentTone(x.seg.type);
                        if (tone === 'active') activeSec += x.sec;
                        else if (tone === 'idle') idleSec += x.sec;
                        else pausedSec += x.sec;
                      }

                      const totalSec = activeSec + idleSec + pausedSec;
                      const hasActivity = totalSec > 0 || emp?.shots.some(shot => {
                        const capturedAt = Date.parse(shot.captured_at);
                        return capturedAt >= startMs && capturedAt < endMs;
                      });

                      let cellTone = 'empty';
                      if (hasActivity) {
                        if (activeSec >= idleSec && activeSec >= pausedSec) cellTone = 'active';
                        else if (idleSec >= pausedSec) cellTone = 'idle';
                        else cellTone = 'paused';
                      }

                      const status = cellTone === 'empty' ? 'No activity' : segmentLabel(cellTone);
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

      {selectedCell && modalDetails && (
        <div className="sa-modal-backdrop" onClick={() => setSelectedCell(null)}>
          <div className="sa-modal timeline-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h3>{selectedCell.user.name}</h3>
                <p className="modal-subtitle">
                  <Clock size={14} /> {date} · {formatHourRange(selectedCell.hour)}
                </p>
              </div>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setSelectedCell(null)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="timeline-modal-summary">
              <div className="summary-pill active">
                <span>Active</span>
                <strong>{formatDuration(modalDetails.activeSec)}</strong>
              </div>
              <div className="summary-pill idle">
                <span>Idle</span>
                <strong>{formatDuration(modalDetails.idleSec)}</strong>
              </div>
              <div className="summary-pill paused">
                <span>Paused</span>
                <strong>{formatDuration(modalDetails.pausedSec)}</strong>
              </div>
            </div>

            <div className="timeline-modal-body">
              <section className="timeline-modal-section">
                <h4>Activity breakdown</h4>
                {modalDetails.segments.length === 0 ? (
                  <p className="muted-text">No recorded activity segments in this hour.</p>
                ) : (
                  <ul className="activity-segment-list">
                    {modalDetails.segments.map(({ seg, overlapSec }) => (
                      <li key={`${seg.id}-${seg.start_at}`} className="activity-segment-item">
                        <span className={`segment-badge ${segmentTone(seg.type)}`}>
                          {segmentLabel(seg.type)}
                        </span>
                        <span className="segment-time">
                          {formatTime(seg.start_at)} – {seg.end_at ? formatTime(seg.end_at) : 'Now'}
                        </span>
                        <span className="segment-dur">{formatDuration(overlapSec)}</span>
                        {seg.reason && <span className="segment-reason">{seg.reason}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="timeline-modal-section">
                <h4>Top apps and websites</h4>
                <div role="group" aria-label="Usage report period">
                  <button type="button" className="btn btn-secondary btn-sm" aria-pressed={usagePeriod === 'hour'} onClick={() => setUsagePeriod('hour')}>
                    Selected hour
                  </button>
                  {' '}
                  <button type="button" className="btn btn-secondary btn-sm" aria-pressed={usagePeriod === 'day'} onClick={() => setUsagePeriod('day')}>
                    Full day
                  </button>
                </div>
                {modalDetails.appLogs.length === 0 ? (
                  <p className="muted-text">No app or website usage recorded for this period.</p>
                ) : (
                  <>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Time spent</th></tr>
                        </thead>
                        <tbody>
                          {modalDetails.usage.map(([key, item]) => (
                            <tr key={key}>
                              <td>{item.name}</td><td>{item.type}</td><td>{formatDuration(item.seconds)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <details>
                      <summary>Usage details ({modalDetails.appLogs.length})</summary>
                      <ul className="activity-segment-list">
                        {modalDetails.appLogs.map(log => (
                          <li key={log.id} className="activity-segment-item">
                            <span className="segment-badge active">{log.app_name}</span>
                            <span className="segment-time">{formatTime(log.window_start)} – {formatTime(log.window_end)}</span>
                            <span className="segment-dur">{formatDuration(log.duration_seconds)}</span>
                            <div className="segment-reason" style={{ overflowWrap: 'anywhere' }}>
                              {log.window_title || 'Active window'}
                              {log.url && <div>{log.url}</div>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                )}
              </section>

              <section className="timeline-modal-section">
                <div className="timeline-shots-header">
                  <h4>Screenshots</h4>
                  <div className="shot-filter-tabs" role="tablist" aria-label="Filter screenshots">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shotFilter === 'all'}
                      className={shotFilter === 'all' ? 'active' : ''}
                      onClick={() => setShotFilter('all')}
                    >
                      All Screenshots
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shotFilter === 'flagged'}
                      className={shotFilter === 'flagged' ? 'active' : ''}
                      onClick={() => setShotFilter('flagged')}
                    >
                      Flagged
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shotFilter === 'flagged_by_me'}
                      className={shotFilter === 'flagged_by_me' ? 'active' : ''}
                      onClick={() => setShotFilter('flagged_by_me')}
                    >
                      Flagged By Me
                    </button>
                  </div>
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
                        <Camera size={24} />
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
                      {filteredShots.map(shot => (
                        <div
                          key={shot.id}
                          className={`timeline-shot-card${shot.is_flagged ? ' is-flagged' : ''}`}
                          onClick={() => (onOpenLightbox ? onOpenLightbox(shot) : setPreviewShot(shot))}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              if (onOpenLightbox) onOpenLightbox(shot);
                              else setPreviewShot(shot);
                            }
                          }}
                        >
                          {shot.url ? (
                            <img src={shot.url} alt={`Screenshot at ${formatTime(shot.captured_at)}`} loading="lazy" />
                          ) : (
                            <div className="shot-placeholder">No preview</div>
                          )}
                          <div className="timeline-shot-meta">
                            <div className="timeline-shot-info">
                              <span>{formatTime(shot.captured_at)}</span>
                              <span>{shot.device_name}</span>
                            </div>
                            <div className="timeline-shot-actions" onClick={e => e.stopPropagation()}>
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
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </section>
            </div>
          </div>
        </div>
      )}

      {previewShot && (
        <div className="sa-modal-backdrop" onClick={() => setPreviewShot(null)}>
          <div className="sa-modal" style={{ maxWidth: '920px' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong>{previewShot.device_name}</strong>
                <div className="muted-text" style={{ fontSize: '12px' }}>{formatTime(previewShot.captured_at)}</div>
              </div>
              <button type="button" className="btn-icon" onClick={() => setPreviewShot(null)} aria-label="Close preview">
                <X size={18} />
              </button>
            </div>
            {previewShot.url && (
              <ZoomableScreenshot
                key={previewShot.id}
                src={previewShot.url}
                alt={`Screenshot at ${formatTime(previewShot.captured_at)}`}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
