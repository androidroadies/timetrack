const projectUrl = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) || 'https://kiwiwaulrwquokzukdsn.supabase.co').replace(/\/$/, '');
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || 'sb_publishable_HgJdi1L-ZoZAZjVV5Uca7w_NevX4RYH';
const apiBase = import.meta.env.DEV && import.meta.env.VITE_SUPABASE_URL ? '' : projectUrl;
const sessionKey = 'timetrack.admin.session';

export const configured = Boolean(projectUrl && key);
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
    if (value?.token && Date.parse(value.expires) > Date.now()) return value;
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

export async function api<T>(action: string, token?: string, data: Record<string, unknown> = {}): Promise<T> {
  if (!configured) throw new Error('Supabase configuration is missing.');
  const response = await fetch(apiBase + '/functions/v1/admin-api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key!, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ ...data, action }),
    cache: 'no-store',
    signal: action === 'live_screen' ? AbortSignal.timeout(10000) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(result.error ?? 'Request failed', response.status);
  return result as T;
}

export type User = {
  user_id: string;
  name: string;
  email: string;
  role: 'admin' | 'employee';
  status: 'active' | 'suspended';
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
