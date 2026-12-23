import { useEffect, useState, type FormEvent } from 'react';
import { formatMinutes, formatTime12h } from '@shared/attendanceUtils';

interface BreakType {
  id: string;
  name: string;
  code: string;
  is_paid: boolean;
  max_duration_minutes: number;
}

interface BreakSession {
  id: string;
  break_type_name: string;
  is_paid: boolean;
  allowed_minutes: number;
  start_at: string;
  end_at: string | null;
  duration_minutes: number;
  excess_minutes: number;
}

interface AttendanceRecord {
  id: string;
  attendance_date: string;
  shift_name_snapshot: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  scheduled_duration_minutes: number;
  scheduled_unpaid_break_minutes: number;
  check_in_at: string | null;
  check_out_at: string | null;
  status: string;
  is_late: boolean;
  late_minutes: number;
  is_early_departure: boolean;
  early_departure_minutes: number;
  gross_minutes: number;
  total_break_minutes: number;
  net_minutes: number;
  overtime_minutes: number;
}

interface ShiftInfo {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  scheduled_duration_minutes: number;
  break_duration_minutes: number;
  unpaid_break_minutes: number;
}

interface LeaveType {
  id: string;
  name: string;
  is_paid: boolean;
}

interface LeaveRequest {
  id: string;
  leave_type_name: string;
  from_date: string;
  to_date: string;
  is_half_day: boolean;
  total_days: number;
  reason: string;
  status: string;
  created_at: string;
}

interface Props {
  supabaseUrl: string;
  anonKey: string;
  sessionToken: string;
}

async function callAttendanceApi<T>(
  supabaseUrl: string,
  anonKey: string,
  token: string,
  action: string,
  data: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/admin-api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ...data, action }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json as T;
}

