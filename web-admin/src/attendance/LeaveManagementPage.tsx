import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarOff, Download, Pencil, Printer } from 'lucide-react';
import { api, type User } from '../api';
import { formatActionLabel } from '../audit';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, type BadgeTone, ConfirmDialog, EmptyState, LoadingState, Modal, PanelHeader, SearchInput, SegmentedControl } from '../components';
import { exportToCsv, exportToExcel, printReport } from './exportUtils';

interface LeaveType {
  id: string;
  name: string;
  code: string;
  is_paid: boolean;
  default_annual_quota: number;
  requires_approval: boolean;
}

interface LeaveRequest {
  id: string;
  user_id: string;
  leave_type_name: string;
  from_date: string;
  to_date: string;
  total_days: number;
  reason: string;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  remarks: string | null;
  user?: { name: string; email: string; department?: string };
}

interface Props {
  token: string;
  organizationId?: string | null;
  employees: User[];
  /** 'types' is a page of its own in the Settings menu. The other two are tabs of Leaves. */
  initialTab?: 'requests' | 'types' | 'report';
  /** Set on the Leave Report page, where the requests belong to the Leaves page. */
  onOpenRequests?: () => void;
  refreshKey?: number;
  onSelectEmployee?: (user: User, date?: string) => void;
}

const LEAVE_STATUS_TONE: Record<string, BadgeTone> = { pending: 'warning', approved: 'positive', rejected: 'danger' };

function leaveStatus(status: string): { label: string; tone: BadgeTone } {
  return { label: formatActionLabel(status), tone: LEAVE_STATUS_TONE[status] ?? 'neutral' };
}

