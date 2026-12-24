import { useEffect, useState, type FormEvent } from 'react';
import { Briefcase, Clock, Coffee, Globe, Mail, Plus, X } from 'lucide-react';
import type {
  AlertRule,
  AlertRuleRecipient,
  AlertRuleType,
  AlertRuleWebsite,
  DurationUnit,
  TeamSummary,
  User,
  WebsiteMatchType,
} from '../api';
import {
  AlertBanner,
  Badge,
  EmployeeMultiPicker,
  Modal,
  TeamTreeSelector,
  WebsiteTagInput,
} from '../components';

interface AlertRuleFormModalProps {
  open: boolean;
  rule: AlertRule | null;
  teams: TeamSummary[];
  users: User[];
  canManageOrgWideRules: boolean;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AlertRuleFormModal({
  open,
  rule,
  teams,
  users,
  canManageOrgWideRules,
  saving,
  error,
  onClose,
  onSave,
}: AlertRuleFormModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ruleType, setRuleType] = useState<AlertRuleType>('overtime_break');
  const [scopeType, setScopeType] = useState<'all_teams' | 'selected_teams'>('selected_teams');
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [includeChildTeams, setIncludeChildTeams] = useState(false);
  const [exceptionUserIds, setExceptionUserIds] = useState<string[]>([]);
  const [showExceptions, setShowExceptions] = useState(false);

  // Notification settings
  const [inAppNotification, setInAppNotification] = useState(true);
  const [emailNotification, setEmailNotification] = useState(true);
  const [cooldownMinutes, setCooldownMinutes] = useState(30);
  const [priority, setPriority] = useState(100);
  const [isActive, setIsActive] = useState(true);

  // Email recipients
  const [notifyOrgAdmin, setNotifyOrgAdmin] = useState(true);
  const [notifyTeamManager, setNotifyTeamManager] = useState(true);
  const [notifyAllHr, setNotifyAllHr] = useState(false);
  const [selectedHrUserIds, setSelectedHrUserIds] = useState<string[]>([]);
  const [customEmails, setCustomEmails] = useState<string[]>([]);
  const [customEmailInput, setCustomEmailInput] = useState('');
  const [localError, setLocalError] = useState('');

  // Dynamic: Overtime Break & Inactivity
  const [maxDurationValue, setMaxDurationValue] = useState<number>(30);
  const [durationUnit, setDurationUnit] = useState<DurationUnit>('minutes');
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState<number>(0);
  const [useShiftBreakPolicy, setUseShiftBreakPolicy] = useState<boolean>(false);

  // Dynamic: Restricted Website & Job Portal
  const [defaultMatchType, setDefaultMatchType] = useState<WebsiteMatchType>('domain_and_subdomains');
  const [websites, setWebsites] = useState<AlertRuleWebsite[]>([]);

  useEffect(() => {
    if (!open) return;
    setLocalError('');
    setCustomEmailInput('');

    if (rule) {
      setName(rule.name);
      setDescription(rule.description ?? '');
      setRuleType(rule.rule_type);
      setScopeType(rule.scope_type);
      setSelectedTeamIds(rule.team_ids ?? []);
      setIncludeChildTeams(Boolean(rule.include_child_teams));
      setExceptionUserIds(rule.exception_user_ids ?? []);
      setShowExceptions((rule.exception_user_ids ?? []).length > 0);
      setInAppNotification(rule.in_app_notification !== false);
      setEmailNotification(rule.email_notification !== false);
      setCooldownMinutes(rule.cooldown_minutes ?? 30);
      setPriority(rule.priority ?? 100);
      setIsActive(rule.is_active !== false);

      setMaxDurationValue(rule.max_duration_value ?? (rule.rule_type === 'inactivity' ? 15 : 30));
      setDurationUnit(rule.duration_unit ?? 'minutes');
      setGracePeriodMinutes(rule.grace_period_minutes ?? 0);
      setUseShiftBreakPolicy(Boolean(rule.use_shift_break_policy));
      setDefaultMatchType(rule.default_match_type ?? 'domain_and_subdomains');
      setWebsites(rule.websites ?? []);

      const recs = rule.recipients ?? [];
      setNotifyOrgAdmin(recs.some((r) => r.recipient_type === 'org_admin'));
      setNotifyTeamManager(recs.some((r) => r.recipient_type === 'team_manager'));
      setNotifyAllHr(recs.some((r) => r.recipient_type === 'hr_user' && !r.user_id));
      setSelectedHrUserIds(
        recs.filter((r) => r.recipient_type === 'hr_user' && r.user_id).map((r) => String(r.user_id)),
      );
      setCustomEmails(
        recs
          .filter((r) => r.recipient_type === 'custom_email' && r.email)
          .map((r) => String(r.email).toLowerCase()),
      );
    } else {
      setName('');
      setDescription('');
      setRuleType('overtime_break');
      setScopeType('selected_teams');
      setSelectedTeamIds([]);
      setIncludeChildTeams(false);
      setExceptionUserIds([]);
      setShowExceptions(false);
      setInAppNotification(true);
      setEmailNotification(true);
      setCooldownMinutes(30);
      setPriority(100);
      setIsActive(true);
      setMaxDurationValue(30);
      setDurationUnit('minutes');
      setGracePeriodMinutes(0);
      setUseShiftBreakPolicy(false);
      setDefaultMatchType('domain_and_subdomains');
      setWebsites([]);
      setNotifyOrgAdmin(true);
      setNotifyTeamManager(true);
      setNotifyAllHr(false);
      setSelectedHrUserIds([]);
      setCustomEmails([]);
    }
  }, [open, rule, canManageOrgWideRules]);

