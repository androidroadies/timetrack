import { useEffect, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { api, type User } from '../api';
import { AlertBanner, Badge, PanelHeader } from '../components';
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
}

export function LeaveManagementPage({ token, organizationId, employees, initialTab = 'requests' }: Props) {
  const [tab, setTab] = useState<'requests' | 'types' | 'report'>(initialTab);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Add leave on behalf of employee
  const [empId, setEmpId] = useState('');
  const [ltId, setLtId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('');

  async function load() {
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
          <div className="flex gap-2">
            {(['requests', 'types', 'report'] as const).map(t => (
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

      {tab === 'requests' && (
        <div className="space-y-4">
          <form onSubmit={addLeaveOnBehalf} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-5">
            <select value={empId} onChange={e => setEmpId(e.target.value)} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required>
              {employees.filter(u => u.role === 'employee').map(emp => (
                <option key={emp.user_id} value={emp.user_id}>{emp.name}</option>
              ))}
            </select>
            <select value={ltId} onChange={e => setLtId(e.target.value)} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required>
              {leaveTypes.map(lt => <option key={lt.id} value={lt.id}>{lt.name}</option>)}
            </select>
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            <input type="text" value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason" className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            <button type="submit" className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">Add Approved Leave</button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Dates</th>
                  <th className="p-3">Days</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {requests.map(r => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{r.user?.name || r.user_id}</td>
                    <td className="p-3">{r.leave_type_name}</td>
                    <td className="p-3">{r.from_date} – {r.to_date}</td>
                    <td className="p-3">{r.total_days}</td>
                    <td className="p-3">{r.reason}</td>
                    <td className="p-3 capitalize">
                      <Badge tone={r.status === 'approved' ? 'positive' : r.status === 'rejected' ? 'danger' : 'warning'}>{r.status}</Badge>
                    </td>
                    <td className="p-3">
                      {r.status === 'pending' && (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => void review(r.id, 'approved')} className="text-emerald-600 hover:underline">Approve</button>
                          <button type="button" onClick={() => void review(r.id, 'rejected')} className="text-rose-600 hover:underline">Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'types' && (
        <div className="grid gap-3 md:grid-cols-3">
          {leaveTypes.map(lt => (
            <div key={lt.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{lt.name}</span>
                <Badge tone={lt.is_paid ? 'positive' : 'neutral'}>{lt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">Default Annual Quota: {lt.default_annual_quota} days</p>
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
              className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Leave Type</th>
                  <th className="p-3">From</th>
                  <th className="p-3">To</th>
                  <th className="p-3">Days</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {requests.map(r => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{r.user?.name || r.user_id}</td>
                    <td className="p-3">{r.user?.department || 'General'}</td>
                    <td className="p-3">{r.leave_type_name}</td>
                    <td className="p-3">{r.from_date}</td>
                    <td className="p-3">{r.to_date}</td>
                    <td className="p-3">{r.total_days}</td>
                    <td className="p-3 capitalize">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
