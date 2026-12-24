import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Calendar, Check, Clock, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { api, type User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, ConfirmDialog, EmptyState, LoadingState, Modal, PanelHeader, SearchInput, SegmentedControl } from '../components';
import { formatMinutes, formatTime12h, getLocalDateString } from '../formatters';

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
  timezone?: string;
  employees: User[];
  initialTab?: 'shifts' | 'assignments' | 'holidays';
  onSelectEmployee?: (user: User, date?: string) => void;
}

export function WorkSchedulePage({
  token,
  organizationId,
  timezone = 'Asia/Kolkata',
  employees,
  initialTab = 'shifts',
  onSelectEmployee,
}: Props) {
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const [tab, setTab] = useState<'shifts' | 'assignments' | 'holidays'>(initialTab);
  const [shifts, setShifts] = useState<WorkShift[]>([]);
  const [assignments, setAssignments] = useState<ShiftAssignment[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftError, setShiftError] = useState('');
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

  // Confirm dialogs
  const [confirmRemoveAssignment, setConfirmRemoveAssignment] = useState<ShiftAssignment | null>(null);
  const [confirmDeleteHoliday, setConfirmDeleteHoliday] = useState<Holiday | null>(null);

  // Assignment form
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [empSearch, setEmpSearch] = useState('');
  const [assignmentSearch, setAssignmentSearch] = useState('');
  const [assignmentShiftFilter, setAssignmentShiftFilter] = useState('all');
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [editAssignmentShiftId, setEditAssignmentShiftId] = useState('');
  const [editAssignmentFrom, setEditAssignmentFrom] = useState('');
  const [editAssignmentTo, setEditAssignmentTo] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [assignShiftId, setAssignShiftId] = useState('');
  const [effectiveFrom] = useState(() => getLocalDateString(new Date(), timezone));
  const [effectiveTo] = useState('');

  // Holiday form
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayType, setHolidayType] = useState('public');

  const filteredAssignments = useMemo(() => {
    const q = assignmentSearch.trim().toLowerCase();
    return assignments.filter(a => {
      if (assignmentShiftFilter !== 'all' && a.shift_id !== assignmentShiftFilter) return false;
      if (!q) return true;
      const name = (a.user?.name || a.user_id).toLowerCase();
      const email = (a.user?.email || '').toLowerCase();
      const shiftName = (a.shift?.name || '').toLowerCase();
      return name.includes(q) || email.includes(q) || shiftName.includes(q);
    });
  }, [assignments, assignmentSearch, assignmentShiftFilter]);

  const assignmentPage = useTablePage(filteredAssignments, tab, assignmentSearch, assignmentShiftFilter);
  const holidayPage = useTablePage(holidays, tab);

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
    if (saving) return;
    const trimmedName = (editingShift.name || '').trim();
    if (!trimmedName) {
      setShiftError('Enter a shift name.');
      return;
    }
    setSaving(true);
    setShiftError('');
    setSuccess('');
    try {
      await api('save_shift', token, { ...editingShift, name: trimmedName, organization_id: organizationId });
      setShiftModalOpen(false);
      setSuccess('Shift saved successfully.');
      await loadAll();
    } catch (e) {
      setShiftError(e instanceof Error ? e.message : 'Failed to save shift');
    } finally {
      setSaving(false);
    }
  }

  async function assignShift(e: FormEvent) {
    e.preventDefault();
    if (saving || selectedUserIds.length === 0) return;
    setSaving(true);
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
    } finally {
      setSaving(false);
    }
  }

  async function saveHoliday(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmed = holidayName.trim();
    if (!trimmed) {
      setError('Enter a holiday name.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('save_holiday', token, {
        organization_id: organizationId,
        holiday_date: holidayDate,
        name: trimmed,
        holiday_type: holidayType,
      });
      setHolidayDate('');
      setHolidayName('');
      setSuccess('Holiday added.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save holiday');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveAssignment() {
    if (!confirmRemoveAssignment || saving) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('delete_shift_assignment', token, { id: confirmRemoveAssignment.id, organization_id: organizationId });
      setConfirmRemoveAssignment(null);
      setSuccess('Shift assignment removed.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove shift assignment');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteHoliday() {
    if (!confirmDeleteHoliday || saving) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('delete_holiday', token, { id: confirmDeleteHoliday.id, organization_id: organizationId });
      setConfirmDeleteHoliday(null);
      setSuccess('Holiday deleted.');
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete holiday');
    } finally {
      setSaving(false);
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

      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}

      {tab === 'shifts' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setShiftError('');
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

          {loading && shifts.length === 0 ? (
            <LoadingState message="Loading shifts…" />
          ) : shifts.length === 0 ? (
            <EmptyState title="No shifts configured" description="Create your first work shift." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {shifts.map(s => (
                <div key={s.id} className="panel">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Clock size={15} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                        <h4 className="m-0 font-semibold wrap-anywhere">{s.name}</h4>
                      </div>
                      <p className="mt-1 mb-0 text-xs muted tabular">
                        {formatTime12h(s.start_time, timezone)} – {formatTime12h(s.end_time, timezone)} ({formatMinutes(s.scheduled_duration_minutes)})
                      </p>
                    </div>
                    {s.is_default && <Badge tone="accent">Default</Badge>}
                  </div>
                  <div className="space-y-1 text-xs muted">
                    <div>Break: {formatMinutes(s.break_duration_minutes)} (Unpaid: {formatMinutes(s.unpaid_break_minutes)}, Paid: {formatMinutes(s.paid_break_minutes)})</div>
                    <div>Grace: Late {s.late_grace_minutes}m · Early {s.early_departure_grace_minutes}m</div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => { setShiftError(''); setEditingShift(s); setShiftModalOpen(true); }}
                      className="btn btn-secondary btn-sm"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'assignments' && (
        <div className="space-y-4">
          <form onSubmit={assignShift} className="panel">
            <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Users size={15} aria-hidden="true" /> Assign Shift to Employees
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
                  className="shift-employee-list"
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
                          className="shift-employee-option"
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
                  <select
                    id="shift-assignment"
                    value={assignShiftId}
                    onChange={e => setAssignShiftId(e.target.value)}
                    className="select"
                    disabled={saving}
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
                  disabled={saving || selectedUserIds.length === 0 || !assignShiftId}
                >
                  {saving ? 'Assigning…' : `Assign Shift${selectedUserIds.length > 0 ? ` (${selectedUserIds.length})` : ''}`}
                </button>
              </div>
            </div>
          </form>

          {assignments.length > 0 && (
            <div className="toolbar">
              <SearchInput
                value={assignmentSearch}
                onChange={setAssignmentSearch}
                placeholder="Search assigned employees…"
                ariaLabel="Search shift assignments"
                className="toolbar-grow"
              />
              <select
                aria-label="Filter by shift"
                value={assignmentShiftFilter}
                onChange={e => setAssignmentShiftFilter(e.target.value)}
                className="select toolbar-select"
              >
                <option value="all">All Shifts</option>
                {shifts.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}

          {loading && assignments.length === 0 ? (
            <LoadingState message="Loading shift assignments…" />
          ) : !error && filteredAssignments.length === 0 ? (
            <EmptyState
              title={assignments.length ? 'No matching shift assignments' : 'No shift assignments'}
              description={assignments.length ? 'Try adjusting your search or shift filter.' : 'Assign employees to a shift above.'}
            />
          ) : (
            <TableFrame label="Shift assignments" pagination={assignmentPage}>
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Shift</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {assignmentPage.items.map(a => {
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
                        <td className="actions-col">
                          {isEditing ? (
                            <div className="inline-flex items-center justify-end gap-1">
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
                            <div className="inline-flex items-center justify-end gap-1">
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
                                onClick={() => setConfirmRemoveAssignment(a)}
                                className="btn btn-danger btn-icon btn-sm"
                                aria-label="Remove shift assignment"
                                title="Remove shift assignment"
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
            </TableFrame>
          )}
        </div>
      )}

      {tab === 'holidays' && (
        <div className="space-y-4">
          <form onSubmit={saveHoliday} className="panel">
            <div className="report-filters">
              <div className="field">
                <label htmlFor="holiday-date" className="field-label">Date <span className="required-mark" aria-hidden="true">*</span></label>
                <input id="holiday-date" type="date" value={holidayDate} onChange={e => setHolidayDate(e.target.value)} className="input" disabled={saving} required />
              </div>
              <div className="field">
                <label htmlFor="holiday-name" className="field-label">Holiday Name <span className="required-mark" aria-hidden="true">*</span></label>
                <input id="holiday-name" type="text" value={holidayName} onChange={e => setHolidayName(e.target.value)} placeholder="e.g. Republic Day" className="input" disabled={saving} required />
              </div>
              <div className="field">
                <label htmlFor="holiday-type" className="field-label">Type</label>
                <select id="holiday-type" value={holidayType} onChange={e => setHolidayType(e.target.value)} className="select" disabled={saving}>
                  <option value="public">Public Holiday</option>
                  <option value="company">Company Holiday</option>
                </select>
              </div>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Adding…' : 'Add Holiday'}
              </button>
            </div>
          </form>

          {loading && holidays.length === 0 ? (
            <LoadingState message="Loading holidays…" />
          ) : !error && holidays.length === 0 ? (
            <EmptyState title="No holidays configured" description="Add organisation or public holidays above." />
          ) : (
            <TableFrame label="Holidays" pagination={holidayPage}>
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Holiday</th>
                    <th>Type</th>
                    <th className="actions-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {holidayPage.items.map(h => (
                    <tr key={h.id}>
                      <td className="font-medium tabular"><Calendar size={13} className="mr-1.5 inline" aria-hidden="true" />{h.holiday_date}</td>
                      <td>{h.name}</td>
                      <td className="capitalize"><Badge tone="accent">{h.holiday_type}</Badge></td>
                      <td className="actions-col">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHoliday(h)}
                          className="btn btn-danger btn-sm"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
        </div>
      )}

      <Modal open={shiftModalOpen} onClose={() => { if (!saving) setShiftModalOpen(false); }} title={editingShift.id ? 'Edit Shift' : 'Create Shift'}>
        <form onSubmit={saveShift} className="space-y-3 text-xs">
          {shiftError && <AlertBanner tone="error">{shiftError}</AlertBanner>}
          <div className="field">
            <label htmlFor="shift-name" className="field-label">Shift Name <span className="required-mark" aria-hidden="true">*</span></label>
            <input
              id="shift-name"
              type="text"
              value={editingShift.name || ''}
              onChange={e => setEditingShift({ ...editingShift, name: e.target.value })}
              className="input"
              maxLength={80}
              disabled={saving}
              required
            />
          </div>
          <div className="fields-grid">
            <div className="field">
              <label htmlFor="shift-start" className="field-label">Start Time <span className="required-mark" aria-hidden="true">*</span></label>
              <input
                id="shift-start"
                type="time"
                value={(editingShift.start_time || '10:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, start_time: e.target.value })}
                className="input tabular"
                disabled={saving}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="shift-end" className="field-label">End Time <span className="required-mark" aria-hidden="true">*</span></label>
              <input
                id="shift-end"
                type="time"
                value={(editingShift.end_time || '19:30').slice(0, 5)}
                onChange={e => setEditingShift({ ...editingShift, end_time: e.target.value })}
                className="input tabular"
                disabled={saving}
                required
              />
            </div>
          </div>
          <div className="fields-grid">
            <div className="field">
              <label htmlFor="shift-duration" className="field-label">Scheduled Duration (mins)</label>
              <input
                id="shift-duration"
                type="number"
                min={60}
                max={1440}
                value={editingShift.scheduled_duration_minutes ?? 540}
                onChange={e => setEditingShift({ ...editingShift, scheduled_duration_minutes: Number(e.target.value) })}
                className="input tabular"
                disabled={saving}
              />
            </div>
            <div className="field">
              <label htmlFor="shift-break" className="field-label">Unpaid Break (mins)</label>
              <input
                id="shift-break"
                type="number"
                min={0}
                max={240}
                value={editingShift.unpaid_break_minutes ?? 60}
                onChange={e => setEditingShift({ ...editingShift, unpaid_break_minutes: Number(e.target.value) })}
                className="input tabular"
                disabled={saving}
              />
            </div>
          </div>
          <div className="sa-modal-footer">
            <button type="button" disabled={saving} onClick={() => setShiftModalOpen(false)} className="btn btn-secondary btn-sm">Cancel</button>
            <button type="submit" disabled={saving} className="btn btn-primary btn-sm">{saving ? 'Saving…' : 'Save Shift'}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmRemoveAssignment)}
        onClose={() => { if (!saving) setConfirmRemoveAssignment(null); }}
        onConfirm={() => void handleRemoveAssignment()}
        title="Remove Shift Assignment"
        confirmLabel="Remove Assignment"
        tone="danger"
        busy={saving}
        description={
          confirmRemoveAssignment ? (
            <>
              Remove the shift assignment for{' '}
              <strong>{confirmRemoveAssignment.user?.name || confirmRemoveAssignment.user_id}</strong> (
              {confirmRemoveAssignment.shift?.name || 'current shift'})?
            </>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteHoliday)}
        onClose={() => { if (!saving) setConfirmDeleteHoliday(null); }}
        onConfirm={() => void handleDeleteHoliday()}
        title="Delete Holiday"
        confirmLabel="Delete Holiday"
        tone="danger"
        busy={saving}
        description={
          confirmDeleteHoliday ? (
            <>
              Delete holiday <strong>{confirmDeleteHoliday.name}</strong> ({confirmDeleteHoliday.holiday_date})?
            </>
          ) : null
        }
      />
    </div>
  );
}
