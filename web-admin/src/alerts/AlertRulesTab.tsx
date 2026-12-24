import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDebounce } from '../hooks/useDebounce';
import {
  ArrowUpDown,
  Bell,
  Briefcase,
  Clock,
  Coffee,
  Copy,
  Eye,
  Globe,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { AlertRule, AlertRuleType, TeamSummary, User } from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import {
  AlertBanner,
  Badge,
  type BadgeTone,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  Modal,
  SearchInput,
} from '../components';
import { formatTimestamp } from '../formatters';
import { AlertRuleFormModal } from './AlertRuleFormModal';

interface AlertRulesTabProps {
  teams: TeamSummary[];
  users: User[];
  timezone: string;
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
}

const RULE_TYPE_META: Record<AlertRuleType, { label: string; tone: BadgeTone }> = {
  overtime_break: { label: 'Overtime Break', tone: 'warning' },
  inactivity: { label: 'Inactivity', tone: 'danger' },
  restricted_website: { label: 'Restricted Website', tone: 'accent' },
  job_portal: { label: 'Job Portal', tone: 'neutral' },
};

function RuleTypeIcon({ type }: { type: AlertRuleType }) {
  if (type === 'overtime_break') return <Coffee size={12} aria-hidden="true" />;
  if (type === 'inactivity') return <Clock size={12} aria-hidden="true" />;
  if (type === 'job_portal') return <Briefcase size={12} aria-hidden="true" />;
  return <Globe size={12} aria-hidden="true" />;
}

export function AlertRulesTab({ teams, users, timezone, call }: AlertRulesTabProps) {
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [canManageOrgWide, setCanManageOrgWide] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');

  // Filters & sorting
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [typeFilter, setTypeFilter] = useState<'all' | AlertRuleType>('all');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<'updated_at' | 'name' | 'rule_type' | 'status'>('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const rulesReqRef = useRef(0);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AlertRule | null>(null);
  const [viewingRule, setViewingRule] = useState<AlertRule | null>(null);
  const [deletingRule, setDeletingRule] = useState<AlertRule | null>(null);

  const loadRules = useCallback(async () => {
    const reqId = ++rulesReqRef.current;
    setLoading(true);
    setError('');
    try {
      const res = await call<{
        rules: AlertRule[];
        total: number;
        canManageOrgWideRules: boolean;
      }>('list_alert_rules', {
        search: debouncedSearch.trim() || undefined,
        ruleType: typeFilter !== 'all' ? typeFilter : undefined,
        teamId: teamFilter !== 'all' ? teamFilter : undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        sortBy,
        sortDir,
        paginate: false,
      });
      if (reqId !== rulesReqRef.current) return;
      setRules(res.rules ?? []);
      setCanManageOrgWide(res.canManageOrgWideRules !== false);
    } catch (err) {
      if (reqId !== rulesReqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load alert rules');
    } finally {
      if (reqId === rulesReqRef.current) setLoading(false);
    }
  }, [call, debouncedSearch, typeFilter, teamFilter, statusFilter, sortBy, sortDir]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const pagination = useTablePage(rules, debouncedSearch, typeFilter, teamFilter, statusFilter, sortBy, sortDir);

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir(col === 'updated_at' ? 'desc' : 'asc');
    }
  };

  async function handleSaveRule(payload: Record<string, unknown>) {
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      await call('save_alert_rule', payload);
      setFormOpen(false);
      setEditingRule(null);
      setNotice(payload.ruleId ? 'Alert rule updated.' : 'Alert rule created.');
      await loadRules();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save alert rule');
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicate(rule: AlertRule) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await call('duplicate_alert_rule', { ruleId: rule.id });
      setNotice(`Duplicated "${rule.name}" (created inactive for review).`);
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to duplicate rule');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(rule: AlertRule) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await call('toggle_alert_rule', { ruleId: rule.id, isActive: !rule.is_active });
      setNotice(`${!rule.is_active ? 'Enabled' : 'Disabled'} alert rule "${rule.name}".`);
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle rule');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deletingRule) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await call('delete_alert_rule', { ruleId: deletingRule.id });
      setNotice(`Deleted alert rule "${deletingRule.name}".`);
      setDeletingRule(null);
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete rule');
    } finally {
      setSaving(false);
    }
  }

  const hasFilters = search !== '' || typeFilter !== 'all' || teamFilter !== 'all' || statusFilter !== 'all';

  const ruleConfigSummary = useMemo(
    () => (r: AlertRule) => {
      if (r.rule_type === 'overtime_break') {
        const base = r.use_shift_break_policy
          ? 'Assigned shift break policy'
          : `${r.max_duration_value ?? 0} ${r.duration_unit ?? 'minutes'}`;
        return `${base}${r.grace_period_minutes > 0 ? ` (+${r.grace_period_minutes}m grace)` : ''}`;
      }
      if (r.rule_type === 'inactivity') {
        return `Max ${r.max_duration_value ?? 0} ${r.duration_unit ?? 'minutes'} inactive`;
      }
      const preview = r.websites.slice(0, 3).map((w) => w.url_pattern).join(', ');
      const extra = r.websites.length > 3 ? ` +${r.websites.length - 3} more` : '';
      return `${r.websites.length} site${r.websites.length === 1 ? '' : 's'}: ${preview}${extra}`;
    },
    [],
  );

  return (
    <div className="flex flex-col gap-[12px]">
      {error && (
        <AlertBanner tone="error" onDismiss={() => setError('')}>
          {error}
        </AlertBanner>
      )}
      {notice && (
        <AlertBanner tone="success" onDismiss={() => setNotice('')}>
          {notice}
        </AlertBanner>
      )}

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-[10px]">
          <div className="toolbar">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search rule name, website, team, recipient…"
              iconSize={14}
              className="toolbar-grow"
            />
            <select
              className="select toolbar-select"
              aria-label="Filter by alert type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | AlertRuleType)}
            >
              <option value="all">All Alert Types</option>
              <option value="overtime_break">Overtime Break</option>
              <option value="inactivity">Inactivity</option>
              <option value="restricted_website">Restricted Website</option>
              <option value="job_portal">Job Portal</option>
            </select>
            <select
              className="select toolbar-select"
              aria-label="Filter by team"
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
            >
              <option value="all">All Teams</option>
              <option value="all_teams">Organization-Wide Only</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                </option>
              ))}
            </select>
            <select
              className="select toolbar-select"
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          <div className="toolbar">
            {hasFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSearch('');
                  setTypeFilter('all');
                  setTeamFilter('all');
                  setStatusFilter('all');
                }}
              >
                Reset filters
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => void loadRules()}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setEditingRule(null);
                setFormError('');
                setFormOpen(true);
              }}
            >
              <Plus size={14} /> Add Alert Rule
            </button>
          </div>
        </div>

        {loading && rules.length === 0 ? (
          <LoadingState message="Loading alert rules…" />
        ) : rules.length === 0 ? (
          <EmptyState
            icon={<Bell size={24} />}
            title={hasFilters ? 'No matching alert rules' : 'No alert rules configured'}
            description={
              hasFilters
                ? 'Try clearing your search or filter selections.'
                : 'Create team-based alert rules for Overtime Break, Inactivity, Restricted Websites, or Job Portals.'
            }
            action={
              !hasFilters ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setEditingRule(null);
                    setFormError('');
                    setFormOpen(true);
                  }}
                >
                  <Plus size={14} /> Add Alert Rule
                </button>
              ) : undefined
            }
          />
        ) : (
          <TableFrame label="Alert rules" pagination={pagination}>
            <table>
              <thead>
                <tr>
                  <th aria-sort={sortBy === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="emp-link-btn inline-flex items-center gap-[4px]" onClick={() => toggleSort('name')}>
                      Rule Name <ArrowUpDown size={12} aria-hidden="true" />
                    </button>
                  </th>
                  <th aria-sort={sortBy === 'rule_type' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="emp-link-btn inline-flex items-center gap-[4px]" onClick={() => toggleSort('rule_type')}>
                      Alert Type <ArrowUpDown size={12} aria-hidden="true" />
                    </button>
                  </th>
                  <th>Description</th>
                  <th>Assigned Teams</th>
                  <th>Email Recipients</th>
                  <th aria-sort={sortBy === 'status' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="emp-link-btn inline-flex items-center gap-[4px]" onClick={() => toggleSort('status')}>
                      Status <ArrowUpDown size={12} aria-hidden="true" />
                    </button>
                  </th>
                  <th aria-sort={sortBy === 'updated_at' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="emp-link-btn inline-flex items-center gap-[4px]" onClick={() => toggleSort('updated_at')}>
                      Last Updated <ArrowUpDown size={12} aria-hidden="true" />
                    </button>
                  </th>
                  <th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagination.items.map((rule) => {
                  const meta = RULE_TYPE_META[rule.rule_type];
                  const editable = rule.can_edit !== false;
                  return (
                    <tr key={rule.id}>
                      <td className="table-wrap-cell">
                        <strong>{rule.name}</strong>
                        <div className="muted text-[11px]">{ruleConfigSummary(rule)}</div>
                      </td>
                      <td>
                        <Badge tone={meta.tone}>
                          <RuleTypeIcon type={rule.rule_type} />
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="muted table-wrap-cell text-[12.5px]">
                        {rule.description || '—'}
                      </td>
                      <td className="table-wrap-cell">
                        {rule.scope_type === 'all_teams' ? (
                          <Badge tone="accent">All Teams</Badge>
                        ) : (
                          <div className="flex flex-wrap gap-[4px]">
                            {(rule.assigned_teams ?? []).slice(0, 3).map((t) => (
                              <Badge key={t.id} tone="neutral">{t.name}</Badge>
                            ))}
                            {(rule.assigned_teams ?? []).length > 3 && (
                              <Badge tone="neutral">+{(rule.assigned_teams ?? []).length - 3}</Badge>
                            )}
                            {rule.include_child_teams && (
                              <Badge tone="positive">+ Child Teams</Badge>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="table-wrap-cell">
                        {!rule.email_notification ? (
                          <span className="muted text-[12px]">Email off</span>
                        ) : (rule.recipient_summary ?? []).length === 0 ? (
                          <span className="muted text-[12px]">None configured</span>
                        ) : (
                          <div className="flex flex-wrap gap-[4px]">
                            {(rule.recipient_summary ?? []).slice(0, 2).map((label) => (
                              <Badge key={label} tone="neutral">{label}</Badge>
                            ))}
                            {(rule.recipient_summary ?? []).length > 2 && (
                              <Badge tone="neutral">+{(rule.recipient_summary ?? []).length - 2}</Badge>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <Badge tone={rule.is_active ? 'positive' : 'neutral'} dot>
                          {rule.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="tabular text-[12.5px]">{formatTimestamp(rule.updated_at, timezone)}</td>
                      <td className="actions-col">
                        <div className="inline-flex flex-wrap items-center justify-end gap-[4px]">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="View rule details"
                            aria-label={`View ${rule.name}`}
                            onClick={() => setViewingRule(rule)}
                          >
                            <Eye size={13} />
                          </button>
                          {editable && (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                title="Edit rule"
                                aria-label={`Edit ${rule.name}`}
                                onClick={() => {
                                  setEditingRule(rule);
                                  setFormError('');
                                  setFormOpen(true);
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                title="Duplicate rule"
                                aria-label={`Duplicate ${rule.name}`}
                                disabled={saving}
                                onClick={() => void handleDuplicate(rule)}
                              >
                                <Copy size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                title={rule.is_active ? 'Disable rule' : 'Enable rule'}
                                aria-label={`${rule.is_active ? 'Disable' : 'Enable'} ${rule.name}`}
                                disabled={saving}
                                onClick={() => void handleToggle(rule)}
                              >
                                <Power size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                title="Delete rule"
                                aria-label={`Delete ${rule.name}`}
                                disabled={saving}
                                onClick={() => setDeletingRule(rule)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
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

      {/* ADD / EDIT ALERT RULE MODAL */}
      <AlertRuleFormModal
        open={formOpen}
        rule={editingRule}
        teams={teams}
        users={users}
        canManageOrgWideRules={canManageOrgWide}
        saving={saving}
        error={formError}
        onClose={() => {
          setFormOpen(false);
          setEditingRule(null);
          setFormError('');
        }}
        onSave={handleSaveRule}
      />

      {/* VIEW RULE DETAILS MODAL */}
      {viewingRule && (
        <Modal
          open
          size="md"
          title={viewingRule.name}
          subtitle={viewingRule.description || 'Alert rule configuration summary'}
          onClose={() => setViewingRule(null)}
          footer={
            <div className="flex items-center justify-end gap-[8px]">
              {viewingRule.can_edit !== false && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const target = viewingRule;
                    setViewingRule(null);
                    setEditingRule(target);
                    setFormError('');
                    setFormOpen(true);
                  }}
                >
                  <Pencil size={13} /> Edit Rule
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewingRule(null)}>
                Close
              </button>
            </div>
          }
        >
          <div className="flex flex-col gap-[12px] text-[13px]">
            <div className="flex flex-wrap items-center gap-[8px]">
              <Badge tone={RULE_TYPE_META[viewingRule.rule_type].tone}>
                <RuleTypeIcon type={viewingRule.rule_type} />
                {RULE_TYPE_META[viewingRule.rule_type].label}
              </Badge>
              <Badge tone={viewingRule.is_active ? 'positive' : 'neutral'} dot>
                {viewingRule.is_active ? 'Active' : 'Inactive'}
              </Badge>
              <Badge tone="neutral">Priority {viewingRule.priority}</Badge>
              <Badge tone="neutral">Cooldown {viewingRule.cooldown_minutes}m</Badge>
            </div>

            <div className="rounded-[8px] p-[10px]" style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}>
              <div className="muted mb-[4px] text-[11px] uppercase">Rule Threshold / Criteria</div>
              <div className="font-medium">{ruleConfigSummary(viewingRule)}</div>
              {viewingRule.websites.length > 0 && (
                <div className="mt-[8px] flex flex-wrap gap-[6px]">
                  {viewingRule.websites.map((w, i) => (
                    <Badge key={`${w.url_pattern}-${i}`} tone="neutral">
                      {w.url_pattern} ({w.match_type.replace(/_/g, ' ')})
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
              <div>
                <div className="muted mb-[4px] text-[11px] uppercase">Assigned Teams</div>
                {viewingRule.scope_type === 'all_teams' ? (
                  <Badge tone="accent">All Teams (Organization-Wide)</Badge>
                ) : (
                  <div className="flex flex-wrap gap-[4px]">
                    {(viewingRule.assigned_teams ?? []).map((t) => (
                      <Badge key={t.id} tone="neutral">{t.name}</Badge>
                    ))}
                    {viewingRule.include_child_teams && <Badge tone="positive">Includes Child Teams</Badge>}
                  </div>
                )}
              </div>

              <div>
                <div className="muted mb-[4px] text-[11px] uppercase">Notifications &amp; Recipients</div>
                <div className="flex flex-wrap gap-[4px]">
                  {viewingRule.in_app_notification && <Badge tone="positive">In-App</Badge>}
                  {viewingRule.email_notification && <Badge tone="accent">Email</Badge>}
                  {(viewingRule.recipient_summary ?? []).map((r) => (
                    <Badge key={r} tone="neutral">{r}</Badge>
                  ))}
                </div>
              </div>
            </div>

            {(viewingRule.exception_employees ?? []).length > 0 && (
              <div>
                <div className="muted mb-[4px] text-[11px] uppercase">Employee Exceptions</div>
                <div className="flex flex-wrap gap-[4px]">
                  {(viewingRule.exception_employees ?? []).map((e) => (
                    <Badge key={e.user_id} tone="warning">
                      {e.name} ({e.email})
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* DELETE RULE CONFIRMATION */}
      {deletingRule && (
        <ConfirmDialog
          open
          title="Delete Alert Rule"
          tone="danger"
          confirmLabel="Delete Rule"
          busy={saving}
          onClose={() => { if (!saving) setDeletingRule(null); }}
          onConfirm={() => void handleDelete()}
          description={
            <>
              Are you sure you want to delete <strong>{deletingRule.name}</strong>?
              Historical alert logs generated by this rule will be preserved.
            </>
          }
        />
      )}
    </div>
  );
}
