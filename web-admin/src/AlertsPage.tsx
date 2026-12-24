import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  Clock,
  Coffee,
  Download,
  Eye,
  Globe,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AlertLogItem,
  AlertLogsSummary,
  AlertRule,
  AlertRuleType,
  TeamSummary,
  User,
} from './api';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { exportToCsv, exportToExcel } from './attendance/exportUtils';
import { AlertDetailModal } from './alerts/AlertDetailModal';
import { AlertRulesTab } from './alerts/AlertRulesTab';
import {
  AlertBanner,
  Badge,
  type BadgeTone,
  EmptyState,
  LoadingState,
  SearchInput,
  SegmentedControl,
  StatCard,
} from './components';
import { formatDurationSeconds, formatTimestampWithSeconds } from './formatters';
import { useDebounce } from './hooks/useDebounce';

interface AlertsPageProps {
  users: User[];
  initialTeams?: TeamSummary[];
  userRole?: string;
  today: string;
  timezone?: string;
  initialSubTab?: 'logs' | 'rules';
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
  onSelectEmployee?: (user: User, date?: string) => void;
}

const ALERT_TYPE_META: Record<AlertRuleType, { label: string; tone: BadgeTone }> = {
  overtime_break: { label: 'Overtime Break', tone: 'warning' },
  inactivity: { label: 'Inactivity', tone: 'danger' },
  restricted_website: { label: 'Restricted Website', tone: 'accent' },
  job_portal: { label: 'Job Portal', tone: 'neutral' },
};

function AlertTypeIcon({ type }: { type: AlertRuleType }) {
  if (type === 'overtime_break') return <Coffee size={12} aria-hidden="true" />;
  if (type === 'inactivity') return <Clock size={12} aria-hidden="true" />;
  if (type === 'job_portal') return <Briefcase size={12} aria-hidden="true" />;
  return <Globe size={12} aria-hidden="true" />;
}