  const handleRuleTypeChange = (nextType: AlertRuleType) => {
    setRuleType(nextType);
    setLocalError('');
    if (!rule) {
      if (nextType === 'overtime_break') {
        setMaxDurationValue(30);
        setDurationUnit('minutes');
        setGracePeriodMinutes(0);
      } else if (nextType === 'inactivity') {
        setMaxDurationValue(15);
        setDurationUnit('minutes');
      }
    }
  };

  const addCustomEmailsFromInput = () => {
    setLocalError('');
    const parts = customEmailInput
      .split(/[\r\n,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    const valid: string[] = [];
    const invalid: string[] = [];
    for (const em of parts) {
      if (EMAIL_RE.test(em)) valid.push(em);
      else invalid.push(em);
    }
    if (valid.length > 0) {
      setCustomEmails((prev) => [...new Set([...prev, ...valid])]);
    }
    if (invalid.length > 0) {
      setLocalError(`Invalid email address(es): ${invalid.join(', ')}`);
      setCustomEmailInput(invalid.join(', '));
    } else {
      setCustomEmailInput('');
    }
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError('');
    if (!name.trim()) {
      setLocalError('Rule Name is required.');
      return;
    }
    if (scopeType === 'selected_teams' && selectedTeamIds.length === 0) {
      setLocalError('Select at least one team, or choose All Teams.');
      return;
    }
    if ((ruleType === 'restricted_website' || ruleType === 'job_portal') && websites.length === 0) {
      setLocalError('Add at least one website domain or URL.');
      return;
    }

    const recipients: AlertRuleRecipient[] = [];
    if (notifyOrgAdmin) recipients.push({ recipient_type: 'org_admin' });
    if (notifyTeamManager) recipients.push({ recipient_type: 'team_manager' });
    if (notifyAllHr) recipients.push({ recipient_type: 'hr_user', user_id: null });
    for (const uid of selectedHrUserIds) {
      recipients.push({ recipient_type: 'hr_user', user_id: uid });
    }
    for (const email of customEmails) {
      recipients.push({ recipient_type: 'custom_email', email });
    }

    const payload: Record<string, unknown> = {
      ruleId: rule?.id,
      name: name.trim(),
      description: description.trim() || null,
      ruleType,
      scopeType,
      teamIds: scopeType === 'selected_teams' ? selectedTeamIds : [],
      includeChildTeams: scopeType === 'selected_teams' ? includeChildTeams : false,
      exceptionUserIds,
      recipients,
      inAppNotification,
      emailNotification,
      cooldownMinutes: Number(cooldownMinutes),
      priority: Number(priority),
      isActive,
    };

    if (ruleType === 'overtime_break') {
      payload.maxDurationValue = Number(maxDurationValue);
      payload.durationUnit = durationUnit;
      payload.gracePeriodMinutes = Number(gracePeriodMinutes);
      payload.useShiftBreakPolicy = useShiftBreakPolicy;
    } else if (ruleType === 'inactivity') {
      payload.maxDurationValue = Number(maxDurationValue);
      payload.durationUnit = durationUnit;
    } else {
      payload.defaultMatchType = defaultMatchType;
      payload.websites = websites;
    }

    await onSave(payload);
  }

  const hrCandidates = users.filter((u) => u.status === 'active');
  const employeeCandidates = users.filter((u) => u.role === 'employee' || u.role === 'manager');

  return (
    <Modal
      open={open}
      size="lg"
      title={rule ? `Edit Alert Rule: ${rule.name}` : 'Add Alert Rule'}
      subtitle="Configure team-scoped alert thresholds, website rules, exceptions, and notification recipients."
      onClose={() => { if (!saving) onClose(); }}
    >
      <form className="dialog-form" onSubmit={handleSubmit}>
        {(error || localError) && (
          <AlertBanner tone="error" onDismiss={() => setLocalError('')}>
            {error || localError}
          </AlertBanner>
        )}

        {/* Common Identity & Type */}
        <div className="fields-grid">
          <label className="field">
            <span className="field-label">
              Rule Name <span className="required-mark" aria-hidden="true">*</span>
            </span>
            <input
              className="input"
              required
              maxLength={140}
              disabled={saving}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Accounts Overtime Break Limit"
            />
          </label>

          <label className="field">
            <span className="field-label">
              Alert Rule Type <span className="required-mark" aria-hidden="true">*</span>
            </span>
            <select
              className="select"
              disabled={saving}
              value={ruleType}
              onChange={(e) => handleRuleTypeChange(e.target.value as AlertRuleType)}
            >
              <option value="overtime_break">Overtime Break</option>
              <option value="inactivity">Inactivity</option>
              <option value="restricted_website">Restricted Website</option>
              <option value="job_portal">Job Portal</option>
            </select>
          </label>
        </div>

        <label className="field">
          <span className="field-label">Description (optional)</span>
          <textarea
            className="input"
            rows={2}
            maxLength={600}
            disabled={saving}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe when this alert rule applies and how reviewers should handle it"
          />
        </label>

        {/* DYNAMIC TYPE-SPECIFIC SECTION */}
        <div
          className="flex flex-col gap-[12px] rounded-[10px] p-[14px]"
          style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
        >
          {ruleType === 'overtime_break' && (
            <>
              <div className="flex items-center gap-[8px] font-semibold">
                <Coffee size={15} className="muted" />
                <span>Overtime Break Configuration</span>
              </div>
              <label className="checkbox-row text-[13px]">
                <input
                  type="checkbox"
                  checked={useShiftBreakPolicy}
                  disabled={saving}
                  onChange={(e) => setUseShiftBreakPolicy(e.target.checked)}
                />
                <span>Use Assigned Shift Break Policy (use each employee&apos;s shift break limit when assigned)</span>
              </label>
              <div className="fields-grid three-col">
                <label className="field">
                  <span className="field-label">
                    {useShiftBreakPolicy ? 'Fallback Allowed Break Duration' : 'Maximum Allowed Break Duration'}{' '}
                    <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <input
                    type="number"
                    className="input tabular"
                    min={1}
                    max={durationUnit === 'hours' ? 12 : 720}
                    required
                    disabled={saving}
                    value={maxDurationValue}
                    onChange={(e) => setMaxDurationValue(Number(e.target.value))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Duration Unit</span>
                  <select
                    className="select"
                    disabled={saving}
                    value={durationUnit}
                    onChange={(e) => setDurationUnit(e.target.value as DurationUnit)}
                  >
                    <option value="minutes">Minutes</option>
                    <option value="hours">Hours</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Grace Period (minutes)</span>
                  <input
                    type="number"
                    className="input tabular"
                    min={0}
                    max={240}
                    disabled={saving}
                    value={gracePeriodMinutes}
                    onChange={(e) => setGracePeriodMinutes(Number(e.target.value))}
                  />
                </label>
              </div>
              <p className="field-hint">
                Generates one alert per continuous break session once exceeded, and updates the duration automatically when the employee resumes work.
              </p>
            </>
          )}

          {ruleType === 'inactivity' && (
            <>
              <div className="flex items-center gap-[8px] font-semibold">
                <Clock size={15} className="muted" />
                <span>Inactivity Configuration</span>
              </div>
              <div className="fields-grid">
                <label className="field">
                  <span className="field-label">
                    Maximum Inactivity Duration <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <input
                    type="number"
                    className="input tabular"
                    min={1}
                    max={durationUnit === 'hours' ? 12 : 720}
                    required
                    disabled={saving}
                    value={maxDurationValue}
                    onChange={(e) => setMaxDurationValue(Number(e.target.value))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Duration Unit</span>
                  <select
                    className="select"
                    disabled={saving}
                    value={durationUnit}
                    onChange={(e) => setDurationUnit(e.target.value as DurationUnit)}
                  >
                    <option value="minutes">Minutes</option>
                    <option value="hours">Hours</option>
                  </select>
                </label>
              </div>
              <p className="field-hint">
                Inactivity alerts are suppressed during approved breaks, outside authorized working hours, during approved leave, before check-in, and after checkout. Only activity timestamps are used—keystrokes are never recorded.
              </p>
            </>
          )}

          {ruleType === 'restricted_website' && (
            <>
              <div className="flex items-center gap-[8px] font-semibold">
                <Globe size={15} className="muted" />
                <span>Restricted Websites Configuration</span>
              </div>
              <WebsiteTagInput
                websites={websites}
                onChange={setWebsites}
                defaultMatchType={defaultMatchType}
                onDefaultMatchTypeChange={setDefaultMatchType}
                placeholder="e.g. facebook.com, instagram.com, netflix.com"
                bulkPlaceholder={'facebook.com\ninstagram.com\nnetflix.com\nreddit.com'}
                disabled={saving}
              />
            </>
          )}

          {ruleType === 'job_portal' && (
            <>
              <div className="flex items-center gap-[8px] font-semibold">
                <Briefcase size={15} className="muted" />
                <span>Job Portal Policy Event Configuration</span>
              </div>
              <AlertBanner tone="info">
                Job portal visits are logged as <strong>policy events</strong> for review—not automatically classified as misconduct. Exclude HR or Recruitment teams by selecting only applicable teams or adding employee exceptions below.
              </AlertBanner>
              <WebsiteTagInput
                websites={websites}
                onChange={setWebsites}
                defaultMatchType={defaultMatchType}
                onDefaultMatchTypeChange={setDefaultMatchType}
                placeholder="e.g. naukri.com, indeed.com, linkedin.com/jobs"
                bulkPlaceholder={'naukri.com\nindeed.com\nlinkedin.com/jobs\nglassdoor.com'}
                disabled={saving}
              />
            </>
          )}
        </div>

        {/* TEAM ASSIGNMENT */}
        <div className="field">
          <span className="field-label">
            Select Teams <span className="required-mark" aria-hidden="true">*</span>
          </span>
          <TeamTreeSelector
            teams={teams}
            scopeType={scopeType}
            onScopeTypeChange={setScopeType}
            selectedTeamIds={selectedTeamIds}
            onSelectedTeamIdsChange={setSelectedTeamIds}
            includeChildTeams={includeChildTeams}
            onIncludeChildTeamsChange={setIncludeChildTeams}
            canSelectAllTeams={canManageOrgWideRules}
            disabled={saving}
          />
        </div>

        {/* EMPLOYEE EXCEPTIONS */}
        <div className="flex flex-col gap-[8px]">
          <div className="flex items-center justify-between gap-[8px]">
            <span className="field-label">
              Employee Exceptions (optional) {exceptionUserIds.length > 0 ? `(${exceptionUserIds.length})` : ''}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowExceptions((prev) => !prev)}
            >
              {showExceptions ? 'Hide Exceptions' : 'Configure Exceptions'}
            </button>
          </div>
          {showExceptions && (
            <EmployeeMultiPicker
              employees={employeeCandidates}
              selectedIds={exceptionUserIds}
              onChange={setExceptionUserIds}
              maxHeight={180}
              disabled={saving}
              placeholder="Search employees to exempt from this rule…"
            />
          )}
        </div>

        {/* NOTIFICATIONS & RECIPIENTS */}
        <div
          className="flex flex-col gap-[12px] rounded-[10px] p-[14px]"
          style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-[8px] font-semibold">
            <Mail size={15} className="muted" />
            <span>Notifications &amp; Email Recipients</span>
          </div>

          <div className="flex flex-wrap items-center gap-[16px]">
            <label className="checkbox-row text-[13px]">
              <input
                type="checkbox"
                checked={inAppNotification}
                disabled={saving}
                onChange={(e) => setInAppNotification(e.target.checked)}
              />
              <span>In-App Notification</span>
            </label>
            <label className="checkbox-row text-[13px]">
              <input
                type="checkbox"
                checked={emailNotification}
                disabled={saving}
                onChange={(e) => setEmailNotification(e.target.checked)}
              />
              <span>Email Notification</span>
            </label>
            <label className="checkbox-row text-[13px]">
              <input
                type="checkbox"
                checked={isActive}
                disabled={saving}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <span>Rule Active</span>
            </label>
          </div>

          {emailNotification && (
            <div className="flex flex-col gap-[10px]">
              <span className="field-label">Send Email To</span>
              <div className="flex flex-wrap items-center gap-[14px]">
                <label className="checkbox-row text-[13px]">
                  <input
                    type="checkbox"
                    checked={notifyOrgAdmin}
                    disabled={saving}
                    onChange={(e) => setNotifyOrgAdmin(e.target.checked)}
                  />
                  <span>Organization Admin</span>
                </label>
                <label className="checkbox-row text-[13px]">
                  <input
                    type="checkbox"
                    checked={notifyTeamManager}
                    disabled={saving}
                    onChange={(e) => setNotifyTeamManager(e.target.checked)}
                  />
                  <span>Team Manager</span>
                </label>
                <label className="checkbox-row text-[13px]">
                  <input
                    type="checkbox"
                    checked={notifyAllHr}
                    disabled={saving}
                    onChange={(e) => setNotifyAllHr(e.target.checked)}
                  />
                  <span>All Authorized HR Users</span>
                </label>
              </div>

              {hrCandidates.length > 0 && (
                <label className="field">
                  <span className="field-label text-[12px]">Specific Authorized HR / Reviewer Users (optional)</span>
                  <div className="flex flex-wrap gap-[6px]">
                    {selectedHrUserIds.map((uid) => {
                      const u = hrCandidates.find((c) => c.user_id === uid);
                      return (
                        <Badge key={uid} tone="accent" className="gap-[4px]">
                          <span>{u ? `${u.name} (${u.email})` : uid}</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            style={{ width: 16, height: 16, padding: 0 }}
                            aria-label={`Remove ${u?.name ?? uid}`}
                            onClick={() => setSelectedHrUserIds((prev) => prev.filter((id) => id !== uid))}
                          >
                            <X size={11} aria-hidden="true" />
                          </button>
                        </Badge>
                      );
                    })}
                  </div>
                  <select
                    className="select"
                    value=""
                    disabled={saving}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && !selectedHrUserIds.includes(val)) {
                        setSelectedHrUserIds((prev) => [...prev, val]);
                      }
                    }}
                  >
                    <option value="">Add an authorized organization user…</option>
                    {hrCandidates
                      .filter((u) => !selectedHrUserIds.includes(u.user_id))
                      .map((u) => (
                        <option key={u.user_id} value={u.user_id}>
                          {u.name} ({u.email}){u.is_hr ? ' · HR' : ''}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <div className="field">
                <span className="field-label text-[12px]">Authorized Custom Email Recipients</span>
                <div className="flex items-center gap-[8px]">
                  <input
                    type="text"
                    className="input flex-1"
                    aria-label="Custom recipient email addresses"
                    placeholder="hr-alerts@company.com (comma-separated supported)"
                    value={customEmailInput}
                    disabled={saving}
                    onChange={(e) => setCustomEmailInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomEmailsFromInput();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={saving || !customEmailInput.trim()}
                    onClick={addCustomEmailsFromInput}
                  >
                    <Plus size={13} /> Add Email
                  </button>
                </div>
                {customEmails.length > 0 && (
                  <div className="mt-[4px] flex flex-wrap gap-[6px]">
                    {customEmails.map((em) => (
                      <Badge key={em} tone="neutral" className="gap-[4px]">
                        <span>{em}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          style={{ width: 16, height: 16, padding: 0 }}
                          aria-label={`Remove ${em}`}
                          onClick={() => setCustomEmails((prev) => prev.filter((item) => item !== em))}
                        >
                          <X size={11} />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="fields-grid">
            <label className="field">
              <span className="field-label">Notification Cooldown (minutes)</span>
              <input
                type="number"
                className="input tabular"
                min={0}
                max={1440}
                disabled={saving}
                value={cooldownMinutes}
                onChange={(e) => setCooldownMinutes(Number(e.target.value))}
              />
              <span className="field-hint">Prevents duplicate emails for the same rule &amp; employee within this window.</span>
            </label>

            <label className="field">
              <span className="field-label">Rule Priority (1 = highest)</span>
              <input
                type="number"
                className="input tabular"
                min={1}
                max={1000}
                disabled={saving}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
              />
              <span className="field-hint">Used to resolve conflicts when two equally specific rules overlap.</span>
            </label>
          </div>
        </div>

        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : rule ? 'Save Alert Rule' : 'Create Alert Rule'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