export function EmployeeAttendancePanel({ supabaseUrl, anonKey, sessionToken }: Props) {
  const [tab, setTab] = useState<'today' | 'history' | 'leave'>('today');
  const [record, setRecord] = useState<AttendanceRecord | null>(null);
  const [shift, setShift] = useState<ShiftInfo | null>(null);
  const [breaks, setBreaks] = useState<BreakSession[]>([]);
  const [activeBreak, setActiveBreak] = useState<BreakSession | null>(null);
  const [breakTypes, setBreakTypes] = useState<BreakType[]>([]);
  const [selectedBreakTypeId, setSelectedBreakTypeId] = useState('');
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Leave form state
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [leaveReason, setLeaveReason] = useState('');

  async function loadStatus() {
    try {
      const [statusRes, btRes] = await Promise.all([
        callAttendanceApi<{
          record: AttendanceRecord | null;
          shift: ShiftInfo | null;
          breaks: BreakSession[];
          activeBreak: BreakSession | null;
        }>(supabaseUrl, anonKey, sessionToken, 'employee_attendance_status'),
        callAttendanceApi<{ breakTypes: BreakType[] }>(supabaseUrl, anonKey, sessionToken, 'list_break_types'),
      ]);
      setRecord(statusRes.record);
      setShift(statusRes.shift);
      setBreaks(statusRes.breaks);
      setActiveBreak(statusRes.activeBreak);
      setBreakTypes(btRes.breakTypes);
      if (!selectedBreakTypeId && btRes.breakTypes[0]) {
        setSelectedBreakTypeId(btRes.breakTypes[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load attendance');
    }
  }

  async function loadHistory() {
    try {
      const res = await callAttendanceApi<{ records: AttendanceRecord[] }>(
        supabaseUrl,
        anonKey,
        sessionToken,
        'employee_attendance_history',
      );
      setHistory(res.records);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load history');
    }
  }

  async function loadLeave() {
    try {
      const [ltRes, lrRes] = await Promise.all([
        callAttendanceApi<{ leaveTypes: LeaveType[] }>(supabaseUrl, anonKey, sessionToken, 'list_leave_types'),
        callAttendanceApi<{ requests: LeaveRequest[] }>(supabaseUrl, anonKey, sessionToken, 'list_leave_requests'),
      ]);
      setLeaveTypes(ltRes.leaveTypes);
      setLeaveRequests(lrRes.requests);
      if (!leaveTypeId && ltRes.leaveTypes[0]) {
        setLeaveTypeId(ltRes.leaveTypes[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load leave data');
    }
  }

  useEffect(() => {
    void loadStatus();
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sessionToken]);

  useEffect(() => {
    if (tab === 'history') void loadHistory();
    if (tab === 'leave') void loadLeave();
  }, [tab]);

  async function runAction(fn: () => Promise<void>, successMsg: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await fn();
      setMessage(successMsg);
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  async function submitLeave(e: FormEvent) {
    e.preventDefault();
    await runAction(async () => {
      await callAttendanceApi(supabaseUrl, anonKey, sessionToken, 'apply_leave', {
        leave_type_id: leaveTypeId,
        from_date: fromDate,
        to_date: isHalfDay ? fromDate : toDate || fromDate,
        is_half_day: isHalfDay,
        reason: leaveReason,
      });
      setLeaveReason('');
      await loadLeave();
    }, 'Leave request submitted');
  }

  const isCheckedIn = Boolean(record?.check_in_at && !record?.check_out_at);
  const isCompleted = Boolean(record?.check_in_at && record?.check_out_at);
  const activeBreakSeconds = activeBreak ? Math.max(0, Math.floor((nowMs - Date.parse(activeBreak.start_at)) / 1000)) : 0;
  const completedBreakMinutes = breaks.reduce((sum, b) => sum + (b.end_at ? b.duration_minutes : 0), 0);
  const totalBreakMinutes = completedBreakMinutes + Math.floor(activeBreakSeconds / 60);
  const allowedBreakMinutes = shift?.break_duration_minutes ?? 60;
  const remainingBreakMinutes = Math.max(0, allowedBreakMinutes - totalBreakMinutes);

  const elapsedWorkMinutes = record?.check_in_at
    ? Math.max(0, Math.floor(((record.check_out_at ? Date.parse(record.check_out_at) : nowMs) - Date.parse(record.check_in_at)) / 60000))
    : 0;
  const expectedMinutes = shift ? Math.max(0, shift.scheduled_duration_minutes - shift.unpaid_break_minutes) : 480;
  const remainingWorkMinutes = Math.max(0, expectedMinutes - elapsedWorkMinutes);

  return (
    <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Attendance, Breaks & Leave</h3>
          <p className="text-xs text-slate-400">
            Assigned Shift: {shift ? `${shift.name} (${formatTime12h(shift.start_time)} - ${formatTime12h(shift.end_time)})` : 'Day Shift'}
          </p>
        </div>
        <div className="flex gap-1">
          {(['today', 'history', 'leave'] as const).map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                tab === t ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="mt-3 rounded-lg bg-rose-950/60 px-3 py-2 text-xs text-rose-300">{error}</div>}
      {message && <div className="mt-3 rounded-lg bg-emerald-950/60 px-3 py-2 text-xs text-emerald-300">{message}</div>}

      {tab === 'today' && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-400">Status</div>
              <div className="mt-1 text-sm font-semibold">
                {activeBreak ? 'On Break' : isCheckedIn ? 'Checked In' : isCompleted ? 'Checked Out' : 'Not Checked In'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-400">Worked / Remaining</div>
              <div className="mt-1 text-sm font-semibold">
                {formatMinutes(elapsedWorkMinutes)} / {formatMinutes(remainingWorkMinutes)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-400">Break Used / Left</div>
              <div className="mt-1 text-sm font-semibold">
                {formatMinutes(totalBreakMinutes)} / {formatMinutes(remainingBreakMinutes)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-400">Check-In / Out</div>
              <div className="mt-1 text-xs font-medium">
                {formatTime12h(record?.check_in_at)} · {formatTime12h(record?.check_out_at)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isCheckedIn && !isCompleted && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => callAttendanceApi(supabaseUrl, anonKey, sessionToken, 'employee_check_in'), 'Checked in successfully')}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Check In
              </button>
            )}
            {isCheckedIn && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => callAttendanceApi(supabaseUrl, anonKey, sessionToken, 'employee_check_out'), 'Checked out successfully')}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                Check Out
              </button>
            )}
            {isCheckedIn && !activeBreak && (
              <div className="flex items-center gap-2">
                <select
                  value={selectedBreakTypeId}
                  onChange={e => setSelectedBreakTypeId(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                >
                  {breakTypes.map(bt => (
                    <option key={bt.id} value={bt.id}>
                      {bt.name} ({bt.is_paid ? 'Paid' : 'Unpaid'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => callAttendanceApi(supabaseUrl, anonKey, sessionToken, 'employee_start_break', { break_type_id: selectedBreakTypeId }),
                      'Break started',
                    )
                  }
                  className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  Start Break
                </button>
              </div>
            )}
            {activeBreak && (
              <div className="flex items-center gap-3">
                <span className="rounded-lg bg-amber-950/70 px-3 py-1.5 text-xs font-semibold text-amber-300">
                  {activeBreak.break_type_name}: {Math.floor(activeBreakSeconds / 60)}m {activeBreakSeconds % 60}s
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => callAttendanceApi(supabaseUrl, anonKey, sessionToken, 'employee_end_break'), 'Break ended')}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  End Break
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="mt-4 max-h-64 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2">Date</th>
                <th className="py-2">Shift</th>
                <th className="py-2">In</th>
                <th className="py-2">Out</th>
                <th className="py-2">Net</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.id} className="border-b border-slate-800/60">
                  <td className="py-2">{h.attendance_date}</td>
                  <td className="py-2">{h.shift_name_snapshot || '—'}</td>
                  <td className="py-2">{formatTime12h(h.check_in_at)}</td>
                  <td className="py-2">{formatTime12h(h.check_out_at)}</td>
                  <td className="py-2">{formatMinutes(h.net_minutes)}</td>
                  <td className="py-2 capitalize">{h.status.replace('_', ' ')}</td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-400">No attendance records yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'leave' && (
        <div className="mt-4 space-y-4">
          <form onSubmit={submitLeave} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <select
              value={leaveTypeId}
              onChange={e => setLeaveTypeId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              required
            >
              {leaveTypes.map(lt => (
                <option key={lt.id} value={lt.id}>{lt.name}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={isHalfDay} onChange={e => setIsHalfDay(e.target.checked)} />
              Half-day leave
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={e => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              required
            />
            {!isHalfDay && (
              <input
                type="date"
                value={toDate}
                onChange={e => setToDate(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
            )}
            <input
              type="text"
              placeholder="Leave reason"
              value={leaveReason}
              onChange={e => setLeaveReason(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 sm:col-span-2"
              required
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50 sm:col-span-2"
            >
              Apply for Leave
            </button>
          </form>

          <div className="max-h-40 overflow-y-auto">
            {leaveRequests.map(lr => (
              <div key={lr.id} className="flex items-center justify-between border-b border-slate-800/60 py-2 text-xs">
                <div>
                  <span className="font-medium">{lr.leave_type_name}</span> · {lr.from_date} to {lr.to_date} ({lr.total_days}d)
                </div>
                <span className="capitalize text-slate-300">{lr.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
