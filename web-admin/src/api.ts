const customApiUrl = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';
const projectUrl = (customApiUrl || (import.meta.env.VITE_SUPABASE_URL as string | undefined) || 'https://kiwiwaulrwquokzukdsn.supabase.co').replace(/\/$/, '');
const key = customApiUrl
  ? ((import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || '')
  : ((import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || 'sb_publishable_HgJdi1L-ZoZAZjVV5Uca7w_NevX4RYH');
const apiBase = import.meta.env.DEV && (import.meta.env.VITE_API_URL || import.meta.env.VITE_SUPABASE_URL) ? '' : projectUrl;
const sessionKey = 'timetrack.admin.session';

export const configured = Boolean(projectUrl && (customApiUrl || key));
export type Session = {
  token: string;
  expires: string;
  user: {
    user_id: string;
    name: string;
    email: string;
    role?: 'super_admin' | 'admin' | 'employee' | string;
    organization_id?: string | null;
    organization_name?: string | null;
  };
};

export function readSession(): Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null') as Session | null;
    if (
      value?.token &&
      value.user &&
      typeof value.user === 'object' &&
      Date.parse(value.expires) > Date.now()
    ) {
      return value;
    }
  } catch { /* Ignore invalid local state. */ }
  sessionStorage.removeItem(sessionKey);
  return null;
}

