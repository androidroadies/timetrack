import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, Clock, Plus, Trash2, Users } from 'lucide-react';
import { api, type User } from '../api';
import { AlertBanner, Badge, EmptyState, Modal, PanelHeader } from '../components';

interface WorkShift {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  scheduled_duration_minutes: number;
  break_duration_minutes: number;
  paid_break_minutes: number;
  unpaid_break_minutes: number;
  late_grace_minutes: number;
  early_departure_grace_minutes: number;
  working_days: string[];
  is_default: boolean;
}

interface ShiftAssignment {
  id: string;
  user_id: string;
  shift_id: string;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
  shift?: WorkShift;
  user?: { user_id: string; name: string; email: string; department?: string };
}

interface Holiday {
  id: string;
  holiday_date: string;
  name: string;
  holiday_type: string;
  is_optional: boolean;
}

interface Props {
  token: string;
  organizationId?: string | null;
  employees: User[];
  initialTab?: 'shifts' | 'assignments' | 'holidays';
}

function formatTime12h(timeStr: string) {
  const [hhStr, mmStr] = timeStr.split(':');
  let hh = Number(hhStr);
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${String(hh).padStart(2, '0')}:${mmStr} ${ampm}`;
}

export function WorkSchedulePage({ token, organizationId, employees, initialTab = 'shifts' }: Props) {
  const [tab, setTab] = useState<'shifts' | 'assignments' | 'holidays'>(initialTab);
  const [shifts, setShifts] = useState<WorkShift[]>([]);
  const [assignments, setAssignments] = useState<ShiftAssignment[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<Partial<WorkShift>>({
    name: '',
    start_time: '10:30',
    end_time: '19:30',
    scheduled_duration_minutes: 540,
    break_duration_minutes: 60,
    paid_break_minutes: 0,
    unpaid_break_minutes: 60,
    late_grace_minutes: 15,
    early_departure_grace_minutes: 15,
    working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    is_default: false,
  });

  // Assignment form
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [assignShiftId, setAssignShiftId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [effectiveTo, setEffectiveTo] = useState('');

  // Holiday form
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayType, setHolidayType] = useState('public');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [sRes, aRes, hRes] = await Promise.all([
        api<{ shifts: WorkShift[] }>('list_shifts', token, { organization_id: organizationId }),
        api<{ assignments: ShiftAssignment[] }>('list_shift_assignments', token, { organization_id: organizationId }),
        api<{ holidays: Holiday[] }>('list_holidays', token, { organization_id: organizationId }),
      ]);
      setShifts(sRes.shifts);
      setAssignments(aRes.assignments);
      setHolidays(hRes.holidays);
      if (!assignShiftId && sRes.shifts[0]) setAssignShiftId(sRes.shifts[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load work schedule');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [token, organizationId]);

  async function saveShift(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('save_shift', token, { ...editingShift, organization_id: organizationId });
      setShiftModalOpen(false);
      setSuccess('Shift saved successfully.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save shift');
    }
  }

  async function assignShift(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('assign_shift', token, {
        organization_id: organizationId,
        user_ids: selectedUserIds,
        shift_id: assignShiftId,
        effective_from: effectiveFrom,
        effective_to: effectiveTo || null,
      });
      setSelectedUserIds([]);
      setSuccess('Shift assigned successfully.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to assign shift');
    }
  }

  async function saveHoliday(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('save_holiday', token, {
        organization_id: organizationId,
        holiday_date: holidayDate,
        name: holidayName,
        holiday_type: holidayType,
      });
      setHolidayDate('');
      setHolidayName('');
      setSuccess('Holiday added.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save holiday');
    }
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Work Schedule Management"
        subtitle="Configure shifts, employee shift assignments, and organization holidays."
        actions={
          <div className="flex gap-2">
            {(['shifts', 'assignments', 'holidays'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                  tab === t ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-700'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        }
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}

      {tab === 'shifts' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setEditingShift({
                  name: '',
                  start_time: '10:30',
                  end_time: '19:30',
                  scheduled_duration_minutes: 540,
                  break_duration_minutes: 60,
                  paid_break_minutes: 0,
                  unpaid_break_minutes: 60,
                  late_grace_minutes: 15,
                  early_departure_grace_minutes: 15,
                  working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
                  is_default: false,
                });
                setShiftModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Plus size={14} /> Create Custom Shift
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {shifts.map(s => (
              <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <Clock size={15} className="text-blue-500" />
                      <h4 className="font-semibold">{s.name}</h4>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {formatTime12h(s.start_time)} – {formatTime12h(s.end_time)} ({Math.round(s.scheduled_duration_minutes / 60)}h)
                    </p>
                  </div>
                  {s.is_default && <Badge tone="accent">Default</Badge>}
                </div>
                <div className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <div>Break: {s.break_duration_minutes}m (Unpaid: {s.unpaid_break_minutes}m, Paid: {s.paid_break_minutes}m)</div>
                  <div>Grace: Late {s.late_grace_minutes}m · Early {s.early_departure_grace_minutes}m</div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setEditingShift(s); setShiftModalOpen(true); }}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
          {!loading && shifts.length === 0 && <EmptyState title="No shifts configured" description="Create your first work shift." />}
        </div>
      )}

      {tab === 'assignments' && (
        <div className="space-y-4">
          <form onSubmit={assignShift} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Users size={15} /> Assign Shift to Employees
            </h4>
            <div className="grid gap-3 md:grid-cols-4">
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium">Employees (hold Ctrl/Cmd for multiple)</label>
                <select
                  multiple
                  value={selectedUserIds}
                  onChange={e => setSelectedUserIds(Array.from(e.target.selectedOptions, o => o.value))}
                  className="h-28 w-full rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  required
                >
                  {employees.filter(u => u.role === 'employee').map(emp => (
                    <option key={emp.user_id} value={emp.user_id}>{emp.name} ({emp.email})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="block text-xs font-medium">Shift</label>
                <select
                  value={assignShiftId}
                  onChange={e => setAssignShiftId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  required
                >
                  {shifts.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <label className="block text-xs font-medium">Effective From</label>
                <input
                  type="date"
                  value={effectiveFrom}
                  onChange={e => setEffectiveFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="block text-xs font-medium">Effective To (optional)</label>
                <input
                  type="date"
                  value={effectiveTo}
                  onChange={e => setEffectiveTo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="mt-4 w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  Assign Shift
                </button>
              </div>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Shift</th>
                  <th className="p-3">Effective From</th>
                  <th className="p-3">Effective To</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map(a => (
                  <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{a.user?.name || a.user_id}</td>
                    <td className="p-3">{a.shift?.name || '—'}</td>
                    <td className="p-3">{a.effective_from}</td>
                    <td className="p-3">{a.effective_to || 'Ongoing'}</td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await api('delete_shift_assignment', token, { id: a.id, organization_id: organizationId });
                          await loadAll();
                        }}
                        className="text-rose-600 hover:underline"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'holidays' && (
        <div className="space-y-4">
          <form onSubmit={saveHoliday} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <label className="mb-1 block text-xs font-medium">Date</label>
              <input type="date" value={holidayDate} onChange={e => setHolidayDate(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            </div>
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium">Holiday Name</label>
              <input type="text" value={holidayName} onChange={e => setHolidayName(e.target.value)} placeholder="e.g. Republic Day" className="w-full rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Type</label>
              <select value={holidayType} onChange={e => setHolidayType(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs dark:border-slate-700 dark:bg-slate-950">
                <option value="public">Public Holiday</option>
                <option value="company">Company Holiday</option>
              </select>
            </div>
            <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500">
              Add Holiday
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Holiday</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {holidays.map(h => (
                  <tr key={h.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium"><Calendar size={13} className="mr-1 inline" />{h.holiday_date}</td>
                    <td className="p-3">{h.name}</td>
                    <td className="p-3 capitalize">{h.holiday_type}</td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await api('delete_holiday', token, { id: h.id, organization_id: organizationId });
                          await loadAll();
                        }}
                        className="text-rose-600 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={shiftModalOpen} onClose={() => setShiftModalOpen(false)} title={editingShift.id ? 'Edit Shift' : 'Create Shift'}>
        <form onSubmit={saveShift} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">Shift Name</label>
            <input
              type="text"
              value={editingShift.name || ''}
              onChange={e => setEditingShift({ ...editingShift, name: e.target.value })}
              className="w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Start Time</label>
              <input
                type="time"
                value={(editingShift.start_time || '10:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, start_time: e.target.value })}
                className="w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">End Time</label>
              <input
                type="time"
                value={(editingShift.end_time || '19:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, end_time: e.target.value })}
                className="w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Scheduled Duration (mins)</label>
              <input
                type="number"
                value={editingShift.scheduled_duration_minutes ?? 540}
                onChange={e => setEditingShift({ ...editingShift, scheduled_duration_minutes: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Unpaid Break (mins)</label>
              <input
                type="number"
                value={editingShift.unpaid_break_minutes ?? 60}
                onChange={e => setEditingShift({ ...editingShift, unpaid_break_minutes: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShiftModalOpen(false)} className="rounded-lg border px-3 py-1.5">Cancel</button>
            <button type="submit" className="rounded-lg bg-blue-600 px-4 py-1.5 font-semibold text-white">Save Shift</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