export function AlertsPage({
  users,
  initialTeams,
  userRole,
  today,
  timezone = 'Asia/Kolkata',
  initialSubTab = 'logs',
  call,
  onSelectEmployee,
}: AlertsPageProps) {
  const userById = useMemo(() => new Map(users.map((u) => [u.user_id, u])), [users]);
  const [subTab, setSubTab] = useState<'logs' | 'rules'>(initialSubTab);

  // Shared context data (teams + rules list for filters & rule editor)
  const [teams, setTeams] = useState<TeamSummary[]>(initialTeams ?? []);
  const [rulesList, setRulesList] = useState<AlertRule[]>([]);
  const [updatingAlertId, setUpdatingAlertId] = useState<string | null>(null);
  const alertsReqRef = useRef(0);

  useEffect(() => {
    if (initialTeams) setTeams(initialTeams);
  }, [initialTeams]);

  // Alert Logs state
  const [alerts, setAlerts] = useState<AlertLogItem[]>([]);
  const [summary, setSummary] = useState<AlertLogsSummary>({
    total: 0,
    overtime_break: 0,
    restricted_website: 0,
    inactivity: 0,
    job_portal: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [startDate, setStartDate] = useState<string>(today);
  const [endDate, setEndDate] = useState<string>(today);
  const [userFilter, setUserFilter] = useState<string>('all');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | AlertRuleType>('all');
  const [ruleFilter, setRuleFilter] = useState<string>('all');
  const [reviewFilter, setReviewFilter] = useState<'all' | 'open' | 'reviewed' | 'resolved'>('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedAlert, setSelectedAlert] = useState<AlertLogItem | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadMetadata = useCallback(async () => {
    try {
      const [teamRes, ruleRes] = await Promise.all([
        initialTeams ? Promise.resolve({ teams: initialTeams }) : call<{ teams: TeamSummary[] }>('list_teams'),
        subTab === 'logs'
          ? call<{ rules: AlertRule[] }>('list_alert_rules', { paginate: false })
          : Promise.resolve(null),
      ]);
      if (!initialTeams) setTeams(teamRes.teams ?? []);
      if (ruleRes) setRulesList(ruleRes.rules ?? []);
    } catch {
      // Non-fatal metadata load
    }
  }, [call, initialTeams, subTab]);

  const loadAlerts = useCallback(async () => {
    const reqId = ++alertsReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await call<{ alerts: AlertLogItem[]; summary: AlertLogsSummary }>('alerts', {
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        userId: userFilter !== 'all' ? userFilter : undefined,
        teamId: teamFilter !== 'all' ? teamFilter : undefined,
        ruleType: typeFilter !== 'all' ? typeFilter : undefined,
        ruleId: ruleFilter !== 'all' ? ruleFilter : undefined,
        reviewStatus: reviewFilter !== 'all' ? reviewFilter : undefined,
        search: debouncedSearch.trim() || undefined,
      });
      if (reqId !== alertsReqRef.current) return;
      setAlerts(res.alerts ?? []);
      setSummary(
        res.summary ?? {
          total: (res.alerts ?? []).length,
          overtime_break: 0,
          restricted_website: 0,
          inactivity: 0,
          job_portal: 0,
        },
      );
    } catch (err) {
      if (reqId !== alertsReqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load alert logs');
    } finally {
      if (reqId === alertsReqRef.current) setLoading(false);
    }
  }, [call, startDate, endDate, userFilter, teamFilter, typeFilter, ruleFilter, reviewFilter, debouncedSearch]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    if (subTab === 'logs') {
      void loadAlerts();
    }
  }, [subTab, loadAlerts]);

  useEffect(() => {
    if (subTab !== 'logs' || !autoRefresh) return;
    const tick = () => {
      if (!document.hidden) void loadAlerts();
    };
    const id = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [subTab, autoRefresh, loadAlerts]);

  const pagination = useTablePage(
    alerts,
    startDate,
    endDate,
    userFilter,
    teamFilter,
    typeFilter,
    ruleFilter,
    reviewFilter,
    debouncedSearch,
  );

  async function quickUpdateReview(item: AlertLogItem, nextStatus: 'reviewed' | 'resolved') {
    if (updatingAlertId === item.id) return;
    setUpdatingAlertId(item.id);
    setError(null);
    setNotice(null);
    try {
      const res = await call<{ ok: boolean; alert: AlertLogItem }>('update_alert_log_status', {
        alertId: item.id,
        reviewStatus: nextStatus,
      });
      if (res.alert) {
        setAlerts((prev) => prev.map((a) => (a.id === item.id ? res.alert : a)));
        setNotice(`Marked alert as ${nextStatus}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update alert status');
    } finally {
      setUpdatingAlertId(null);
    }
  }

  function handleExport(format: 'csv' | 'excel') {
    const headers = [
      'Date & Time',
      'Alert Type',
      'Classification',
      'Rule Name',
      'Employee',
      'Employee ID',
      'Team',
      'Details',
      'Duration',
      'Notification Status',
      'Review Status',
    ];
    const rows = alerts.map((a) => [
      formatTimestampWithSeconds(a.triggered_at, timezone),
      ALERT_TYPE_META[a.rule_type]?.label ?? a.rule_type,
      a.event_classification === 'policy_event' ? 'Policy Event' : 'Policy Alert',
      a.rule_name_snapshot,
      a.employee_name_snapshot,
      a.employee_code_snapshot || a.user_id,
      a.team_name_snapshot || 'Unassigned',
      a.details,
      a.duration_seconds != null ? formatDurationSeconds(a.duration_seconds, true) : '—',
      a.notification_status,
      a.review_status,
    ]);
    const suffix = startDate && endDate ? `${startDate}_to_${endDate}` : 'all-dates';
    if (format === 'csv') exportToCsv(`alert-logs-${suffix}.csv`, headers, rows);
    else exportToExcel(`alert-logs-${suffix}.xls`, `Alert Logs (${suffix})`, headers, rows);
  }

  const hasFilters =
    startDate !== today ||
    endDate !== today ||
    userFilter !== 'all' ||
    teamFilter !== 'all' ||
    typeFilter !== 'all' ||
    ruleFilter !== 'all' ||
    reviewFilter !== 'all' ||
    search !== '';

  return (
    <div className="flex flex-col gap-[12px]">
      {/* Two-tab Alerts Module Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-[10px]">
        <SegmentedControl
          ariaLabel="Alerts module sections"
          size="md"
          value={subTab}
          onChange={(next) => {
            setSubTab(next);
            if (next === 'logs') void loadMetadata();
          }}
          options={[
            { value: 'logs', label: 'Alert Logs', icon: <Bell size={14} /> },
            { value: 'rules', label: 'Alert Rules', icon: <SlidersHorizontal size={14} /> },
          ]}
        />
      </div>

      {subTab === 'rules' ? (
        <AlertRulesTab teams={teams} users={users} timezone={timezone} call={call} />
      ) : (
        <>
          {/* 5 Summary Stat Cards */}
          <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label="Total Alerts"
              value={summary.total}
              sublabel="Matching filters"
              icon={<Bell size={15} className="muted" />}
            />
            <StatCard
              label="Overtime Break"
              value={summary.overtime_break}
              sublabel="Break limit exceeded"
              icon={<Coffee size={15} className="muted" />}
            />
            <StatCard
              label="Restricted Websites"
              value={summary.restricted_website}
              sublabel="Configured rules"
              icon={<Globe size={15} className="muted" />}
            />
            <StatCard
              label="Inactivity"
              value={summary.inactivity}
              sublabel="Idle threshold"
              icon={<Clock size={15} className="muted" />}
            />
            <StatCard
              label="Job Portals"
              value={summary.job_portal}
              sublabel="Policy events"
              icon={<Briefcase size={15} className="muted" />}
            />
          </div>

          <section className="panel">
            {/* Filters & Action Bar */}
            <div className="flex flex-col gap-[10px]">
              <div className="flex flex-wrap items-center justify-between gap-[10px]">
                <div className="toolbar">
                  <input
                    type="date"
                    className="input toolbar-select"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    aria-label="Start date"
                  />
                  <span className="muted text-[12px]">to</span>
                  <input
                    type="date"
                    className="input toolbar-select"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    aria-label="End date"
                  />
                  {(startDate || endDate) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setStartDate('');
                        setEndDate('');
                      }}
                    >
                      All dates
                    </button>
                  )}

                  <select
                    className="select toolbar-select"
                    value={userFilter}
                    onChange={(e) => setUserFilter(e.target.value)}
                    aria-label="Filter by employee"
                  >
                    <option value="all">All Employees</option>
                    {users.map((u) => (
                      <option key={u.user_id} value={u.user_id}>
                        {u.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select toolbar-select"
                    value={teamFilter}
                    onChange={(e) => setTeamFilter(e.target.value)}
                    aria-label="Filter by team"
                  >
                    <option value="all">All Teams</option>
                    {userRole !== 'manager' && <option value="unassigned">Unassigned</option>}
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select toolbar-select"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'all' | AlertRuleType)}
                    aria-label="Filter by alert type"
                  >
                    <option value="all">All Alert Types</option>
                    <option value="overtime_break">Overtime Break</option>
                    <option value="inactivity">Inactivity</option>
                    <option value="restricted_website">Restricted Website</option>
                    <option value="job_portal">Job Portal</option>
                  </select>

                  <select
                    className="select toolbar-select"
                    value={ruleFilter}
                    onChange={(e) => setRuleFilter(e.target.value)}
                    aria-label="Filter by alert rule"
                  >
                    <option value="all">All Alert Rules</option>
                    {rulesList.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select toolbar-select"
                    value={reviewFilter}
                    onChange={(e) => setReviewFilter(e.target.value as 'all' | 'open' | 'reviewed' | 'resolved')}
                    aria-label="Filter by review status"
                  >
                    <option value="all">All Review Statuses</option>
                    <option value="open">Open</option>
                    <option value="reviewed">Reviewed</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-[10px]">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search rule, employee, team, URL, details…"
                  iconSize={14}
                  className="toolbar-grow"
                />

                <div className="toolbar">
                  <label className="auto-refresh-toggle">
                    <input
                      type="checkbox"
                      checked={autoRefresh}
                      onChange={(e) => setAutoRefresh(e.target.checked)}
                    />
                    <span>Live (30s)</span>
                  </label>

                  {hasFilters && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setStartDate(today);
                        setEndDate(today);
                        setUserFilter('all');
                        setTeamFilter('all');
                        setTypeFilter('all');
                        setRuleFilter('all');
                        setReviewFilter('all');
                        setSearch('');
                      }}
                    >
                      Reset filters
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={alerts.length === 0}
                    onClick={() => handleExport('csv')}
                  >
                    <Download size={14} /> Export CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={alerts.length === 0}
                    onClick={() => handleExport('excel')}
                  >
                    <Download size={14} /> Export Excel
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void loadAlerts()}
                    disabled={loading}
                  >
                    <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <AlertBanner tone="error" onDismiss={() => setError(null)}>
                {error}
              </AlertBanner>
            )}
            {notice && (
              <AlertBanner tone="success" onDismiss={() => setNotice(null)}>
                {notice}
              </AlertBanner>
            )}

            {loading && alerts.length === 0 ? (
              <LoadingState message="Loading alert logs…" />
            ) : alerts.length === 0 ? (
              <EmptyState
                icon={<Bell size={24} />}
                title="No matching alert logs"
                description="Alerts are generated only when an employee activity matches an active alert rule configured for their team."
                action={
                  hasFilters ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setStartDate(today);
                        setEndDate(today);
                        setUserFilter('all');
                        setTeamFilter('all');
                        setTypeFilter('all');
                        setRuleFilter('all');
                        setReviewFilter('all');
                        setSearch('');
                      }}
                    >
                      Reset filters
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setSubTab('rules')}
                    >
                      <SlidersHorizontal size={14} /> Configure Alert Rules
                    </button>
                  )
                }
              />
            ) : (
              <TableFrame label="Alert logs" pagination={pagination}>
                <table>
                  <thead>
                    <tr>
                      <th>Date &amp; Time</th>
                      <th>Alert Type</th>
                      <th>Rule Name</th>
                      <th>Employee</th>
                      <th>Team</th>
                      <th>Alert Details</th>
                      <th>Duration</th>
                      <th>Notification</th>
                      <th>Review Status</th>
                      <th className="actions-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagination.items.map((item) => {
                      const meta = ALERT_TYPE_META[item.rule_type] ?? { label: item.rule_type, tone: 'neutral' as const };
                      const emp = userById.get(item.user_id);
                      return (
                        <tr key={item.id}>
                          <td className="tabular text-[12.5px]">
                            {formatTimestampWithSeconds(item.triggered_at, timezone)}
                          </td>
                          <td>
                            <div className="flex flex-col items-start gap-[3px]">
                              <Badge tone={meta.tone}>
                                <AlertTypeIcon type={item.rule_type} />
                                {meta.label}
                              </Badge>
                              {item.event_classification === 'policy_event' && (
                                <span className="muted text-[10.5px]">Policy event</span>
                              )}
                            </div>
                          </td>
                          <td className="table-wrap-cell font-medium">{item.rule_name_snapshot}</td>
                          <td>
                            <div className="user-cell-text">
                              {emp && onSelectEmployee ? (
                                <button
                                  type="button"
                                  className="emp-link-btn user-cell-name"
                                  onClick={() => onSelectEmployee(emp, item.local_date || today)}
                                >
                                  {item.employee_name_snapshot}
                                </button>
                              ) : (
                                <span className="user-cell-name">{item.employee_name_snapshot}</span>
                              )}
                              <span className="user-cell-sub">{item.employee_email_snapshot}</span>
                            </div>
                          </td>
                          <td>
                            <Badge tone={item.team_name_snapshot && item.team_name_snapshot !== 'Unassigned' ? 'neutral' : 'warning'}>
                              {item.team_name_snapshot || 'Unassigned'}
                            </Badge>
                          </td>
                          <td className="table-wrap-cell">
                            <div className="font-medium text-[12.5px]">{item.title}</div>
                            <div className="muted text-[12px]">{item.details}</div>
                          </td>
                          <td className="tabular text-[12.5px]">
                            {item.duration_seconds != null ? (
                              <div>
                                <div>{formatDurationSeconds(item.duration_seconds, true)}</div>
                                {item.exceeded_seconds != null && item.exceeded_seconds > 0 && (
                                  <div className="text-[11px]" style={{ color: 'var(--danger-text)' }}>
                                    +{formatDurationSeconds(item.exceeded_seconds, true)} over
                                  </div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            <Badge
                              tone={
                                item.notification_status === 'sent'
                                  ? 'positive'
                                  : item.notification_status === 'failed'
                                    ? 'danger'
                                    : item.notification_status === 'partial'
                                      ? 'warning'
                                      : 'neutral'
                              }
                            >
                              {item.notification_status.replace(/_/g, ' ')}
                            </Badge>
                          </td>
                          <td>
                            <Badge
                              tone={
                                item.review_status === 'resolved'
                                  ? 'positive'
                                  : item.review_status === 'reviewed'
                                    ? 'accent'
                                    : 'warning'
                              }
                              dot
                            >
                              {item.review_status === 'open'
                                ? 'Open'
                                : item.review_status === 'reviewed'
                                  ? 'Reviewed'
                                  : 'Resolved'}
                            </Badge>
                          </td>
                          <td className="actions-col">
                            <div className="inline-flex items-center justify-end gap-[4px]">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                title="View alert details"
                                onClick={() => setSelectedAlert(item)}
                              >
                                <Eye size={13} /> View
                              </button>
                              {item.review_status === 'open' && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  title="Mark as reviewed"
                                  disabled={updatingAlertId === item.id}
                                  onClick={() => void quickUpdateReview(item, 'reviewed')}
                                >
                                  Review
                                </button>
                              )}
                              {item.review_status !== 'resolved' && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  title="Resolve alert"
                                  aria-label={`Resolve alert for ${item.employee_name_snapshot}`}
                                  disabled={updatingAlertId === item.id}
                                  onClick={() => void quickUpdateReview(item, 'resolved')}
                                >
                                  <CheckCircle2 size={13} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </section>

          <AlertDetailModal
            alert={selectedAlert}
            timezone={timezone}
            call={call}
            onClose={() => setSelectedAlert(null)}
            onStatusUpdated={(updated) => {
              setSelectedAlert(updated);
              setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            }}
          />
        </>
      )}
    </div>
  );
}