export function LeaveManagementPage({ token, organizationId, employees, initialTab = 'requests', onOpenRequests, refreshKey, onSelectEmployee }: Props) {
  const employeeUsers = useMemo(() => employees.filter((u) => u.role === 'employee'), [employees]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const [tab, setTab] = useState<'requests' | 'types' | 'report'>(initialTab);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<LeaveRequest | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [success, setSuccess] = useState('');

  // Add leave on behalf of employee
  const [empId, setEmpId] = useState('');
  const [ltId, setLtId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('');

  // Edit leave type
  const [editingType, setEditingType] = useState<LeaveType | null>(null);
  const [typeName, setTypeName] = useState('');
  const [typePaid, setTypePaid] = useState(true);
  const [typeQuota, setTypeQuota] = useState('');
  const [typeError, setTypeError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [ltRes, lrRes] = await Promise.all([
        api<{ leaveTypes: LeaveType[] }>('list_leave_types', token, { organization_id: organizationId }),
        api<{ requests: LeaveRequest[] }>('list_leave_requests', token, { organization_id: organizationId }),
      ]);
      setLoadFailed(false);
      setLeaveTypes(ltRes.leaveTypes);
      setRequests(lrRes.requests);
      setLtId((cur) => (ltRes.leaveTypes.some((lt) => lt.id === cur) ? cur : (ltRes.leaveTypes[0]?.id ?? '')));
      setEmpId((cur) => (employeeUsers.some((u) => u.user_id === cur) ? cur : (employeeUsers[0]?.user_id ?? '')));
    } catch (e) {
      setLoadFailed(true);
      setError(e instanceof Error ? e.message : 'Failed to load leave data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [token, organizationId, refreshKey]);

  useEffect(() => {
    if (!empId && employeeUsers[0]) setEmpId(employeeUsers[0].user_id);
  }, [empId, employeeUsers]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (r.user?.name || r.user_id).toLowerCase().includes(q) ||
        r.leave_type_name.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
      );
    });
  }, [requests, search, statusFilter]);

  const pagination = useTablePage(filteredRequests, tab, search, statusFilter);

  async function review(id: string, status: 'approved' | 'rejected') {
    if (reviewingId) return;
    setReviewingId(id);
    setError('');
    setSuccess('');
    try {
      await api('review_leave', token, { id, status, organization_id: organizationId });
      setRejectTarget(null);
      setSuccess(`Leave request ${status}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update leave request');
    } finally {
      setReviewingId(null);
    }
  }

  async function addLeaveOnBehalf(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const effectiveTo = toDate || fromDate;
    if (effectiveTo < fromDate) {
      setError('End date must be on or after the start date.');
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError('Enter a reason for the leave.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      await api('apply_leave', token, {
        organization_id: organizationId,
        user_id: empId,
        leave_type_id: ltId,
        from_date: fromDate,
        to_date: effectiveTo,
        reason: trimmedReason,
        auto_approve: true,
      });
      setReason('');
      setFromDate('');
      setToDate('');
      setSuccess('Leave added and approved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add leave');
    } finally {
      setSubmitting(false);
    }
  }

  function startEditType(lt: LeaveType) {
    setEditingType(lt);
    setTypeName(lt.name);
    setTypePaid(lt.is_paid);
    setTypeQuota(String(lt.default_annual_quota));
    setTypeError('');
    setSuccess('');
  }

  async function saveType(e: FormEvent) {
    e.preventDefault();
    if (!editingType || submitting) return;
    const name = typeName.trim();
    if (!name) {
      setTypeError('Enter a leave type name.');
      return;
    }
    setSubmitting(true);
    setTypeError('');
    try {
      // The server finds the leave type by its code, and turns approval back on when requires_approval is left out.
      await api('save_leave_type', token, {
        organization_id: organizationId,
        code: editingType.code,
        name,
        is_paid: typePaid,
        default_annual_quota: Number(typeQuota),
        requires_approval: editingType.requires_approval,
      });
      setEditingType(null);
      setSuccess('Leave type updated.');
      await load();
    } catch (e) {
      setTypeError(e instanceof Error ? e.message : 'Failed to save leave type');
    } finally {
      setSubmitting(false);
    }
  }

  function exportLeaveRows() {
    return filteredRequests.map(r => [
      r.user?.name || r.user_id,
      r.user?.department || 'General',
      r.leave_type_name,
      r.from_date,
      r.to_date,
      r.total_days,
      r.reason,
      leaveStatus(r.status).label,
    ]);
  }

  const failedState = (<EmptyState
    title="Leave data could not be loaded"
    action={<button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>Try again</button>}
  />);

  return (
    <div className="space-y-4">
      <PanelHeader
        title={tab === 'types' ? 'Leave Types' : 'Leave Management'}
        subtitle={tab === 'types' ? 'The types of leave employees can request, and the yearly quota of each.' : 'Review leave requests and export leave reports.'}
        actions={tab !== 'types' && (
          <SegmentedControl
            ariaLabel="Leave management view"
            options={[
              { value: 'requests', label: 'Requests' },
              { value: 'report', label: 'Report' },
            ]}
            value={tab}
            onChange={next => { if (next === 'requests' && onOpenRequests) onOpenRequests(); else setTab(next); }}
          />
        )}
      />

      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}

      {tab === 'requests' && (
        <div className="space-y-4">
          <form onSubmit={addLeaveOnBehalf} className="panel">
            <div className="report-filters">
              <label className="field">
                <span className="field-label">Employee <span className="required-mark" aria-hidden="true">*</span></span>
                <select value={empId} onChange={e => setEmpId(e.target.value)} className="select" disabled={submitting} required>
                  {employeeUsers.map(emp => (
                    <option key={emp.user_id} value={emp.user_id}>{emp.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Leave Type <span className="required-mark" aria-hidden="true">*</span></span>
                <select value={ltId} onChange={e => setLtId(e.target.value)} className="select" disabled={submitting} required>
                  {leaveTypes.map(lt => <option key={lt.id} value={lt.id}>{lt.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">From Date <span className="required-mark" aria-hidden="true">*</span></span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={e => {
                    const next = e.target.value;
                    setFromDate(next);
                    if (toDate && next && toDate < next) setToDate(next);
                  }}
                  className="input"
                  disabled={submitting}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">To Date</span>
                <input
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={e => setToDate(e.target.value)}
                  className="input"
                  disabled={submitting}
                />
              </label>
              <label className="field">
                <span className="field-label">Reason <span className="required-mark" aria-hidden="true">*</span></span>
                <input type="text" value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason for leave…" className="input" disabled={submitting} required />
              </label>
              <button type="submit" className="btn btn-primary" disabled={submitting || employeeUsers.length === 0 || leaveTypes.length === 0}>
                {submitting ? 'Adding…' : 'Add Approved Leave'}
              </button>
            </div>
          </form>

          {requests.length > 0 && (
            <div className="toolbar">
              <SearchInput value={search} onChange={setSearch} placeholder="Search employee, type, or reason…" className="toolbar-grow" />
              <select aria-label="Filter leave status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="select toolbar-select">
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          )}

          {loading ? <LoadingState message="Loading leave requests…" /> : loadFailed && requests.length === 0 ? failedState : filteredRequests.length === 0 ? (
            <EmptyState icon={<CalendarOff size={22} />} title="No leave requests" description={requests.length ? 'Try clearing your search or status filter.' : undefined} />
          ) : (
            <TableFrame label="Leave requests" pagination={pagination}>
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Dates</th>
                    <th className="num">Days</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.items.map(r => (
                    <tr key={r.id}>
                      <td className="font-medium">
                        {(() => {
                          const emp = employeeById.get(r.user_id);
                          return emp && onSelectEmployee ? (
                            <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp)}>
                              {r.user?.name || r.user_id}
                            </button>
                          ) : (
                            <span className="cell-text">{r.user?.name || r.user_id}</span>
                          );
                        })()}
                      </td>
                      <td>{r.leave_type_name}</td>
                      <td className="tabular">{r.from_date} – {r.to_date}</td>
                      <td className="num">{r.total_days}</td>
                      <td className="table-wrap-cell">{r.reason}</td>
                      <td>
                        <Badge tone={leaveStatus(r.status).tone} dot>{leaveStatus(r.status).label}</Badge>
                      </td>
                      <td className="actions-col">
                        {r.status === 'pending' ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <button type="button" disabled={reviewingId === r.id} onClick={() => void review(r.id, 'approved')} className="btn btn-primary btn-sm">Approve</button>
                            <button type="button" disabled={reviewingId === r.id} onClick={() => setRejectTarget(r)} className="btn btn-danger btn-sm">Reject</button>
                          </div>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
        </div>
      )}

      {tab === 'types' && (
        loading ? <LoadingState message="Loading leave types…" /> : loadFailed && leaveTypes.length === 0 ? failedState : leaveTypes.length === 0 ? (
          <EmptyState icon={<CalendarOff size={22} />} title="No leave types configured" />
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {leaveTypes.map(lt => (
              <div key={lt.id} className="panel flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold wrap-anywhere">{lt.name}</span>
                    <Badge tone={lt.is_paid ? 'positive' : 'neutral'}>{lt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                  </div>
                  <p className="mt-1 text-xs muted">Default Annual Quota: {lt.default_annual_quota} days</p>
                </div>
                <div className="flex justify-end">
                  <button type="button" onClick={() => startEditType(lt)} disabled={submitting} className="btn btn-secondary btn-sm" aria-label={`Edit ${lt.name}`}>
                    <Pencil size={13} aria-hidden="true" /> Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'report' && (
        <div className="space-y-3">
          <p className="print-only">
            {statusFilter === 'all' ? 'All statuses' : leaveStatus(statusFilter).label} · {filteredRequests.length} leave requests
          </p>
          <div className="toolbar">
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee, type, or reason…" className="toolbar-grow" />
            <select aria-label="Filter leave report status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="select toolbar-select">
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <div className="ml-auto flex flex-wrap gap-2">
              <button
                type="button"
                disabled={filteredRequests.length === 0}
                onClick={() =>
                  exportToCsv(
                    'leave-report.csv',
                    ['Employee', 'Department', 'Leave Type', 'From', 'To', 'Days', 'Reason', 'Status'],
                    exportLeaveRows(),
                  )
                }
                className="btn btn-secondary btn-sm"
              >
                <Download size={13} /> Export CSV
              </button>
              <button
                type="button"
                disabled={filteredRequests.length === 0}
                onClick={() =>
                  exportToExcel(
                    'leave-report.xls',
                    'Leave Report',
                    ['Employee', 'Department', 'Leave Type', 'From', 'To', 'Days', 'Reason', 'Status'],
                    exportLeaveRows(),
                  )
                }
                className="btn btn-secondary btn-sm"
              >
                <Download size={13} /> Excel
              </button>
              <button type="button" disabled={filteredRequests.length === 0} onClick={printReport} className="btn btn-secondary btn-sm">
                <Printer size={13} /> Print / PDF
              </button>
            </div>
          </div>

          {loading ? <LoadingState message="Loading leave requests…" /> : loadFailed && requests.length === 0 ? failedState : filteredRequests.length === 0 ? (
            <EmptyState icon={<CalendarOff size={22} />} title="No leave requests" description={requests.length ? 'Try adjusting your search or status filter.' : undefined} />
          ) : (
            <TableFrame label="Leave report" pagination={pagination}>
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Leave Type</th>
                    <th>From</th>
                    <th>To</th>
                    <th className="num">Days</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.items.map(r => (
                    <tr key={r.id}>
                      <td className="font-medium">
                        {(() => {
                          const emp = employeeById.get(r.user_id);
                          return emp && onSelectEmployee ? (
                            <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp)}>
                              {r.user?.name || r.user_id}
                            </button>
                          ) : (
                            <span className="cell-text">{r.user?.name || r.user_id}</span>
                          );
                        })()}
                      </td>
                      <td>{r.user?.department || 'General'}</td>
                      <td>{r.leave_type_name}</td>
                      <td className="tabular">{r.from_date}</td>
                      <td className="tabular">{r.to_date}</td>
                      <td className="num">{r.total_days}</td>
                      <td>
                        <Badge tone={leaveStatus(r.status).tone} dot>{leaveStatus(r.status).label}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
        </div>
      )}

      <Modal open={Boolean(editingType)} onClose={() => { if (!submitting) setEditingType(null); }} title="Edit Leave Type">
        <form onSubmit={saveType} className="space-y-3 text-xs">
          {typeError && <AlertBanner tone="error">{typeError}</AlertBanner>}
          <div className="field">
            <label htmlFor="leave-type-name" className="field-label">Leave Type Name <span className="required-mark" aria-hidden="true">*</span></label>
            <input
              id="leave-type-name"
              type="text"
              value={typeName}
              onChange={e => setTypeName(e.target.value)}
              className="input"
              maxLength={80}
              disabled={submitting}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="leave-type-quota" className="field-label">Default Annual Quota (days) <span className="required-mark" aria-hidden="true">*</span></label>
            <input
              id="leave-type-quota"
              type="number"
              min={0}
              max={365}
              step={0.5}
              value={typeQuota}
              onChange={e => setTypeQuota(e.target.value)}
              className="input tabular"
              aria-describedby="leave-type-quota-hint"
              disabled={submitting}
              required
            />
            <span id="leave-type-quota-hint" className="field-hint">Employees who already requested this leave this year keep their current quota until next year.</span>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={typePaid} onChange={e => setTypePaid(e.target.checked)} disabled={submitting} />
            Paid Leave
          </label>
          <div className="sa-modal-footer">
            <button type="button" disabled={submitting} onClick={() => setEditingType(null)} className="btn btn-secondary btn-sm">Cancel</button>
            <button type="submit" disabled={submitting} className="btn btn-primary btn-sm">{submitting ? 'Saving…' : 'Save Changes'}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        onClose={() => { if (!reviewingId) setRejectTarget(null); }}
        onConfirm={() => { if (rejectTarget) void review(rejectTarget.id, 'rejected'); }}
        title="Reject Leave Request"
        confirmLabel="Reject Leave"
        tone="danger"
        busy={Boolean(rejectTarget && reviewingId === rejectTarget.id)}
        description={
          rejectTarget ? (
            <>
              Reject the <strong>{rejectTarget.leave_type_name}</strong> request for{' '}
              <strong>{rejectTarget.user?.name || rejectTarget.user_id}</strong> ({rejectTarget.from_date} – {rejectTarget.to_date})?
            </>
          ) : null
        }
      />
    </div>
  );
}
