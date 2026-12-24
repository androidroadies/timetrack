import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Coffee, Download, Printer } from 'lucide-react';
import { api, type User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, EmptyState, LoadingState, PanelHeader, SearchInput, SegmentedControl, StatCard } from '../components';
import { formatElapsedTimer, formatMinutes, formatTime12h, getLocalDateString } from '../formatters';
import { exportToCsv, exportToExcel, printReport } from './exportUtils';

interface BreakType {
  id: string;
  name: string;
  code: string;
  is_paid: boolean;
  max_duration_minutes: number;
}

interface BreakSession {
  id: string;
  user_id: string;
  break_type_name: string;
  is_paid: boolean;
  allowed_minutes: number;
  start_at: string;
  end_at: string | null;
  duration_minutes: number;
  excess_minutes: number;
  user?: { name: string; email: string; department?: string };
}

interface Props {
  token: string;
  organizationId?: string | null;
  timezone?: string;
  initialTab?: 'settings' | 'daily' | 'monthly';
  employees?: User[];
  onSelectEmployee?: (user: User, date?: string) => void;
}

export function BreakManagementPage({
  token,
  organizationId,
  timezone = 'Asia/Kolkata',
  initialTab = 'daily',
  employees = [],
  onSelectEmployee,
}: Props) {
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const today = getLocalDateString(new Date(), timezone);
  const [tab, setTab] = useState<'settings' | 'daily' | 'monthly'>(initialTab);
  const [breakTypes, setBreakTypes] = useState<BreakType[]>([]);
  const [sessions, setSessions] = useState<BreakSession[]>([]);
  const [date, setDate] = useState(today);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // New break type form
  const [btName, setBtName] = useState('');
  const [btPaid, setBtPaid] = useState(false);
  const [btMax, setBtMax] = useState(30);

  const hasActiveBreak = useMemo(() => sessions.some((s) => !s.end_at), [sessions]);

  useEffect(() => {
    if (!hasActiveBreak) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveBreak]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      if (tab === 'settings') {
        const res = await api<{ breakTypes: BreakType[] }>('list_break_types', token, { organization_id: organizationId });
        setBreakTypes(res.breakTypes);
      } else if (tab === 'daily') {
        const res = await api<{ sessions: BreakSession[] }>('daily_break_report', token, { organization_id: organizationId, date });
        setSessions(res.sessions);
      } else {
        const res = await api<{ sessions: BreakSession[] }>('monthly_break_report', token, { organization_id: organizationId, year, month });
        setSessions(res.sessions);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load break data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [tab, date, year, month, token, organizationId]);

  async function saveBreakType(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmed = btName.trim();
    if (!trimmed) {
      setError('Enter a break type name.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('save_break_type', token, {
        organization_id: organizationId,
        name: trimmed,
        is_paid: btPaid,
        max_duration_minutes: btMax,
      });
      setBtName('');
      setSuccess('Break type saved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save break type');
    } finally {
      setSaving(false);
    }
  }

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const name = (s.user?.name || s.user_id).toLowerCase();
      return name.includes(q) || s.break_type_name.toLowerCase().includes(q);
    });
  }, [sessions, search]);

  const pagination = useTablePage(filteredSessions, tab, date, String(year), String(month), search);

  const totalMins = filteredSessions.reduce((s, b) => s + (b.duration_minutes || 0), 0);
  const excessMins = filteredSessions.reduce((s, b) => s + (b.excess_minutes || 0), 0);
  const paidMins = filteredSessions.reduce((s, b) => s + (b.is_paid ? b.duration_minutes || 0 : 0), 0);
  const unpaidMins = totalMins - paidMins;

  function buildExportRows() {
    return filteredSessions.map((s) => [
      s.user?.name || s.user_id,
      s.break_type_name,
      s.is_paid ? 'Paid' : 'Unpaid',
      formatTime12h(s.start_at, timezone),
      s.end_at ? formatTime12h(s.end_at, timezone) : 'On Break',
      formatMinutes(s.duration_minutes),
      formatMinutes(s.allowed_minutes),
      formatMinutes(s.excess_minutes),
    ]);
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Break Management"
        subtitle="Configure paid/unpaid break types and review daily or monthly break reports."
        actions={
          <SegmentedControl
            ariaLabel="Break report view"
            options={[
              { value: 'daily', label: 'Daily Report' },
              { value: 'monthly', label: 'Monthly Report' },
              { value: 'settings', label: 'Break Settings' },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
      />

      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}

      {tab === 'settings' && (
        <div className="space-y-4">
          <form onSubmit={saveBreakType} className="panel max-w-xl">
            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Break Type Name <span className="required-mark" aria-hidden="true">*</span></span>
                <input
                  type="text"
                  value={btName}
                  onChange={e => setBtName(e.target.value)}
                  placeholder="e.g. Lunch Break"
                  className="input"
                  maxLength={80}
                  disabled={saving}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Allowed Minutes</span>
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={btMax}
                  onChange={e => setBtMax(Number(e.target.value))}
                  className="input tabular"
                  disabled={saving}
                  required
                />
              </label>
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={btPaid} onChange={e => setBtPaid(e.target.checked)} disabled={saving} />
              Paid Break
            </label>
            <div className="flex justify-end">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save Break Type'}
              </button>
            </div>
          </form>

          {loading ? (
            <LoadingState message="Loading break types…" />
          ) : breakTypes.length === 0 ? (
            <EmptyState icon={<Coffee size={22} />} title="No break types configured" description="Add a break type above to define paid or unpaid allowances." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              {breakTypes.map(bt => (
                <div key={bt.id} className="panel">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm wrap-anywhere">{bt.name}</span>
                    <Badge tone={bt.is_paid ? 'positive' : 'neutral'}>{bt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                  </div>
                  <p className="mt-1 text-xs muted">Allowed: {formatMinutes(bt.max_duration_minutes)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {(tab === 'daily' || tab === 'monthly') && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Total Breaks" value={filteredSessions.length} />
            <StatCard label="Total Break Time" value={formatMinutes(totalMins)} />
            <StatCard label="Paid / Unpaid" value={`${formatMinutes(paidMins)} / ${formatMinutes(unpaidMins)}`} />
            <StatCard label="Excess Break Time" value={formatMinutes(excessMins)} />
          </div>

          <div className="toolbar">
            {tab === 'daily' ? (
              <input aria-label="Break report date" type="date" value={date} onChange={e => setDate(e.target.value)} className="input toolbar-select" />
            ) : (
              <>
                <select aria-label="Break report month" value={month} onChange={e => setMonth(Number(e.target.value))} className="select toolbar-select">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                    <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
                  ))}
                </select>
                <input
                  aria-label="Break report year"
                  type="number"
                  min={2000}
                  max={2100}
                  value={year}
                  onChange={e => setYear(Number(e.target.value))}
                  className="input toolbar-select"
                />
              </>
            )}
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee or break…" />
            <div className="ml-auto flex flex-wrap gap-2">
              <button
                type="button"
                disabled={filteredSessions.length === 0}
                onClick={() =>
                  exportToCsv(
                    `break-report-${tab}.csv`,
                    ['Employee', 'Break Type', 'Type', 'Start', 'End', 'Duration', 'Allowed', 'Excess'],
                    buildExportRows(),
                  )
                }
                className="btn btn-secondary btn-sm"
              >
                <Download size={13} /> Export CSV
              </button>
              <button
                type="button"
                disabled={filteredSessions.length === 0}
                onClick={() =>
                  exportToExcel(
                    `break-report-${tab}.xls`,
                    `Break Report (${tab === 'daily' ? date : `${year}-${String(month).padStart(2, '0')}`})`,
                    ['Employee', 'Break Type', 'Type', 'Start', 'End', 'Duration', 'Allowed', 'Excess'],
                    buildExportRows(),
                  )
                }
                className="btn btn-secondary btn-sm"
              >
                <Download size={13} /> Excel
              </button>
              <button type="button" disabled={filteredSessions.length === 0} onClick={printReport} className="btn btn-secondary btn-sm">
                <Printer size={13} /> Print / PDF
              </button>
            </div>
          </div>

          {loading ? (
            <LoadingState message="Loading break report…" />
          ) : !error && filteredSessions.length === 0 ? (
            <EmptyState title="No break sessions for this period" />
          ) : (
            <TableFrame label="Break sessions" pagination={pagination}>
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Break Type</th>
                    <th>Status</th>
                    <th>Start</th>
                    <th>End</th>
                    <th className="num">Duration</th>
                    <th className="num">Allowed</th>
                    <th className="num">Excess</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.items.map(s => {
                    const isActive = !s.end_at;
                    return (
                      <tr key={s.id}>
                        <td className="font-medium">
                          {(() => {
                            const emp = employeeById.get(s.user_id);
                            return emp && onSelectEmployee ? (
                              <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp, date)}>
                                {s.user?.name || s.user_id}
                              </button>
                            ) : (
                              s.user?.name || s.user_id
                            );
                          })()}
                        </td>
                        <td>{s.break_type_name}</td>
                        <td>
                          <div className="inline-flex items-center gap-[6px]">
                            <Badge tone={s.is_paid ? 'positive' : 'neutral'}>{s.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                            {isActive && <Badge tone="warning" dot>On Break</Badge>}
                          </div>
                        </td>
                        <td className="tabular">{formatTime12h(s.start_at, timezone)}</td>
                        <td className="tabular">{isActive ? <span className="muted">Active</span> : formatTime12h(s.end_at, timezone)}</td>
                        <td className="num tabular">
                          {isActive ? (
                            <span className="font-semibold text-[var(--warning-text)]" aria-label="Active break timer">
                              {formatElapsedTimer(s.start_at, nowMs)}
                            </span>
                          ) : (
                            formatMinutes(s.duration_minutes)
                          )}
                        </td>
                        <td className="num">{formatMinutes(s.allowed_minutes)}</td>
                        <td className="num">
                          {s.excess_minutes > 0 ? <Badge tone="danger">{formatMinutes(s.excess_minutes)}</Badge> : '0h 00m'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableFrame>
          )}
        </div>
      )}
    </div>
  );
}
