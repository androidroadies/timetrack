import { useCallback, useEffect, useState } from 'react';
import type { ChatOrgSettings } from '../../../src/shared/chat';
import { api } from '../api';

export type CommunicationSection = 'overview' | 'groups' | 'files' | 'settings';

type AdminChatOverview = {
  settings: ChatOrgSettings;
  stats: {
    totalEmployees: number;
    chatEnabledEmployees: number;
    onlineEmployees: number;
    totalGroups: number;
    activeGroups: number;
    totalMessages: number;
    totalAttachments: number;
    totalStorageBytes: number;
    openReports: number;
  };
  employees: Array<{
    id: string;
    user_id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    presence: string;
    chat_enabled: boolean;
    can_create_groups: boolean;
    can_share_files: boolean;
  }>;
  groups: Array<{
    id: string;
    name: string | null;
    description: string | null;
    created_by: string | null;
    archived_at: string | null;
    last_message_at: string | null;
    created_at: string;
    member_count: number;
  }>;
  sharedFiles: Array<{
    id: string;
    file_name: string;
    file_size: number;
    file_ext: string;
    mime_type: string;
    uploader_email: string;
    uploader_name: string;
    created_at: string;
  }>;
  reports: Array<{
    id: string;
    message_id: string;
    conversation_id: string;
    reported_by: string;
    reason: string;
    status: string;
    created_at: string;
  }>;
  auditEvents: Array<{
    id: string;
    actor_email: string | null;
    action: string;
    target_type: string;
    target_id: string;
    created_at: string;
  }>;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminCommunicationPage({
  section,
  token,
  organizationId,
}: {
  section: CommunicationSection;
  token: string;
  organizationId?: string | null;
}) {
  const [data, setData] = useState<AdminChatOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');

  const [draftSettings, setDraftSettings] = useState<ChatOrgSettings | null>(null);
  const [allowedTypesText, setAllowedTypesText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api<AdminChatOverview>('admin_chat', token, {
        operation: 'overview',
        ...(organizationId ? { organizationId } : {}),
      });
      setData(res);
      setDraftSettings(res.settings);
      setAllowedTypesText((res.settings?.allowed_file_types ?? []).join(', '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load communication data');
    } finally {
      setLoading(false);
    }
  }, [token, organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings() {
    if (!draftSettings) return;
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      const allowed_file_types = allowedTypesText
        .split(',')
        .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
        .filter(Boolean);
      await api('admin_chat', token, {
        operation: 'update_settings',
        ...(organizationId ? { organizationId } : {}),
        settings: { ...draftSettings, allowed_file_types },
      });
      setSavedNotice('Chat settings saved and recorded in audit log.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save chat settings');
    } finally {
      setSaving(false);
    }
  }

  async function toggleEmployeePerm(
    email: string,
    patch: { chat_enabled?: boolean; can_create_groups?: boolean; can_share_files?: boolean },
  ) {
    setError('');
    try {
      await api('admin_chat', token, {
        operation: 'update_employee_permissions',
        ...(organizationId ? { organizationId } : {}),
        employeeEmail: email,
        ...patch,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update employee permissions');
    }
  }

  async function manageGroup(groupId: string, groupAction: 'archive' | 'unarchive' | 'delete') {
    setError('');
    try {
      await api('admin_chat', token, {
        operation: 'manage_group',
        ...(organizationId ? { organizationId } : {}),
        groupId,
        groupAction,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update group');
    }
  }

  async function reviewReport(reportId: string, status: 'reviewed' | 'dismissed' | 'action_taken', deleteMessage = false) {
    setError('');
    try {
      await api('admin_chat', token, {
        operation: 'review_report',
        ...(organizationId ? { organizationId } : {}),
        reportId,
        status,
        deleteMessage,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update report');
    }
  }

  const title =
    section === 'overview'
      ? 'Chat Overview'
      : section === 'groups'
        ? 'Organisation Groups'
        : section === 'files'
          ? 'Shared Files'
          : 'Chat Settings';

  return (
    <section className="panel" style={{ display: 'grid', gap: '16px' }}>
      <div className="panel-title">
        <h2>Communication — {title}</h2>
        <p>
          Organisation-isolated messaging & file sharing controls. Private employee direct messages are never exposed
          to administrators; all policy and moderation actions are logged.
        </p>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {savedNotice && <div className="alert success">{savedNotice}</div>}

      {loading && !data ? (
        <p className="muted">Loading communication data…</p>
      ) : !data ? null : (
        <>
          {section === 'overview' && (
            <div style={{ display: 'grid', gap: '16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
                <div className="card">
                  <span className="muted">Chat-Enabled Employees</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {data.stats.chatEnabledEmployees} / {data.stats.totalEmployees}
                  </strong>
                </div>
                <div className="card">
                  <span className="muted">Online in Chat</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {data.stats.onlineEmployees}
                  </strong>
                </div>
                <div className="card">
                  <span className="muted">Active Groups</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {data.stats.activeGroups} / {data.stats.totalGroups}
                  </strong>
                </div>
                <div className="card">
                  <span className="muted">Total Messages</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {data.stats.totalMessages}
                  </strong>
                </div>
                <div className="card">
                  <span className="muted">Attachment Storage</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {formatBytes(data.stats.totalStorageBytes)}
                  </strong>
                </div>
                <div className="card">
                  <span className="muted">Open Reports</span>
                  <strong style={{ display: 'block', fontSize: '20px', marginTop: '4px' }}>
                    {data.stats.openReports}
                  </strong>
                </div>
              </div>

              <div className="card">
                <h3 style={{ marginBottom: '10px' }}>Employee Chat Access</h3>
                <div style={{ overflowX: 'auto' }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Presence</th>
                        <th>Chat Access</th>
                        <th>Create Groups</th>
                        <th>File Sharing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.employees.map((emp) => (
                        <tr key={emp.email}>
                          <td>
                            <strong>{emp.name}</strong>
                            <div className="muted" style={{ fontSize: '12px' }}>{emp.email}</div>
                          </td>
                          <td style={{ textTransform: 'capitalize' }}>{emp.presence}</td>
                          <td>
                            <input
                              type="checkbox"
                              checked={emp.chat_enabled}
                              onChange={(e) => void toggleEmployeePerm(emp.email, { chat_enabled: e.target.checked })}
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={emp.can_create_groups}
                              onChange={(e) => void toggleEmployeePerm(emp.email, { can_create_groups: e.target.checked })}
                            />
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              checked={emp.can_share_files}
                              onChange={(e) => void toggleEmployeePerm(emp.email, { can_share_files: e.target.checked })}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {data.reports.length > 0 && (
                <div className="card">
                  <h3 style={{ marginBottom: '10px' }}>Reported Messages</h3>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Reported By</th>
                        <th>Reason</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reports.map((r) => (
                        <tr key={r.id}>
                          <td>{r.reported_by}</td>
                          <td>{r.reason}</td>
                          <td style={{ textTransform: 'capitalize' }}>{r.status}</td>
                          <td style={{ display: 'flex', gap: '6px' }}>
                            <button type="button" className="btn btn-secondary" onClick={() => void reviewReport(r.id, 'dismissed')}>
                              Dismiss
                            </button>
                            <button type="button" className="btn btn-danger" onClick={() => void reviewReport(r.id, 'action_taken', true)}>
                              Remove Message
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {data.auditEvents.length > 0 && (
                <div className="card">
                  <h3 style={{ marginBottom: '10px' }}>Recent Communication Audit Log</h3>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Actor</th>
                        <th>Action</th>
                        <th>Target</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.auditEvents.slice(0, 15).map((ev) => (
                        <tr key={ev.id}>
                          <td>{new Date(ev.created_at).toLocaleString()}</td>
                          <td>{ev.actor_email ?? '—'}</td>
                          <td>{ev.action}</td>
                          <td>{ev.target_type}: {ev.target_id}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {section === 'groups' && (
            <div className="card">
              {data.groups.length === 0 ? (
                <p className="muted">No groups created in this organisation yet.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Group</th>
                      <th>Members</th>
                      <th>Created By</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.groups.map((g) => (
                      <tr key={g.id}>
                        <td>
                          <strong>{g.name || 'Unnamed Group'}</strong>
                          {g.description && <div className="muted" style={{ fontSize: '12px' }}>{g.description}</div>}
                        </td>
                        <td>{g.member_count}</td>
                        <td>{g.created_by ?? '—'}</td>
                        <td>{g.archived_at ? 'Archived' : 'Active'}</td>
                        <td style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void manageGroup(g.id, g.archived_at ? 'unarchive' : 'archive')}
                          >
                            {g.archived_at ? 'Unarchive' : 'Archive'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => void manageGroup(g.id, 'delete')}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {section === 'files' && (
            <div className="card">
              <div style={{ marginBottom: '12px', display: 'flex', justifyContent: 'space-between' }}>
                <strong>{data.stats.totalAttachments} shared files</strong>
                <span className="muted">Total storage used: {formatBytes(data.stats.totalStorageBytes)}</span>
              </div>
              {data.sharedFiles.length === 0 ? (
                <p className="muted">No shared chat attachments in this organisation yet.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>File</th>
                      <th>Type</th>
                      <th>Size</th>
                      <th>Uploaded By</th>
                      <th>Uploaded At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sharedFiles.map((f) => (
                      <tr key={f.id}>
                        <td>{f.file_name}</td>
                        <td style={{ textTransform: 'uppercase' }}>{f.file_ext}</td>
                        <td>{formatBytes(f.file_size)}</td>
                        <td>{f.uploader_name}</td>
                        <td>{new Date(f.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {section === 'settings' && draftSettings && (
            <div className="card" style={{ display: 'grid', gap: '14px', maxWidth: '640px' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Enable organisation internal chat</span>
                <input
                  type="checkbox"
                  checked={draftSettings.chat_enabled}
                  onChange={(e) => setDraftSettings({ ...draftSettings, chat_enabled: e.target.checked })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Allow employees to create groups</span>
                <input
                  type="checkbox"
                  checked={draftSettings.allow_group_creation}
                  onChange={(e) => setDraftSettings({ ...draftSettings, allow_group_creation: e.target.checked })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Allow file sharing in messages</span>
                <input
                  type="checkbox"
                  checked={draftSettings.allow_file_sharing}
                  onChange={(e) => setDraftSettings({ ...draftSettings, allow_file_sharing: e.target.checked })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Allow chat outside working hours</span>
                <input
                  type="checkbox"
                  checked={draftSettings.allow_after_hours}
                  onChange={(e) => setDraftSettings({ ...draftSettings, allow_after_hours: e.target.checked })}
                />
              </label>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span>Maximum file size (MB)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  className="input"
                  value={Math.round(draftSettings.max_file_size_bytes / (1024 * 1024))}
                  onChange={(e) =>
                    setDraftSettings({
                      ...draftSettings,
                      max_file_size_bytes: Math.max(1, Math.min(100, Number(e.target.value) || 25)) * 1024 * 1024,
                    })
                  }
                />
              </label>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span>Allowed file extensions (comma-separated)</span>
                <input
                  type="text"
                  className="input"
                  value={allowedTypesText}
                  onChange={(e) => setAllowedTypesText(e.target.value)}
                />
              </label>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span>Message retention policy (days)</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  className="input"
                  value={draftSettings.message_retention_days}
                  onChange={(e) =>
                    setDraftSettings({
                      ...draftSettings,
                      message_retention_days: Math.max(1, Math.min(3650, Number(e.target.value) || 365)),
                    })
                  }
                />
              </label>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span>Notification policy</span>
                <select
                  className="input"
                  value={draftSettings.notification_policy}
                  onChange={(e) =>
                    setDraftSettings({
                      ...draftSettings,
                      notification_policy: e.target.value as ChatOrgSettings['notification_policy'],
                    })
                  }
                >
                  <option value="all">All messages</option>
                  <option value="mentions_only">Mentions only</option>
                  <option value="disabled">Disabled</option>
                </select>
              </label>
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={() => void saveSettings()}
                >
                  {saving ? 'Saving…' : 'Save Chat Settings'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