export function saveSession(session: Session | null) {
  if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
  else sessionStorage.removeItem(sessionKey);
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

const unauthorizedListeners = new Set<() => void>();

/**
 * Subscribe to authenticated 401 responses across every module (including Attendance,
 * Communication, and Super Admin) so expired/revoked sessions sign out cleanly
 * without logging out on 403 permission errors.
 */
export function onApiUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export async function api<T>(action: string, token?: string, data: Record<string, unknown> = {}): Promise<T> {
  if (!configured) throw new Error('API configuration is missing.');
  const response = await fetch(apiBase + '/functions/v1/admin-api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { apikey: key } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({ ...data, action }),
    cache: 'no-store',
    signal: action === 'live_screen' ? AbortSignal.timeout(10000) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (token && response.status === 401) {
      saveSession(null);
      for (const listener of unauthorizedListeners) listener();
    }
    throw new ApiError(result.error ?? 'Request failed', response.status);
  }
  return result as T;
}

export type User = {
  user_id: string;
  name: string;
  email: string;
  employee_code?: string | null;
  department?: string | null;
  role: 'admin' | 'manager' | 'employee';
  status: 'active' | 'suspended';
  is_hr?: boolean;
  team_id?: string | null;
  team_name?: string | null;
  parent_team_name?: string | null;
  shift_id?: string | null;
  shift_name?: string | null;
  last_login_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type Device = {
  user_id: string;
  device_id: string;
  device_name: string;
  os: string;
  status: string;
  pause_reason?: string | null;
  is_idle?: boolean;
  local_date?: string;
  monitored_seconds?: number;
  idle_seconds?: number;
  active_input_seconds?: number;
  last_input_at?: string | null;
  screenshots_today?: number;
  last_seen: string;
};

export type Activity = {
  user_id: string;
  employee_name?: string | null;
  employee_email?: string | null;
  device_id?: string;
  device_name?: string;
  local_date: string;
  monitored_seconds: number;
  idle_seconds?: number;
  active_input_seconds?: number;
  manual_pause_seconds: number;
  system_pause_seconds?: number;
  screenshots_count: number;
};

export type Settings = {
  organization_id: string;
  screenshot_interval_seconds: number;
  screenshot_quality: number;
  screenshot_max_width: number;
  sync_interval_seconds: number;
  retention_days: number;
  idle_timeout_seconds?: number;
  timezone: string;
  working_hours_start: string;
  working_hours_end: string;
  working_days: string[];
  enforce_working_hours: boolean;
  blocked_urls?: string[];
};

export type UsageEntry = { label: string; seconds: number };

export type DailyUsage = {
  totalSeconds: number;
  websiteSeconds: number;
  apps: UsageEntry[];
  sites: UsageEntry[];
};

export type Dashboard = {
  users: User[];
  devices: Device[];
  activities: Activity[];
  segments?: Segment[];
  date?: string;
  usage?: DailyUsage | null;
  settings: Settings;
};

export type Shot = {
  id: string;
  device_id?: string;
  captured_at: string;
  device_name: string;
  monitor: number;
  width?: number;
  height?: number;
  size_bytes?: number;
  url: string | null;
  is_flagged?: boolean;
  flagged_by?: string | null;
};

export type Segment = {
  id: string;
  user_id?: string;
  type: string;
  start_at: string;
  end_at: string | null;
  duration_seconds?: number;
  device_id: string;
  reason?: string | null;
};

export type GalleryResponse = {
  items: Shot[];
  count: number;
  page: number;
  currentAdminId?: string | null;
  activities: Activity[];
  segments: Segment[];
  applicationLogs?: ApplicationLog[];
};

export type ApplicationLog = {
  id: string;
  user_id: string;
  device_id: string;
  local_date: string;
  window_start: string;
  window_end: string;
  app_name: string;
  window_title: string | null;
  url: string | null;
  duration_seconds: number;
};

export type Log = {
  id: string;
  timestamp: string;
  user_id: string;
  device_id?: string | null;
  device_name?: string | null;
  action: string;
  details?: string | null;
};

export type Organization = {
  id: string;
  name: string;
  slug: string;
  logo_url?: string | null;
  status: 'active' | 'inactive';
  storage_provider: 'supabase' | 'google_drive';
  storage_config?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
  admins: Array<{ user_id: string; name: string; email: string }>;
  total_employees: number;
  active_employees: number;
  active_tracking_users: number;
  storage_bytes?: number;
  screenshots_count?: number;
};

export type SuperDashboard = {
  organizations: Organization[];
  summary: {
    total_organizations: number;
    active_organizations: number;
    inactive_organizations: number;
    total_employees: number;
    active_tracking_users: number;
    total_storage_bytes?: number;
  };
};

export type AdminAuditLog = {
  id: string;
  timestamp: string;
  actor_user_id: string;
  actor_email: string;
  actor_role: string;
  organization_id?: string | null;
  action: string;
  target_id?: string | null;
  details?: string | null;
};

export type TeamTrackingSettings = {
  team_id: string;
  organization_id?: string;
  inherit_from_parent: boolean;
  screenshot_tracking: boolean | null;
  screenshot_interval_seconds: number | null;
  activity_tracking: boolean | null;
  website_tracking: boolean | null;
  inactivity_tracking: boolean | null;
  break_tracking: boolean | null;
  alert_monitoring: boolean | null;
  updated_at?: string;
};

export type EffectiveTrackingSettings = {
  screenshot_tracking: boolean;
  screenshot_interval_seconds: number;
  activity_tracking: boolean;
  website_tracking: boolean;
  inactivity_tracking: boolean;
  break_tracking: boolean;
  alert_monitoring: boolean;
  inherited_from: 'organization' | 'parent_team' | 'team';
  source_team_id: string | null;
  source_team_name: string | null;
};

export type TeamSummary = {
  id: string;
  organization_id: string;
  name: string;
  code: string | null;
  description: string | null;
  parent_team_id: string | null;
  parent_team_name: string | null;
  manager_user_id: string | null;
  manager_name: string | null;
  manager_email: string | null;
  default_shift_id: string | null;
  default_shift_name: string | null;
  is_active: boolean;
  direct_member_count: number;
  total_member_count: number;
  child_count: number;
  applicable_rules_count: number;
  tracking_settings: TeamTrackingSettings | null;
  effective_tracking_settings: EffectiveTrackingSettings;
  created_at: string;
  updated_at: string;
};

export type TeamMemberItem = {
  user_id: string;
  name: string;
  email: string;
  employee_code: string | null;
  role: 'admin' | 'manager' | 'employee';
  status: 'active' | 'suspended';
  is_hr?: boolean;
  team_id: string | null;
  team_name: string;
  assigned_at?: string | null;
  assigned_shift_name: string | null;
  created_at: string;
};

export type TeamShiftOption = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_duration_minutes: number;
  is_default: boolean;
};

export type AlertRuleType = 'overtime_break' | 'inactivity' | 'restricted_website' | 'job_portal';
export type WebsiteMatchType = 'exact_domain' | 'domain_and_subdomains' | 'specific_url_path';
export type RecipientType = 'org_admin' | 'team_manager' | 'hr_user' | 'custom_email';
export type DurationUnit = 'minutes' | 'hours';

export type AlertRuleWebsite = {
  id?: string;
  website_name: string | null;
  url_pattern: string;
  match_type: WebsiteMatchType;
};

export type AlertRuleRecipient = {
  id?: string;
  recipient_type: RecipientType;
  user_id?: string | null;
  email?: string | null;
};

export type AlertRule = {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  rule_type: AlertRuleType;
  scope_type: 'all_teams' | 'selected_teams';
  include_child_teams: boolean;
  in_app_notification: boolean;
  email_notification: boolean;
  cooldown_minutes: number;
  priority: number;
  is_active: boolean;
  max_duration_value: number | null;
  duration_unit: DurationUnit | null;
  grace_period_minutes: number;
  use_shift_break_policy: boolean;
  default_match_type: WebsiteMatchType | null;
  team_ids: string[];
  assigned_teams?: Array<{ id: string; name: string }>;
  websites: AlertRuleWebsite[];
  recipients: AlertRuleRecipient[];
  recipient_summary?: string[];
  exception_user_ids: string[];
  exception_employees?: Array<{ user_id: string; name: string; email: string }>;
  can_edit?: boolean;
  assignment_source?: 'direct' | 'inherited_parent' | 'organization_wide';
  inherited_from_team_name?: string | null;
  created_at: string;
  updated_at: string;
};

export type AlertLogItem = {
  id: string;
  organization_id: string;
  rule_id: string | null;
  rule_name_snapshot: string;
  rule_type: AlertRuleType;
  event_classification: 'policy_alert' | 'policy_event';
  user_id: string;
  employee_name_snapshot: string;
  employee_email_snapshot: string;
  employee_code_snapshot: string | null;
  team_id: string | null;
  team_name_snapshot: string | null;
  local_date: string;
  triggered_at: string;
  title: string;
  details: string;
  matched_url: string | null;
  matched_domain: string | null;
  app_name: string | null;
  duration_seconds: number | null;
  allowed_seconds: number | null;
  exceeded_seconds: number | null;
  notification_status: 'pending' | 'sent' | 'partial' | 'failed' | 'skipped' | 'in_app_only';
  review_status: 'open' | 'reviewed' | 'resolved';
  reviewed_by: string | null;
  reviewed_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type AlertLogsSummary = {
  total: number;
  overtime_break: number;
  restricted_website: number;
  inactivity: number;
  job_portal: number;
};

export type AlertNotificationLogItem = {
  id: string;
  alert_log_id: string;
  channel: 'email' | 'in_app';
  recipient_email: string;
  recipient_type: string | null;
  status: 'queued' | 'sent' | 'failed' | 'skipped_cooldown' | 'skipped_unconfigured' | 'skipped_duplicate';
  attempt_count: number;
  last_error: string | null;
  subject: string | null;
  sent_at: string | null;
  created_at: string;
};
