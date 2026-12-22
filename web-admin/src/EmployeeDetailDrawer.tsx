import { useEffect, useMemo, useState } from 'react';
import { Activity as ActivityIcon, ChevronLeft, ChevronRight, Clock, Download, Inbox, Info, Monitor, X } from 'lucide-react';
import { AdminLiveScreen } from './AdminLiveScreen';
import type { Activity, Device, GalleryResponse, Segment, Shot, User } from './api';

type Props = {
  user: User | null;
  date: string;
  devices: Device[];
  activities: Activity[];
  segments: Segment[];
  loadGallery?: (userId: string, date: string) => Promise<GalleryResponse>;
  liveScreenCall: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  onClose: () => void;
};

function formatDurationHMS(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}h:${String(mins).padStart(2, '0')}m`;
  }
  return `${String(mins).padStart(2, '0')}m:${String(secs).padStart(2, '0')}s`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return ((parts[0]?.[0] ?? '') + (parts[parts.length - 1]?.[0] ?? '')).toUpperCase();
}

function DonutChart({
  totalLabel,
  segments,
}: {
  totalLabel: string;
  segments: { value: number; color: string }[];
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const radius = 58;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const arcs =
    total > 0
      ? segments
          .filter((s) => s.value > 0)
          .map((s, idx) => {
            const fraction = s.value / total;
            const dash = fraction * circumference;
            const currentOffset = offset;
            offset += dash;
            return (
              <circle
                key={idx}
                cx="74"
                cy="74"
                r={radius}
                fill="none"
                stroke={s.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-currentOffset}
                strokeLinecap="butt"
                transform="rotate(-90 74 74)"
              />
            );
          })
      : [
          <circle
            key="empty"
            cx="74"
            cy="74"
            r={radius}
            fill="none"
            stroke="var(--border)"
            strokeWidth="16"
          />,
        ];

  return (
    <div className="emp-donut-wrap">
      <svg width="148" height="148" viewBox="0 0 148 148" className="emp-donut-svg">
        <circle
          cx="74"
          cy="74"
          r={radius}
          fill="none"
          stroke="var(--surface-2, rgba(148, 163, 184, 0.14))"
          strokeWidth="16"
        />
        {arcs}
      </svg>
      <div className="emp-donut-center">
        <strong>{totalLabel}</strong>
        <span>Total</span>
      </div>
    </div>
  );
}

export function EmployeeDetailDrawer({
  user,
  date,
  devices,
  activities,
  segments,
  loadGallery,
  liveScreenCall,
  onClose,
}: Props) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [shotsLoading, setShotsLoading] = useState(false);
  const [shotIndex, setShotIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!user || !loadGallery) {
      setShots([]);
      setShotIndex(null);
      return;
    }
    let cancelled = false;
    setShotsLoading(true);
    loadGallery(user.user_id, date)
      .then((res) => {
        if (!cancelled) setShots(res.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setShots([]);
      })
      .finally(() => {
        if (!cancelled) setShotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, date, loadGallery]);

  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (shotIndex !== null) setShotIndex(null);
        else onClose();
      } else if (shotIndex !== null && e.key === 'ArrowLeft') {
        setShotIndex((i) => (i !== null && i > 0 ? i - 1 : i));
      } else if (shotIndex !== null && e.key === 'ArrowRight') {
        setShotIndex((i) => (i !== null && i < shots.length - 1 ? i + 1 : i));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, onClose, shotIndex, shots.length]);

  const userDevices = useMemo(
    () => (user ? devices.filter((d) => d.user_id === user.user_id) : []),
    [user, devices]
  );

  const userActivities = useMemo(() => {
    if (!user) return [];
    const forDate = activities.filter((a) => a.user_id === user.user_id && a.local_date === date);
    if (forDate.length > 0) return forDate;
    return activities.filter((a) => a.user_id === user.user_id);
  }, [user, activities, date]);

  const userSegments = useMemo(() => {
    if (!user) return [];
    const deviceIds = new Set(userDevices.map((d) => d.device_id));
    const allForUser = segments.filter(
      (s) => s.user_id === user.user_id || deviceIds.has(s.device_id)
    );
    const forDate = allForUser.filter((s) => s.start_at.slice(0, 10) === date);
    const list = forDate.length > 0 ? forDate : allForUser;
    return list.sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime());
  }, [user, userDevices, segments, date]);

  const stats = useMemo(() => {
    let monitored = 0;
    let idle = 0;
    let activeInput = 0;
    let manualPause = 0;
    let systemPause = 0;
    let screenshots = 0;

    for (const a of userActivities) {
      monitored += a.monitored_seconds || 0;
      idle += a.idle_seconds || 0;
      activeInput += a.active_input_seconds || 0;
      manualPause += a.manual_pause_seconds || 0;
      systemPause += a.system_pause_seconds || 0;
      screenshots += a.screenshots_count || 0;
    }

    if (userActivities.length === 0 && userDevices.length > 0) {
      for (const d of userDevices) {
        if (!d.local_date || d.local_date === date) {
          monitored += d.monitored_seconds || 0;
          idle += d.idle_seconds || 0;
          activeInput += d.active_input_seconds || 0;
          screenshots += d.screenshots_today || 0;
        }
      }
    }

    const active = Math.max(0, monitored - idle);
    const breakSec = manualPause + systemPause;
    const totalTracked = monitored + breakSec;
    const activityPct = monitored > 0 ? Math.min(100, (active / monitored) * 100) : 0;
    const inputPct = monitored > 0 ? Math.min(100, (activeInput / monitored) * 100) : 0;

    return {
      monitored,
      active,
      idle,
      activeInput,
      breakSec,
      totalTracked,
      screenshots,
      activityPct,
      inputPct,
    };
  }, [userActivities, userDevices, date]);

  // Build 24 hourly blocks for the Hourly Break Down bar (using both segments and screenshots)
  const hourlyBlocks = useMemo(() => {
    const blocks: {
      hour: number;
      level: 'high' | 'mid' | 'low' | 'minimal' | 'break' | 'none';
      shotCount: number;
      firstShotIdx: number;
    }[] = [];
    for (let h = 0; h < 24; h++) {
      const hourStart = new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).getTime();
      const hourEnd = hourStart + 3600_000;
      const matchingSegs = userSegments.filter((s) => {
        const st = new Date(s.start_at).getTime();
        const en = s.end_at ? new Date(s.end_at).getTime() : Date.now();
        return st < hourEnd && en > hourStart;
      });
      const firstShotIdx = shots.findIndex((s) => new Date(s.captured_at).getHours() === h);
      const shotCount = shots.filter((s) => new Date(s.captured_at).getHours() === h).length;

      if (matchingSegs.length === 0 && shotCount === 0) {
        blocks.push({ hour: h, level: 'none', shotCount: 0, firstShotIdx: -1 });
      } else if (
        matchingSegs.some(
          (m) => m.type.toLowerCase().includes('pause') || m.type.toLowerCase().includes('break')
        ) &&
        shotCount === 0
      ) {
        blocks.push({ hour: h, level: 'break', shotCount, firstShotIdx });
      } else {
        const pct = stats.activityPct;
        const level =
          pct >= 75 ? 'high' : pct >= 50 ? 'mid' : pct >= 25 ? 'low' : 'minimal';
        blocks.push({ hour: h, level, shotCount, firstShotIdx });
      }
    }
    return blocks;
  }, [date, userSegments, shots, stats.activityPct]);

  if (!user) return null;

  const deviceNameById = new Map(userDevices.map((d) => [d.device_id, d.device_name]));
  const onlineCount = userDevices.filter((d) => d.status === 'online').length;

  return (
    <div className="emp-drawer-backdrop" onClick={onClose}>
      <aside
        className="emp-drawer"
        onClick={(e) => e.stopPropagation()}
        aria-label={`Employee details for ${user.name}`}
      >
        {/* Top bar */}
        <div className="emp-drawer-topbar">
          <div className="emp-drawer-time">
            <span className="emp-drawer-time-icon">
              <Clock size={14} />
            </span>
            <span>{date} · Daily Activity</span>
          </div>
          <button
            type="button"
            className="emp-drawer-close"
            onClick={onClose}
            aria-label="Close employee panel"
          >
            <X size={18} />
          </button>
        </div>

        {/* Employee header */}
        <div className="emp-drawer-header">
          <div className="emp-drawer-profile">
            <div className="emp-drawer-avatar">{getInitials(user.name)}</div>
            <div>
              <div className="emp-drawer-name-row">
                <h3>{user.name}</h3>
                <span className="emp-drawer-badge">{user.role}</span>
                <span className={`emp-drawer-status emp-drawer-status-${user.status}`}>
                  {user.status}
                </span>
              </div>
              <p className="emp-drawer-email">{user.email}</p>
            </div>
          </div>

          <div className="emp-drawer-kpis">
            <div className="emp-drawer-kpi">
              <ActivityIcon size={16} className="emp-kpi-icon-green" />
              <span>Input</span>
              <strong>{stats.inputPct.toFixed(1)}%</strong>
            </div>
            <div className="emp-drawer-kpi">
              <Monitor size={16} className="emp-kpi-icon-blue" />
              <span>Activity</span>
              <strong>{stats.activityPct.toFixed(2)}%</strong>
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="emp-drawer-body">
          {user.role === 'employee' && user.status === 'active' && (
            <AdminLiveScreen employeeId={user.user_id} devices={userDevices} call={liveScreenCall} />
          )}
          {/* Minute / Hourly Break Down */}
          <section className="emp-card">
            <div className="emp-card-head">
              <h4>Hourly Break Down</h4>
              <span className="emp-info-icon" title="24-hour activity breakdown for selected date">
                <Info size={15} />
              </span>
            </div>

            <div className="emp-breakdown-bar" role="group" aria-label="24-hour activity bar">
              {hourlyBlocks.map((b) => (
                <button
                  key={b.hour}
                  type="button"
                  className={`emp-bar-block emp-bar-${b.level}`}
                  title={`${String(b.hour).padStart(2, '0')}:00 (${b.shotCount} screenshots)`}
                  onClick={() => {
                    if (b.firstShotIdx >= 0) setShotIndex(b.firstShotIdx);
                    else if (shots.length > 0) setShotIndex(0);
                  }}
                />
              ))}
            </div>
            <div className="emp-breakdown-ticks">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>

            <div className="emp-legend">
              <span><i className="emp-dot emp-bar-high" /> &gt;75%</span>
              <span><i className="emp-dot emp-bar-mid" /> 50%-75%</span>
              <span><i className="emp-dot emp-bar-low" /> 25%-50%</span>
              <span><i className="emp-dot emp-bar-minimal" /> &lt;25%</span>
              <span><i className="emp-dot emp-bar-break" /> Break time</span>
              <span><i className="emp-dot emp-bar-none" /> No Activity</span>
            </div>
          </section>

          {/* Two side-by-side donut cards */}
          <div className="emp-donut-grid">
            <section className="emp-card">
              <div className="emp-card-head">
                <h4>Overall Daily Activity</h4>
                <span className="emp-info-icon" title="Active, idle, and break time">
                  <Info size={15} />
                </span>
              </div>
              <div className="emp-donut-row">
                <DonutChart
                  totalLabel={formatDurationHMS(stats.totalTracked)}
                  segments={[
                    { value: stats.active, color: '#635bff' },
                    { value: stats.idle, color: '#c4b5fd' },
                    { value: stats.breakSec, color: '#f59e0b' },
                  ]}
                />
                <div className="emp-donut-legend">
                  <div>
                    <i style={{ background: '#635bff' }} />
                    <div>
                      <strong>{formatDurationHMS(stats.active)}</strong>
                      <span>Active time</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: '#c4b5fd' }} />
                    <div>
                      <strong>{formatDurationHMS(stats.idle)}</strong>
                      <span>Idle time</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: '#f59e0b' }} />
                    <div>
                      <strong>{formatDurationHMS(stats.breakSec)}</strong>
                      <span>Break time</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="emp-card">
              <div className="emp-card-head">
                <h4>Devices &amp; Input</h4>
                <span className="emp-info-icon" title="Active input, captures, and device status">
                  <Info size={15} />
                </span>
              </div>
              <div className="emp-donut-row">
                <DonutChart
                  totalLabel={formatDurationHMS(stats.monitored)}
                  segments={[
                    { value: stats.activeInput, color: '#10b981' },
                    { value: Math.max(0, stats.monitored - stats.activeInput), color: '#94a3b8' },
                  ]}
                />
                <div className="emp-donut-legend">
                  <div>
                    <i style={{ background: '#10b981' }} />
                    <div>
                      <strong>{formatDurationHMS(stats.activeInput)}</strong>
                      <span>Active input</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: '#94a3b8' }} />
                    <div>
                      <strong>{stats.screenshots}</strong>
                      <span>Screenshots</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: '#3b82f6' }} />
                    <div>
                      <strong>{onlineCount} / {userDevices.length}</strong>
                      <span>Devices online</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Bottom table: Reason / Source / Time */}
          <section className="emp-card emp-table-card">
            <table className="emp-drawer-table">
              <thead>
                <tr>
                  <th>Reason</th>
                  <th>Source</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {userSegments.length === 0 ? (
                  <tr>
                    <td colSpan={3}>
                      <div className="emp-empty-state">
                        <Inbox size={32} />
                        <span>No data</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  userSegments.slice(0, 20).map((seg) => (
                    <tr key={seg.id}>
                      <td>{seg.reason || seg.type}</td>
                      <td>{deviceNameById.get(seg.device_id) || seg.device_id}</td>
                      <td>
                        {new Date(seg.start_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {seg.duration_seconds != null
                          ? ` (${formatDurationHMS(seg.duration_seconds)})`
                          : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      </aside>

      {/* Screenshot & Activity Detail Modal */}
      {shotIndex !== null && shots[shotIndex] && (
        <div className="emp-shot-modal-backdrop" onClick={() => setShotIndex(null)}>
          <div className="emp-shot-modal" onClick={(e) => e.stopPropagation()}>
            <div className="emp-shot-modal-head">
              <div className="emp-shot-modal-title">
                <strong>{user.name}</strong>
                <span>|</span>
                <span>
                  {date}{' '}
                  {new Date(shots[shotIndex].captured_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                {shots[shotIndex].url && (
                  <a
                    href={shots[shotIndex].url!}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className="emp-shot-dl"
                    title="Download screenshot"
                  >
                    <Download size={15} />
                  </a>
                )}
              </div>
              <button
                type="button"
                className="emp-drawer-close"
                onClick={() => setShotIndex(null)}
                aria-label="Close screenshot detail"
              >
                <X size={18} />
              </button>
            </div>

            <div className="emp-shot-modal-body">
              <div className="emp-shot-modal-left">
                <div className="emp-shot-stage">
                  <button
                    type="button"
                    className="emp-shot-nav emp-shot-prev"
                    disabled={shotIndex <= 0}
                    onClick={() => setShotIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
                    aria-label="Previous screenshot"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  {shots[shotIndex].url ? (
                    <img
                      src={shots[shotIndex].url!}
                      alt={`Screenshot from ${shots[shotIndex].device_name}`}
                    />
                  ) : (
                    <div className="emp-empty-state">Image unavailable</div>
                  )}
                  <button
                    type="button"
                    className="emp-shot-nav emp-shot-next"
                    disabled={shotIndex >= shots.length - 1}
                    onClick={() =>
                      setShotIndex((i) => (i !== null && i < shots.length - 1 ? i + 1 : i))
                    }
                    aria-label="Next screenshot"
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>

                <div className="emp-shot-detail">
                  <div className="emp-shot-detail-head">
                    <strong>Activity Detail</strong>
                    <span>
                      Activity Level : <strong>{stats.activityPct.toFixed(2)}%</strong>
                    </span>
                  </div>
                  <div className="emp-shot-progress">
                    <div
                      className="emp-shot-progress-fill"
                      style={{ width: `${Math.min(100, stats.activityPct)}%` }}
                    />
                  </div>
                  <div className="emp-shot-metrics">
                    <div>
                      <span>Monitored</span>
                      <strong>{formatDurationHMS(stats.monitored)}</strong>
                    </div>
                    <div>
                      <span>Active Input</span>
                      <strong>{formatDurationHMS(stats.activeInput)}</strong>
                    </div>
                    <div>
                      <span>Device</span>
                      <strong>{shots[shotIndex].device_name}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <div className="emp-shot-modal-right">
                <div className="emp-app-logs-head">Application &amp; Session Logs</div>
                <div className="emp-app-logs-list">
                  {userSegments.length > 0 ? (
                    userSegments.slice(0, 10).map((seg) => (
                      <div key={seg.id} className="emp-app-log-item">
                        <div className="emp-app-log-icon">
                          <Monitor size={16} />
                        </div>
                        <div className="emp-app-log-info">
                          <strong>{seg.reason || seg.type}</strong>
                          <span>{deviceNameById.get(seg.device_id) || seg.device_id}</span>
                        </div>
                        <div className="emp-app-log-time">
                          {seg.duration_seconds != null
                            ? formatDurationHMS(seg.duration_seconds)
                            : new Date(seg.start_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                        </div>
                      </div>
                    ))
                  ) : userDevices.length > 0 ? (
                    userDevices.map((dev) => (
                      <div key={dev.device_id} className="emp-app-log-item">
                        <div className="emp-app-log-icon">
                          <Monitor size={16} />
                        </div>
                        <div className="emp-app-log-info">
                          <strong>{dev.device_name}</strong>
                          <span>
                            {dev.os} · {dev.status}
                          </span>
                        </div>
                        <div className="emp-app-log-time">
                          {formatDurationHMS(dev.monitored_seconds ?? 0)}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="emp-empty-state">
                      <Inbox size={26} />
                      <span>No logs for this session</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
