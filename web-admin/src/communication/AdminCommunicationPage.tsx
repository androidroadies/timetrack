import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, FolderOpen, MessageSquare, MessagesSquare, PhoneCall, ShieldAlert, Sliders, UsersRound } from 'lucide-react';
import { decodeChatText, type ChatOrgSettings } from '../../../src/shared/chat';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import { useReportDirty } from '../hooks/useReportDirty';
import { api } from '../api';
import {
  AlertBanner,
  Badge,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  Modal,
  PanelHeader,
  SearchInput,
  StatCard,
} from '../components';
import { formatBytes, formatTimestamp } from '../formatters';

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
    totalCalls?: number;
    activeCalls?: number;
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
    can_make_calls?: boolean;
  }>;
  groups: Array<{
    id: string;
    name: string | null;
    description: string | null;
    created_by: string | null;
    created_by_name?: string | null;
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
    reporter_name?: string;
    /** True when the text was shared with administrators at the time of the report. */
    has_content?: boolean;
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

function presenceTone(presence: string) {
  const normalized = presence.toLowerCase();
  if (normalized === 'online') return 'positive' as const;
  if (normalized === 'away') return 'warning' as const;
  return 'neutral' as const;
}

function reportTone(status: string) {
  const normalized = status.toLowerCase();
  if (normalized === 'open') return 'warning' as const;
  if (normalized === 'action_taken') return 'danger' as const;
  if (normalized === 'reviewed') return 'positive' as const;
  return 'neutral' as const;
}

export function AdminCommunicationPage({
  section,
  token,
  organizationId,
  timezone = 'Asia/Kolkata',
  refreshKey,
  onDirtyChange,
}: {
  section: CommunicationSection;
  token: string;
  organizationId?: string | null;
  timezone?: string;
  refreshKey?: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [data, setData] = useState<AdminChatOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [draftSettings, setDraftSettings] = useState<ChatOrgSettings | null>(null);
  const [allowedTypesText, setAllowedTypesText] = useState('');
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<AdminChatOverview['groups'][number] | null>(null);
  const [confirmRemoveReport, setConfirmRemoveReport] = useState<AdminChatOverview['reports'][number] | null>(null);

  const [viewed, setViewed] = useState<{ content: string; senderName: string; reportedAt: string; reason: string } | null>(null);

  useEffect(() => {
    setSearch('');
    setSavedNotice('');
    setError('');
  }, [section]);

  const loadReqRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++loadReqRef.current;
    setLoading(true);
    setError('');
    try {
      const res = await api<AdminChatOverview>('admin_chat', token, {
        operation: 'overview',
        ...(organizationId ? { organizationId } : {}),
      });
      if (reqId !== loadReqRef.current) return;
      setData(res);
      setDraftSettings(res.settings);
      setAllowedTypesText((res.settings?.allowed_file_types ?? []).join(', '));
    } catch (err) {
      if (reqId !== loadReqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load communication data');
    } finally {
      if (reqId === loadReqRef.current) setLoading(false);
    }
  }, [token, organizationId]);

  // Also when moving between the pages of this section, so new reports and files show up
  useEffect(() => {
    void load();
  }, [load, refreshKey, section]);

  const filteredEmployees = useMemo(() => {
    const list = data?.employees ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (emp) => emp.name.toLowerCase().includes(q) || emp.email.toLowerCase().includes(q),
    );
  }, [data?.employees, search]);

  const filteredGroups = useMemo(() => {
    const list = data?.groups ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (g) =>
        (g.name ?? '').toLowerCase().includes(q) ||
        (g.description ?? '').toLowerCase().includes(q) ||
        (g.created_by ?? '').toLowerCase().includes(q),
    );
  }, [data?.groups, search]);

  const filteredFiles = useMemo(() => {
    const list = data?.sharedFiles ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (f) =>
        f.file_name.toLowerCase().includes(q) ||
        f.file_ext.toLowerCase().includes(q) ||
        f.uploader_name.toLowerCase().includes(q) ||
        f.uploader_email.toLowerCase().includes(q),
    );
  }, [data?.sharedFiles, search]);

  const employeePage = useTablePage(filteredEmployees, section, search);
  const groupPage = useTablePage(filteredGroups, section, search);
  const filePage = useTablePage(filteredFiles, section, search);
  const reportPage = useTablePage(data?.reports ?? [], section);
  const auditPage = useTablePage(data?.auditEvents ?? [], section);

  const settingsDirty = useMemo(() => {
    if (!data?.settings || !draftSettings) return false;
    const currentAllowed = (data.settings.allowed_file_types ?? []).join(', ');
    return (
      draftSettings.chat_enabled !== data.settings.chat_enabled ||
      draftSettings.allow_group_creation !== data.settings.allow_group_creation ||
      draftSettings.allow_file_sharing !== data.settings.allow_file_sharing ||
      (draftSettings.allow_calls !== false) !== (data.settings.allow_calls !== false) ||
      (draftSettings.allow_video_calls !== false) !== (data.settings.allow_video_calls !== false) ||
      draftSettings.allow_after_hours !== data.settings.allow_after_hours ||
      draftSettings.moderation_enabled !== data.settings.moderation_enabled ||
      draftSettings.max_file_size_bytes !== data.settings.max_file_size_bytes ||
      draftSettings.message_retention_days !== data.settings.message_retention_days ||
      draftSettings.notification_policy !== data.settings.notification_policy ||
      allowedTypesText !== currentAllowed
    );
  }, [data?.settings, draftSettings, allowedTypesText]);

  useReportDirty(section === 'settings' && settingsDirty, onDirtyChange);

  async function saveSettings() {
    if (!draftSettings || saving) return;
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
    patch: { chat_enabled?: boolean; can_create_groups?: boolean; can_share_files?: boolean; can_make_calls?: boolean },
  ) {
    if (busyId) return;
    setBusyId(email);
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
    } finally {
      setBusyId(null);
    }
  }

  async function manageGroup(groupId: string, groupAction: 'archive' | 'unarchive' | 'delete') {
    if (busyId) return;
    setBusyId(groupId);
    setError('');
    setSavedNotice('');
    try {
      await api('admin_chat', token, {
        operation: 'manage_group',
        ...(organizationId ? { organizationId } : {}),
        groupId,
        groupAction,
      });
      setConfirmDeleteGroup(null);
      setSavedNotice(
        groupAction === 'delete'
          ? 'Group deleted.'
          : groupAction === 'archive'
            ? 'Group archived.'
            : 'Group unarchived.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update group');
    } finally {
      setBusyId(null);
    }
  }

  async function viewReport(report: AdminChatOverview['reports'][number]) {
    if (busyId) return;
    setBusyId(report.id);
    setError('');
    try {
      const res = await api<{ content: string; senderName: string; reportedAt: string }>('admin_chat', token, {
        operation: 'view_reported_message',
        ...(organizationId ? { organizationId } : {}),
        reportId: report.id,
      });
      setViewed({ ...res, reason: report.reason });
      // Shows the new audit entry
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the reported message');
    } finally {
      setBusyId(null);
    }
  }

  async function reviewReport(reportId: string, status: 'reviewed' | 'dismissed' | 'action_taken', deleteMessage = false) {
    if (busyId) return;
    setBusyId(reportId);
    setError('');
    setSavedNotice('');
    try {
      await api('admin_chat', token, {
        operation: 'review_report',
        ...(organizationId ? { organizationId } : {}),
        reportId,
        status,
        deleteMessage,
      });
      setConfirmRemoveReport(null);
      setSavedNotice(deleteMessage ? 'Reported message removed.' : 'Report status updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update report');
    } finally {
      setBusyId(null);
    }
  }

  const title =
    section === 'overview'
      ? 'Chat Overview'
      : section === 'groups'
        ? 'Organization Groups'
        : section === 'files'
          ? 'Shared Files'
          : 'Chat Settings';

  return (
    <div className="space-y-4">
      <PanelHeader
        title={`Communication — ${title}`}
        subtitle="Organization-isolated messaging and file sharing controls. Employee conversations are not visible to administrators. Only the text of a reported message can be opened, only while reported message review is on, and every view is logged."
      />

      {error && (
        <AlertBanner tone="error" onDismiss={() => setError('')}>
          {error}
        </AlertBanner>
      )}
      {savedNotice && (
        <AlertBanner tone="success" onDismiss={() => setSavedNotice('')}>
          {savedNotice}
        </AlertBanner>
      )}

      {loading && !data ? (
        <section className="panel">
          <LoadingState message="Loading communication data…" />
        </section>
      ) : !data ? null : (
        <>
          {section === 'overview' && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <StatCard
                  label="Chat-Enabled"
                  value={`${data.stats.chatEnabledEmployees.toLocaleString()} / ${data.stats.totalEmployees.toLocaleString()}`}
                  icon={<MessageSquare size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Online in Chat"
                  value={data.stats.onlineEmployees.toLocaleString()}
                  icon={<Activity size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Active Groups"
                  value={`${data.stats.activeGroups.toLocaleString()} / ${data.stats.totalGroups.toLocaleString()}`}
                  icon={<UsersRound size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Total Messages"
                  value={data.stats.totalMessages.toLocaleString()}
                  icon={<MessagesSquare size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Calls (Live / Total)"
                  value={`${(data.stats.activeCalls ?? 0).toLocaleString()} / ${(data.stats.totalCalls ?? 0).toLocaleString()}`}
                  icon={<PhoneCall size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Attachment Storage"
                  value={formatBytes(data.stats.totalStorageBytes)}
                  icon={<FolderOpen size={15} className="muted" aria-hidden="true" />}
                />
                <StatCard
                  label="Open Reports"
                  value={data.stats.openReports.toLocaleString()}
                  icon={<ShieldAlert size={15} className="muted" aria-hidden="true" />}
                />
              </div>

              <section className="panel">
                <PanelHeader
                  title="Employee Chat Access"
                  subtitle={`${filteredEmployees.length} of ${data.employees.length} employees`}
                  actions={
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder="Search employees…"
                      className="toolbar-grow"
                    />
                  }
                />
                {filteredEmployees.length === 0 ? (
                  <EmptyState
                    icon={<MessageSquare size={22} />}
                    title={data.employees.length ? 'No matching employees' : 'No employees available'}
                    description={data.employees.length ? 'Try adjusting your search query.' : undefined}
                  />
                ) : (
                  <TableFrame label="Employee chat access" pagination={employeePage}>
                    <table>
                      <thead>
                        <tr>
                          <th>Employee</th>
                          <th>Presence</th>
                          <th className="perm-col">Chat Access</th>
                          <th className="perm-col">Create Groups</th>
                          <th className="perm-col">File Sharing</th>
                          <th className="perm-col">Voice &amp; Video Calls</th>
                        </tr>
                      </thead>
                      <tbody>
                        {employeePage.items.map((emp) => {
                          const rowBusy = busyId === emp.email;
                          return (
                            <tr key={emp.email}>
                              <td>
                                <div className="user-cell-text">
                                  <span className="user-cell-name">{emp.name}</span>
                                  <span className="user-cell-sub">{emp.email}</span>
                                </div>
                              </td>
                              <td className="capitalize">
                                <Badge tone={presenceTone(emp.presence)} dot>{emp.presence}</Badge>
                              </td>
                              <td className="perm-col">
                                <input
                                  type="checkbox"
                                  checked={emp.chat_enabled}
                                  disabled={rowBusy}
                                  aria-label={`Enable chat access for ${emp.name}`}
                                  onChange={(e) => void toggleEmployeePerm(emp.email, { chat_enabled: e.target.checked })}
                                />
                              </td>
                              <td className="perm-col">
                                <input
                                  type="checkbox"
                                  checked={emp.can_create_groups}
                                  disabled={rowBusy}
                                  aria-label={`Allow group creation for ${emp.name}`}
                                  onChange={(e) => void toggleEmployeePerm(emp.email, { can_create_groups: e.target.checked })}
                                />
                              </td>
                              <td className="perm-col">
                                <input
                                  type="checkbox"
                                  checked={emp.can_share_files}
                                  disabled={rowBusy}
                                  aria-label={`Allow file sharing for ${emp.name}`}
                                  onChange={(e) => void toggleEmployeePerm(emp.email, { can_share_files: e.target.checked })}
                                />
                              </td>
                              <td className="perm-col">
                                <input
                                  type="checkbox"
                                  checked={emp.can_make_calls !== false}
                                  disabled={rowBusy}
                                  aria-label={`Allow voice and video calls for ${emp.name}`}
                                  onChange={(e) => void toggleEmployeePerm(emp.email, { can_make_calls: e.target.checked })}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableFrame>
                )}
              </section>

              {data.reports.length > 0 && (
                <section className="panel">
                  <PanelHeader
                    title="Reported Messages"
                    subtitle={`${data.reports.length} moderation ${data.reports.length === 1 ? 'report' : 'reports'}`}
                  />
                  <TableFrame label="Reported messages" pagination={reportPage}>
                    <table>
                      <thead>
                        <tr>
                          <th>Reported By</th>
                          <th>Reason</th>
                          <th>Status</th>
                          <th className="actions-col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reportPage.items.map((r) => (
                          <tr key={r.id}>
                            <td><span className="cell-text">{r.reporter_name ?? r.reported_by}</span></td>
                            <td className="table-wrap-cell">{decodeChatText(r.reason)}</td>
                            <td className="capitalize">
                              <Badge tone={reportTone(r.status)} dot>{r.status.replace(/_/g, ' ')}</Badge>
                            </td>
                            <td className="actions-col">
                              <div className="inline-flex items-center justify-end gap-[6px]">
                                {data.settings.moderation_enabled && r.has_content && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    disabled={busyId === r.id}
                                    onClick={() => void viewReport(r)}
                                  >
                                    View Message
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busyId === r.id || r.status !== 'open'}
                                  onClick={() => void reviewReport(r.id, 'dismissed')}
                                >
                                  Dismiss
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={busyId === r.id || r.status === 'action_taken'}
                                  onClick={() => setConfirmRemoveReport(r)}
                                >
                                  Remove Message
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableFrame>
                </section>
              )}

              {data.auditEvents.length > 0 && (
                <section className="panel">
                  <PanelHeader
                    title="Recent Communication Audit Log"
                    subtitle={`${data.auditEvents.length} recorded events`}
                  />
                  <TableFrame label="Communication audit log" pagination={auditPage}>
                    <table>
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Actor</th>
                          <th>Action</th>
                          <th>Target</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditPage.items.map((ev) => (
                          <tr key={ev.id}>
                            <td className="tabular">{formatTimestamp(ev.created_at, timezone)}</td>
                            <td><span className="cell-text">{ev.actor_email ?? '—'}</span></td>
                            <td><Badge tone="neutral">{ev.action.replace(/_/g, ' ')}</Badge></td>
                            <td className="mono">{ev.target_type}: {ev.target_id}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableFrame>
                </section>
              )}
            </>
          )}

          {section === 'groups' && (
            <section className="panel">
              <PanelHeader
                title="Groups"
                subtitle={`${filteredGroups.length} of ${data.groups.length} groups`}
                actions={
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search groups…"
                    className="toolbar-grow"
                  />
                }
              />
              {filteredGroups.length === 0 ? (
                <EmptyState
                  icon={<UsersRound size={22} />}
                  title={data.groups.length ? 'No matching groups' : 'No groups created yet'}
                  description={
                    data.groups.length
                      ? 'Try clearing your search filter.'
                      : 'Groups created by team members in this organization will appear here.'
                  }
                />
              ) : (
                <TableFrame label="Organization groups" pagination={groupPage}>
                  <table>
                    <thead>
                      <tr>
                        <th>Group</th>
                        <th className="num">Members</th>
                        <th>Created By</th>
                        <th>Status</th>
                        <th className="actions-col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupPage.items.map((g) => (
                        <tr key={g.id}>
                          <td>
                            <div className="user-cell-text">
                              <span className="user-cell-name">{decodeChatText(g.name || 'Unnamed Group')}</span>
                              {g.description && <span className="user-cell-sub">{decodeChatText(g.description)}</span>}
                            </div>
                          </td>
                          <td className="num">{g.member_count}</td>
                          <td><span className="cell-text">{g.created_by_name ?? g.created_by ?? '—'}</span></td>
                          <td>
                            <Badge tone={g.archived_at ? 'neutral' : 'positive'} dot>
                              {g.archived_at ? 'Archived' : 'Active'}
                            </Badge>
                          </td>
                          <td className="actions-col">
                            <div className="inline-flex items-center justify-end gap-[6px]">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={busyId === g.id}
                                onClick={() => void manageGroup(g.id, g.archived_at ? 'unarchive' : 'archive')}
                              >
                                {g.archived_at ? 'Unarchive' : 'Archive'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={busyId === g.id}
                                onClick={() => setConfirmDeleteGroup(g)}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
              )}
            </section>
          )}

          {section === 'files' && (
            <section className="panel">
              <PanelHeader
                title="Shared Files"
                subtitle={`${data.stats.totalAttachments} shared files · Total storage used: ${formatBytes(data.stats.totalStorageBytes)}`}
                actions={
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search files or uploader…"
                    className="toolbar-grow"
                  />
                }
              />
              {filteredFiles.length === 0 ? (
                <EmptyState
                  icon={<FolderOpen size={22} />}
                  title={data.sharedFiles.length ? 'No matching files' : 'No shared files yet'}
                  description={
                    data.sharedFiles.length
                      ? 'Try adjusting your search query.'
                      : 'Attachments shared in organization conversations will appear here.'
                  }
                />
              ) : (
                <TableFrame label="Shared files" pagination={filePage}>
                  <table>
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Type</th>
                        <th className="num">Size</th>
                        <th>Uploaded By</th>
                        <th>Uploaded At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filePage.items.map((f) => (
                        <tr key={f.id}>
                          <td className="font-medium"><span className="cell-text">{f.file_name}</span></td>
                          <td><Badge tone="neutral">{f.file_ext.toUpperCase()}</Badge></td>
                          <td className="num">{formatBytes(f.file_size)}</td>
                          <td><span className="cell-text">{f.uploader_name}</span></td>
                          <td className="tabular">{formatTimestamp(f.created_at, timezone)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
              )}
            </section>
          )}

          {section === 'settings' && draftSettings && (
            <form
              className="panel max-w-2xl"
              onSubmit={(e) => {
                e.preventDefault();
                void saveSettings();
              }}
            >
              <PanelHeader
                title="Policy & Storage Limits"
                subtitle="Control messaging features, allowed attachment formats, and retention."
                actions={settingsDirty ? <Badge tone="warning" dot>Unsaved changes</Badge> : undefined}
              />

              <div className="space-y-2">
                <label className="checkbox-row justify-between">
                  <span>Enable organization internal chat</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.chat_enabled}
                    onChange={(e) => setDraftSettings({ ...draftSettings, chat_enabled: e.target.checked })}
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>Allow employees to create groups</span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled}
                    checked={draftSettings.allow_group_creation}
                    onChange={(e) => setDraftSettings({ ...draftSettings, allow_group_creation: e.target.checked })}
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>Allow file sharing in messages</span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled}
                    checked={draftSettings.allow_file_sharing}
                    onChange={(e) => setDraftSettings({ ...draftSettings, allow_file_sharing: e.target.checked })}
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>Allow voice &amp; group calls in chat</span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled}
                    checked={draftSettings.allow_calls !== false}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        allow_calls: e.target.checked,
                        ...(e.target.checked ? {} : { allow_video_calls: false }),
                      })
                    }
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>Allow video cameras during chat calls</span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled || draftSettings.allow_calls === false}
                    checked={draftSettings.allow_calls !== false && draftSettings.allow_video_calls !== false}
                    onChange={(e) => setDraftSettings({ ...draftSettings, allow_video_calls: e.target.checked })}
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>Allow chat outside working hours</span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled}
                    checked={draftSettings.allow_after_hours}
                    onChange={(e) => setDraftSettings({ ...draftSettings, allow_after_hours: e.target.checked })}
                  />
                </label>
                <label className="checkbox-row justify-between">
                  <span>
                    Let administrators read reported messages
                    <span className="field-hint block">
                      Employees are told in the app. Only messages reported while this is on can be read, and every view is logged.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={!draftSettings.chat_enabled}
                    checked={draftSettings.moderation_enabled}
                    onChange={(e) => setDraftSettings({ ...draftSettings, moderation_enabled: e.target.checked })}
                  />
                </label>
              </div>

              <div className="fields-grid">
                <label className="field">
                  <span className="field-label">Maximum file size (MB)</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="input tabular"
                    value={Math.round(draftSettings.max_file_size_bytes / (1024 * 1024))}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        max_file_size_bytes: Math.max(1, Math.min(100, Number(e.target.value) || 25)) * 1024 * 1024,
                      })
                    }
                  />
                  <span className="field-hint">1 – 100 MB per attachment</span>
                </label>
                <label className="field">
                  <span className="field-label">Message retention policy (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    className="input tabular"
                    value={draftSettings.message_retention_days}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        message_retention_days: Math.max(1, Math.min(3650, Number(e.target.value) || 365)),
                      })
                    }
                  />
                  <span className="field-hint">Older messages and their files are permanently deleted every day</span>
                </label>
              </div>

              <label className="field">
                <span className="field-label">Allowed file extensions (comma-separated)</span>
                <input
                  type="text"
                  className="input"
                  value={allowedTypesText}
                  onChange={(e) => setAllowedTypesText(e.target.value)}
                  placeholder="png, jpg, pdf, docx, xlsx"
                />
              </label>

              <label className="field">
                <span className="field-label">Notification policy</span>
                <select
                  className="select"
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

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saving || !settingsDirty}
                  onClick={() => {
                    setDraftSettings(data.settings);
                    setAllowedTypesText((data.settings.allowed_file_types ?? []).join(', '));
                  }}
                >
                  Reset
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Sliders size={14} />
                  <span>{saving ? 'Saving…' : 'Save Chat Settings'}</span>
                </button>
              </div>
            </form>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteGroup)}
        onClose={() => { if (!busyId) setConfirmDeleteGroup(null); }}
        onConfirm={() => { if (confirmDeleteGroup) void manageGroup(confirmDeleteGroup.id, 'delete'); }}
        title="Delete Group"
        confirmLabel="Delete Group"
        tone="danger"
        busy={Boolean(confirmDeleteGroup && busyId === confirmDeleteGroup.id)}
        description={
          confirmDeleteGroup ? (
            <>
              Are you sure you want to permanently delete{' '}
              <strong>{confirmDeleteGroup.name || 'Unnamed Group'}</strong>? All group messages and membership history
              will be removed.
            </>
          ) : null
        }
      />

      <Modal open={Boolean(viewed)} onClose={() => setViewed(null)} title="Reported message" size="sm">
        {viewed && (
          <div className="space-y-2 text-[13px] leading-relaxed">
            <p className="muted">Sent by {viewed.senderName}, reported {formatTimestamp(viewed.reportedAt, timezone)}</p>
            <p className="whitespace-pre-wrap break-words">{decodeChatText(viewed.content)}</p>
            <p className="muted">Reason: {decodeChatText(viewed.reason)}</p>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmRemoveReport)}
        onClose={() => { if (!busyId) setConfirmRemoveReport(null); }}
        onConfirm={() => {
          if (confirmRemoveReport) void reviewReport(confirmRemoveReport.id, 'action_taken', true);
        }}
        title="Remove Reported Message"
        confirmLabel="Remove Message"
        tone="danger"
        busy={Boolean(confirmRemoveReport && busyId === confirmRemoveReport.id)}
        description={
          confirmRemoveReport ? (
            <>
              Remove the message reported by <strong>{confirmRemoveReport.reporter_name ?? confirmRemoveReport.reported_by}</strong> (reason:{' '}
              “{decodeChatText(confirmRemoveReport.reason)}”)? This moderation action is recorded in the audit log.
            </>
          ) : null
        }
      />
    </div>
  );
}
