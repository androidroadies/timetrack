import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarOff, Download, Printer } from 'lucide-react';
import { api, type User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { AlertBanner, Badge, ConfirmDialog, EmptyState, LoadingState, PanelHeader, SearchInput, SegmentedControl } from '../components';
import { exportToCsv, exportToExcel, printReport } from './exportUtils';

interface LeaveType {
  id: string;
  name: string;
  code: string;
  is_paid: boolean;
  default_annual_quota: number;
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
  initialTab?: 'requests' | 'types' | 'report';
  onSelectEmployee?: (user: User, date?: string) => void;
}

export function LeaveManagementPage({ token, organizationId, employees, initialTab = 'requests', onSelectEmployee }: Props) {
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
  const [success, setSuccess] = useState('');

  // Add leave on behalf of employee
  const [empId, setEmpId] = useState('');
  const [ltId, setLtId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [ltRes, lrRes] = await Promise.all([
        api<{ leaveTypes: LeaveType[] }>('list_leave_types', token, { organization_id: organizationId }),
        api<{ requests: LeaveRequest[] }>('list_leave_requests', token, { organization_id: organizationId }),
      ]);
      setLeaveTypes(ltRes.leaveTypes);
      setRequests(lrRes.requests);
      setLtId((cur) => (ltRes.leaveTypes.some((lt) => lt.id === cur) ? cur : (ltRes.leaveTypes[0]?.id ?? '')));
      setEmpId((cur) => (employeeUsers.some((u) => u.user_id === cur) ? cur : (employeeUsers[0]?.user_id ?? '')));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load leave data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [token, organizationId]);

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

  function exportLeaveRows() {
    return filteredRequests.map(r => [
      r.user?.name || r.user_id,
      r.user?.department || 'General',
      r.leave_type_name,
      r.from_date,
      r.to_date,
      r.total_days,
      r.reason,
      r.status,
    ]);
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Leave Management"
        subtitle="Review leave requests, manage leave types, and export leave reports."
        actions={
          <SegmentedControl
            ariaLabel="Leave management view"
            options={[
              { value: 'requests', label: 'Requests' },
              { value: 'types', label: 'Types' },
              { value: 'report', label: 'Report' },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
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
              </select>
            </div>
          )}

          {loading ? <LoadingState message="Loading leave requests…" /> : !error && filteredRequests.length === 0 ? (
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
                            r.user?.name || r.user_id
                          );
                        })()}
                      </td>
                      <td>{r.leave_type_name}</td>
                      <td className="tabular">{r.from_date} – {r.to_date}</td>
                      <td className="num">{r.total_days}</td>
                      <td className="table-wrap-cell">{r.reason}</td>
                      <td className="capitalize">
                        <Badge tone={r.status === 'approved' ? 'positive' : r.status === 'rejected' ? 'danger' : 'warning'} dot>{r.status}</Badge>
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
        loading ? <LoadingState message="Loading leave types…" /> : leaveTypes.length === 0 ? (
          <EmptyState icon={<CalendarOff size={22} />} title="No leave types configured" description="Configure leave types in your organisation settings." />
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {leaveTypes.map(lt => (
              <div key={lt.id} className="panel">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold wrap-anywhere">{lt.name}</span>
                  <Badge tone={lt.is_paid ? 'positive' : 'neutral'}>{lt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                </div>
                <p className="mt-1 text-xs muted">Default Annual Quota: {lt.default_annual_quota} days</p>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'report' && (
        <div className="space-y-3">
          <div className="toolbar">
            <SearchInput value={search} onChange={setSearch} placeholder="Search employee, type, or reason…" className="toolbar-grow" />
            <select aria-label="Filter leave report status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="select toolbar-select">
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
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

          {loading ? <LoadingState message="Loading leave requests…" /> : !error && filteredRequests.length === 0 ? (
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
                            r.user?.name || r.user_id
                          );
                        })()}
                      </td>
                      <td>{r.user?.department || 'General'}</td>
                      <td>{r.leave_type_name}</td>
                      <td className="tabular">{r.from_date}</td>
                      <td className="tabular">{r.to_date}</td>
                      <td className="num">{r.total_days}</td>
                      <td className="capitalize">
                        <Badge tone={r.status === 'approved' ? 'positive' : r.status === 'rejected' ? 'danger' : 'warning'} dot>{r.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
        </div>
      )}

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
