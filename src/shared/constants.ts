export const APP_NAME = 'Employee Monitor';
export const APP_VERSION = '1.0.0';

export const DEFAULT_ROOT_FOLDER_ID = '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const CONSENT_VERSION = '1.0.0';

export const GOOGLE_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_OAUTH_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const GOOGLE_DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive',
] as const;

export const DRIVE_FOLDER_NAMES = {
  CONFIG: 'Config',
  EMPLOYEES: 'Employees',
  ADMIN_LOGS: 'AdminLogs',
} as const;

export const DRIVE_FILE_NAMES = {
  APPROVED_USERS: 'approved_users.json',
  SETTINGS: 'settings.json',
  PROFILE: 'profile.json',
  STATUS: 'status.json',
  ACTIVITY: 'activity.json',
} as const;

export const DEFAULT_SENSITIVE_APPS = [
  '1Password',
  'Bitwarden',
  'KeePass',
  'KeePassXC',
  'Keychain Access',
  'LastPass',
  'Dashlane',
  'Private Browsing',
  'InPrivate',
  'Incognito',
];

export const DEFAULT_GLOBAL_SETTINGS = {
  version: 1,
  screenshot_interval_seconds: 300,
  screenshot_quality: 75,
  screenshot_max_width: 1920,
  working_hours_start: '09:00',
  working_hours_end: '18:00',
  working_days: ['mon', 'tue', 'wed', 'thu', 'fri'] as const,
  enforce_working_hours: false,
  drive_sync_interval_seconds: 60,
  retention_days: 90,
  local_queue_max_mb: 500,
  local_queue_retention_days: 7,
  sensitive_app_exclusions: DEFAULT_SENSITIVE_APPS,
  timezone: DEFAULT_TIMEZONE,
  idle_timeout_seconds: 300,
};

export const DEFAULT_LOCAL_PREFERENCES = {
  theme: 'system' as const,
  auto_start: false,
  minimize_to_tray: true,
  consent_accepted_at: null,
  consent_version: null,
};

export const IPC_CHANNELS = {
  AUTH_GET_STATE: 'auth:getState',
  AUTH_SAVE_OAUTH_CONFIG: 'auth:saveOAuthConfig',
  AUTH_SIGN_IN: 'auth:signIn',
  AUTH_SIGN_OUT: 'auth:signOut',
  AUTH_BOOTSTRAP_WORKSPACE: 'auth:bootstrapWorkspace',
  AUTH_REFRESH_SESSION: 'auth:refreshSession',

  MONITOR_GET_STATE: 'monitor:getState',
  MONITOR_ACCEPT_CONSENT: 'monitor:acceptConsent',
  MONITOR_START: 'monitor:start',
  MONITOR_PAUSE: 'monitor:pause',
  MONITOR_RESUME: 'monitor:resume',
  MONITOR_STOP: 'monitor:stop',
  MONITOR_TRIGGER_SYNC: 'monitor:triggerSync',
  MONITOR_GET_TODAY_ACTIVITY: 'monitor:getTodayActivity',
  MONITOR_STATE_CHANGED: 'monitor:stateChanged',

  SETTINGS_GET_ALL: 'settings:getAll',
  SETTINGS_UPDATE_LOCAL: 'settings:updateLocal',
  SETTINGS_UPDATE_GLOBAL: 'settings:updateGlobal',

  SYSTEM_CHECK_PERMISSIONS: 'system:checkPermissions',
  SYSTEM_OPEN_MAC_SCREEN_PREFS: 'system:openMacScreenPrefs',
  SYSTEM_OPEN_EXTERNAL_URL: 'system:openExternalUrl',
  SYSTEM_GET_APP_INFO: 'system:getAppInfo',

  ADMIN_GET_DASHBOARD: 'admin:getDashboard',
  ADMIN_GET_EMPLOYEE_GALLERY: 'admin:getEmployeeGallery',
  ADMIN_GET_SCREENSHOT_DATA: 'admin:getScreenshotData',
  ADMIN_LIST_APPROVED_USERS: 'admin:listApprovedUsers',
  ADMIN_UPSERT_APPROVED_USER: 'admin:upsertApprovedUser',
  ADMIN_REMOVE_APPROVED_USER: 'admin:removeApprovedUser',
  ADMIN_PROVISION_PRIVATE_FOLDER: 'admin:provisionPrivateFolder',
  ADMIN_AUDIT_ISOLATION: 'admin:auditIsolation',
  ADMIN_GET_ACCESS_LOGS: 'admin:getAccessLogs',
  ADMIN_RECORD_DRIVE_OPEN: 'admin:recordDriveOpen',
} as const;
