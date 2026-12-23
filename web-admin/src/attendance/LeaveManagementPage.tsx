import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { api, type User } from '../api';
import { AlertBanner, Badge, EmptyState, LoadingState, PanelHeader, SegmentedControl } from '../components';
import { exportToCsv } from './exportUtils';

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
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const [tab, setTab] = useState<'requests' | 'types' | 'report'>(initialTab);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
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
      if (!ltId && ltRes.leaveTypes[0]) setLtId(ltRes.leaveTypes[0].id);
      if (!empId && employees[0]) setEmpId(employees[0].user_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load leave data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [token, organizationId]);

  async function review(id: string, status: 'approved' | 'rejected') {
    setError('');
    setSuccess('');
    try {
      await api('review_leave', token, { id, status, organization_id: organizationId });
      setSuccess(`Leave request ${status}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update leave request');
    }
  }

  async function addLeaveOnBehalf(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('apply_leave', token, {
        organization_id: organizationId,
        user_id: empId,
        leave_type_id: ltId,
        from_date: fromDate,
        to_date: toDate || fromDate,
        reason,
        auto_approve: true,
      });
      setReason('');
      setSuccess('Leave added and approved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add leave');
    }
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

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}

      {tab === 'requests' && (
        <div className="space-y-4">
          <form onSubmit={addLeaveOnBehalf} className="panel">
            <div className="report-filters">
              <label className="field">
                <span className="field-label">Employee</span>
                <select value={empId} onChange={e => setEmpId(e.target.value)} className="select" required>
                  {employees.filter(u => u.role === 'employee').map(emp => (
                    <option key={emp.user_id} value={emp.user_id}>{emp.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Leave Type</span>
                <select value={ltId} onChange={e => setLtId(e.target.value)} className="select" required>
                  {leaveTypes.map(lt => <option key={lt.id} value={lt.id}>{lt.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Date</span>
                <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="input" required />
              </label>
              <label className="field">
                <span className="field-label">Reason</span>
                <input type="text" value={reason} onChange={e => setReason(e.target.value)} className="input" required />
              </label>
              <button type="submit" className="btn btn-primary">Add Approved Leave</button>
            </div>
          </form>

          {loading ? <LoadingState message="Loading leave requests…" /> : !error && requests.length === 0 ? <EmptyState title="No leave requests" /> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map(r => (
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
                      <td>{r.from_date} – {r.to_date}</td>
                      <td>{r.total_days}</td>
                      <td>{r.reason}</td>
                      <td className="capitalize">
                        <Badge tone={r.status === 'approved' ? 'positive' : r.status === 'rejected' ? 'danger' : 'warning'}>{r.status}</Badge>
                      </td>
                      <td>
                        {r.status === 'pending' && (
                          <div className="flex gap-2">
                            <button type="button" onClick={() => void review(r.id, 'approved')} className="btn btn-primary btn-sm">Approve</button>
                            <button type="button" onClick={() => void review(r.id, 'rejected')} className="btn btn-danger btn-sm">Reject</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'types' && (
        <div className="grid gap-3 md:grid-cols-3">
          {leaveTypes.map(lt => (
            <div key={lt.id} className="panel">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{lt.name}</span>
                <Badge tone={lt.is_paid ? 'positive' : 'neutral'}>{lt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
              </div>
              <p className="mt-1 text-xs muted">Default Annual Quota: {lt.default_annual_quota} days</p>
            </div>
          ))}
        </div>
      )}

      {tab === 'report' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'leave-report.csv',
                  ['Employee', 'Department', 'Leave Type', 'From', 'To', 'Days', 'Reason', 'Status'],
                  requests.map(r => [r.user?.name || r.user_id, r.user?.department || 'General', r.leave_type_name, r.from_date, r.to_date, r.total_days, r.reason, r.status]),
                )
              }
              className="btn btn-secondary btn-sm"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>
          {loading ? <LoadingState message="Loading leave requests…" /> : !error && requests.length === 0 ? <EmptyState title="No leave requests" /> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Leave Type</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Days</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map(r => (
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
                      <td>{r.from_date}</td>
                      <td>{r.to_date}</td>
                      <td>{r.total_days}</td>
                      <td className="capitalize">
                        <Badge tone={r.status === 'approved' ? 'positive' : r.status === 'rejected' ? 'danger' : 'warning'}>{r.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
