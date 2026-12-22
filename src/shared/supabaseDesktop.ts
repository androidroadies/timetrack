export const CHECK_IN_REMINDER_MESSAGE = 'Good morning, please check in';
export const EARLY_CHECKOUT_REASON_REQUIRED = 'Enter a reason to check out before completing 8 hours of active time.';
export const PAUSE_REASON_REQUIRED = 'Enter a reason to pause.';
export const SIGN_OUT_REQUIRES_CHECKOUT = 'Check out before signing out.';
export const ACTIVITY_REASON_MAX_LENGTH = 500;

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up_to_date'
  | 'error';

export type AppUpdateState = {
  currentVersion: string;
  status: AppUpdateStatus;
  availableVersion: string | null;
  progressPercent: number | null;
  message: string;
  canCheck: boolean;
  manualUpdate?: boolean;
};

export type SupabaseDesktopState = {
  enabled: boolean;
  user: {
    name: string;
    email: string;
    organization_id?: string | null;
    organization_name?: string | null;
  } | null;
  status: 'idle' | 'monitoring' | 'paused_manual' | 'paused_system';
  seconds: number;
  idleSeconds: number;
  isIdle: boolean;
  screenshots: number;
  screenshotIntervalSeconds: number;
  pending: number;
  message: string;
  macPermission: string;
  browserPolicyWarning?: string;
  browserPolicyNeedsAdmin?: boolean;
  showCheckInReminder: boolean;
  checkoutReasonRequired: boolean;
};
export type SupabaseDesktopApi = {
  pollLiveScreen(): Promise<import('./liveScreen').LiveScreenInbox>;
  prepareLifetimeScreen(requestId: string): Promise<string>;
  revokeLifetimeScreen(): Promise<void>;
  respondToLiveScreen(operation: Exclude<import('./liveScreen').LiveScreenOperation, 'poll'>, id: string, answer?: string): Promise<void>;
  setLiveScreenViewer(active: boolean): void;
  clearLiveScreenIndicator(): void;
  onStopLiveScreen(listener: () => void): () => void;
  getStartup(): Promise<{ enabled: boolean; supported: boolean }>;
  setStartup(enabled: boolean): Promise<{ enabled: boolean; supported: boolean }>;
  state(): Promise<SupabaseDesktopState>;
  login(email: string, password: string): Promise<SupabaseDesktopState>;
  logout(): Promise<SupabaseDesktopState>;
  control(action: 'start' | 'pause' | 'resume' | 'stop', consent?: boolean, reason?: string): Promise<SupabaseDesktopState>;
  openScreenPermission(): Promise<void>;
  applyBrowserPolicyAsAdmin(): Promise<SupabaseDesktopState>;
  getUpdateState(): Promise<AppUpdateState>;
  checkForUpdate(): Promise<AppUpdateState>;
  applyUpdate(): Promise<AppUpdateState>;
  onUpdateState(listener: (state: AppUpdateState) => void): () => void;
};
