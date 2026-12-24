import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, Edit3, Eye, HardDrive, History, LogOut, Moon, Plus, Power,
  RefreshCw, Shield, Sun, Trash2, UserPlus, Users, XCircle,
} from 'lucide-react';
import { AdminAuditLog, ApiError, Organization, Session, SuperDashboard, api } from './api';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { AlertBanner, Badge, ConfirmDialog, EmptyState, LoadingState, Modal, Pagination, SearchInput, StatCard } from './components';
import { formatBytes } from './formatters';
import skyTrackLogo from './logo.svg';

type Props = {
  session: Session;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  onSelectOrg: (org: Organization) => void;
  onLogout: () => void;
};

const COMMON_TIMEZONES = [
  'Asia/Kolkata', 'UTC', 'America/New_York', 'America/Chicago',
  'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin',
  'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney',
];

export function SuperAdminPage({ session, theme = 'dark', onToggleTheme, onSelectOrg, onLogout }: Props) {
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
  const [cStatus, setCStatus] = useState<'active' | 'inactive'>('active');

  // Edit form state
  const [eName, setEName] = useState('');
  const [eSlug, setESlug] = useState('');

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

  const orgPage = useTablePage(filteredOrgs, search, statusFilter);
  const auditPage = useTablePage(auditLogs, tab);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('create_organization', session.token, {
        name: cName.trim(),
        slug: cSlug.trim(),
        adminName: cAdminName.trim(),
        adminEmail: cAdminEmail.trim(),
        adminPassword: cAdminPassword,
        timezone: cTimezone,
        screenshotIntervalSeconds: Number(cInterval),
        storageProvider: 'supabase',
        storageConfig: {},
        status: cStatus,
      });
      setShowCreate(false);
      const createdName = cName;
      setCName(''); setCSlug(''); setCAdminName(''); setCAdminEmail(''); setCAdminPassword('');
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
    if (!editingOrg || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('update_organization', session.token, {
        organizationId: editingOrg.id,
        name: eName.trim(),
        slug: eSlug.trim(),
        storageProvider: 'supabase',
        storageConfig: {},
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
    if (!adminOrg || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api('assign_org_admin', session.token, {
        organizationId: adminOrg.id,
        name: aName.trim(),
        email: aEmail.trim(),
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
    if (!confirmToggle || submitting) return;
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
    if (!confirmDelete || submitting) return;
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
            <div className="sa-brand-icon" aria-hidden="true">
              <Shield size={20} />
            </div>
            <div>
              <h1>TimeTrack Super Admin</h1>
              <p>Multi-Organization Control Plane • {session.user.email}</p>
            </div>
          </div>
          <div className="sa-header-actions">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="btn btn-secondary btn-icon btn-sm"
                aria-label="Toggle color theme"
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              </button>
            )}
            <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm" disabled={loading}>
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
        {error && !showCreate && !editingOrg && !adminOrg && !confirmToggle && !confirmDelete && (
          <AlertBanner onDismiss={() => setError(null)}>{error}</AlertBanner>
        )}
        {notice && (
          <AlertBanner tone="success" onDismiss={() => setNotice(null)}>
            {notice}
          </AlertBanner>
        )}

        <div className="sa-stats">
          <StatCard label="Total Organizations" icon={<Building2 size={15} className="muted" aria-hidden="true" />} value={summary ? summary.total_organizations.toLocaleString() : '—'} />
          <StatCard label="Active Organizations" icon={<CheckCircle2 size={15} className="muted" aria-hidden="true" />} value={summary ? summary.active_organizations.toLocaleString() : '—'} />
          <StatCard label="Inactive Organizations" icon={<XCircle size={15} className="muted" aria-hidden="true" />} value={summary ? summary.inactive_organizations.toLocaleString() : '—'} />
          <StatCard label="Total Employees" icon={<Users size={15} className="muted" aria-hidden="true" />} value={summary ? summary.total_employees.toLocaleString() : '—'} />
          <StatCard label="Active Tracking Users" icon={<Power size={15} className="muted" aria-hidden="true" />} value={summary ? summary.active_tracking_users.toLocaleString() : '—'} />
          <StatCard label="Storage Used" icon={<HardDrive size={15} className="muted" aria-hidden="true" />} value={summary ? formatBytes(summary.total_storage_bytes) : '—'} />
        </div>

        <div className="sa-toolbar">
          <div className="sa-tabs">
            <button
              type="button"
              aria-pressed={tab === 'orgs'}
              onClick={() => setTab('orgs')}
              className={`btn btn-sm ${tab === 'orgs' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <Building2 size={14} /> Organizations
            </button>
            <button
              type="button"
              aria-pressed={tab === 'audit'}
              onClick={() => setTab('audit')}
              className={`btn btn-sm ${tab === 'audit' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <History size={14} /> Audit Log ({auditLogs.length})
            </button>
          </div>
          <button type="button" onClick={() => { setError(null); setShowCreate(true); }} className="btn btn-primary btn-sm">
            <Plus size={15} /> Create Organization
          </button>
        </div>

        {tab === 'orgs' && (
          <>
            <div className="sa-filters">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search by organization name, code, or administrator..."
                className="sa-search"
              />
              <select
                className="select"
                aria-label="Filter organizations by status"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
            </div>

            {loading && !data ? (
              <section className="panel"><LoadingState message="Loading organizations…" /></section>
            ) : filteredOrgs.length === 0 ? (
              <EmptyState icon={<Building2 size={24} />} title="No organizations match your filter" description="Try clearing your search or status filter." />
            ) : (
              <>
                <div className="sa-desktop-table">
                  <TableFrame label="Organizations" pagination={orgPage}>
                    <table className="sa-table">
                      <thead>
                        <tr>
                          <th>Logo</th>
                          <th>Organization</th>
                          <th>Code</th>
                          <th>Administrator</th>
                          <th className="num">Total</th>
                          <th className="num">Active</th>
                          <th className="num">Storage</th>
                          <th>Status</th>
                          <th>Created</th>
                          <th className="actions-col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orgPage.items.map(org => (
                          <tr key={org.id}>
                            <td>
                              <img src={skyTrackLogo} alt={org.name} className="sa-logo-badge" />
                            </td>
                            <td className="font-semibold">{org.name}</td>
                            <td className="mono">{org.slug}</td>
                            <td className="secondary-text">
                              {org.admins.length ? org.admins.map(a => a.email).join(', ') : <span className="muted">None</span>}
                            </td>
                            <td className="num">{org.total_employees}</td>
                            <td className="num">{org.active_employees}</td>
                            <td className="num secondary-text">{formatBytes(org.storage_bytes)}</td>
                            <td className="capitalize">
                              <Badge tone={org.status === 'active' ? 'positive' : 'danger'} dot>{org.status}</Badge>
                            </td>
                            <td className="secondary-text tabular">{new Date(org.created_at).toLocaleDateString()}</td>
                            <td className="actions-col">
                              <div className="sa-actions">
                                <button type="button" onClick={() => onSelectOrg(org)} className="btn btn-primary btn-sm" title="View Dashboard">
                                  <Eye size={13} /> View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setError(null);
                                    setEditingOrg(org);
                                    setEName(org.name);
                                    setESlug(org.slug);
                                  }}
                                  className="btn btn-secondary btn-icon btn-sm"
                                  aria-label={`Edit ${org.name}`}
                                  title="Edit Organization"
                                >
                                  <Edit3 size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setError(null); setAdminOrg(org); setAName(''); setAEmail(''); setAPassword(''); }}
                                  className="btn btn-secondary btn-icon btn-sm"
                                  aria-label={`Assign administrator to ${org.name}`}
                                  title="Manage Administrators"
                                >
                                  <UserPlus size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setError(null); setConfirmToggle(org); }}
                                  className="btn btn-secondary btn-sm"
                                >
                                  {org.status === 'active' ? 'Deactivate' : 'Activate'}
                                </button>
                                {org.id !== 'org_001' && (
                                  <button
                                    type="button"
                                    onClick={() => { setError(null); setConfirmDelete(org); }}
                                    className="btn btn-danger btn-icon btn-sm"
                                    aria-label={`Delete ${org.name}`}
                                    title="Delete Organization & Images"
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
                  </TableFrame>
                </div>

                <div className="sa-mobile-cards">
                  {orgPage.items.map(org => (
                    <div key={org.id} className="sa-mobile-card">
                      <div className="sa-mobile-card-head">
                        <div className="sa-mobile-card-title">
                          <img src={skyTrackLogo} alt={org.name} className="sa-logo-badge" />
                          <div>
                            <strong>{org.name}</strong>
                            <span className="mono">{org.slug}</span>
                          </div>
                        </div>
                        <Badge tone={org.status === 'active' ? 'positive' : 'danger'} dot>{org.status}</Badge>
                      </div>
                      <div className="sa-mobile-grid">
                        <div className="sa-mobile-kv">
                          <span>Administrator</span>
                          <strong>{org.admins.length ? org.admins.map(a => a.email).join(', ') : 'None'}</strong>
                        </div>
                        <div className="sa-mobile-kv">
                          <span>Employees (Active / Total)</span>
                          <strong className="tabular">{org.active_employees} / {org.total_employees}</strong>
                        </div>
                        <div className="sa-mobile-kv">
                          <span>Storage</span>
                          <strong className="tabular">{formatBytes(org.storage_bytes)}</strong>
                        </div>
                        <div className="sa-mobile-kv">
                          <span>Created</span>
                          <strong className="tabular">{new Date(org.created_at).toLocaleDateString()}</strong>
                        </div>
                      </div>
                      <div className="sa-mobile-actions">
                        <button type="button" onClick={() => onSelectOrg(org)} className="btn btn-primary btn-sm">
                          <Eye size={13} /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setEditingOrg(org);
                            setEName(org.name);
                            setESlug(org.slug);
                          }}
                          className="btn btn-secondary btn-sm"
                        >
                          <Edit3 size={13} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => { setError(null); setAdminOrg(org); setAName(''); setAEmail(''); setAPassword(''); }}
                          className="btn btn-secondary btn-sm"
                        >
                          <UserPlus size={13} /> Admin
                        </button>
                        <button type="button" onClick={() => { setError(null); setConfirmToggle(org); }} className="btn btn-secondary btn-sm">
                          {org.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                        {org.id !== 'org_001' && (
                          <button
                            type="button"
                            onClick={() => { setError(null); setConfirmDelete(org); }}
                            className="btn btn-danger btn-sm"
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <Pagination
                    page={orgPage.page}
                    totalPages={orgPage.pages}
                    totalItems={orgPage.total}
                    itemLabel="organizations"
                    onPageChange={orgPage.goTo}
                  />
                </div>
              </>
            )}
          </>
        )}

        {tab === 'audit' && (
          auditLogs.length === 0 ? (
            <EmptyState icon={<History size={24} />} title="No administrative audit events recorded yet" />
          ) : (
            <>
              <div className="sa-desktop-table">
                <TableFrame label="Super admin audit logs" pagination={auditPage}>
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
                      {auditPage.items.map(log => (
                        <tr key={log.id}>
                          <td className="secondary-text tabular">{new Date(log.timestamp).toLocaleString()}</td>
                          <td>{log.actor_email}</td>
                          <td className="mono">{log.action}</td>
                          <td className="mono secondary-text">{log.organization_id ?? '—'}</td>
                          <td className="secondary-text table-wrap-cell">{log.details ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
              </div>

              <div className="sa-mobile-cards">
                {auditPage.items.map(log => (
                  <div key={log.id} className="sa-mobile-card">
                    <div className="sa-mobile-card-head">
                      <strong className="mono text-[13px]">{log.action}</strong>
                      <span className="secondary-text text-[11px] tabular">{new Date(log.timestamp).toLocaleString()}</span>
                    </div>
                    <div className="sa-mobile-grid">
                      <div className="sa-mobile-kv">
                        <span>Actor</span>
                        <strong>{log.actor_email}</strong>
                      </div>
                      <div className="sa-mobile-kv">
                        <span>Organization</span>
                        <strong className="mono">{log.organization_id ?? '—'}</strong>
                      </div>
                    </div>
                    {log.details && (
                      <div className="sa-mobile-kv">
                        <span>Details</span>
                        <strong>{log.details}</strong>
                      </div>
                    )}
                  </div>
                ))}
                <Pagination
                  page={auditPage.page}
                  totalPages={auditPage.pages}
                  totalItems={auditPage.total}
                  itemLabel="audit logs"
                  onPageChange={auditPage.goTo}
                />
              </div>
            </>
          )
        )}
      </main>

      {showCreate && (
        <Modal open onClose={() => { if (!submitting) { setError(null); setShowCreate(false); } }} title="Create Organization">
          <form onSubmit={e => void handleCreate(e)} className="flex flex-col gap-4">
            {error && <AlertBanner>{error}</AlertBanner>}
            <div className="sa-form-grid">
              <label className="field">
                <span className="field-label">Organization Name *</span>
                <input required className="input" value={cName} onChange={e => setCName(e.target.value)} disabled={submitting} />
              </label>
              <label className="field">
                <span className="field-label">Organization Code (Slug) *</span>
                <input required className="input mono" value={cSlug} onChange={e => setCSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="acme-corp" disabled={submitting} />
              </label>
              <label className="field">
                <span className="field-label">Administrator Name *</span>
                <input required className="input" value={cAdminName} onChange={e => setCAdminName(e.target.value)} disabled={submitting} />
              </label>
              <label className="field">
                <span className="field-label">Administrator Email *</span>
                <input required type="email" className="input" value={cAdminEmail} onChange={e => setCAdminEmail(e.target.value)} disabled={submitting} />
              </label>
              <label className="field sa-span-2">
                <span className="field-label">Administrator Password (12+ chars) *</span>
                <input required minLength={12} type="password" className="input" value={cAdminPassword} onChange={e => setCAdminPassword(e.target.value)} disabled={submitting} />
              </label>
              <label className="field">
                <span className="field-label">Time Zone</span>
                <select className="select" value={cTimezone} onChange={e => setCTimezone(e.target.value)} disabled={submitting}>
                  {COMMON_TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Screenshot Interval (sec)</span>
                <input type="number" min={30} max={3600} className="input tabular" value={cInterval} onChange={e => setCInterval(Number(e.target.value))} disabled={submitting} />
              </label>
              <label className="field">
                <span className="field-label">Status</span>
                <select className="select" value={cStatus} onChange={e => setCStatus(e.target.value as 'active' | 'inactive')} disabled={submitting}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            </div>
            <div className="sa-modal-footer">
              <button type="button" disabled={submitting} onClick={() => { setError(null); setShowCreate(false); }} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Creating...' : 'Create Organization'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editingOrg && (
        <Modal open onClose={() => { if (!submitting) { setError(null); setEditingOrg(null); } }} title="Edit Organization" size="sm">
          <form onSubmit={e => void handleEdit(e)} className="flex flex-col gap-4">
            {error && <AlertBanner>{error}</AlertBanner>}
            <label className="field">
              <span className="field-label">Organization Name</span>
              <input required className="input" value={eName} onChange={e => setEName(e.target.value)} disabled={submitting} />
            </label>
            <label className="field">
              <span className="field-label">Organization Code</span>
              <input required className="input mono" value={eSlug} onChange={e => setESlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} disabled={submitting} />
            </label>
            <div className="sa-modal-footer">
              <button type="button" disabled={submitting} onClick={() => { setError(null); setEditingOrg(null); }} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {adminOrg && (
        <Modal open onClose={() => { if (!submitting) { setError(null); setAdminOrg(null); } }} title={`Assign Administrator — ${adminOrg.name}`} size="sm">
          <form onSubmit={e => void handleAssignAdmin(e)} className="flex flex-col gap-4">
            {error && <AlertBanner>{error}</AlertBanner>}
            <label className="field">
              <span className="field-label">Administrator Name</span>
              <input required className="input" value={aName} onChange={e => setAName(e.target.value)} disabled={submitting} />
            </label>
            <label className="field">
              <span className="field-label">Administrator Email</span>
              <input required type="email" className="input" value={aEmail} onChange={e => setAEmail(e.target.value)} disabled={submitting} />
            </label>
            <label className="field">
              <span className="field-label">Password (12+ chars)</span>
              <input required minLength={12} type="password" className="input" value={aPassword} onChange={e => setAPassword(e.target.value)} disabled={submitting} />
            </label>
            <div className="sa-modal-footer">
              <button type="button" disabled={submitting} onClick={() => { setError(null); setAdminOrg(null); }} className="btn btn-secondary">Cancel</button>
              <button disabled={submitting} type="submit" className="btn btn-primary">
                {submitting ? 'Assigning...' : 'Assign Admin'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {confirmToggle && (
        <ConfirmDialog
          open
          title={`${confirmToggle.status === 'active' ? 'Deactivate' : 'Activate'} Organization`}
          tone={confirmToggle.status === 'active' ? 'danger' : 'primary'}
          busy={submitting}
          onClose={() => { if (!submitting) { setError(null); setConfirmToggle(null); } }}
          onConfirm={() => void handleToggleStatus()}
          description={<>
            {error && <AlertBanner className="mb-3">{error}</AlertBanner>}
            Are you sure you want to {confirmToggle.status === 'active' ? 'deactivate' : 'activate'}{' '}
              <strong className="text-[var(--text)]">{confirmToggle.name}</strong>?
              {confirmToggle.status === 'active' && ' Active desktop and admin sessions for this organization will be revoked immediately.'}
          </>}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          open
          title="Delete Organization"
          tone="danger"
          confirmLabel="Delete Organization"
          busy={submitting}
          onClose={() => { if (!submitting) { setError(null); setConfirmDelete(null); } }}
          onConfirm={() => void handleDeleteOrg()}
          description={<>
            {error && <AlertBanner className="mb-3">{error}</AlertBanner>}
            Are you sure you want to permanently delete{' '}
              <strong className="text-[var(--text)]">{confirmDelete.name}</strong> ({confirmDelete.slug})?
              This will permanently remove all employees, activity logs, and{' '}
              <strong className="text-[var(--danger-text)]">all screenshot images</strong> for this organization.
          </>}
        />
      )}
    </div>
  );
}
