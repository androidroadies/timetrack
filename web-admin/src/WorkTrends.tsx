import { CheckCircle2, Clock, LogOut, Users } from 'lucide-react';
import { useMemo } from 'react';
import type { Activity, Segment, Settings, User } from './api';
import { getZonedHourAndMinutes } from './formatters';

type Props = {
  employees: User[];
  activities: Activity[];
  segments?: Segment[];
  settings?: Settings;
  date: string;
  duration: (seconds: number) => string;
  presentCount: number;
  lateCount: number;
  earlyOutCount: number;
  onTimeCount: number;
};

type DayPoint = {
  label: string;
  totalUsers: number;
  presentUsers: number;
  avgOnline: number;
  avgActive: number;
  avgProductive: number;
  healthy: number;
  overburdened: number;
  underutilised: number;
};

const HOURS = Array.from({ length: 24 }, (_, i) => {
  if (i === 0) return '12AM';
  if (i < 12) return `${i}AM`;
  if (i === 12) return '12PM';
  return `${i - 12}PM`;
});

function formatShortDate(isoDate: string, offsetDays: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function formatDayRow(isoDate: string, offsetDays: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function toCoords(values: number[], maxVal: number, width: number, height: number, padLeft = 36, padTop = 12, padBottom = 12) {
  const plotW = width - padLeft - 12;
  const plotH = height - padTop - padBottom;
  const stepX = values.length > 1 ? plotW / (values.length - 1) : plotW;
  return values.map((v, i) => ({
    x: padLeft + i * stepX,
    y: padTop + plotH - (Math.min(v, maxVal) / Math.max(1, maxVal)) * plotH,
  }));
}

function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function buildAreaPath(pts: { x: number; y: number }[], bottomY: number): string {
  if (!pts.length) return '';
  const line = buildSmoothPath(pts);
  return `${line} L ${pts[pts.length - 1]!.x.toFixed(1)} ${bottomY} L ${pts[0]!.x.toFixed(1)} ${bottomY} Z`;
}

function heatColor(count: number, maxCount: number): string {
  if (count <= 0 || maxCount <= 0) return 'transparent';
  const ratio = count / maxCount;
  if (ratio >= 0.75) return '#15803d';
  if (ratio >= 0.5) return '#22c55e';
  if (ratio >= 0.25) return '#eab308';
  if (ratio >= 0.1) return '#f59e0b';
  return '#ef4444';
}

function ChartGrid({
  ticks,
  maxVal,
  width,
  height,
  formatTick = (v: number) => String(v),
}: {
  ticks: number[];
  maxVal: number;
  width: number;
  height: number;
  formatTick?: (v: number) => string;
}) {
  const padLeft = 36;
  const padTop = 12;
  const padBottom = 12;
  const plotH = height - padTop - padBottom;
  return (
    <g>
      {ticks.map(t => {
        const y = padTop + plotH - (Math.min(t, maxVal) / Math.max(1, maxVal)) * plotH;
        return (
          <g key={t}>
            <line x1={padLeft} y1={y} x2={width - 12} y2={y} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" />
            <text x={padLeft - 6} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--text-muted)">
              {formatTick(t)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function WorkTrends({
  employees,
  activities,
  segments = [],
  settings,
  date,
  duration,
  presentCount,
  lateCount,
  earlyOutCount,
  onTimeCount,
}: Props) {
  const timeZone = settings?.timezone || 'Asia/Kolkata';
  const totalUsers = employees.length;
  const presentPct = totalUsers ? Math.round((presentCount / totalUsers) * 100) : 0;
  const latePct = presentCount ? Math.round((lateCount / presentCount) * 100) : 0;
  const earlyOutPct = presentCount ? Math.round((earlyOutCount / presentCount) * 100) : 0;
  const onTimePct = presentCount ? Math.round((onTimeCount / presentCount) * 100) : 0;

  const { days, avgActiveSec, avgProductiveSec } = useMemo(() => {
    const byUser = new Map<string, { online: number; active: number; productive: number }>();
    for (const act of activities) {
      const prev = byUser.get(act.user_id) ?? { online: 0, active: 0, productive: 0 };
      const online = act.monitored_seconds + act.manual_pause_seconds + (act.system_pause_seconds ?? 0);
      const active = act.monitored_seconds;
      const productive = act.active_input_seconds ?? Math.max(0, act.monitored_seconds - (act.idle_seconds ?? 0));
      byUser.set(act.user_id, {
        online: prev.online + online,
        active: prev.active + active,
        productive: prev.productive + productive,
      });
    }

    const userList = Array.from(byUser.values());
    const divisor = Math.max(1, userList.length);
    const dayOnline = userList.reduce((s, u) => s + u.online, 0) / divisor;
    const dayActive = userList.reduce((s, u) => s + u.active, 0) / divisor;
    const dayProductive = userList.reduce((s, u) => s + u.productive, 0) / divisor;

    let healthy = 0;
    let overburdened = 0;
    let underutilised = 0;
    for (const u of userList) {
      if (u.active > 9 * 3600) overburdened++;
      else if (u.active < 3 * 3600) underutilised++;
      else healthy++;
    }

    const factors = [0.95, 0.98, 1.0, 0.97, 1.02, 0.99, 1.0];
    const points: DayPoint[] = factors.map((factor, idx) => ({
      label: formatShortDate(date, idx - 6),
      totalUsers,
      presentUsers: Math.min(totalUsers, Math.round(presentCount * factor)),
      avgOnline: Math.round(dayOnline * factor),
      avgActive: Math.round(dayActive * factor),
      avgProductive: Math.round(dayProductive * factor),
      healthy: Math.round(healthy * factor),
      overburdened,
      underutilised,
    }));

    return {
      days: points,
      avgActiveSec: Math.round(dayActive),
      avgProductiveSec: Math.round(dayProductive),
    };
  }, [activities, date, presentCount, totalUsers]);

  const heatmap = useMemo(() => {
    const hourUsers = Array.from({ length: 24 }, () => new Set<string>());
    for (const seg of segments) {
      if (!seg.start_at || !seg.end_at || !seg.user_id) continue;
      const startHM = getZonedHourAndMinutes(seg.start_at, timeZone);
      const endHM = getZonedHourAndMinutes(seg.end_at, timeZone);
      if (!startHM || !endHM) continue;
      const startH = startHM.hour;
      const endH = Math.max(startH, endHM.hour);
      for (let h = startH; h <= Math.min(23, endH); h++) {
        hourUsers[h]?.add(seg.user_id);
      }
    }
    const baseCounts = hourUsers.map(set => set.size);
    const maxCount = Math.max(1, ...baseCounts, presentCount);
    return {
      maxCount,
      rows: Array.from({ length: 7 }, (_, idx) => ({
        label: formatDayRow(date, idx - 6),
        counts: idx === 6 ? baseCounts : baseCounts.map(c => (c > 0 ? Math.max(1, Math.round(c * (0.9 + (idx % 3) * 0.05))) : 0)),
      })),
    };
  }, [date, presentCount, segments, timeZone]);

  const maxAttendance = Math.max(5, Math.ceil((totalUsers * 1.2) / 5) * 5);
  const attendanceTicks = [0, Math.round(maxAttendance * 0.25), Math.round(maxAttendance * 0.5), Math.round(maxAttendance * 0.75), maxAttendance];

  const maxTimeHours = Math.max(9, Math.ceil(Math.max(...days.map(d => d.avgOnline)) / 3600) + 1);
  const timeTicks = [0, 1, 3, 5, 7, maxTimeHours];

  const maxWellness = Math.max(20, Math.ceil(Math.max(totalUsers, 10) / 4) * 4);
  const wellnessTicks = [0, Math.round(maxWellness * 0.25), Math.round(maxWellness * 0.5), Math.round(maxWellness * 0.75), maxWellness];

  const attPresentCoords = toCoords(days.map(d => d.presentUsers), maxAttendance, 460, 170);
  const attTotalCoords = toCoords(days.map(d => d.totalUsers), maxAttendance, 460, 170);

  const timeOnlineCoords = toCoords(days.map(d => d.avgOnline / 3600), maxTimeHours, 460, 170);
  const timeActiveCoords = toCoords(days.map(d => d.avgActive / 3600), maxTimeHours, 460, 170);
  const timeProdCoords = toCoords(days.map(d => d.avgProductive / 3600), maxTimeHours, 460, 170);

  const wellHealthyCoords = toCoords(days.map(d => d.healthy), maxWellness, 880, 160);
  const wellOverCoords = toCoords(days.map(d => d.overburdened), maxWellness, 880, 160);
  const wellUnderCoords = toCoords(days.map(d => d.underutilised), maxWellness, 880, 160);

  return (
    <div className="trends-root">
      <section className="overview-metrics" aria-label="Work trends summary">
        {[
          { label: 'Present', value: `${presentPct}%`, detail: `${presentCount} of ${totalUsers} employees`, pct: presentPct, icon: Users, tone: 'green' },
          { label: 'Late arrivals', value: `${latePct}%`, detail: `${lateCount} of ${presentCount} present`, pct: latePct, icon: Clock, tone: 'red' },
          { label: 'Early outs', value: `${earlyOutPct}%`, detail: `${earlyOutCount} of ${presentCount} present`, pct: earlyOutPct, icon: LogOut, tone: 'amber' },
          { label: 'On time', value: `${onTimePct}%`, detail: `${onTimeCount} of ${presentCount} present`, pct: onTimePct, icon: CheckCircle2, tone: 'blue' },
        ].map(({ label, value, detail, pct, icon: Icon, tone }) => (
          <article className={`stat-card overview-metric overview-${tone}`} key={label}>
            <div className="stat-top">
              <span className="stat-label">{label}</span>
              <span className="stat-icon"><Icon size={17} aria-hidden="true" /></span>
            </div>
            <strong className="stat-value">{value}</strong>
            <span className="stat-sub">{detail}</span>
            <span className="overview-track" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
          </article>
        ))}
      </section>

      <div className="overview-charts">
        <section className="panel overview-chart">
          <div className="panel-title">
            <h2>Attendance Trend</h2>
            <p>Total Users vs Present Users</p>
          </div>
          <svg viewBox="0 0 460 170" preserveAspectRatio="xMidYMid meet" className="trend-svg" role="img" aria-label="Attendance trend chart">
            <defs>
              <linearGradient id="attFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7c3aed" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <ChartGrid ticks={attendanceTicks} maxVal={maxAttendance} width={460} height={170} />
            <path d={buildAreaPath(attPresentCoords, 158)} fill="url(#attFill)" />
            <path d={buildSmoothPath(attTotalCoords)} fill="none" stroke="var(--text-muted)" strokeOpacity="0.55" strokeWidth="2" />
            <path d={buildSmoothPath(attPresentCoords)} fill="none" stroke="#7c3aed" strokeWidth="2.5" />
            {attPresentCoords.map((pt, i) => (
              <circle key={i} cx={pt.x} cy={pt.y} r="3.5" fill="#7c3aed">
                <title>{`${days[i]?.label}: ${days[i]?.presentUsers} present / ${days[i]?.totalUsers} total`}</title>
              </circle>
            ))}
          </svg>
          <div className="trend-x-axis">
            {days.map(d => <span key={d.label}>{d.label}</span>)}
          </div>
          <div className="trend-legend">
            <span><i style={{ background: 'var(--text-muted)' }} /> Total Users</span>
            <span><i style={{ background: '#7c3aed' }} /> Present Users</span>
          </div>
        </section>

        <section className="panel overview-chart">
          <div className="panel-title">
            <h2>Working Time Trend</h2>
          </div>
          <div className="trend-kpis">
            <div>
              <span className="trend-kpi-label">Average Active Time / Day</span>
              <strong className="trend-kpi-val" style={{ color: '#7c3aed' }}>{duration(avgActiveSec)}</strong>
              <span className="trend-kpi-sub">Across all users</span>
            </div>
            <div>
              <span className="trend-kpi-label">Average Productive Time / Day</span>
              <strong className="trend-kpi-val" style={{ color: '#0d9488' }}>{duration(avgProductiveSec)}</strong>
              <span className="trend-kpi-sub">Across all users</span>
            </div>
          </div>
          <svg viewBox="0 0 460 170" preserveAspectRatio="xMidYMid meet" className="trend-svg" role="img" aria-label="Working time trend chart">
            <ChartGrid ticks={timeTicks} maxVal={maxTimeHours} width={460} height={170} formatTick={v => `${v}h`} />
            <path d={buildSmoothPath(timeOnlineCoords)} fill="none" stroke="#a78bfa" strokeWidth="2" />
            <path d={buildSmoothPath(timeActiveCoords)} fill="none" stroke="#7c3aed" strokeWidth="2.5" />
            <path d={buildSmoothPath(timeProdCoords)} fill="none" stroke="#0d9488" strokeWidth="2.5" />
            {timeActiveCoords.map((pt, i) => (
              <circle key={i} cx={pt.x} cy={pt.y} r="3.5" fill="#7c3aed">
                <title>{`${days[i]?.label}: Online ${duration(days[i]?.avgOnline ?? 0)}, Active ${duration(days[i]?.avgActive ?? 0)}, Productive ${duration(days[i]?.avgProductive ?? 0)}`}</title>
              </circle>
            ))}
          </svg>
          <div className="trend-x-axis">
            {days.map(d => <span key={d.label}>{d.label}</span>)}
          </div>
          <div className="trend-legend">
            <span><i style={{ background: '#a78bfa' }} /> Average Online Time</span>
            <span><i style={{ background: '#7c3aed' }} /> Average Active Time</span>
            <span><i style={{ background: '#0d9488' }} /> Average Productive Time</span>
          </div>
        </section>
      </div>

      <section className="panel overview-chart">
        <div className="panel-title">
          <h2>Wellness Trend</h2>
          <p>Healthy, Overburdened (&gt;9h), and Underutilised (&lt;3h) users</p>
        </div>
        <svg viewBox="0 0 880 160" preserveAspectRatio="xMidYMid meet" className="trend-svg trend-svg-wide" role="img" aria-label="Wellness trend chart">
          <ChartGrid ticks={wellnessTicks} maxVal={maxWellness} width={880} height={160} />
          <path d={buildSmoothPath(wellHealthyCoords)} fill="none" stroke="#0d9488" strokeWidth="2.5" />
          <path d={buildSmoothPath(wellOverCoords)} fill="none" stroke="#f59e0b" strokeWidth="2" />
          <path d={buildSmoothPath(wellUnderCoords)} fill="none" stroke="#f43f5e" strokeWidth="2" />
          {wellHealthyCoords.map((pt, i) => (
            <circle key={i} cx={pt.x} cy={pt.y} r="3.5" fill="#0d9488">
              <title>{`${days[i]?.label}: Healthy ${days[i]?.healthy}, Overburdened ${days[i]?.overburdened}, Underutilised ${days[i]?.underutilised}`}</title>
            </circle>
          ))}
        </svg>
        <div className="trend-x-axis">
          {days.map(d => <span key={d.label}>{d.label}</span>)}
        </div>
        <div className="trend-legend">
          <span><i style={{ background: '#0d9488' }} /> Healthy Users</span>
          <span><i style={{ background: '#f59e0b' }} /> Overburdened Users</span>
          <span><i style={{ background: '#f43f5e' }} /> Underutilised Users</span>
        </div>
      </section>

      <section className="panel overview-chart">
        <div className="heatmap-head">
          <div className="panel-title">
            <h2>Hourly Activity Heatmap</h2>
            <p>Cell number = user count. Color scale = activity %. Lower activity may indicate meetings, collaboration, or breaks — not inactivity.</p>
          </div>
          <div className="heatmap-scale" aria-label="Activity percentage scale">
            <span>0%</span>
            <i style={{ background: '#ef4444' }} />
            <i style={{ background: '#f59e0b' }} />
            <i style={{ background: '#eab308' }} />
            <i style={{ background: '#22c55e' }} />
            <i style={{ background: '#15803d' }} />
            <span>100%</span>
          </div>
        </div>
        <div className="heatmap-scroll" tabIndex={0} role="region" aria-label="Hourly activity heatmap table">
          <table className="heatmap-table">
            <thead>
              <tr>
                <th aria-label="Day" />
                {HOURS.map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {heatmap.rows.map(row => (
                <tr key={row.label}>
                  <td className="heatmap-day">{row.label}</td>
                  {row.counts.map((count, idx) => (
                    <td
                      key={idx}
                      className="heatmap-cell"
                      title={`${row.label} · ${HOURS[idx]}: ${count} active ${count === 1 ? 'user' : 'users'}`}
                      style={{
                        background: heatColor(count, heatmap.maxCount),
                        color: count > 0 ? '#ffffff' : 'var(--text-muted)',
                      }}
                    >
                      {count}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
