import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity as ActivityIcon, ChevronDown, ChevronLeft, ChevronRight, Clock, Download, Inbox, Info, Monitor, X } from 'lucide-react';
import type { Activity, ApplicationLog, Device, GalleryResponse, TeamSummary, User } from './api';
import { AdminLiveScreen } from './AdminLiveScreen';
import { Badge, EmptyState, LoadingState, Modal } from './components';
import { formatDurationSeconds, formatTime12h, getInitials, getZonedHourAndMinutes } from './formatters';
import { ZoomableScreenshot } from './ZoomableScreenshot';

type Props = {
  user: User;
  date: string;
  timezone?: string;
  onlineWindow?: number;
  devices: Device[];
  activities: Activity[];
  teams?: TeamSummary[];
  canLiveScreen?: boolean;
  canUnassignTeam?: boolean;
  onAssignTeam?: (userId: string, nextTeamId: string) => Promise<void>;
  loadGallery: (userId: string, date: string) => Promise<GalleryResponse>;
  liveScreenCall: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  onClose: () => void;
};

function formatSegmentType(type: string): string {
  switch (type.toLowerCase()) {
    case 'monitoring':
    case 'monitored':
    case 'active':
      return 'Active';
    case 'idle':
      return 'Idle';
    case 'manual_pause':
    case 'paused_manual':
    case 'paused':
      return 'Manual pause';
    case 'system_pause':
    case 'paused_system':
      return 'System pause';
    default:
      return type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function websiteHost(url: string | null): string | undefined {
  if (!url || !/^https?:\/\//i.test(url)) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

type UsageDetail = { label: string; context: string; seconds: number };
type UsageGroup = {
  name: string;
  type: 'App' | 'Website';
  seconds: number;
  details: Map<string, UsageDetail>;
};

function summarizeUsage(logs: ApplicationLog[], includeWindowDetails = false) {
  const usage = new Map<string, UsageGroup>();
  for (const log of logs) {
    const url = log.url?.trim();
    const website = websiteHost(url || null);
    const name = website || log.app_name.trim() || 'Unknown app';
    const type = website ? 'Website' : 'App';
    const key = type + ':' + name.toLowerCase();
    const item = usage.get(key) ?? { name, type, seconds: 0, details: new Map<string, UsageDetail>() };
    const label = (website && url) || log.window_title?.trim() || name;
    const context = includeWindowDetails && website
      ? [log.app_name.trim(), log.window_title?.trim()].filter(Boolean).join(' · ')
      : '';
    const detailKey = JSON.stringify([label, context]);
    const seconds = (item.details.get(detailKey)?.seconds ?? 0) + log.duration_seconds;
    item.seconds += log.duration_seconds;
    item.details.set(detailKey, { label, context, seconds });
    usage.set(key, item);
  }
  return [...usage.entries()].sort(([, a], [, b]) => b.seconds - a.seconds || a.name.localeCompare(b.name));
}

function UsageTable({ usage, emptyState }: { usage: ReturnType<typeof summarizeUsage>; emptyState?: ReactNode }) {
  const [expandedUsageKey, setExpandedUsageKey] = useState<string | null>(null);
  return (
    <table className="emp-drawer-table emp-usage-table">
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Type</th>
          <th scope="col">Time spent</th>
        </tr>
      </thead>
      <tbody>
        {usage.length === 0 ? (
          <tr><td colSpan={3}>{emptyState}</td></tr>
        ) : (
          usage.map(([key, item]) => {
            const isExpanded = expandedUsageKey === key;
            const details = isExpanded
              ? [...item.details].sort(([, a], [, b]) => b.seconds - a.seconds || a.label.localeCompare(b.label))
              : [];
            return (
              <Fragment key={key}>
                <tr className="emp-usage-summary">
                  <td>
                    <button
                      type="button"
                      className="emp-link-btn emp-usage-toggle"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedUsageKey(isExpanded ? null : key)}
                    >
                      {isExpanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                      <span>{item.name}</span>
                    </button>
                  </td>
                  <td>{item.type}</td>
                  <td>{formatDurationSeconds(item.seconds, true)}</td>
                </tr>
                {details.map(([detailKey, { label, context, seconds }]) => (
                  <tr key={detailKey} className="emp-usage-detail">
                    <td colSpan={2}>
                      <span>{label}</span>
                      {context && <span className="emp-usage-detail-context">{context}</span>}
                    </td>
                    <td>{formatDurationSeconds(seconds, true)}</td>
                  </tr>
                ))}
              </Fragment>
            );
          })
        )}
      </tbody>
    </table>
  );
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
      <svg width="148" height="148" viewBox="0 0 148 148" className="emp-donut-svg" aria-hidden="true">
        <circle
          cx="74"
          cy="74"
          r={radius}
          fill="none"
          stroke="var(--border)"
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
  timezone = 'Asia/Kolkata',
  onlineWindow = 180_000,
  devices,
  activities,
  teams = [],
  canLiveScreen = true,
  canUnassignTeam = true,
  onAssignTeam,
  loadGallery,
  liveScreenCall,
  onClose,
}: Props) {
  const [updatingTeam, setUpdatingTeam] = useState(false);
  const [gallery, setGallery] = useState<GalleryResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [shotIndex, setShotIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const userId = user.user_id;
  const shots = gallery?.items ?? [];
  const selectedShot = shotIndex === null ? undefined : shots[shotIndex];
  const shotUsage = useMemo(() => {
    if (!selectedShot?.device_id) return [];
    const capturedAt = Date.parse(selectedShot.captured_at);
    return (gallery?.applicationLogs ?? []).filter((log) =>
      log.device_id === selectedShot.device_id &&
      Date.parse(log.window_start) <= capturedAt &&
      capturedAt < Date.parse(log.window_end)
    );
  }, [gallery, selectedShot]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setGallery(null);
    setLoadFailed(false);
    setShotIndex(null);
    loadGallery(userId, date)
      .then((result) => {
        if (!cancelled) setGallery(result);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, [userId, date, loadGallery, retryCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shotIndex !== null && e.key === 'ArrowLeft') {
        setShotIndex((i) => (i !== null && i > 0 ? i - 1 : i));
      } else if (shotIndex !== null && e.key === 'ArrowRight') {
        setShotIndex((i) => (i !== null && i < shots.length - 1 ? i + 1 : i));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shotIndex, shots.length]);

  const userDevices = useMemo(() => devices.filter((device) => device.user_id === userId), [userId, devices]);
  const userActivities = useMemo(
    () => (gallery?.activities ?? activities).filter((activity) =>
      (!activity.user_id || activity.user_id === userId) && (!activity.local_date || activity.local_date === date)
    ),
    [gallery, activities, userId, date]
  );
  const userSegments = useMemo(
    () => [...(gallery?.segments ?? [])].sort((a, b) => Date.parse(b.start_at) - Date.parse(a.start_at)),
    [gallery]
  );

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

  // Build 24 hourly blocks in the organization's configured timezone
  const hourlyBlocks = useMemo(() => {
    const blocks: {
      hour: number;
      level: 'high' | 'mid' | 'low' | 'minimal' | 'break' | 'none';
      shotCount: number;
      firstShotIdx: number;
    }[] = [];
    for (let h = 0; h < 24; h++) {
      const matchingSegs = userSegments.filter((s) => {
        const startHM = getZonedHourAndMinutes(s.start_at, timezone);
        const endHM = s.end_at ? getZonedHourAndMinutes(s.end_at, timezone) : getZonedHourAndMinutes(new Date().toISOString(), timezone);
        if (!startHM || !endHM) return false;
        return startHM.hour <= h && endHM.hour >= h;
      });
      const firstShotIdx = shots.findIndex((s) => getZonedHourAndMinutes(s.captured_at, timezone)?.hour === h);
      const shotCount = shots.filter((s) => getZonedHourAndMinutes(s.captured_at, timezone)?.hour === h).length;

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
        // Compute per-hour active vs idle ratio from segments overlapping hour h
        let activeWeight = 0;
        let idleWeight = 0;
        for (const seg of matchingSegs) {
          const weight = Math.max(60, seg.duration_seconds ?? 60);
          const t = seg.type.toLowerCase();
          if (t === 'monitoring' || t === 'active' || t === 'monitored') activeWeight += weight;
          else if (t === 'idle') idleWeight += weight;
        }
        const hourTotal = activeWeight + idleWeight;
        const pct = hourTotal > 0 ? (activeWeight / hourTotal) * 100 : stats.activityPct;
        const level =
          pct >= 75 ? 'high' : pct >= 50 ? 'mid' : pct >= 25 ? 'low' : 'minimal';
        blocks.push({ hour: h, level, shotCount, firstShotIdx });
      }
    }
    return blocks;
  }, [timezone, userSegments, shots, stats.activityPct]);

  const screenshotUsage = useMemo(() => summarizeUsage(shotUsage, true), [shotUsage]);
  const topUsage = useMemo(() => summarizeUsage(gallery?.applicationLogs ?? []), [gallery]);

  const deviceNameById = new Map(userDevices.map((d) => [d.device_id, d.device_name]));
  const onlineCount = userDevices.filter((d) => {
    const seenMs = Date.parse(d.last_seen);
    return Number.isFinite(seenMs) && Date.now() - seenMs < onlineWindow;
  }).length;

  return (
    <dialog
      ref={dialogRef}
      className="emp-drawer-backdrop"
      aria-label={`Employee details for ${user.name}`}
      // The screenshot viewer is a dialog inside this one, and its events bubble up here.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="emp-drawer">
        {/* Top bar */}
        <div className="emp-drawer-topbar">
          <div className="emp-drawer-time">
            <span className="emp-drawer-time-icon">
              <Clock size={14} aria-hidden="true" />
            </span>
            <span>{date} · Daily Activity</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close employee panel"
          >
            <X size={18} />
          </button>
        </div>

        {/* Employee header */}
        <div className="emp-drawer-header">
          <div className="emp-drawer-profile">
            <div className="emp-drawer-avatar" aria-hidden="true">{getInitials(user.name)}</div>
            <div className="min-w-0">
              <div className="emp-drawer-name-row">
                <h3 className="wrap-anywhere">{user.name}</h3>
                <Badge tone={user.role === 'admin' ? 'accent' : user.role === 'manager' ? 'warning' : 'neutral'}>
                  {user.role === 'admin' ? 'Admin' : user.role === 'manager' ? 'Team Manager' : 'Employee'}
                </Badge>
                <Badge tone={user.status === 'active' ? 'positive' : 'danger'} dot>
                  {user.status === 'active' ? 'Active' : 'Suspended'}
                </Badge>
                <Badge tone={user.team_name ? 'accent' : 'warning'}>
                  {user.team_name || 'Unassigned'}
                </Badge>
              </div>
              <p className="emp-drawer-email wrap-anywhere">
                {user.email}
                {user.employee_code ? ` · ID: ${user.employee_code}` : ''}
                {user.shift_name ? ` · Shift: ${user.shift_name}` : ''}
              </p>
              {onAssignTeam && teams.length > 0 && (
                <div className="mt-[6px] flex items-center gap-[8px]">
                  <span className="muted text-[12px]">Team:</span>
                  <select
                    className="select toolbar-select"
                    style={{ height: 28, fontSize: 12, minWidth: 160 }}
                    aria-label="Employee team assignment"
                    disabled={updatingTeam}
                    value={user.team_id || 'unassigned'}
                    onChange={(e) => {
                      setUpdatingTeam(true);
                      void onAssignTeam(user.user_id, e.target.value).finally(() => setUpdatingTeam(false));
                    }}
                  >
                    {(canUnassignTeam || !user.team_id) && <option value="unassigned">Unassigned</option>}
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          <div className="emp-drawer-kpis">
            <div className="emp-drawer-kpi">
              <ActivityIcon size={16} className="emp-kpi-icon-green" aria-hidden="true" />
              <span>Input</span>
              <strong className="tabular">{stats.inputPct.toFixed(1)}%</strong>
            </div>
            <div className="emp-drawer-kpi">
              <Monitor size={16} className="emp-kpi-icon-blue" aria-hidden="true" />
              <span>Activity</span>
              <strong className="tabular">{stats.activityPct.toFixed(2)}%</strong>
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="emp-drawer-body">
          {canLiveScreen && user.role === 'employee' && user.status === 'active' && (
            <AdminLiveScreen employeeId={userId} devices={userDevices} call={liveScreenCall} />
          )}
          {/* Hourly Break Down */}
          <section className="emp-card">
            <div className="emp-card-head">
              <h4>Hourly Break Down</h4>
              <span className="emp-info-icon" title={`24-hour activity breakdown for ${date} (${timezone})`}>
                <Info size={15} aria-hidden="true" />
              </span>
            </div>

            <div className="emp-breakdown-bar" role="group" aria-label="24-hour activity bar">
              {hourlyBlocks.map((b) => (
                <button
                  key={b.hour}
                  type="button"
                  className={`emp-bar-block emp-bar-${b.level}`}
                  title={`${String(b.hour).padStart(2, '0')}:00 (${b.shotCount} screenshots)`}
                  disabled={b.firstShotIdx < 0}
                  aria-label={`${String(b.hour).padStart(2, '0')}:00, ${b.shotCount} screenshots`}
                  onClick={() => setShotIndex(b.firstShotIdx)}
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
                  <Info size={15} aria-hidden="true" />
                </span>
              </div>
              <div className="emp-donut-row">
                <DonutChart
                  totalLabel={formatDurationSeconds(stats.totalTracked)}
                  segments={[
                    { value: stats.active, color: 'var(--chart-active)' },
                    { value: stats.idle, color: 'var(--chart-idle)' },
                    { value: stats.breakSec, color: 'var(--chart-warning)' },
                  ]}
                />
                <div className="emp-donut-legend">
                  <div>
                    <i style={{ background: 'var(--chart-active)' }} />
                    <div>
                      <strong className="tabular">{formatDurationSeconds(stats.active)}</strong>
                      <span>Active time</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: 'var(--chart-idle)' }} />
                    <div>
                      <strong className="tabular">{formatDurationSeconds(stats.idle)}</strong>
                      <span>Idle time</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: 'var(--chart-warning)' }} />
                    <div>
                      <strong className="tabular">{formatDurationSeconds(stats.breakSec)}</strong>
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
                  <Info size={15} aria-hidden="true" />
                </span>
              </div>
              <div className="emp-donut-row">
                <DonutChart
                  totalLabel={formatDurationSeconds(stats.monitored)}
                  segments={[
                    { value: stats.activeInput, color: 'var(--chart-productive)' },
                    { value: Math.max(0, stats.monitored - stats.activeInput), color: 'var(--chart-idle)' },
                  ]}
                />
                <div className="emp-donut-legend">
                  <div>
                    <i style={{ background: 'var(--chart-productive)' }} />
                    <div>
                      <strong className="tabular">{formatDurationSeconds(stats.activeInput)}</strong>
                      <span>Active input</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: 'var(--chart-idle)' }} />
                    <div>
                      <strong className="tabular">{stats.screenshots}</strong>
                      <span>Screenshots</span>
                    </div>
                  </div>
                  <div>
                    <i style={{ background: 'var(--chart-active)' }} />
                    <div>
                      <strong className="tabular">{onlineCount} / {userDevices.length}</strong>
                      <span>Devices online</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Top apps and websites */}
          <section className="emp-card emp-table-card">
            <div className="emp-card-head emp-table-head">
              <h4>Top apps and websites</h4>
              <span className="emp-info-icon" title="Most used applications and websites for selected date">
                <Info size={15} aria-hidden="true" />
              </span>
            </div>
            <UsageTable key={gallery ? 'loaded' : 'pending'} usage={topUsage.slice(0, 15)} emptyState={
              loadFailed ? (
                <EmptyState
                  icon={<Inbox size={22} />}
                  title="Could not load activity for this day"
                  action={
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetryCount((count) => count + 1)}>
                      Retry
                    </button>
                  }
                />
              ) : gallery ? (
                <EmptyState icon={<Inbox size={22} />} title="No app or website usage recorded" />
              ) : (
                <LoadingState message="Loading activity…" />
              )
            } />
          </section>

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
                      {loadFailed ? (
                        <EmptyState icon={<Inbox size={22} />} title="Activity unavailable" />
                      ) : gallery ? (
                        <EmptyState icon={<Inbox size={22} />} title="No activity segments recorded" />
                      ) : (
                        <LoadingState message="Loading activity…" />
                      )}
                    </td>
                  </tr>
                ) : (
                  userSegments.slice(0, 20).map((seg) => (
                    <tr key={seg.id}>
                      <td>{seg.reason || formatSegmentType(seg.type)}</td>
                      <td>{deviceNameById.get(seg.device_id) || seg.device_id}</td>
                      <td className="tabular">
                        {formatTime12h(seg.start_at, timezone)}
                        {seg.duration_seconds != null
                          ? ` (${formatDurationSeconds(seg.duration_seconds)})`
                          : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      </div>

      {/* Screenshot & Activity Detail Modal (uses shared Modal for focus trap & Escape handling) */}
      {shotIndex !== null && selectedShot && (
        <Modal
          open
          size="lg"
          title={user.name}
          subtitle={`${date} ${formatTime12h(selectedShot.captured_at, timezone)} · ${shotIndex + 1} / ${shots.length}`}
          onClose={() => setShotIndex(null)}
          footer={
            selectedShot.url ? (
              <div className="flex items-center justify-end gap-[8px]">
                <a
                  href={selectedShot.url}
                  download
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary btn-sm"
                >
                  <Download size={14} aria-hidden="true" /> Download screenshot
                </a>
              </div>
            ) : undefined
          }
        >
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
                  {selectedShot.url ? (
                    <ZoomableScreenshot
                      src={selectedShot.url}
                      alt={`Screenshot from ${selectedShot.device_name}`}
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
                    <strong>Daily activity</strong>
                    <span>
                      <strong>{stats.activityPct.toFixed(2)}%</strong> active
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
                      <strong>{formatDurationSeconds(stats.monitored)}</strong>
                    </div>
                    <div>
                      <span>Active Input</span>
                      <strong>{formatDurationSeconds(stats.activeInput)}</strong>
                    </div>
                    <div>
                      <span>Device</span>
                      <strong>{selectedShot.device_name}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <section className="emp-shot-log-panel emp-shot-usage-panel" aria-label="Apps and websites">
                <h4 className="emp-shot-log-heading">Apps and websites <span>{screenshotUsage.length}</span></h4>
                <p className="emp-shot-usage-context">Recorded on {selectedShot.device_name} during this screenshot’s time window.</p>
                {screenshotUsage.length > 0 ? (
                  <UsageTable key={selectedShot.id} usage={screenshotUsage} />
                ) : (
                  <p className="emp-shot-usage-empty">No app or website usage recorded for this screenshot.</p>
                )}
              </section>
            </div>
        </Modal>
      )}
    </dialog>
  );
}
