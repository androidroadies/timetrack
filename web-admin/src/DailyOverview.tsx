import { CheckCircle2, Clock, LogOut, Users } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import type { Activity as DailyActivity, DailyUsage, Segment, Settings, UsageEntry, User } from './api';
import { EmptyState, LoadingState, SearchInput } from './components';
import { formatTime12h, getLocalDateString, getZonedHourAndMinutes } from './formatters';
import { employeeDailyActivity } from './reportUtils';
import { lazyWithRetry } from './utils/lazyWithRetry';

const WorkTrends = lazyWithRetry(() => import('./WorkTrends').then(m => ({ default: m.WorkTrends })));

type SortKey = 'name' | 'punch_in' | 'punch_out' | 'working_seconds' | 'online_seconds' | 'monitored_seconds' | 'productive_seconds';

const columns: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'punch_in', label: 'Punch In' },
  { key: 'punch_out', label: 'Punch Out' },
  { key: 'working_seconds', label: 'Working Time' },
  { key: 'online_seconds', label: 'Online Time' },
  { key: 'monitored_seconds', label: 'Active Time' },
  { key: 'productive_seconds', label: 'Productive Time' },
];

type Props = {
  employees: User[];
  activities: DailyActivity[];
  usage?: DailyUsage | null;
  segments?: Segment[];
  settings?: Settings;
  date: string;
  view: 'summary' | 'breakdown' | 'trends';
  duration: (seconds: number) => string;
  initials: (name: string) => string;
  openEmployee: (user: User, date: string) => void;
  onMetricClick?: (metric: 'present' | 'late' | 'early' | 'ontime') => void;
  loadHistory?: (startDate: string, endDate: string) => Promise<DailyActivity[]>;
};

const CATEGORY_COLORS = [
  '#2563eb',
  '#6366f1',
  '#0d9488',
  '#16a34a',
  '#0284c7',
  '#eab308',
  '#ea580c',
  '#ec4899',
];

function categorizeEntry(label: string): string {
  const lower = label.toLowerCase();
  if (/excel|word|docs\.google|sheets|notion|slack|outlook|mail/.test(lower)) return 'Productivity';
  if (/teams|zoom|meet|webex|discord/.test(lower)) return 'Meeting';
  if (/amazon|sellercentral|shopify|flipkart|ebay/.test(lower)) return 'E-commerce';
  if (/chrome|edge|firefox|safari|browser/.test(lower)) return 'Internet';
  if (/code|github|gitlab|terminal|powershell|iterm/.test(lower)) return 'In House Tools';
  if (/chatgpt|claude|gemini|stackoverflow|wikipedia/.test(lower)) return 'Research & Reference';
  return 'Other';
}

