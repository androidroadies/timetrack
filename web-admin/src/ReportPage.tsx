import { useState, type FormEvent } from 'react';
import { CalendarDays, Download, FileText } from 'lucide-react';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import type { Activity, User } from './api';
import { employeeDailyActivity, reportCsv, validReportRange } from './reportUtils';

export function ReportPage({ today, users, load, onSelectEmployee }: {
  today: string; users: User[];
  load: (start: string, end: string, userId?: string) => Promise<Activity[]>;
  onSelectEmployee?: (user: User, date: string) => void;
}) {
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [userId, setUserId] = useState('');
  const [byDevice, setByDevice] = useState(false);
  const [result, setResult] = useState<{ start: string; end: string; rows: Activity[] } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const rows = result ? (byDevice ? result.rows : employeeDailyActivity(result.rows)) : [];
  const page = useTablePage(rows, result?.start ?? '', result?.end ?? '', userId, String(byDevice));
  const names = new Map(users.map(user => [user.user_id, user]));
  const totals = rows.reduce((sum, row) => ({
    active: sum.active + row.monitored_seconds, idle: sum.idle + (row.idle_seconds ?? 0),
    shots: sum.shots + row.screenshots_count,
  }), { active: 0, idle: 0, shots: 0 });
  const hours = (seconds: number) => {
    const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = Math.floor(seconds % 60);
    return `${h}h ${String(m).padStart(2, '0')}m${s ? ` ${String(s).padStart(2, '0')}s` : ''}`;
  };

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!validReportRange(start, end)) {
      setError('Choose valid dates in order, up to 90 days apart inclusive.');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try { setResult({ start, end, rows: await load(start, end, userId || undefined) }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not generate report.'); }
    finally { setLoading(false); }
  }

  function exportCsv() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob(['\uFEFF', reportCsv(rows, users, byDevice)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `sky-track-report-${result.start}-${result.end}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function selectRange(days: number) {
    const first = new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
    setStart(first);
    setEnd(today);
    setResult(null);
    setError('');
  }

  return <section className="panel report-panel">
    <div className="flex flex-wrap items-center justify-between gap-[12px]"><div className="panel-title">
      <h2>Employee activity report</h2><p>View daily active and idle time for the selected date range.</p>
    </div></div>
    <form className="report-filters" onSubmit={generate}>
      <label className="field"><span className="field-label">Employee</span>
        <select className="select" value={userId} disabled={loading} onChange={e => { setUserId(e.target.value); setResult(null); setError(''); }}>
          <option value="">All employees</option>
          {users.map(user => <option key={user.user_id} value={user.user_id}>{user.name} ({user.email})</option>)}
        </select></label>
      <label className="field"><span className="field-label">Group by</span>
        <select className="select" value={byDevice ? 'device' : 'employee'} onChange={e => setByDevice(e.target.value === 'device')}>
          <option value="employee">Employee</option>
          <option value="device">Employee and device</option>
        </select></label>
      <label className="field"><span className="field-label">Start date</span>
        <input className="input" type="date" required value={start} max={end || today} disabled={loading} onChange={e => { setStart(e.target.value); setResult(null); }} /></label>
      <label className="field"><span className="field-label">End date</span>
        <input className="input" type="date" required value={end} min={start} max={today} disabled={loading} onChange={e => { setEnd(e.target.value); setResult(null); }} /></label>
      <button className="btn btn-primary" disabled={loading}><CalendarDays size={15} /> {loading ? 'Generating…' : 'Generate report'}</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(1)}>Today</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(7)}>Last 7 days</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(30)}>Last 30 days</button>
    </form>
    {error && <p className="banner banner-error" role="alert">{error}</p>}
    {result && <>
      <div className="report-summary">
        <div><span>Active time</span><strong>{hours(totals.active)}</strong></div>
        <div><span>Idle time</span><strong>{hours(totals.idle)}</strong></div>
        <div><span>Screenshots</span><strong>{totals.shots}</strong></div>
      </div>
      <div className="report-result-head"><p>{result.start} to {result.end} · {rows.length} {byDevice ? 'device' : 'employee'}-day records</p>
        <button className="btn btn-secondary" disabled={!rows.length} onClick={exportCsv}><Download size={15} /> Export CSV</button></div>
      {rows.length ? <TableFrame label="Activity report" pagination={page}><table>
        <thead><tr><th>Date</th><th>Employee</th>{byDevice && <th>Device</th>}<th>Active time</th><th>Idle time</th><th>Paused</th><th>Captures</th></tr></thead>
        <tbody>{page.items.map((row, i) => <tr key={`${row.local_date}-${row.user_id}-${row.device_id}-${i}`}>
          <td>{row.local_date}</td><td>{names.get(row.user_id) && onSelectEmployee ? (
            <button type="button" className="emp-link-btn" onClick={() => onSelectEmployee(names.get(row.user_id)!, row.local_date)}>
              {row.employee_name ?? names.get(row.user_id)?.name ?? row.user_id}
            </button>
          ) : (row.employee_name ?? names.get(row.user_id)?.name ?? row.user_id)}</td>{byDevice && <td>{row.device_name ?? row.device_id ?? '—'}</td>}
          <td>{hours(row.monitored_seconds)}</td><td>{hours(row.idle_seconds ?? 0)}</td>
          <td>{hours(row.manual_pause_seconds + (row.system_pause_seconds ?? 0))}</td><td>{row.screenshots_count}</td>
        </tr>)}</tbody>
      </table></TableFrame> : <div className="empty-state"><FileText size={20} /><strong>No activity in this range</strong></div>}
    </>}
    {!result && !loading && !error && <div className="empty-state"><FileText size={20} /><strong>Select dates to generate a report</strong></div>}
  </section>;
}
