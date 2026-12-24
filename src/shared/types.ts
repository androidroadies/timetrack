import type { BreakTypeOption } from './supabaseDesktop';

export type UserRole = 'admin' | 'employee';

export type MonitoringStatus =
  | 'idle'
  | 'monitoring'
  | 'paused_manual'
  | 'paused_system';

export type DriveConnectionStatus =
  | 'connected'
  | 'offline'
  | 'auth_revoked'
  | 'connecting'
  | 'unconfigured';

export type ScreenPermissionStatus =
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'not-determined'
  | 'unknown'
  | 'not-applicable';

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type ThemePreference = 'light' | 'dark' | 'system';

export interface EmployeeProfile {
  user_id: string;
  name: string;
  email: string;
  role: UserRole;
  created_at: string;
  google_sub?: string;
  updated_at?: string;
}

export interface EmployeeStatusRecord {
  user_id: string;
  device_id: string;
  device_name: string;
  os: string;
  status: MonitoringStatus;
  last_seen: string;
  last_screenshot: string | null;
  monitored_seconds: number;
  screenshots_today: number;
  updated_at?: string;
}

export interface ScreenshotRecord {
  id: string;
  user_id: string;
  device_id: string;
  device_name?: string;
  file_name: string;
  google_drive_file_id: string;
  captured_at: string;
  uploaded_at: string;
  monitor: number;
  status: 'uploaded' | 'queued' | 'failed';
  width?: number;
  height?: number;
  size_bytes?: number;
  sha256?: string;
}

export interface TimeSegment {
  id: string;
  type: 'monitoring' | 'paused_manual' | 'paused_system' | 'idle';
  start_at: string;
  end_at: string | null;
  duration_seconds: number;
  reason?: string;
  checkout_reason?: string;
  pause_reason?: string;
  break_type_id?: string;
}

export interface AppUsageEntry {
  id: string;
  name: string;
  type: 'app' | 'url';
  duration_seconds: number;
  category: 'productive' | 'neutral' | 'unproductive';
}

export interface DailyActivityRecord {
  date: string;
  timezone: string;
  user_id: string;
  device_id: string;
  device_name: string;
  os: string;
  monitored_seconds: number;
  idle_seconds?: number;
  active_input_seconds?: number;
  last_input_at?: string | null;
  manual_pause_seconds: number;
  system_pause_seconds: number;
  screenshots_count: number;
  segments: TimeSegment[];
  screenshots: ScreenshotRecord[];
  app_usage?: AppUsageEntry[];
  updated_at: string;
}

