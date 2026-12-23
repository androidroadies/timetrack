import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download, Printer, RotateCcw } from 'lucide-react';
import { api } from '../api';
import { AlertBanner, Badge, Modal, Pagination, PanelHeader, SearchInput, StatCard } from '../components';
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

interface Props {
  token: string;
  organizationId?: string | null;
  initialView?: 'daily' | 'monthly' | 'checkin';
}

function fmtMins(m: number) {
  const safe = Math.max(0, Math.round(m));
  return `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, '0')}m`;
}

function fmtTime(iso: string | null) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).format(new Date(iso));
}

export function AttendanceReportsPage({ token, organizationId, initialView = 'daily' }: Props) {
  const [view, setView] = useState<'daily' | 'monthly' | 'checkin'>(initialView);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [dailySummary, setDailySummary] = useState<DailySummary | null>(null);
  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [monthlyData, setMonthlyData] = useState<{
    daysInMonth: number;
    weeklyOffs: string[];
    employees: Array<{ user_id: string; name: string; email: string; department?: string }>;
    records: Array<Record<string, unknown>>;
    holidays: Array<{ holiday_date: string; name: string }>;
    leaves: Array<{ user_id: string; from_date: string; to_date: string; is_half_day: boolean }>;
  } | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Manual override modal
  const [overrideRow, setOverrideRow] = useState<DailyRow | null>(null);
  const [overrideStatus, setOverrideStatus] = useState('present');
  const [overrideReason, setOverrideReason] = useState('');

  async function loadDaily() {
    setError('');
    try {
      const res = await api<{ summary: DailySummary; rows: DailyRow[] }>('daily_attendance_report', token, {
        organization_id: organizationId,
        date,
      });
      setDailySummary(res.summary);
      setDailyRows(res.rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load daily attendance');
    }
  }

  async function loadMonthly() {
    setError('');
    try {
      const res = await api<NonNullable<typeof monthlyData>>('monthly_attendance_report', token, {
        organization_id: organizationId,
        year,
        month,
      });
      setMonthlyData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load monthly attendance');
    }
  }

  useEffect(() => {
    if (view === 'daily') void loadDaily();
    else void loadMonthly();
  }, [view, date, year, month, token, organizationId]);

  const filteredDaily = useMemo(() => {
    return dailyRows.filter(r => {
      if (search && !r.name.toLowerCase().includes(search.toLowerCase()) && !r.email.toLowerCase().includes(search.toLowerCase())) return false;
      if (deptFilter && r.department !== deptFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      return true;
    });
  }, [dailyRows, search, deptFilter, statusFilter]);

  const paginatedDaily = filteredDaily.slice((page - 1) * pageSize, page * pageSize);

  async function submitOverride(e: FormEvent) {
    e.preventDefault();
    if (!overrideRow) return;
    setError('');
    setSuccess('');
    try {
      await api('override_attendance', token, {
        organization_id: organizationId,
        user_id: overrideRow.user_id,
        attendance_date: date,
        status: overrideStatus,
        reason: overrideReason,
      });
      setOverrideRow(null);
      setOverrideReason('');
      setSuccess('Attendance corrected and logged in audit trail.');
      await loadDaily();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Override failed');
    }
  }

  function handleExport(type: 'csv' | 'excel') {
    const headers = ['Employee', 'Department', 'Shift', 'Check-In', 'Check-Out', 'Gross', 'Break', 'Net', 'Late', 'Overtime', 'Status'];
    const rows = filteredDaily.map(r => [
      r.name,
      r.department,
      r.shift_name,
      fmtTime(r.check_in_at),
      fmtTime(r.check_out_at),
      fmtMins(r.gross_minutes),
      fmtMins(r.total_break_minutes),
      fmtMins(r.net_minutes),
      r.is_late ? fmtMins(r.late_minutes) : '0m',
      fmtMins(r.overtime_minutes),
      r.status,
    ]);
    if (type === 'csv') exportToCsv(`daily-attendance-${date}.csv`, headers, rows);
    else exportToExcel(`daily-attendance-${date}.xls`, `Daily Attendance Report (${date})`, headers, rows);
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Attendance Reports"
        subtitle="Daily attendance, monthly attendance matrix, and check-in/check-out logs."
        actions={
          <div className="flex flex-wrap gap-2">
            {(['daily', 'monthly', 'checkin'] as const).map(v => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                  view === v ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-700'
                }`}
              >
                {v === 'checkin' ? 'Check-In / Out' : `${v} Report`}
              </button>
            ))}
          </div>
        }
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}

      {view === 'daily' && (
        <>
          {dailySummary && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <StatCard label="Total Employees" value={dailySummary.total_employees} />
              <StatCard label="Present" value={dailySummary.present} />
              <StatCard label="Absent" value={dailySummary.absent} />
              <StatCard label="Late Arrivals" value={dailySummary.late_arrivals} />
              <StatCard label="Early Departures" value={dailySummary.early_departures} />
              <StatCard label="On Leave" value={dailySummary.on_leave} />
              <StatCard label="Currently Working" value={dailySummary.currently_working} />
              <StatCard label="On Break" value={dailySummary.currently_on_break} />
              <StatCard label="Missing Check-Outs" value={dailySummary.missing_checkouts} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee..." />
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950">
              <option value="">All Statuses</option>
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="leave">On Leave</option>
              <option value="missing_checkout">Missing Check-Out</option>
            </select>
            <button type="button" onClick={() => { setSearch(''); setDeptFilter(''); setStatusFilter(''); }} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs">
              <RotateCcw size={13} /> Reset
            </button>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={() => handleExport('csv')} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs"><Download size={13} /> CSV</button>
              <button type="button" onClick={() => handleExport('excel')} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs"><Download size={13} /> Excel</button>
              <button type="button" onClick={printReport} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs"><Printer size={13} /> Print / PDF</button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Dept</th>
                  <th className="p-3">Shift</th>
                  <th className="p-3">Check-In</th>
                  <th className="p-3">Check-Out</th>
                  <th className="p-3">Gross</th>
                  <th className="p-3">Break</th>
                  <th className="p-3">Net</th>
                  <th className="p-3">Late / Early</th>
                  <th className="p-3">OT</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedDaily.map(r => (
                  <tr key={r.user_id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{r.name}</td>
                    <td className="p-3">{r.department}</td>
                    <td className="p-3">{r.shift_name}</td>
                    <td className="p-3">{fmtTime(r.check_in_at)}</td>
                    <td className="p-3">{fmtTime(r.check_out_at)}</td>
                    <td className="p-3">{fmtMins(r.gross_minutes)}</td>
                    <td className="p-3">{fmtMins(r.total_break_minutes)}</td>
                    <td className="p-3 font-medium">{fmtMins(r.net_minutes)}</td>
                    <td className="p-3">
                      {r.is_late && <Badge tone="warning">LT {r.late_minutes}m</Badge>}
                      {r.is_early_departure && <Badge tone="warning">ED {r.early_departure_minutes}m</Badge>}
                      {!r.is_late && !r.is_early_departure && '—'}
                    </td>
                    <td className="p-3">{fmtMins(r.overtime_minutes)}</td>
                    <td className="p-3 capitalize">
                      <Badge tone={r.status === 'present' ? 'positive' : r.status === 'absent' ? 'danger' : 'accent'}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => { setOverrideRow(r); setOverrideStatus(r.status); }}
                        className="text-blue-600 hover:underline"
                      >
                        Correct
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={Math.max(1, Math.ceil(filteredDaily.length / pageSize))} totalItems={filteredDaily.length} onPageChange={setPage} />
        </>
      )}

      {(view === 'monthly' || view === 'checkin') && monthlyData && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <select value={month} onChange={e => setMonth(Number(e.target.value))} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950">
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
              ))}
            </select>
            <input type="number" value={year} onChange={e => setYear(Number(e.target.value))} className="w-24 rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <div className="ml-auto flex gap-2 text-xs text-slate-500">
              <span>P: Present · A: Absent · L: Leave · WO: Weekly Off · H: Holiday · MC: Missing Out</span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-2">Employee</th>
                  {Array.from({ length: monthlyData.daysInMonth }, (_, i) => i + 1).map(d => (
                    <th key={d} className="p-1.5 text-center">{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthlyData.employees.map(emp => (
                  <tr key={emp.user_id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="whitespace-nowrap p-2 font-medium">{emp.name}</td>
                    {Array.from({ length: monthlyData.daysInMonth }, (_, i) => i + 1).map(d => {
                      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                      const rec = monthlyData.records.find(r => r.user_id === emp.user_id && r.attendance_date === dateStr);
                      const isHoliday = monthlyData.holidays.some(h => h.holiday_date === dateStr);
                      const code = rec ? (rec.status === 'present' ? 'P' : rec.status === 'half_day' ? 'HD' : 'MC') : isHoliday ? 'H' : '—';
                      return <td key={d} className="p-1.5 text-center">{code}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={Boolean(overrideRow)} onClose={() => setOverrideRow(null)} title={`Correct Attendance: ${overrideRow?.name || ''}`}>
        <form onSubmit={submitOverride} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">Status</label>
            <select value={overrideStatus} onChange={e => setOverrideStatus(e.target.value)} className="w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950">
              <option value="present">Present</option>
              <option value="half_day">Half Day</option>
              <option value="absent">Absent</option>
              <option value="leave">Leave</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium">Mandatory Reason</label>
            <textarea
              value={overrideReason}
              onChange={e => setOverrideReason(e.target.value)}
              placeholder="Reason for manual attendance correction..."
              className="w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOverrideRow(null)} className="rounded-lg border px-3 py-1.5">Cancel</button>
            <button type="submit" className="rounded-lg bg-blue-600 px-4 py-1.5 font-semibold text-white">Save Correction</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
