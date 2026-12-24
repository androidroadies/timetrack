import { useMemo, useState, type FormEvent } from 'react';
import { CalendarDays, Download, FileText, Printer } from 'lucide-react';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { AlertBanner, EmptyState, LoadingState, PanelHeader, StatCard } from './components';
import type { Activity, User } from './api';
import { exportToExcel, printReport } from './attendance/exportUtils';
import { formatDurationSeconds } from './formatters';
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
  const rows = useMemo(
    () => (result ? (byDevice ? result.rows : employeeDailyActivity(result.rows)) : []),
    [result, byDevice],
  );
  const page = useTablePage(rows, result?.start ?? '', result?.end ?? '', userId, String(byDevice));
  const names = useMemo(() => new Map(users.map(user => [user.user_id, user])), [users]);
  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => ({
          active: sum.active + row.monitored_seconds,
          idle: sum.idle + (row.idle_seconds ?? 0),
          shots: sum.shots + row.screenshots_count,
        }),
        { active: 0, idle: 0, shots: 0 },
      ),
    [rows],
  );
  const hours = (seconds: number) => formatDurationSeconds(seconds, true);

  async function runReport(s: string, e: string) {
    if (!validReportRange(s, e)) {
      setError('Choose valid dates in order, up to 90 days apart inclusive.');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try { setResult({ start: s, end: e, rows: await load(s, e, userId || undefined) }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not generate report.'); }
    finally { setLoading(false); }
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    await runReport(start, end);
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

  function exportExcel() {
    if (!result) return;
    const headers = ['Date', 'Employee', ...(byDevice ? ['Device'] : []), 'Active time', 'Idle time', 'Paused', 'Captures'];
    const excelRows = rows.map(row => [
      row.local_date,
      row.employee_name ?? names.get(row.user_id)?.name ?? row.user_id,
      ...(byDevice ? [row.device_name ?? row.device_id ?? '—'] : []),
      hours(row.monitored_seconds),
      hours(row.idle_seconds ?? 0),
      hours(row.manual_pause_seconds + (row.system_pause_seconds ?? 0)),
      row.screenshots_count,
    ]);
    exportToExcel(
      `sky-track-report-${result.start}-${result.end}.xls`,
      `Working Hours Report (${result.start} to ${result.end})`,
      headers,
      excelRows,
    );
  }

  function selectRange(days: number) {
    const first = new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
    setStart(first);
    setEnd(today);
    void runReport(first, today);
  }

  return <section className="panel report-panel">
    <PanelHeader
      title="Employee activity report"
      subtitle="View daily active and idle time for the selected date range."
    />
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
      <button type="submit" className="btn btn-primary" disabled={loading}><CalendarDays size={15} /> {loading ? 'Generating…' : 'Generate report'}</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(1)}>Today</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(7)}>Last 7 days</button>
      <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => selectRange(30)}>Last 30 days</button>
    </form>
    {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
    {loading && <LoadingState message="Generating working hours report…" />}
    {result && <>
      <div className="report-summary">
        <StatCard label="Active time" value={hours(totals.active)} />
        <StatCard label="Idle time" value={hours(totals.idle)} />
        <StatCard label="Screenshots" value={totals.shots} />
      </div>
      <div className="report-result-head">
        <p>{result.start} to {result.end} · {rows.length} {byDevice ? 'device' : 'employee'}-day records</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!rows.length} onClick={exportCsv}><Download size={14} /> Export CSV</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!rows.length} onClick={exportExcel}><Download size={14} /> Excel</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!rows.length} onClick={printReport}><Printer size={14} /> Print / PDF</button>
        </div>
      </div>
      {rows.length ? <TableFrame label="Activity report" pagination={page}><table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Employee</th>
            {byDevice && <th>Device</th>}
            <th className="num">Active time</th>
            <th className="num">Idle time</th>
            <th className="num">Paused</th>
            <th className="num">Captures</th>
          </tr>
        </thead>
        <tbody>{page.items.map((row, i) => <tr key={`${row.local_date}-${row.user_id}-${row.device_id}-${i}`}>
          <td className="tabular">{row.local_date}</td>
          <td>{names.get(row.user_id) && onSelectEmployee ? (
            <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(names.get(row.user_id)!, row.local_date)}>
              {row.employee_name ?? names.get(row.user_id)?.name ?? row.user_id}
            </button>
          ) : <span className="cell-text">{row.employee_name ?? names.get(row.user_id)?.name ?? row.user_id}</span>}</td>
          {byDevice && <td><span className="cell-text">{row.device_name ?? row.device_id ?? '—'}</span></td>}
          <td className="num">{hours(row.monitored_seconds)}</td>
          <td className="num">{hours(row.idle_seconds ?? 0)}</td>
          <td className="num">{hours(row.manual_pause_seconds + (row.system_pause_seconds ?? 0))}</td>
          <td className="num">{row.screenshots_count}</td>
        </tr>)}</tbody>
      </table></TableFrame> : <EmptyState icon={<FileText size={20} />} title="No activity in this range" />}
    </>}
    {!result && !loading && !error && <EmptyState icon={<FileText size={20} />} title="Select dates to generate a report" />}
  </section>;
}