export interface ApprovedUserEntry {
  user_id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'active' | 'suspended';
  google_sub?: string;
  private_folder_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ApprovedUsersConfig {
  version: number;
  root_folder_id: string;
  require_private_folders: boolean;
  updated_at: string;
  users: ApprovedUserEntry[];
}

export interface GlobalSettingsConfig {
  version: number;
  updated_at: string;
  screenshot_interval_seconds: number;
  screenshot_quality: number;
  screenshot_max_width: number;
  working_hours_start: string;
  working_hours_end: string;
  working_days: Weekday[];
  enforce_working_hours: boolean;
  drive_sync_interval_seconds: number;
  retention_days: number;
  local_queue_max_mb: number;
  local_queue_retention_days: number;
  sensitive_app_exclusions: string[];
  timezone: string;
  idle_timeout_seconds?: number;
}

export interface LocalPreferences {
  theme: ThemePreference;
  auto_start: boolean;
  minimize_to_tray: boolean;
  consent_accepted_at: string | null;
  consent_version: string | null;
}

export interface CombinedSettingsPayload {
  local: LocalPreferences;
  global: GlobalSettingsConfig;
  canEditGlobal: boolean;
}

export interface OAuthClientConfigInput {
  clientId: string;
  clientSecret?: string;
  rootFolderId: string;
}

export interface AuthStateDTO {
  authenticated: boolean;
  user: EmployeeProfile | null;
  driveRoleVerified: UserRole | null;
  isolationVerified: boolean;
  isolationWarning: string | null;
  employeeFolderId: string | null;
  configFolderId: string | null;
  driveStatus: DriveConnectionStatus;
  needsWorkspaceBootstrap: boolean;
  needsOAuthConfig: boolean;
  oauthConfigSource: 'env' | 'user_config' | 'none';
  rootFolderId: string;
  macScreenPermission: ScreenPermissionStatus;
  authError: string | null;
}

export interface MonitorRuntimeState {
  status: MonitoringStatus;
  sessionStartedAt: string | null;
  todayMonitoredSeconds: number;
  todayManualPauseSeconds: number;
  todaySystemPauseSeconds: number;
  todayScreenshotsCount: number;
  lastScreenshotAt: string | null;
  nextScreenshotAt: string | null;
  pendingUploadsCount: number;
  pendingUploadsBytes: number;
  driveStatus: DriveConnectionStatus;
  lastSyncAt: string | null;
  lastCaptureMessage: string | null;
  deviceId: string;
  deviceName: string;
  osName: string;
  macScreenPermission: ScreenPermissionStatus;
  consentRequired: boolean;
  outsideWorkingHours: boolean;
  breakTypes?: BreakTypeOption[];
}

export interface OfflineQueueItem {
  id: string;
  user_id: string;
  device_id: string;
  device_name: string;
  file_name: string;
  local_date: string;
  captured_at: string;
  monitor: number;
  width: number;
  height: number;
  size_bytes: number;
  sha256: string;
  blob_file: string;
  attempts: number;
  next_retry_at: string;
  created_at: string;
  last_error?: string;
}

export interface AdminEmployeeRow {
  user_id: string;
  name: string;
  email: string;
  role: UserRole;
  folder_id: string;
  device_id: string;
  device_name: string;
  os: string;
  status: MonitoringStatus;
  online: boolean;
  monitored_seconds: number;
  screenshots_today: number;
  last_screenshot: string | null;
  last_seen: string | null;
  devices: EmployeeStatusRecord[];
}

export interface AdminDashboardSummary {
  totalEmployees: number;
  onlineEmployees: number;
  offlineEmployees: number;
  monitoringEmployees: number;
  pausedEmployees: number;
  todayTotalScreenshots: number;
  todayMonitoredSeconds: number;
  lastSyncAt: string;
}

export interface AdminDashboardResponse {
  summary: AdminDashboardSummary;
  employees: AdminEmployeeRow[];
  isolationReport: DrivePermissionAuditReport;
}

export interface AdminGalleryQuery {
  userId: string;
  date: string;
  startTime?: string;
  endTime?: string;
  deviceId?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminGalleryItem extends ScreenshotRecord {
  drive_web_url: string;
  display_time: string;
  local_date: string;
}

export interface AdminGalleryResult {
  userId: string;
  employeeName: string;
  date: string;
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  availableDevices: Array<{ device_id: string; device_name: string }>;
  items: AdminGalleryItem[];
  activitySummary: {
    monitored_seconds: number;
    manual_pause_seconds: number;
    system_pause_seconds: number;
    segments: TimeSegment[];
  };
}

export interface DrivePermissionPrincipal {
  id: string;
  type: 'user' | 'group' | 'domain' | 'anyone';
  role: string;
  emailAddress?: string;
  displayName?: string;
}

export interface DrivePermissionAuditReport {
  rootFolderId: string;
  employeesFolderId: string | null;
  configFolderId: string | null;
  parentProvidesIsolation: boolean;
  requirePrivateFolders: boolean;
  issues: string[];
  recommendations: string[];
  checkedAt: string;
}

export interface AdminAccessLogEntry {
  id: string;
  timestamp: string;
  admin_user_id: string;
  admin_email: string;
  action:
    | 'view_dashboard'
    | 'view_employee_gallery'
    | 'view_screenshot'
    | 'open_in_drive'
    | 'update_settings'
    | 'upsert_user'
    | 'remove_user'
    | 'provision_folder'
    | 'audit_isolation';
  target_user_id?: string;
  target_resource_id?: string;
  details?: string;
}
