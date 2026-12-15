import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  FolderKey,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { formatDisplayDateTime } from '@shared/time';
import type {
  AdminAccessLogEntry,
  ApprovedUsersConfig,
  DrivePermissionAuditReport,
  UserRole,
} from '@shared/types';
import { getDesktopApi } from '../../services/desktopApi';

interface AdminManagementPageProps {
  timeZone: string;
}

export function AdminManagementPage({ timeZone }: AdminManagementPageProps) {
  const [usersConfig, setUsersConfig] = useState<ApprovedUsersConfig | null>(null);
  const [auditReport, setAuditReport] = useState<DrivePermissionAuditReport | null>(null);
  const [logs, setLogs] = useState<AdminAccessLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [userId, setUserId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('employee');
  const [status, setStatus] = useState<'active' | 'suspended'>('active');

  const loadAll = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const api = getDesktopApi().admin;
      const [u, a, l] = await Promise.all([
        api.listApprovedUsers(),
        api.auditIsolation(),
        api.getAccessLogs(),
      ]);
      setUsersConfig(u);
      setAuditReport(a);
      setLogs(l);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load management data.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddOrUpdateUser = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const updated = await getDesktopApi().admin.upsertApprovedUser({
        user_id: userId.trim(),
        name: name.trim(),
        email: email.trim(),
        role,
        status,
      });
      setUsersConfig(updated);
      setUserId('');
      setName('');
      setEmail('');
      setMsg('Approved user saved to Google Drive Config/approved_users.json.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save user.');
    } finally {
      setBusy(false);
    }
  };

  const handleProvisionFolder = async (targetUserId: string) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await getDesktopApi().admin.provisionPrivateFolder(targetUserId);
      setUsersConfig(res.users);
      setAuditReport(res.audit);
      setMsg(
        `Private folder (${res.folderId}) provisioned & shared with ${targetUserId}. Config/ shared read-only.`,
      );
      const updatedLogs = await getDesktopApi().admin.getAccessLogs();
      setLogs(updatedLogs);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to provision private folder.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveUser = async (targetEmail: string) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const updated = await getDesktopApi().admin.removeApprovedUser(targetEmail);
      setUsersConfig(updated);
      setMsg(`Removed ${targetEmail} from approved users.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to remove user.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          Approved Users, Isolation &amp; Audit Logs
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Manage access control, provision isolated private Drive folders, and inspect admin audit
          trails.
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {msg}
        </div>
      )}

      {err && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {err}
        </div>
      )}

      {/* Drive Permission Isolation Audit */}
      {auditReport && (
        <div
          className={`rounded-2xl border p-5 ${
            auditReport.parentProvidesIsolation
              ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/20'
              : 'border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/30'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {auditReport.parentProvidesIsolation ? (
                <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              )}
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {auditReport.parentProvidesIsolation
                  ? 'Google Drive Folder Isolation Verified'
                  : 'Google Drive Isolation Issues Detected'}
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadAll()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
            >
              Re-Audit Permissions
            </button>
          </div>
          {auditReport.issues.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-amber-900 dark:text-amber-200">
              {auditReport.issues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          )}
          {auditReport.recommendations.length > 0 && (
            <div className="mt-3 rounded-xl bg-white/70 p-3 text-xs text-slate-700 dark:bg-slate-900/60 dark:text-slate-300">
              <strong>Recommended action:</strong> {auditReport.recommendations.join(' ')}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Approved User */}
      <form
        onSubmit={(e) => void handleAddOrUpdateUser(e)}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <UserPlus className="h-4 w-4 text-sky-500" />
          Add or Update Approved Account
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-6">
          <input
            type="text"
            required
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="EMP001"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full Name"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="john@example.com"
            className="sm:col-span-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="employee">Employee</option>
            <option value="admin">Admin</option>
          </select>
          <div className="flex gap-2">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'active' | 'suspended')}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      </form>

      {/* Approved Users Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-bold dark:border-slate-800">
          Approved Accounts ({usersConfig?.users.length ?? 0})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="px-5 py-3">User ID</th>
                <th className="px-5 py-3">Name &amp; Email</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Private Folder</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {usersConfig?.users.map((u) => (
                <tr key={u.user_id}>
                  <td className="px-5 py-3 font-mono font-semibold">{u.user_id}</td>
                  <td className="px-5 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{u.name}</div>
                    <div className="text-slate-500 dark:text-slate-400">{u.email}</div>
                  </td>
                  <td className="px-5 py-3 capitalize">{u.role}</td>
                  <td className="px-5 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        u.status === 'active'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {u.private_folder_id || 'Not provisioned'}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleProvisionFolder(u.user_id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
                      >
                        <FolderKey className="h-3 w-3" />
                        Provision Folder
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemoveUser(u.email)}
                        title="Remove user"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Administrator Access Logs */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-bold dark:border-slate-800">
          Administrator Access Audit Logs
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
          {logs.length === 0 ? (
            <div className="p-6 text-center text-slate-400">No admin access events logged yet.</div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {entry.admin_email}
                  </span>{' '}
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-slate-800">
                    {entry.action}
                  </span>{' '}
                  {entry.target_user_id && (
                    <span className="text-slate-600 dark:text-slate-400">
                      → {entry.target_user_id}
                    </span>
                  )}
                  {entry.details && (
                    <span className="ml-2 text-slate-500 dark:text-slate-400">
                      ({entry.details})
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-400">
                  {formatDisplayDateTime(entry.timestamp, timeZone)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
