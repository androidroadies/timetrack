import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Calendar, Check, Clock, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { api, type User } from '../api';
import { AlertBanner, Badge, EmptyState, Modal, PanelHeader, SegmentedControl } from '../components';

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
  onSelectEmployee?: (user: User, date?: string) => void;
}

function formatTime12h(timeStr: string) {
  const [hhStr, mmStr] = timeStr.split(':');
  let hh = Number(hhStr);
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${String(hh).padStart(2, '0')}:${mmStr} ${ampm}`;
}

export function WorkSchedulePage({ token, organizationId, employees, initialTab = 'shifts', onSelectEmployee }: Props) {
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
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
  const [empSearch, setEmpSearch] = useState('');
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [editAssignmentShiftId, setEditAssignmentShiftId] = useState('');
  const [editAssignmentFrom, setEditAssignmentFrom] = useState('');
  const [editAssignmentTo, setEditAssignmentTo] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);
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
          <SegmentedControl
            ariaLabel="Work schedule view"
            options={[
              { value: 'shifts', label: 'Shifts' },
              { value: 'assignments', label: 'Assignments' },
              { value: 'holidays', label: 'Holidays' },
            ]}
            value={tab}
            onChange={setTab}
          />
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
              className="btn btn-primary btn-sm"
            >
              <Plus size={14} /> Create Custom Shift
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {shifts.map(s => (
              <div key={s.id} className="panel">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Clock size={15} className="shrink-0 text-[var(--accent-text)]" />
                      <h4 className="m-0 font-semibold wrap-anywhere">{s.name}</h4>
                    </div>
                    <p className="mt-1 mb-0 text-xs muted">
                      {formatTime12h(s.start_time)} – {formatTime12h(s.end_time)} ({Math.round(s.scheduled_duration_minutes / 60)}h)
                    </p>
                  </div>
                  {s.is_default && <Badge tone="accent">Default</Badge>}
                </div>
                <div className="space-y-1 text-xs muted">
                  <div>Break: {s.break_duration_minutes}m (Unpaid: {s.unpaid_break_minutes}m, Paid: {s.paid_break_minutes}m)</div>
                  <div>Grace: Late {s.late_grace_minutes}m · Early {s.early_departure_grace_minutes}m</div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => { setEditingShift(s); setShiftModalOpen(true); }}
                    className="btn btn-secondary btn-sm"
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
          <form onSubmit={assignShift} className="panel">
            <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Users size={15} /> Assign Shift to Employees
            </h4>
            <div className="grid gap-3 md:grid-cols-4">
              <div className="field md:col-span-2">
                <div className="flex items-center justify-between gap-2 mb-1 h-7">
                  <span className="field-label mb-0">
                    Employees {selectedUserIds.length > 0 ? `(${selectedUserIds.length} selected)` : ''}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        const q = empSearch.trim().toLowerCase();
                        const visible = employees
                          .filter(u => u.role === 'employee')
                          .filter(u => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
                          .map(u => u.user_id);
                        setSelectedUserIds(prev => Array.from(new Set([...prev, ...visible])));
                      }}
                    >
                      Select all
                    </button>
                    {selectedUserIds.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setSelectedUserIds([])}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="search"
                  className="input input-sm mb-1.5"
                  placeholder="Search employees by name or email…"
                  aria-label="Search employees to assign shift"
                  value={empSearch}
                  onChange={e => setEmpSearch(e.target.value)}
                />
                <div
                  className="border rounded-md p-1.5 max-h-36 overflow-y-auto space-y-1"
                  style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
                  role="group"
                  aria-label="Employees"
                >
                  {employees
                    .filter(u => u.role === 'employee')
                    .filter(u => {
                      const q = empSearch.trim().toLowerCase();
                      return !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                    })
                    .map(emp => {
                      const checked = selectedUserIds.includes(emp.user_id);
                      return (
                        <label
                          key={emp.user_id}
                          className="flex items-center gap-2 px-2 py-1 rounded cursor-pointer text-sm hover:bg-black/5 dark:hover:bg-white/5"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedUserIds(prev =>
                                checked ? prev.filter(id => id !== emp.user_id) : [...prev, emp.user_id],
                              );
                            }}
                          />
                          <span className="truncate">
                            {emp.name} <span className="muted text-xs">({emp.email})</span>
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
              <div className="md:col-span-2 space-y-3">
                <div className="field">
                  <div className="flex items-center h-7 mb-1">
                    <label htmlFor="shift-assignment" className="field-label mb-0">Shift</label>
                  </div>
                  <select id="shift-assignment"
                    value={assignShiftId}
                    onChange={e => setAssignShiftId(e.target.value)}
                    className="select"
                    required
                  >
                    {shifts.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm btn-full"
                  disabled={selectedUserIds.length === 0}
                >
                  Assign Shift{selectedUserIds.length > 0 ? ` (${selectedUserIds.length})` : ''}
                </button>
              </div>
            </div>
          </form>

          {!loading && !error && assignments.length === 0 ? <EmptyState title="No shift assignments" /> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Shift</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {assignments.map(a => {
                    const isEditing = editingAssignmentId === a.id;
                    return (
                      <tr key={a.id}>
                        <td className="font-medium">
                          {(() => {
                            const emp = employeeById.get(a.user_id);
                            return emp && onSelectEmployee ? (
                              <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp)}>
                                {a.user?.name || a.user_id}
                              </button>
                            ) : (
                              a.user?.name || a.user_id
                            );
                          })()}
                        </td>
                        <td>
                          {isEditing ? (
                            <select
                              className="select input-sm"
                              aria-label="New shift"
                              value={editAssignmentShiftId}
                              onChange={e => setEditAssignmentShiftId(e.target.value)}
                            >
                              {shifts.map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                          ) : (
                            a.shift?.name || '—'
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="btn btn-primary btn-icon btn-sm"
                                aria-label="Save shift change"
                                disabled={savingAssignment || !editAssignmentShiftId || !editAssignmentFrom}
                                onClick={async () => {
                                  setSavingAssignment(true);
                                  setError('');
                                  setSuccess('');
                                  try {
                                    await api('delete_shift_assignment', token, { id: a.id, organization_id: organizationId });
                                    await api('assign_shift', token, {
                                      organization_id: organizationId,
                                      user_ids: [a.user_id],
                                      shift_id: editAssignmentShiftId,
                                      effective_from: editAssignmentFrom,
                                      effective_to: editAssignmentTo || null,
                                    });
                                    setEditingAssignmentId(null);
                                    setSuccess('Shift updated.');
                                    await loadAll();
                                  } catch (err) {
                                    setError(err instanceof Error ? err.message : 'Failed to update shift');
                                  } finally {
                                    setSavingAssignment(false);
                                  }
                                }}
                              >
                                <Check size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-icon btn-sm"
                                aria-label="Cancel shift change"
                                disabled={savingAssignment}
                                onClick={() => setEditingAssignmentId(null)}
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="btn btn-secondary btn-icon btn-sm"
                                aria-label="Change shift"
                                title="Change shift"
                                onClick={() => {
                                  setEditingAssignmentId(a.id);
                                  setEditAssignmentShiftId(a.shift_id || shifts[0]?.id || '');
                                  setEditAssignmentFrom(a.effective_from);
                                  setEditAssignmentTo(a.effective_to || '');
                                }}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await api('delete_shift_assignment', token, { id: a.id, organization_id: organizationId });
                                  await loadAll();
                                }}
                                className="btn btn-danger btn-icon btn-sm"
                                aria-label="Remove shift assignment"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'holidays' && (
        <div className="space-y-4">
          <form onSubmit={saveHoliday} className="panel">
            <div className="report-filters">
              <div className="field">
                <label htmlFor="holiday-date" className="field-label">Date</label>
                <input id="holiday-date" type="date" value={holidayDate} onChange={e => setHolidayDate(e.target.value)} className="input" required />
              </div>
              <div className="field">
                <label htmlFor="holiday-name" className="field-label">Holiday Name</label>
                <input id="holiday-name" type="text" value={holidayName} onChange={e => setHolidayName(e.target.value)} placeholder="e.g. Republic Day" className="input" required />
              </div>
              <div className="field">
                <label htmlFor="holiday-type" className="field-label">Type</label>
                <select id="holiday-type" value={holidayType} onChange={e => setHolidayType(e.target.value)} className="select">
                  <option value="public">Public Holiday</option>
                  <option value="company">Company Holiday</option>
                </select>
              </div>
              <button type="submit" className="btn btn-primary btn-sm">
                Add Holiday
              </button>
            </div>
          </form>

          {!loading && !error && holidays.length === 0 ? <EmptyState title="No holidays configured" /> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Holiday</th>
                    <th>Type</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {holidays.map(h => (
                    <tr key={h.id}>
                      <td className="font-medium"><Calendar size={13} className="mr-1 inline" />{h.holiday_date}</td>
                      <td>{h.name}</td>
                      <td className="capitalize">{h.holiday_type}</td>
                      <td>
                        <button
                          type="button"
                          onClick={async () => {
                            await api('delete_holiday', token, { id: h.id, organization_id: organizationId });
                            await loadAll();
                          }}
                          className="btn btn-danger btn-sm"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal open={shiftModalOpen} onClose={() => setShiftModalOpen(false)} title={editingShift.id ? 'Edit Shift' : 'Create Shift'}>
        <form onSubmit={saveShift} className="space-y-3 text-xs">
          <div className="field">
            <label htmlFor="shift-name" className="field-label">Shift Name</label>
            <input id="shift-name"
              type="text"
              value={editingShift.name || ''}
              onChange={e => setEditingShift({ ...editingShift, name: e.target.value })}
              className="input"
              required
            />
          </div>
          <div className="fields-grid">
            <div className="field">
              <label htmlFor="shift-start" className="field-label">Start Time</label>
              <input id="shift-start"
                type="time"
                value={(editingShift.start_time || '10:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, start_time: e.target.value })}
                className="input"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="shift-end" className="field-label">End Time</label>
              <input id="shift-end"
                type="time"
                value={(editingShift.end_time || '19:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, end_time: e.target.value })}
                className="input"
                required
              />
            </div>
          </div>
          <div className="fields-grid">
            <div className="field">
              <label htmlFor="shift-duration" className="field-label">Scheduled Duration (mins)</label>
              <input id="shift-duration"
                type="number"
                value={editingShift.scheduled_duration_minutes ?? 540}
                onChange={e => setEditingShift({ ...editingShift, scheduled_duration_minutes: Number(e.target.value) })}
                className="input"
              />
            </div>
            <div className="field">
              <label htmlFor="shift-break" className="field-label">Unpaid Break (mins)</label>
              <input id="shift-break"
                type="number"
                value={editingShift.unpaid_break_minutes ?? 60}
                onChange={e => setEditingShift({ ...editingShift, unpaid_break_minutes: Number(e.target.value) })}
                className="input"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShiftModalOpen(false)} className="btn btn-secondary btn-sm">Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm">Save Shift</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