function parseTimeMinutes(hhmm?: string): number | null {
  if (!hhmm) return null;
  const parts = hhmm.split(':').map(Number);
  const h = parts[0];
  const m = parts[1];
  if (h == null || m == null || Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function UsageBars({ title, rows, duration, empty }: {
  title: string;
  rows: UsageEntry[];
  duration: Props['duration'];
  empty: string;
}) {
  const max = Math.max(1, ...rows.map(row => row.seconds));
  return (
    <section className="panel overview-chart">
      <div className="panel-title"><h2>{title}</h2></div>
      {rows.length ? (
        <ul className="overview-bars">
          {rows.map(row => (
            <li key={row.label}>
              <div>
                <span className="truncate" title={row.label}>{row.label}</span>
                <strong className="shrink-0 tabular">{duration(row.seconds)}</strong>
              </div>
              <span className="overview-track" aria-hidden="true">
                <span style={{ width: `${Math.max(2, (row.seconds / max) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="overview-chart-empty">{empty}</p>}
    </section>
  );
}

export function DailyOverview({
  employees,
  activities,
  usage,
  segments = [],
  settings,
  date,
  view,
  duration,
  initials,
  openEmployee,
  onMetricClick,
  loadHistory,
}: Props) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: 'name', ascending: true });
  const timeZone = settings?.timezone || 'Asia/Kolkata';

  const totalsByEmployee = useMemo(
    () => new Map(employeeDailyActivity(activities).map(row => [row.user_id, row])),
    [activities],
  );

  const punchByEmployee = useMemo(() => {
    const map = new Map<string, { first: string; last: string; firstMs: number; lastMs: number }>();
    for (const seg of segments) {
      if (!seg.start_at || !seg.end_at || !seg.user_id) continue;
      const startMs = new Date(seg.start_at).getTime();
      const endMs = new Date(seg.end_at).getTime();
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
      const cur = map.get(seg.user_id);
      if (!cur) {
        map.set(seg.user_id, { first: seg.start_at, last: seg.end_at, firstMs: startMs, lastMs: endMs });
      } else {
        if (startMs < cur.firstMs) {
          cur.first = seg.start_at;
          cur.firstMs = startMs;
        }
        if (endMs > cur.lastMs) {
          cur.last = seg.end_at;
          cur.lastMs = endMs;
        }
      }
    }
    return map;
  }, [segments]);

  const rows = useMemo(() => employees.map(user => {
    const total = totalsByEmployee.get(user.user_id);
    const punch = punchByEmployee.get(user.user_id);
    const online_seconds = total ? total.monitored_seconds + total.manual_pause_seconds + (total.system_pause_seconds ?? 0) : null;
    const productive_seconds = total ? (total.active_input_seconds ?? Math.max(0, total.monitored_seconds - (total.idle_seconds ?? 0))) : null;
    const working_seconds = total ? Math.max(0, total.monitored_seconds - (total.idle_seconds ?? 0)) : null;
    return {
      user,
      total,
      punch_in: punch?.firstMs ?? null,
      punch_out: punch?.lastMs ?? null,
      punch_in_iso: punch?.first ?? null,
      punch_out_iso: punch?.last ?? null,
      punch_in_str: punch?.first ? formatTime12h(punch.first, timeZone) : '—',
      punch_out_str: punch?.last ? formatTime12h(punch.last, timeZone) : '—',
      working_seconds,
      online_seconds,
      monitored_seconds: total?.monitored_seconds ?? null,
      productive_seconds,
    };
  }), [employees, punchByEmployee, totalsByEmployee, timeZone]);

  const attendance = useMemo(() => {
    const startMins = parseTimeMinutes(settings?.working_hours_start) ?? 10 * 60 + 30;
    const endMins = parseTimeMinutes(settings?.working_hours_end) ?? 19 * 60 + 30;
    let present = 0;
    let late = 0;
    let earlyOut = 0;
    const todayStr = getLocalDateString(new Date(), timeZone);
    const isPastDate = date < todayStr;

    for (const row of rows) {
      if (!row.total && row.punch_in == null) continue;
      present++;
      if (row.punch_in_iso) {
        const hm = getZonedHourAndMinutes(row.punch_in_iso, timeZone);
        if (hm && hm.hour * 60 + hm.minute > startMins + 15) late++;
      }
      if (isPastDate && row.punch_out_iso) {
        const hm = getZonedHourAndMinutes(row.punch_out_iso, timeZone);
        if (hm && hm.hour * 60 + hm.minute < endMins - 15) earlyOut++;
      }
    }
    const onTime = Math.max(0, present - late);
    return { present, late, earlyOut, onTime };
  }, [date, rows, settings, timeZone]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ user }) => user.name.toLowerCase().includes(q) || user.email.toLowerCase().includes(q))
      .sort((a, b) => {
        const byName = a.user.name.localeCompare(b.user.name);
        if (sort.key === 'name') return sort.ascending ? byName : -byName;
        const left = a[sort.key];
        const right = b[sort.key];
        if (left == null || right == null) return Number(left == null) - Number(right == null) || byName;
        return (sort.ascending ? left - right : right - left) || byName;
      });
  }, [query, rows, sort]);

  const page = useTablePage(filtered, date, query, sort.key, String(sort.ascending));

  const categorySlices = useMemo(() => {
    if (!usage || usage.totalSeconds <= 0) return [];
    const map = new Map<string, number>();
    for (const entry of [...usage.apps, ...usage.sites]) {
      const cat = categorizeEntry(entry.label);
      map.set(cat, (map.get(cat) ?? 0) + entry.seconds);
    }
    const entries = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
    const total = Math.max(1, entries.reduce((s, [, sec]) => s + sec, 0));

    // Largest-remainder rounding so displayed percentages sum cleanly to 100%
    const rawPcts = entries.map(([, sec]) => (sec / total) * 100);
    const floors = rawPcts.map((p) => Math.floor(p));
    let remainder = 100 - floors.reduce((s, v) => s + v, 0);
    const order = rawPcts
      .map((p, i) => ({ i, frac: p - Math.floor(p) }))
      .sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < remainder && k < order.length; k++) {
      floors[order[k]!.i] = (floors[order[k]!.i] ?? 0) + 1;
    }

    let acc = 0;
    return entries.map(([label, seconds], idx) => {
      const pct = floors[idx] ?? 0;
      const start = acc;
      acc += (seconds / total) * 100;
      return {
        label,
        seconds,
        pct,
        color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
        start,
        end: acc,
      };
    });
  }, [usage]);

  if (view === 'trends') {
    return (
      <Suspense fallback={<section className="panel"><LoadingState message="Loading work trends…" /></section>}>
        <WorkTrends
          employees={employees}
          activities={activities}
          segments={segments}
          settings={settings}
          date={date}
          duration={duration}
          presentCount={attendance.present}
          lateCount={attendance.late}
          earlyOutCount={attendance.earlyOut}
          onTimeCount={attendance.onTime}
          loadHistory={loadHistory}
        />
      </Suspense>
    );
  }

  if (view === 'breakdown') {
    return (
      <section className="panel overview-breakdown">
        <div className="overview-breakdown-head">
          <div className="panel-title"><h2>Daily Breakdown</h2><p>{filtered.length} of {employees.length} employees</p></div>
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search by name or email"
            ariaLabel="Search employees"
            className="toolbar-grow"
          />
        </div>
        {filtered.length ? (
          <TableFrame label="Daily Breakdown" pagination={page}>
            <table>
              <thead><tr>
                {columns.map(({ key, label }) => (
                  <th key={key} className={key === 'name' ? undefined : 'num'}
                    aria-sort={sort.key === key ? (sort.ascending ? 'ascending' : 'descending') : undefined}>
                    <button type="button" className="table-sort" onClick={() => setSort(previous => ({
                      key, ascending: previous.key === key ? !previous.ascending : key === 'name',
                    }))}>
                      {label}<span aria-hidden="true">{sort.key === key ? (sort.ascending ? '↑' : '↓') : '↕'}</span>
                    </button>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {page.items.map(row => (
                  <tr key={row.user.user_id}>
                    <td><div className="user-cell">
                      <span className="avatar" aria-hidden="true">{initials(row.user.name)}</span>
                      <div className="user-cell-text">
                        <button type="button" className="emp-link-btn user-cell-name" onClick={() => openEmployee(row.user, date)}>{row.user.name}</button>
                        <span className="user-cell-sub">{row.user.email}</span>
                      </div>
                    </div></td>
                    <td className="num">{row.punch_in_str}</td>
                    <td className="num">{row.punch_out_str}</td>
                    <td className="num">{row.working_seconds != null ? duration(row.working_seconds) : '—'}</td>
                    <td className="num">{row.online_seconds != null ? duration(row.online_seconds) : '—'}</td>
                    <td className="num">{row.monitored_seconds != null ? duration(row.monitored_seconds) : '—'}</td>
                    <td className="num">{row.productive_seconds != null ? duration(row.productive_seconds) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        ) : <EmptyState title={employees.length ? 'No matching employees' : 'No employees yet'} />}
      </section>
    );
  }

  const totals = rows.reduce((sum, row) => {
    if (!row.total) return sum;
    sum.synced++;
    sum.online += row.online_seconds ?? 0;
    sum.active += row.monitored_seconds ?? 0;
    sum.productive += row.productive_seconds ?? 0;
    sum.idle += row.total.idle_seconds ?? 0;
    return sum;
  }, { synced: 0, online: 0, active: 0, productive: 0, idle: 0 });

  const avgDivisor = Math.max(1, totals.synced);
  const timeRows = [
    { label: 'Avg Online time', seconds: Math.round(totals.online / avgDivisor), color: 'var(--chart-online)' },
    { label: 'Avg Active time', seconds: Math.round(totals.active / avgDivisor), color: 'var(--chart-active)' },
    { label: 'Avg Productive time', seconds: Math.round(totals.productive / avgDivisor), color: 'var(--chart-productive)' },
    { label: 'Avg Idle time', seconds: Math.round(totals.idle / avgDivisor), color: 'var(--chart-idle)' },
  ];
  const maxTime = Math.max(1, ...timeRows.map(row => row.seconds));

  const donutGradient = categorySlices.length
    ? `conic-gradient(${categorySlices.map(s => `${s.color} ${s.start}% ${s.end}%`).join(', ')})`
    : 'conic-gradient(var(--border) 100%, var(--border) 0)';

  const attendancePct = employees.length ? (attendance.present / employees.length) * 100 : 0;
  const latePct = attendance.present ? (attendance.late / attendance.present) * 100 : 0;
  const earlyOutPct = attendance.present ? (attendance.earlyOut / attendance.present) * 100 : 0;
  const onTimePct = attendance.present ? (attendance.onTime / attendance.present) * 100 : 0;
  const usageEmpty = usage ? 'No usage recorded for this date.' : 'Usage data is unavailable.';

  const metrics: Array<{
    key: 'present' | 'late' | 'early' | 'ontime';
    label: string;
    value: string | number;
    detail: string;
    pct: number;
    icon: typeof Users;
    tone: 'green' | 'red' | 'amber' | 'blue';
  }> = [
    { key: 'present', label: 'Present', value: `${attendance.present} / ${employees.length}`, detail: `${attendancePct.toFixed(1)}% attendance`, pct: attendancePct, icon: Users, tone: 'green' },
    { key: 'late', label: 'Late arrivals', value: attendance.late, detail: `${latePct.toFixed(1)}% of present`, pct: latePct, icon: Clock, tone: 'red' },
    { key: 'early', label: 'Early departures', value: attendance.earlyOut, detail: `${earlyOutPct.toFixed(1)}% of present`, pct: earlyOutPct, icon: LogOut, tone: 'amber' },
    { key: 'ontime', label: 'On time', value: attendance.onTime, detail: `${onTimePct.toFixed(1)}% of present`, pct: onTimePct, icon: CheckCircle2, tone: 'blue' },
  ];

  return (
    <>
      <section className="overview-metrics" aria-label="Selected day summary">
        {metrics.map(({ key, label, value, detail, pct, icon: Icon, tone }) => {
          const content = (
            <>
              <div className="stat-top"><span className="stat-label">{label}</span><span className="stat-icon"><Icon size={17} aria-hidden="true" /></span></div>
              <strong className="stat-value">{value}</strong>
              <span className="stat-sub">{detail}</span>
              <span className="overview-track" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
            </>
          );
          return onMetricClick ? (
            <button
              type="button"
              className={`stat-card overview-metric overview-metric-btn overview-${tone}`}
              key={label}
              onClick={() => onMetricClick(key)}
            >
              {content}
            </button>
          ) : (
            <article className={`stat-card overview-metric overview-${tone}`} key={label}>
              {content}
            </article>
          );
        })}
      </section>
      <div className="overview-charts">
        <section className="panel overview-chart">
          <div className="panel-title"><h2>Working Time Breakdown</h2><p>Average time per present employee</p></div>
          {totals.synced ? (
            <ul className="overview-bars">
              {timeRows.map(({ label, seconds, color }) => (
                <li key={label}>
                  <div><span>{label}</span><strong className="tabular">{duration(seconds)}</strong></div>
                  <span className="overview-track" aria-hidden="true"><span style={{ width: `${(seconds / maxTime) * 100}%`, background: color }} /></span>
                </li>
              ))}
            </ul>
          ) : <p className="overview-chart-empty">No activity synced for this date.</p>}
        </section>
        <section className="panel overview-chart">
          <div className="panel-title"><h2>Category Usage Breakdown</h2><p>Recorded foreground usage</p></div>
          {usage && usage.totalSeconds > 0 ? (
            <div className="overview-usage">
              <div className="overview-ring" style={{ backgroundImage: donutGradient }}>
                <div><strong>{duration(usage.totalSeconds)}</strong><span>Total Usage</span></div>
              </div>
              <ul className="overview-legend">
                {categorySlices.map(slice => (
                  <li key={slice.label} title={`${slice.label}: ${duration(slice.seconds)} (${slice.pct}%)`}>
                    <i aria-hidden="true" style={{ background: slice.color }} />
                    <span>{slice.label}</span>
                    <strong className="tabular">{slice.pct}%</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="overview-chart-empty">{usageEmpty}</p>}
        </section>
        <UsageBars title="Apps Usage" rows={usage?.apps ?? []} duration={duration} empty={usageEmpty} />
        <UsageBars title="URLs Usage" rows={usage?.sites ?? []} duration={duration} empty={usage ? 'No websites recorded for this date.' : usageEmpty} />
      </div>
    </>
  );
}
