import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, Edit3, Eye, HardDrive, History, LogOut, Plus, Power,
  RefreshCw, Search, Shield, Trash2, UserPlus, Users, XCircle,
} from 'lucide-react';
import { AdminAuditLog, ApiError, Organization, Session, SuperDashboard, api } from './api';
import skyTrackLogo from './logo.svg';

function formatBytes(bytes?: number) {
  if (!bytes) return '0 MB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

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
  const [confirmDelete, setConfirmDelete] = useState<Organization | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Create form state
  const [cName, setCName] = useState('');
  const [cSlug, setCSlug] = useState('');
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
      const createdName = cName;
      setCName(''); setCSlug(''); setCAdminName(''); setCAdminEmail(''); setCAdminPassword(''); setCFolderId('');
      setNotice(`Organization "${createdName}" created successfully.`);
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
      const orgName = adminOrg.name;
      const email = aEmail;
      setAdminOrg(null);
      setAName(''); setAEmail(''); setAPassword('');
      setNotice(`Administrator "${email}" assigned to ${orgName}.`);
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
      const orgName = confirmToggle.name;
      setConfirmToggle(null);
      setNotice(`Organization "${orgName}" is now ${nextStatus}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update organization status');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteOrg() {
    if (!confirmDelete) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api<{ ok: boolean; deletedImages: number }>('delete_organization', session.token, {
        organizationId: confirmDelete.id,
      });
      const orgName = confirmDelete.name;
      setConfirmDelete(null);
      setNotice(`Deleted organization "${orgName}" and ${res.deletedImages} screenshot image(s).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete organization');
    } finally {
      setSubmitting(false);
    }
  }

  const summary = data?.summary;

  return (
    <div className="sa-shell">
      <header className="sa-header">
        <div className="sa-header-inner">
          <div className="sa-brand">
            <div className="sa-brand-icon">
              <Shield size={20} />
            </div>
            <div>
              <h1>TimeTrack Super Admin</h1>
              <p>Multi-Organization Control Plane • {session.user.email}</p>
            </div>
          </div>
          <div className="sa-header-actions">
            <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm">
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              Refresh
            </button>
            <button type="button" onClick={onLogout} className="btn btn-secondary btn-sm">
              <LogOut size={14} />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="sa-main">
        {error && <div className="sa-alert sa-alert-error">{error}</div>}
        {notice && (
          <div className="sa-alert sa-alert-ok">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="btn btn-ghost btn-sm">Dismiss</button>
          </div>
        )}

        <div className="sa-stats">
          <div className="sa-stat-card">
            <div className="sa-stat-label"><Building2 size={15} /> Total Organizations</div>
            <div className="sa-stat-value">{summary?.total_organizations ?? '—'}</div>
          </div>
          <div className="sa-stat-card">
            <div className="sa-stat-label"><CheckCircle2 size={15} /> Active Organizations</div>
            <div className="sa-stat-value">{summary?.active_organizations ?? '—'}</div>
          </div>
          <div className="sa-stat-card">
            <div className="sa-stat-label"><XCircle size={15} /> Inactive Organizations</div>
            <div className="sa-stat-value">{summary?.inactive_organizations ?? '—'}</div>
          </div>
          <div className="sa-stat-card">
            <div className="sa-stat-label"><Users size={15} /> Total Employees</div>
            <div className="sa-stat-value">{summary?.total_employees ?? '—'}</div>
          </div>
          <div className="sa-stat-card">
            <div className="sa-stat-label"><Power size={15} /> Active Tracking Users</div>
            <div className="sa-stat-value">{summary?.active_tracking_users ?? '—'}</div>
          </div>
          <div className="sa-stat-card">
            <div className="sa-stat-label"><HardDrive size={15} /> Storage Used</div>
            <div className="sa-stat-value">{summary ? formatBytes(summary.total_storage_bytes) : '—'}</div>
          </div>
        </div>

        <div className="sa-toolbar">
          <div className="sa-tabs">
            <button
              type="button"
              onClick={() => setTab('orgs')}
              className={`btn btn-sm ${tab === 'orgs' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <Building2 size={14} /> Organizations
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`btn btn-sm ${tab === 'audit' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <History size={14} /> Audit Log ({auditLogs.length})
            </button>
          </div>
          <button type="button" onClick={() => setShowCreate(true)} className="btn btn-primary btn-sm">
            <Plus size={15} /> Create Organization
          </button>
        </div>

        {tab === 'orgs' && (
          <>
            <div className="sa-filters">
              <div className="input-with-icon sa-search">
                <Search size={15} />
                <input
                  className="input"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search by organization name, code, or administrator..."
                />
              </div>
              <select
                className="select"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
            </div>

            <div className="sa-table-wrap">
              <table className="sa-table">
                <thead>
                  <tr>
                    <th>Logo</th>
                    <th>Organization</th>
                    <th>Code</th>
                    <th>Administrator</th>
                    <th>Total</th>
                    <th>Active</th>
                    <th>Storage</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr><td colSpan={10} className="muted" style={{ textAlign: 'center', padding: 32 }}>Loading organizations...</td></tr>
                  ) : filteredOrgs.length === 0 ? (
                    <tr><td colSpan={10} className="muted" style={{ textAlign: 'center', padding: 32 }}>No organizations match your filter.</td></tr>
                  ) : filteredOrgs.map(org => (
                    <tr key={org.id}>
                      <td>
                        <img src={skyTrackLogo} alt={org.name} className="sa-logo-badge" />
                      </td>
                      <td style={{ fontWeight: 600 }}>{org.name}</td>
                      <td className="mono">{org.slug}</td>
                      <td className="secondary-text">
                        {org.admins.length ? org.admins.map(a => a.email).join(', ') : <span className="muted">None</span>}
                      </td>
                      <td className="tabular">{org.total_employees}</td>
                      <td className="tabular">{org.active_employees}</td>
                      <td className="tabular secondary-text">{formatBytes(org.storage_bytes)}</td>
                      <td>
                        <span className={`sa-pill ${org.status === 'active' ? 'sa-pill-active' : 'sa-pill-inactive'}`}>
                          {org.status}
                        </span>
                      </td>
                      <td className="secondary-text">{new Date(org.created_at).toLocaleDateString()}</td>
                      <td>
                        <div className="sa-actions">
                          <button type="button" onClick={() => onSelectOrg(org)} className="btn btn-primary btn-sm" title="View Dashboard">
                            <Eye size={13} /> View
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingOrg(org);
                              setEName(org.name);
                              setESlug(org.slug);
                              setEStorage(org.storage_provider);
                              setEFolderId(String((org.storage_config as Record<string, unknown>)?.root_folder_id ?? ''));
                            }}
                            className="btn btn-secondary btn-icon btn-sm"
                            title="Edit Organization"
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => { setAdminOrg(org); setAName(''); setAEmail(''); setAPassword(''); }}
                            className="btn btn-secondary btn-icon btn-sm"
                            title="Manage Administrators"
                          >
                            <UserPlus size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmToggle(org)}
                            className="btn btn-secondary btn-sm"
                          >
                            {org.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                          {org.id !== 'org_001' && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(org)}
                              className="btn btn-secondary btn-icon btn-sm"
                              title="Delete Organization & Images"
                              style={{ color: 'var(--danger-text)' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="sa-mobile-cards">
              {loading && !data ? (
                <div className="sa-mobile-card muted" style={{ textAlign: 'center' }}>Loading organizations...</div>
              ) : filteredOrgs.length === 0 ? (
                <div className="sa-mobile-card muted" style={{ textAlign: 'center' }}>No organizations match your filter.</div>
              ) : filteredOrgs.map(org => (
                <div key={org.id} className="sa-mobile-card">
                  <div className="sa-mobile-card-head">
                    <div className="sa-mobile-card-title">
                      <img src={skyTrackLogo} alt={org.name} className="sa-logo-badge" />
                      <div>
                        <strong>{org.name}</strong>
                        <span className="mono">{org.slug}</span>
                      </div>
                    </div>
                    <span className={`sa-pill ${org.status === 'active' ? 'sa-pill-active' : 'sa-pill-inactive'}`}>
                      {org.status}
                    </span>
                  </div>
                  <div className="sa-mobile-grid">
                    <div className="sa-mobile-kv">
                      <span>Administrator</span>
                      <strong>{org.admins.length ? org.admins.map(a => a.email).join(', ') : 'None'}</strong>
                    </div>
                    <div className="sa-mobile-kv">
                      <span>Employees (Active / Total)</span>
                      <strong>{org.active_employees} / {org.total_employees}</strong>
                    </div>
                    <div className="sa-mobile-kv">
                      <span>Storage</span>
                      <strong>{formatBytes(org.storage_bytes)}</strong>
                    </div>
                    <div className="sa-mobile-kv">
                      <span>Created</span>
                      <strong>{new Date(org.created_at).toLocaleDateString()}</strong>
                    </div>
                  </div>
                  <div className="sa-mobile-actions">
                    <button type="button" onClick={() => onSelectOrg(org)} className="btn btn-primary btn-sm">
                      <Eye size={13} /> View
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingOrg(org);
                        setEName(org.name);
                        setESlug(org.slug);
                        setEStorage(org.storage_provider);
                        setEFolderId(String((org.storage_config as Record<string, unknown>)?.root_folder_id ?? ''));
                      }}
                      className="btn btn-secondary btn-sm"
                    >
                      <Edit3 size={13} /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAdminOrg(org); setAName(''); setAEmail(''); setAPassword(''); }}
                      className="btn btn-secondary btn-sm"
                    >
                      <UserPlus size={13} /> Admin
                    </button>
                    <button type="button" onClick={() => setConfirmToggle(org)} className="btn btn-secondary btn-sm">
                      {org.status === 'active' ? 'Deactivate' : 'Activate'}
                    </button>
                    {org.id !== 'org_001' && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(org)}
                        className="btn btn-secondary btn-sm"
                        style={{ color: 'var(--danger-text)' }}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'audit' && (
          <div className="sa-table-wrap">
            <table className="sa-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Organization</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.length === 0 ? (
                  <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 32 }}>No administrative audit events recorded yet.</td></tr>
                ) : auditLogs.map(log => (
                  <tr key={log.id}>
                    <td className="secondary-text">{new Date(log.timestamp).toLocaleString()}</td>
                    <td>{log.actor_email}</td>
                    <td className="mono">{log.action}</td>
                    <td className="mono secondary-text">{log.organization_id ?? '—'}</td>
                    <td className="secondary-text">{log.details ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {showCreate && (
        <div className="sa-modal-backdrop">
          <form onSubmit={e => void handleCreate(e)} className="sa-modal">
            <h2>Create Organization</h2>
            <div className="sa-form-grid">
              <label className="field">
                <span className="field-label">Organization Name *</span>
                <input required className="input" value={cName} onChange={e => setCName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Organization Code (Slug) *</span>
                <input required className="input mono" value={cSlug} onChange={e => setCSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="acme-corp" />
              </label>
              <label className="field">
                <span className="field-label">Administrator Name *</span>
                <input required className="input" value={cAdminName} onChange={e => setCAdminName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Administrator Email *</span>
                <input required type="email" className="input" value={cAdminEmail} onChange={e => setCAdminEmail(e.target.value)} />
              </label>
              <label className="field sa-span-2">
                <span className="field-label">Administrator Password (12+ chars) *</span>
                <input required minLength={12} type="password" className="input" value={cAdminPassword} onChange={e => setCAdminPassword(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Time Zone</span>
                <select className="select" value={cTimezone} onChange={e => setCTimezone(e.target.value)}>
                  {COMMON_TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Screenshot Interval (sec)</span>
                <input type="number" min={30} max={3600} className="input" value={cInterval} onChange={e => setCInterval(Number(e.target.value))} />
              </label>
              <label className="field">
                <span className="field-label">Storage Provider</span>
                <select className="select" value={cStorage} onChange={e => setCStorage(e.target.value as 'supabase' | 'google_drive')}>
                  <option value="supabase">Supabase Storage</option>
                  <option value="google_drive">Google Drive</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Status</span>
                <select className="select" value={cStatus} onChange={e => setCStatus(e.target.value as 'active' | 'inactive')}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              {cStorage === 'google_drive' && (
                <label className="field sa-span-2">
                  <span className="field-label">Google Drive Root Folder ID *</span>
                  <input required className="input mono" value={cFolderId} onChange={e => setCFolderId(e.target.value)} placeholder="18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM" />
                  <span className="field-hint">Share this Drive folder (Editor) with your Google Service Account email.</span>
                </label>
              )}
            </div>
            <div className="sa-modal-footer">
              <button type="button" onClick={() => setShowCreate(false)} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Creating...' : 'Create Organization'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingOrg && (
        <div className="sa-modal-backdrop">
          <form onSubmit={e => void handleEdit(e)} className="sa-modal sa-modal-sm">
            <h2>Edit Organization</h2>
            <label className="field">
              <span className="field-label">Organization Name</span>
              <input required className="input" value={eName} onChange={e => setEName(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Organization Code</span>
              <input required className="input mono" value={eSlug} onChange={e => setESlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} />
            </label>
            <label className="field">
              <span className="field-label">Storage Provider</span>
              <select className="select" value={eStorage} onChange={e => setEStorage(e.target.value as 'supabase' | 'google_drive')}>
                <option value="supabase">Supabase Storage</option>
                <option value="google_drive">Google Drive</option>
              </select>
            </label>
            {eStorage === 'google_drive' && (
              <label className="field">
                <span className="field-label">Google Drive Root Folder ID *</span>
                <input required className="input mono" value={eFolderId} onChange={e => setEFolderId(e.target.value)} placeholder="18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM" />
                <span className="field-hint">Share this Drive folder (Editor) with your Google Service Account email.</span>
              </label>
            )}
            <div className="sa-modal-footer">
              <button type="button" onClick={() => setEditingOrg(null)} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {adminOrg && (
        <div className="sa-modal-backdrop">
          <form onSubmit={e => void handleAssignAdmin(e)} className="sa-modal sa-modal-sm">
            <h2>Assign Administrator — {adminOrg.name}</h2>
            <label className="field">
              <span className="field-label">Administrator Name</span>
              <input required className="input" value={aName} onChange={e => setAName(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Administrator Email</span>
              <input required type="email" className="input" value={aEmail} onChange={e => setAEmail(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Password (12+ chars)</span>
              <input required minLength={12} type="password" className="input" value={aPassword} onChange={e => setAPassword(e.target.value)} />
            </label>
            <div className="sa-modal-footer">
              <button type="button" onClick={() => setAdminOrg(null)} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Assigning...' : 'Assign Admin'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmToggle && (
        <div className="sa-modal-backdrop">
          <div className="sa-modal sa-modal-sm">
            <h2>{confirmToggle.status === 'active' ? 'Deactivate' : 'Activate'} Organization</h2>
            <p className="secondary-text" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              Are you sure you want to {confirmToggle.status === 'active' ? 'deactivate' : 'activate'}{' '}
              <strong style={{ color: 'var(--text)' }}>{confirmToggle.name}</strong>?
              {confirmToggle.status === 'active' && ' Active desktop and admin sessions for this organization will be revoked immediately.'}
            </p>
            <div className="sa-modal-footer">
              <button type="button" onClick={() => setConfirmToggle(null)} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="button" onClick={() => void handleToggleStatus()} className="btn btn-primary">
                {submitting ? 'Updating...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="sa-modal-backdrop">
          <div className="sa-modal sa-modal-sm">
            <h2>Delete Organization</h2>
            <p className="secondary-text" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              Are you sure you want to permanently delete{' '}
              <strong style={{ color: 'var(--text)' }}>{confirmDelete.name}</strong> ({confirmDelete.slug})?
              This will permanently remove all employees, activity logs, and{' '}
              <strong style={{ color: 'var(--danger-text)' }}>all screenshot images</strong> for this organization.
            </p>
            <div className="sa-modal-footer">
              <button type="button" onClick={() => setConfirmDelete(null)} className="btn btn-secondary">Cancel</button>
              <button
                disabled={submitting}
                type="button"
                onClick={() => void handleDeleteOrg()}
                className="btn btn-primary"
                style={{ background: '#dc2626', borderColor: '#dc2626' }}
              >
                {submitting ? 'Deleting...' : 'Delete Organization'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
