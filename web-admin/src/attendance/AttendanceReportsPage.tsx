import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download, Printer, RotateCcw } from 'lucide-react';
import { api, type User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, EmptyState, LoadingState, Modal, Pagination, PanelHeader, SearchInput, SegmentedControl, StatCard } from '../components';
import { formatMinutes, formatTime12h, getAttendanceStatusDisplay, getLocalDateString } from '../formatters';
import { exportToCsv, exportToExcel, printReport } from './exportUtils';

interface DailyRow {
  user_id: string;
  name: string;
  email: string;
  department: string;
  shift_name: string;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  gross_minutes: number;
  total_break_minutes: number;
  net_minutes: number;
  late_minutes: number;
  early_departure_minutes: number;
  overtime_minutes: number;
  is_late: boolean;
  is_early_departure: boolean;
  on_break: boolean;
  is_paused?: boolean;
  status: string;
}

interface DailySummary {
  total_employees: number;
  present: number;
  absent: number;
  late_arrivals: number;
  early_departures: number;
  on_leave: number;
  currently_working: number;
  currently_on_break: number;
  missing_checkouts: number;
}

type ReportView = 'daily' | 'monthly' | 'checkin' | 'overtime';

interface Props {
  token: string;
  organizationId?: string | null;
  timezone: string;
  /** Controlled by the route on report pages; the Attendance page keeps its own view. */
  view?: ReportView;
  onViewChange?: (view: ReportView) => void;
  refreshKey?: number;
  employees?: User[];
  onSelectEmployee?: (user: User, date?: string) => void;
}

interface MonthlyData {
  daysInMonth: number;
  weeklyOffs: string[];
  employees: Array<{ user_id: string; name: string }>;
  records: Array<{ user_id: string; attendance_date: string; status: string; check_in_at: string | null; check_out_at: string | null }>;
  holidays: Array<{ holiday_date: string; name: string }>;
  leaves: Array<{ user_id: string; from_date: string; to_date: string; is_half_day: boolean }>;
}

