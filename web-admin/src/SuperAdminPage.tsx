import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, Edit3, Eye, History, LogOut, Plus, Power,
  RefreshCw, Search, Shield, UserPlus, Users, XCircle,
} from 'lucide-react';
import { AdminAuditLog, ApiError, Organization, Session, SuperDashboard, api } from './api';

type Props = {
  session: Session;
  onSelectOrg: (org: Organization) => void;
  onLogout: () => void;
};

const COMMON_TIMEZONES = [
  'Asia/Kolkata', 'UTC', 'America/New_York', 'America/Chicago',
  'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin',
  'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney',
];

export function SuperAdminPage({ session, onSelectOrg, onLogout }: Props) {
  const [data, setData] = useState<SuperDashboard | null>(null);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [tab, setTab] = useState<'orgs' | 'audit'>('orgs');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Modals
  const [showCreate, setShowCreate] = useState(false);
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);
  const [adminOrg, setAdminOrg] = useState<Organization | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Organization | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Create form state
  const [cName, setCName] = useState('');
  const [cSlug, setCSlug] = useState('');
  const [cLogo, setCLogo] = useState('');
  const [cAdminName, setCAdminName] = useState('');
  const [cAdminEmail, setCAdminEmail] = useState('');
  const [cAdminPassword, setCAdminPassword] = useState('');
  const [cTimezone, setCTimezone] = useState('Asia/Kolkata');
  const [cInterval, setCInterval] = useState(300);
  const [cStorage, setCStorage] = useState<'supabase' | 'google_drive'>('supabase');
  const [cFolderId, setCFolderId] = useState('');
  const [cStatus, setCStatus] = useState<'active' | 'inactive'>('active');

  // Edit form state
  const [eName, setEName] = useState('');
  const [eSlug, setESlug] = useState('');
  const [eLogo, setELogo] = useState('');
  const [eStorage, setEStorage] = useState<'supabase' | 'google_drive'>('supabase');
  const [eFolderId, setEFolderId] = useState('');

  // Assign admin form state
  const [aName, setAName] = useState('');
  const [aEmail, setAEmail] = useState('');
  const [aPassword, setAPassword] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [dash, logsRes] = await Promise.all([
        api<SuperDashboard>('super_dashboard', session.token),
        api<{ logs: AdminAuditLog[] }>('super_audit_logs', session.token),
      ]);
      setData(dash);
      setAuditLogs(logsRes.logs);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onLogout();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load Super Admin dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const filteredOrgs = useMemo(() => {
    const list = data?.organizations ?? [];
    const q = search.trim().toLowerCase();
    return list.filter(org => {
      if (statusFilter !== 'all' && org.status !== statusFilter) return false;
      if (!q) return true;
      return (
        org.name.toLowerCase().includes(q) ||
        org.slug.toLowerCase().includes(q) ||
        org.id.toLowerCase().includes(q) ||
        org.admins.some(a => a.email.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
      );
    });
  }, [data, search, statusFilter]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api('create_organization', session.token, {
        name: cName,
        slug: cSlug,
        logoUrl: cLogo || undefined,
        adminName: cAdminName,
        adminEmail: cAdminEmail,
        adminPassword: cAdminPassword,
        timezone: cTimezone,
        screenshotIntervalSeconds: Number(cInterval),
        storageProvider: cStorage,
        storageConfig: cFolderId.trim() ? { root_folder_id: cFolderId.trim() } : {},
        status: cStatus,
      });
      setShowCreate(false);
      setCName(''); setCSlug(''); setCLogo(''); setCAdminName(''); setCAdminEmail(''); setCAdminPassword(''); setCFolderId('');
      setNotice(`Organization "${cName}" created successfully.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create organization');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingOrg) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('update_organization', session.token, {
        organizationId: editingOrg.id,
        name: eName,
        slug: eSlug,
        logoUrl: eLogo || null,
        storageProvider: eStorage,
        storageConfig: eFolderId.trim() ? { root_folder_id: eFolderId.trim() } : {},
      });
      setEditingOrg(null);
      setNotice(`Organization "${eName}" updated.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update organization');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAssignAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (!adminOrg) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('assign_org_admin', session.token, {
        organizationId: adminOrg.id,
        name: aName,
        email: aEmail,
        password: aPassword,
      });
      setAdminOrg(null);
      setAName(''); setAEmail(''); setAPassword('');
      setNotice(`Administrator "${aEmail}" assigned to ${adminOrg.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign administrator');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleStatus() {
    if (!confirmToggle) return;
    const nextStatus = confirmToggle.status === 'active' ? 'inactive' : 'active';
    setSubmitting(true);
    setError(null);
    try {
      await api('toggle_organization_status', session.token, {
        organizationId: confirmToggle.id,
        status: nextStatus,
      });
      setConfirmToggle(null);
      setNotice(`Organization "${confirmToggle.name}" is now ${nextStatus}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update organization status');
    } finally {
      setSubmitting(false);
    }
  }

  const summary = data?.summary;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-white">TimeTrack Super Admin</h1>
              <p className="text-xs text-slate-400">Multi-Organization Control Plane • {session.user.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}
        {notice && (
          <div className="flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            <span>{notice}</span>
            <button onClick={() => setNotice(null)} className="text-xs underline">Dismiss</button>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Building2 className="h-4 w-4 text-indigo-400" /> Total Organizations
            </div>
            <div className="mt-2 text-2xl font-bold text-white">{summary?.total_organizations ?? '—'}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Active Organizations
            </div>
            <div className="mt-2 text-2xl font-bold text-emerald-400">{summary?.active_organizations ?? '—'}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <XCircle className="h-4 w-4 text-rose-400" /> Inactive Organizations
            </div>
            <div className="mt-2 text-2xl font-bold text-rose-400">{summary?.inactive_organizations ?? '—'}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Users className="h-4 w-4 text-sky-400" /> Total Employees
            </div>
            <div className="mt-2 text-2xl font-bold text-white">{summary?.total_employees ?? '—'}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Power className="h-4 w-4 text-amber-400" /> Active Tracking Users
            </div>
            <div className="mt-2 text-2xl font-bold text-amber-300">{summary?.active_tracking_users ?? '—'}</div>
          </div>
        </div>

        {/* Tabs & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-1">
            <button
              onClick={() => setTab('orgs')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === 'orgs' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" /> Organizations
            </button>
            <button
              onClick={() => setTab('audit')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === 'audit' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" /> Audit Log ({auditLogs.length})
            </button>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" /> Create Organization
          </button>
        </div>

        {tab === 'orgs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search by organization name, code, or administrator..."
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Logo</th>
                    <th className="px-4 py-3">Organization Name</th>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Administrator</th>
                    <th className="px-4 py-3 text-right">Total Employees</th>
                    <th className="px-4 py-3 text-right">Active Employees</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created Date</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {loading && !data ? (
                    <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">Loading organizations...</td></tr>
                  ) : filteredOrgs.length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">No organizations match your filter.</td></tr>
                  ) : filteredOrgs.map(org => (
                    <tr key={org.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        {org.logo_url ? (
                          <img src={org.logo_url} alt={org.name} className="h-8 w-8 rounded-md object-cover bg-slate-800" />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-500/20 text-xs font-bold text-indigo-300">
                            {org.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-white">{org.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-300">{org.slug}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">
                        {org.admins.length ? org.admins.map(a => a.email).join(', ') : <span className="text-slate-500">None</span>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{org.total_employees}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{org.active_employees}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                          org.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}>
                          {org.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {new Date(org.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => onSelectOrg(org)}
                            title="View Dashboard"
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                          >
                            <Eye className="h-3.5 w-3.5" /> View
                          </button>
                          <button
                            onClick={() => {
                              setEditingOrg(org);
                              setEName(org.name);
                              setESlug(org.slug);
                              setELogo(org.logo_url ?? '');
                              setEStorage(org.storage_provider);
                              setEFolderId(String((org.storage_config as Record<string, unknown>)?.root_folder_id ?? ''));
                            }}
                            title="Edit Organization"
                            className="rounded-md border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => { setAdminOrg(org); setAName(''); setAEmail(''); setAPassword(''); }}
                            title="Manage Administrators"
                            className="rounded-md border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmToggle(org)}
                            title={org.status === 'active' ? 'Deactivate' : 'Activate'}
                            className={`rounded-md border px-2 py-1 text-xs font-medium ${
                              org.status === 'active'
                                ? 'border-rose-500/40 text-rose-300 hover:bg-rose-500/15'
                                : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/15'
                            }`}
                          >
                            {org.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Organization</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {auditLogs.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No administrative audit events recorded yet.</td></tr>
                ) : auditLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 text-xs text-slate-400">{new Date(log.timestamp).toLocaleString()}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-200">{log.actor_email}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-indigo-300">{log.action}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-300">{log.organization_id ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-300">{log.details ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Create Organization Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={e => void handleCreate(e)} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Create Organization</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs text-slate-300">
                Organization Name *
                <input required value={cName} onChange={e => setCName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300">
                Organization Code (Slug) *
                <input required value={cSlug} onChange={e => setCSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="acme-corp" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white" />
              </label>
              <label className="block text-xs text-slate-300 sm:col-span-2">
                Logo URL (Optional)
                <input value={cLogo} onChange={e => setCLogo(e.target.value)} placeholder="https://..." className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300">
                Administrator Name *
                <input required value={cAdminName} onChange={e => setCAdminName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300">
                Administrator Email *
                <input required type="email" value={cAdminEmail} onChange={e => setCAdminEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300 sm:col-span-2">
                Administrator Password (12+ chars) *
                <input required minLength={12} type="password" value={cAdminPassword} onChange={e => setCAdminPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300">
                Time Zone
                <select value={cTimezone} onChange={e => setCTimezone(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
                  {COMMON_TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </label>
              <label className="block text-xs text-slate-300">
                Screenshot Interval (seconds)
                <input type="number" min={30} max={3600} value={cInterval} onChange={e => setCInterval(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              </label>
              <label className="block text-xs text-slate-300">
                Storage Provider
                <select value={cStorage} onChange={e => setCStorage(e.target.value as 'supabase' | 'google_drive')} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
                  <option value="supabase">Supabase Storage</option>
                  <option value="google_drive">Google Drive</option>
                </select>
              </label>
              <label className="block text-xs text-slate-300">
                Status
                <select value={cStatus} onChange={e => setCStatus(e.target.value as 'active' | 'inactive')} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              {cStorage === 'google_drive' && (
                <label className="block text-xs text-slate-300 sm:col-span-2">
                  Google Drive Root Folder ID
                  <input value={cFolderId} onChange={e => setCFolderId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white" />
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300">Cancel</button>
              <button disabled={submitting} type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                {submitting ? 'Creating...' : 'Create Organization'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Organization Modal */}
      {editingOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={e => void handleEdit(e)} className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Edit Organization</h2>
            <label className="block text-xs text-slate-300">
              Organization Name
              <input required value={eName} onChange={e => setEName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </label>
            <label className="block text-xs text-slate-300">
              Organization Code
              <input required value={eSlug} onChange={e => setESlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white" />
            </label>
            <label className="block text-xs text-slate-300">
              Logo URL
              <input value={eLogo} onChange={e => setELogo(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingOrg(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300">Cancel</button>
              <button disabled={submitting} type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign Admin Modal */}
      {adminOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={e => void handleAssignAdmin(e)} className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Assign Administrator — {adminOrg.name}</h2>
            <label className="block text-xs text-slate-300">
              Administrator Name
              <input required value={aName} onChange={e => setAName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </label>
            <label className="block text-xs text-slate-300">
              Administrator Email
              <input required type="email" value={aEmail} onChange={e => setAEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </label>
            <label className="block text-xs text-slate-300">
              Password (12+ chars)
              <input required minLength={12} type="password" value={aPassword} onChange={e => setAPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAdminOrg(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300">Cancel</button>
              <button disabled={submitting} type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                {submitting ? 'Assigning...' : 'Assign Admin'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Activate/Deactivate Modal */}
      {confirmToggle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">
              {confirmToggle.status === 'active' ? 'Deactivate' : 'Activate'} Organization
            </h2>
            <p className="text-sm text-slate-300">
              Are you sure you want to {confirmToggle.status === 'active' ? 'deactivate' : 'activate'}{' '}
              <strong className="text-white">{confirmToggle.name}</strong>?
              {confirmToggle.status === 'active' && ' Active desktop and admin sessions for this organization will be revoked immediately.'}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setConfirmToggle(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300">Cancel</button>
              <button
                disabled={submitting}
                onClick={() => void handleToggleStatus()}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmToggle.status === 'active' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {submitting ? 'Updating...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
