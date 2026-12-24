import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Coffee, Download, Pencil, Printer, Trash2 } from 'lucide-react';
import { api, type User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, ConfirmDialog, EmptyState, LoadingState, PanelHeader, SearchInput, SegmentedControl, StatCard } from '../components';
import { formatElapsedTimer, formatMinutes, formatTime12h, getLocalDateString } from '../formatters';
import { useReportDirty } from '../hooks/useReportDirty';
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
  /** 'settings' is a page of its own in the Settings menu. The other two are tabs of the break reports. */
  initialTab?: 'settings' | 'daily' | 'monthly';
  onDirtyChange?: (dirty: boolean) => void;
  refreshKey?: number;
  employees?: User[];
  onSelectEmployee?: (user: User, date?: string) => void;
}

function ActiveBreakElapsed({ startAt }: { startAt: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  return (
    <span className="font-semibold text-[var(--warning-text)]" aria-label="Active break timer">
      {formatElapsedTimer(startAt, nowMs)}
    </span>
  );
}

export function BreakManagementPage({
  token,
  organizationId,
  timezone = 'Asia/Kolkata',
  initialTab = 'daily',
  onDirtyChange,
  refreshKey,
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [success, setSuccess] = useState('');
  // Break type form (add or edit)
  const [editingBreakType, setEditingBreakType] = useState<BreakType | null>(null);
  const [confirmDeleteBreakType, setConfirmDeleteBreakType] = useState<BreakType | null>(null);
  const [btName, setBtName] = useState('');
  const [btPaid, setBtPaid] = useState(false);
  const [btMax, setBtMax] = useState('30');
  const formRef = useRef<HTMLFormElement | null>(null);
  const minutesInputRef = useRef<HTMLInputElement | null>(null);
  const loadReqRef = useRef(0);

  const isDirty = tab === 'settings' && (editingBreakType
    ? btName !== editingBreakType.name || btPaid !== editingBreakType.is_paid || btMax !== String(editingBreakType.max_duration_minutes)
    : btName !== '' || btPaid || btMax !== '30');
  useReportDirty(isDirty, onDirtyChange);

  async function load() {
    const reqId = ++loadReqRef.current;
    setLoading(true);
    setLoadFailed(false);
    setError('');
    try {
      if (tab === 'settings') {
        const res = await api<{ breakTypes: BreakType[] }>('list_break_types', token, { organization_id: organizationId });
        if (reqId !== loadReqRef.current) return;
        setBreakTypes(res.breakTypes);
      } else if (tab === 'daily') {
        const res = await api<{ sessions: BreakSession[] }>('daily_break_report', token, { organization_id: organizationId, date });
        if (reqId !== loadReqRef.current) return;
        setSessions(res.sessions);
      } else {
        const res = await api<{ sessions: BreakSession[] }>('monthly_break_report', token, { organization_id: organizationId, year, month });
        if (reqId !== loadReqRef.current) return;
        setSessions(res.sessions);
      }
    } catch (e) {
      if (reqId !== loadReqRef.current) return;
      setLoadFailed(true);
      setSessions([]);
      setError(e instanceof Error ? e.message : 'Failed to load break data');
    } finally {
      if (reqId === loadReqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [tab, date, year, month, token, organizationId, refreshKey]);

  useEffect(() => {
    setEditingBreakType(null);
    setConfirmDeleteBreakType(null);
    setBtName('');
    setBtPaid(false);
    setBtMax('30');
  }, [organizationId]);

  function startEditBreakType(bt: BreakType) {
    setEditingBreakType(bt);
    setBtName(bt.name);
    setBtPaid(bt.is_paid);
    setBtMax(String(bt.max_duration_minutes));
    setError('');
    setSuccess('');
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      minutesInputRef.current?.focus();
      minutesInputRef.current?.select();
    });
  }

  function cancelEditBreakType() {
    setEditingBreakType(null);
    setBtName('');
    setBtPaid(false);
    setBtMax('30');
  }

  async function saveBreakType(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmed = btName.trim();
    if (!trimmed) {
      setError('Enter a break type name.');
      return;
    }
    const parsedMax = Number(btMax);
    if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 480) {
      setError('Allowed minutes must be a whole number between 1 and 480.');
      return;
    }
    const wasEditing = Boolean(editingBreakType);
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('save_break_type', token, {
        organization_id: organizationId,
        ...(editingBreakType ? { id: editingBreakType.id, code: editingBreakType.code } : {}),
        name: trimmed,
        is_paid: btPaid,
        max_duration_minutes: parsedMax,
      });
      cancelEditBreakType();
      setSuccess(wasEditing ? 'Break type updated.' : 'Break type saved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save break type');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteBreakType() {
    if (!confirmDeleteBreakType || saving) return;
    const target = confirmDeleteBreakType;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('save_break_type', token, {
        organization_id: organizationId,
        id: target.id,
        code: target.code,
        name: target.name,
        is_paid: target.is_paid,
        max_duration_minutes: target.max_duration_minutes,
        is_active: false,
      });
      if (editingBreakType?.id === target.id) {
        cancelEditBreakType();
      }
      setConfirmDeleteBreakType(null);
      setSuccess(`Deleted break type "${target.name}".`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete break type');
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

  const failedState = (<EmptyState
    title="Break data could not be loaded"
    action={<button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>Try again</button>}
  />);

  return (
    <div className="space-y-4">
      <PanelHeader
        title={tab === 'settings' ? 'Break Types' : 'Break Management'}
        subtitle={tab === 'settings' ? 'Configure paid and unpaid break types and how long each may last.' : 'Review daily or monthly break reports.'}
        actions={tab !== 'settings' && (
          <SegmentedControl
            ariaLabel="Break report view"
            options={[
              { value: 'daily', label: 'Daily Report' },
              { value: 'monthly', label: 'Monthly Report' },
            ]}
            value={tab}
            onChange={setTab}
          />
        )}
      />

      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}

      {tab === 'settings' && (
        <div className="space-y-4">
          <form ref={formRef} onSubmit={saveBreakType} className="panel max-w-xl">
            {editingBreakType && (
              <div className="mb-3 flex items-center gap-2 min-w-0">
                <Badge tone="accent">Editing</Badge>
                <span className="text-sm font-semibold truncate">{editingBreakType.name}</span>
              </div>
            )}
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
                  ref={minutesInputRef}
                  type="number"
                  min={1}
                  max={480}
                  step={1}
                  value={btMax}
                  onChange={e => setBtMax(e.target.value)}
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
            <div className="flex justify-end gap-2">
              {editingBreakType && (
                <button type="button" onClick={cancelEditBreakType} className="btn btn-secondary" disabled={saving}>
                  Cancel
                </button>
              )}
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : editingBreakType ? 'Update Break Type' : 'Save Break Type'}
              </button>
            </div>
          </form>

          {loading ? (
            <LoadingState message="Loading break types…" />
          ) : loadFailed && breakTypes.length === 0 ? failedState : breakTypes.length === 0 ? (
            <EmptyState icon={<Coffee size={22} />} title="No break types configured" description="Add a break type above to define paid or unpaid allowances." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              {breakTypes.map(bt => {
                const isEditing = editingBreakType?.id === bt.id;
                return (
                  <div
                    key={bt.id}
                    className="panel flex flex-col justify-between gap-3"
                    style={isEditing ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' } : undefined}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm wrap-anywhere">{bt.name}</span>
                        <Badge tone={bt.is_paid ? 'positive' : 'neutral'}>{bt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                      </div>
                      <p className="mt-1 text-xs muted">Allowed: {formatMinutes(bt.max_duration_minutes)}</p>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => startEditBreakType(bt)}
                        disabled={saving}
                        className="btn btn-secondary btn-sm"
                      >
                        <Pencil size={13} aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBreakType(bt)}
                        disabled={saving}
                        className="btn btn-danger btn-icon btn-sm"
                        aria-label={`Delete ${bt.name}`}
                        title={`Delete ${bt.name}`}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {(tab === 'daily' || tab === 'monthly') && (
        <div className="space-y-4">
          <p className="print-only">Breaks for {tab === 'daily' ? date : `${year}-${String(month).padStart(2, '0')}`} · {timezone}</p>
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
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee or break…" className="toolbar-grow" />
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
          ) : loadFailed ? failedState : filteredSessions.length === 0 ? (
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
                            const sessionDate =
                              tab === 'monthly' && s.start_at
                                ? getLocalDateString(new Date(s.start_at), timezone)
                                : date;
                            return emp && onSelectEmployee ? (
                              <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp, sessionDate)}>
                                {s.user?.name || s.user_id}
                              </button>
                            ) : (
                              <span className="cell-text">{s.user?.name || s.user_id}</span>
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
                            <ActiveBreakElapsed startAt={s.start_at} />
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
      <ConfirmDialog
        open={Boolean(confirmDeleteBreakType)}
        onClose={() => { if (!saving) setConfirmDeleteBreakType(null); }}
        onConfirm={() => void handleDeleteBreakType()}
        title="Delete Break Type"
        confirmLabel="Delete Break Type"
        tone="danger"
        busy={saving}
        description={
          confirmDeleteBreakType ? (
            <>
              Delete <strong>{confirmDeleteBreakType.name}</strong> ({formatMinutes(confirmDeleteBreakType.max_duration_minutes)})?
              Existing break history will be preserved.
            </>
          ) : null
        }
      />
    </div>
  );
}