const MONTHLY_STATUS = {
  P: 'Present',
  A: 'Absent',
  HD: 'Half Day',
  L: 'Approved Leave',
  WO: 'Weekly Off',
  H: 'Holiday',
  MC: 'Missing Check-Out',
  '—': 'No Record',
};
const MONTHLY_STATUS_CLASS: Record<keyof typeof MONTHLY_STATUS, string> = {
  P: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  A: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  HD: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  L: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  WO: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
  H: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  MC: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  '—': 'text-slate-400 dark:text-slate-500',
};
const RECORD_STATUS: Partial<Record<string, keyof typeof MONTHLY_STATUS>> = {
  present: 'P', absent: 'A', half_day: 'HD', leave: 'L', missing_checkout: 'MC',
};
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function AttendanceReportsPage({ token, organizationId, timezone, view: routeView, onViewChange, refreshKey, employees = [], onSelectEmployee }: Props) {
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const today = getLocalDateString(new Date(), timezone);
  const [localView, setLocalView] = useState<ReportView>('daily');
  const view = routeView ?? localView;
  const [date, setDate] = useState(today);
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(5, 7));
  const period = `${year}-${month}`;
  const [search, setSearch] = useState('');
  const [monthlySearch, setMonthlySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [dailySummary, setDailySummary] = useState<DailySummary | null>(null);
  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [monthlyData, setMonthlyData] = useState<MonthlyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [refresh, setRefresh] = useState(0);

  const [overrideRow, setOverrideRow] = useState<DailyRow | null>(null);
  const [overrideStatus, setOverrideStatus] = useState('present');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState('');
  const [saving, setSaving] = useState(false);

  const monthly = view === 'monthly';
  const dayOrPeriod = monthly ? period : date;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setDailySummary(null);
    setDailyRows([]);
    setMonthlyData(null);
    if ((monthly && !/^\d{4}-\d{2}$/.test(dayOrPeriod)) || !dayOrPeriod) {
      setLoading(false);
      return;
    }
    async function load() {
      try {
        if (monthly) {
          const [yNum, mNum] = dayOrPeriod.split('-').map(Number);
          const result = await api<MonthlyData>('monthly_attendance_report', token, { organization_id: organizationId, year: yNum, month: mNum });
          if (active) setMonthlyData(result);
        } else {
          const result = await api<{ summary: DailySummary; rows: DailyRow[] }>('daily_attendance_report', token, { organization_id: organizationId, date: dayOrPeriod });
          if (active) {
            setDailySummary(result.summary);
            setDailyRows(result.rows);
          }
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load attendance');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [monthly, dayOrPeriod, refresh, refreshKey, token, organizationId]);

  const filteredDaily = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dailyRows.filter(r => {
      if (view === 'overtime' && r.overtime_minutes <= 0) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.email.toLowerCase().includes(q) && !r.department.toLowerCase().includes(q)) return false;
      if (statusFilter) {
        if (statusFilter === 'on_break') return Boolean(r.on_break);
        if (statusFilter === 'paused') return Boolean(r.is_paused);
        if (statusFilter === 'late') return Boolean(r.is_late);
        if (r.status !== statusFilter) return false;
      }
      return true;
    });
  }, [dailyRows, search, statusFilter, view]);

  const filteredMonthlyEmployees = useMemo(() => {
    const list = monthlyData?.employees ?? [];
    const q = monthlySearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(emp => emp.name.toLowerCase().includes(q));
  }, [monthlyData?.employees, monthlySearch]);

  const dailyPage = useTablePage(filteredDaily, search, statusFilter, view, date);
  const monthlyPage = useTablePage(filteredMonthlyEmployees, period, monthlySearch);

  const calendar = useMemo(() => {
    if (!monthlyData) return null;
    const days = Array.from({ length: monthlyData.daysInMonth }, (_, index) => {
      const number = index + 1;
      const isoDate = `${period}-${String(number).padStart(2, '0')}`;
      const weeklyOff = monthlyData.weeklyOffs.includes(WEEKDAYS[new Date(isoDate).getUTCDay()] ?? '');
      return { number, date: isoDate, weeklyOff };
    });
    const records = new Map(monthlyData.records.map(record => [JSON.stringify([record.user_id, record.attendance_date]), record]));
    const holidays = new Set(monthlyData.holidays.map(holiday => holiday.holiday_date));
    const leaves = new Map<string, MonthlyData['leaves']>();
    for (const leave of monthlyData.leaves) {
      const employeeLeaves = leaves.get(leave.user_id) ?? [];
      employeeLeaves.push(leave);
      leaves.set(leave.user_id, employeeLeaves);
    }
    return { days, records, holidays, leaves };
  }, [monthlyData, period]);

  function getMonthlyCellCode(empId: string, day: { date: string; weeklyOff: boolean }): keyof typeof MONTHLY_STATUS {
    if (!calendar) return '—';
    const record = calendar.records.get(JSON.stringify([empId, day.date]));
    const leave = calendar.leaves.get(empId)?.find(item => item.from_date <= day.date && item.to_date >= day.date);
    if (record) {
      return record.status === 'present' && record.check_in_at && !record.check_out_at && day.date < today
        ? 'MC' : RECORD_STATUS[record.status] ?? '—';
    }
    if (calendar.holidays.has(day.date)) return 'H';
    if (day.weeklyOff) return 'WO';
    if (leave) return leave.is_half_day ? 'HD' : 'L';
    if (day.date < today) return 'A';
    return '—';
  }

  async function submitOverride(e: FormEvent) {
    e.preventDefault();
    if (!overrideRow || saving) return;
    const reason = overrideReason.trim();
    if (!reason) {
      setOverrideError('Enter a reason for the attendance correction.');
      return;
    }
    setOverrideError('');
    setSuccess('');
    setSaving(true);
    try {
      await api('override_attendance', token, {
        organization_id: organizationId,
        user_id: overrideRow.user_id,
        attendance_date: date,
        status: overrideStatus,
        reason,
      });
      setOverrideRow(null);
      setOverrideReason('');
      setSuccess('Attendance corrected and logged in audit trail.');
      setRefresh(current => current + 1);
    } catch (e) {
      setOverrideError(e instanceof Error ? e.message : 'Override failed');
    } finally {
      setSaving(false);
    }
  }

  function statusOf(r: DailyRow) {
    return getAttendanceStatusDisplay(r.status, {
      onBreak: r.on_break,
      isPaused: r.is_paused,
      checkedIn: Boolean(r.check_in_at),
      checkedOut: Boolean(r.check_out_at),
      isToday: date === today,
    });
  }

  function handleExport(type: 'csv' | 'excel') {
    const headers = ['Employee', 'Department', 'Shift', 'Check-In', 'Check-Out', 'Gross', 'Break', 'Net', 'Late', 'Overtime', 'Status'];
    const rows = filteredDaily.map(r => [
      r.name,
      r.department,
      r.shift_name,
      formatTime12h(r.check_in_at, timezone),
      formatTime12h(r.check_out_at, timezone),
      formatMinutes(r.gross_minutes),
      formatMinutes(r.total_break_minutes),
      formatMinutes(r.net_minutes),
      r.is_late ? formatMinutes(r.late_minutes) : '0h 00m',
      formatMinutes(r.overtime_minutes),
      statusOf(r).label,
    ]);
    if (type === 'csv') exportToCsv(`daily-attendance-${date}.csv`, headers, rows);
    else exportToExcel(`daily-attendance-${date}.xls`, `Daily Attendance Report (${date})`, headers, rows);
  }

  function handleMonthlyExport(type: 'csv' | 'excel') {
    if (!calendar) return;
    const headers = ['Employee', ...calendar.days.map(d => String(d.number))];
    const rows = filteredMonthlyEmployees.map(emp => [
      emp.name,
      ...calendar.days.map(day => getMonthlyCellCode(emp.user_id, day)),
    ]);
    if (type === 'csv') exportToCsv(`monthly-attendance-${period}.csv`, headers, rows);
    else exportToExcel(`monthly-attendance-${period}.xls`, `Monthly Attendance Report (${period})`, headers, rows);
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Attendance Reports"
        subtitle="Daily attendance, monthly attendance matrix, and check-in/check-out logs."
        actions={
          <SegmentedControl
            ariaLabel="Attendance report view"
            options={[
              { value: 'daily', label: 'Daily Report' },
              { value: 'monthly', label: 'Monthly Report' },
              { value: 'checkin', label: 'Check-In / Out' },
              { value: 'overtime', label: 'Overtime Report' },
            ]}
            value={view}
            onChange={next => { (onViewChange ?? setLocalView)(next); setSuccess(''); }}
          />
        }
      />

      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}

      {view !== 'monthly' && (
        <>
          {dailySummary && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <StatCard label="Total Employees" value={dailySummary.total_employees.toLocaleString()} />
              <StatCard label="Present" value={dailySummary.present.toLocaleString()} />
              <StatCard label="Absent" value={dailySummary.absent.toLocaleString()} />
              <StatCard label="Late Arrivals" value={dailySummary.late_arrivals.toLocaleString()} />
              <StatCard label="Early Departures" value={dailySummary.early_departures.toLocaleString()} />
              <StatCard label="On Leave" value={dailySummary.on_leave.toLocaleString()} />
              <StatCard label="Currently Working" value={dailySummary.currently_working.toLocaleString()} />
              <StatCard label="On Break" value={dailySummary.currently_on_break.toLocaleString()} />
              <StatCard label="Missing Check-Outs" value={dailySummary.missing_checkouts.toLocaleString()} />
            </div>
          )}

          <p className="print-only">Attendance for {date} · {timezone}</p>
          <div className="toolbar">
            <input aria-label="Attendance date" type="date" value={date} onChange={e => setDate(e.target.value)} className="input toolbar-select" />
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee..." className="toolbar-grow" />
            <select aria-label="Attendance status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="select toolbar-select">
              <option value="">All Statuses</option>
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="half_day">Half Day</option>
              <option value="leave">Approved Leave</option>
              <option value="on_break">On Break</option>
              <option value="paused">System Pause</option>
              <option value="late">Late Arrival</option>
              <option value="missing_checkout">Missing Check-Out</option>
            </select>
            <button type="button" onClick={() => { setSearch(''); setStatusFilter(''); }} className="btn btn-secondary btn-sm">
              <RotateCcw size={13} /> Reset
            </button>
            <div className="ml-auto flex flex-wrap gap-2">
              <button type="button" disabled={filteredDaily.length === 0} onClick={() => handleExport('csv')} className="btn btn-secondary btn-sm"><Download size={13} /> CSV</button>
              <button type="button" disabled={filteredDaily.length === 0} onClick={() => handleExport('excel')} className="btn btn-secondary btn-sm"><Download size={13} /> Excel</button>
              <button type="button" disabled={filteredDaily.length === 0} onClick={printReport} className="btn btn-secondary btn-sm"><Printer size={13} /> Print / PDF</button>
            </div>
          </div>

          {dailySummary && (dailyPage.total === 0 ? <EmptyState title="No matching attendance records" description="Try adjusting the selected date, search term, or status filter." /> : (
          <TableFrame label="Daily attendance" pagination={dailyPage}>
            <table className="attendance-daily-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Dept</th>
                  <th>Shift</th>
                  <th>Check-In</th>
                  <th>Check-Out</th>
                  <th className="num">Gross</th>
                  <th className="num">Break</th>
                  <th className="num">Net</th>
                  <th>Late / Early</th>
                  <th className="num">OT</th>
                  <th>Status</th>
                  <th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {dailyPage.items.map(r => {
                  const statusInfo = statusOf(r);
                  return (
                  <tr key={r.user_id}>
                    <td className="font-medium">
                      {(() => {
                        const emp = employeeById.get(r.user_id);
                        return emp && onSelectEmployee ? (
                          <button
                            type="button"
                            className="emp-link-btn user-cell-name"
                            onClick={() => onSelectEmployee(emp, date)}
                          >
                            {r.name}
                          </button>
                        ) : (
                          <span className="cell-text user-cell-name">{r.name}</span>
                        );
                      })()}
                    </td>
                    <td><span className="block max-w-[88px] truncate" title={r.department || undefined}>{r.department || '—'}</span></td>
                    <td><span className="block max-w-[96px] truncate" title={r.shift_name || undefined}>{r.shift_name || '—'}</span></td>
                    <td className="tabular">{formatTime12h(r.check_in_at, timezone)}</td>
                    <td className="tabular">{formatTime12h(r.check_out_at, timezone)}</td>
                    <td className="num">{formatMinutes(r.gross_minutes)}</td>
                    <td className="num">{formatMinutes(r.total_break_minutes)}</td>
                    <td className="num font-medium">{formatMinutes(r.net_minutes)}</td>
                    <td>
                      <div className="flex flex-wrap items-center gap-[4px]">
                        {r.is_late && <Badge tone="warning" title={`Late Arrival (${formatMinutes(r.late_minutes)})`}>Late {formatMinutes(r.late_minutes)}</Badge>}
                        {r.is_early_departure && <Badge tone="warning" title={`Early Departure (${formatMinutes(r.early_departure_minutes)})`}>Early {formatMinutes(r.early_departure_minutes)}</Badge>}
                        {!r.is_late && !r.is_early_departure && '—'}
                      </div>
                    </td>
                    <td className="num">{formatMinutes(r.overtime_minutes)}</td>
                    <td>
                      <Badge tone={statusInfo.tone} dot>
                        {statusInfo.label}
                      </Badge>
                    </td>
                    <td className="actions-col">
                      <button
                        type="button"
                        onClick={() => {
                          setOverrideRow(r);
                          setOverrideStatus(r.status === 'missing_checkout' ? 'present' : r.status);
                          setOverrideReason('');
                          setOverrideError('');
                        }}
                        className="btn btn-secondary btn-sm"
                      >
                        Correct
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </TableFrame>
          ))}
        </>
      )}

      {monthly && (
        <div className="space-y-3">
          <p className="print-only">Attendance for {period} · {timezone}</p>
          <div className="toolbar">
            <select aria-label="Attendance month" value={month} onChange={e => setMonth(e.target.value)} className="select toolbar-select">
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <option key={m} value={String(m).padStart(2, '0')}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
              ))}
            </select>
            <input
              aria-label="Attendance year"
              type="number"
              min={2000}
              max={2100}
              value={year}
              onChange={e => setYear(e.target.value)}
              className="input toolbar-select"
            />
            <SearchInput
              value={monthlySearch}
              onChange={setMonthlySearch}
              placeholder="Filter employees..."
              ariaLabel="Filter monthly attendance employees"
              className="toolbar-grow"
            />
            <div className="ml-auto flex flex-wrap gap-2">
              <button type="button" disabled={!calendar || filteredMonthlyEmployees.length === 0} onClick={() => handleMonthlyExport('csv')} className="btn btn-secondary btn-sm"><Download size={13} /> CSV</button>
              <button type="button" disabled={!calendar || filteredMonthlyEmployees.length === 0} onClick={() => handleMonthlyExport('excel')} className="btn btn-secondary btn-sm"><Download size={13} /> Excel</button>
              <button type="button" disabled={!calendar || filteredMonthlyEmployees.length === 0} onClick={printReport} className="btn btn-secondary btn-sm"><Printer size={13} /> Print / PDF</button>
            </div>
          </div>

          <ul role="list" aria-label="Attendance status legend" className="m-0 flex list-none flex-wrap gap-2 p-0 text-xs">
            {(Object.entries(MONTHLY_STATUS) as [keyof typeof MONTHLY_STATUS, string][]).map(([code, label]) => (
              <li key={code} className="flex items-center gap-1.5">
                <span className={`inline-flex min-w-[26px] items-center justify-center rounded px-1.5 py-0.5 font-semibold ${MONTHLY_STATUS_CLASS[code]}`}>
                  {code}
                </span>
                <span className="muted">{label}</span>
              </li>
            ))}
          </ul>

          {calendar && (monthlyPage.total === 0 ? <EmptyState title="No employees in this report" description={monthlySearch ? 'Try clearing your employee filter.' : undefined} /> : <>
          <div tabIndex={0} role="region" aria-label="Monthly attendance calendar" className="table-wrap attendance-calendar-wrap">
            <table className="attendance-calendar-table">
              <thead>
                <tr>
                  <th scope="col" className="attendance-calendar-corner sticky top-0 left-0 bg-[var(--bg-elevated)] p-2">Employee</th>
                  {calendar.days.map(day => (
                    <th scope="col" key={day.date} className="sticky top-0 bg-[var(--bg-elevated)] p-1.5 text-center">{day.number}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthlyPage.items.map(emp => (
                  <tr key={emp.user_id}>
                    <th scope="row" className="attendance-calendar-employee sticky left-0 bg-[var(--bg-surface)] p-2">
                      <span className="block w-24 sm:w-40">{emp.name}</span>
                    </th>
                    {calendar.days.map(day => {
                      const code = getMonthlyCellCode(emp.user_id, day);
                      return (
                        <td key={day.date} aria-label={MONTHLY_STATUS[code]} title={`${emp.name} · ${day.date}: ${MONTHLY_STATUS[code]}`} className="p-1 text-center">
                          <span className={`inline-flex min-w-[28px] items-center justify-center rounded px-1.5 py-0.5 text-xs font-semibold ${MONTHLY_STATUS_CLASS[code]}`}>
                            {code}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={monthlyPage.page} totalPages={monthlyPage.pages} totalItems={monthlyPage.total} itemLabel="employees" onPageChange={monthlyPage.goTo} />
          </>)}
        </div>
      )}

      {loading && <LoadingState message="Loading attendance…" />}

      <Modal open={Boolean(overrideRow)} onClose={() => { if (!saving) setOverrideRow(null); }} title={`Correct Attendance: ${overrideRow?.name || ''}`}>
        <form onSubmit={submitOverride} className="space-y-3 text-xs">
          <div className="field">
            <label htmlFor="correction-status" className="field-label">Status</label>
            <select id="correction-status" value={overrideStatus} onChange={e => setOverrideStatus(e.target.value)} disabled={saving} className="select">
              <option value="present">Present</option>
              <option value="half_day">Half Day</option>
              <option value="absent">Absent</option>
              <option value="leave">Approved Leave</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="correction-reason" className="field-label">Mandatory Reason <span className="required-mark" aria-hidden="true">*</span></label>
            <textarea
              id="correction-reason"
              value={overrideReason}
              onChange={e => setOverrideReason(e.target.value)}
              placeholder="Reason for manual attendance correction..."
              className="input"
              required
              disabled={saving}
            />
          </div>
          {overrideError && <AlertBanner tone="error">{overrideError}</AlertBanner>}
          <div className="sa-modal-footer">
            <button type="button" disabled={saving} onClick={() => setOverrideRow(null)} className="btn btn-secondary btn-sm">Cancel</button>
            <button type="submit" disabled={saving} className="btn btn-primary btn-sm">{saving ? 'Saving…' : 'Save Correction'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
