import type { ChatMessage, ChatOutboxItem, ChatTransferProgress, ChatUploadRequest } from './chat';

export const CHECK_IN_REMINDER_MESSAGE = 'Good morning, please check in';
export const IDLE_NOTIFICATION_REPEAT_SECONDS = 300;
export const EARLY_CHECKOUT_REASON_REQUIRED = 'Enter a reason to check out before completing 8 hours of active time.';
export const BREAK_TYPE_REQUIRED = 'Choose a break type.';
export const SIGN_OUT_REQUIRES_CHECKOUT = 'Check out before signing out.';
export const ACTIVITY_REASON_MAX_LENGTH = 500;

/** `id` is null only for the plain break offered when the organization has no break types. */
export type BreakTypeOption = {
  id: string | null;
  name: string;
  isPaid: boolean;
  allowedMinutes: number | null;
};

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

export type TeamTrackingSettingsDTO = {
  screenshot_tracking: boolean;
  screenshot_interval_seconds: number;
  activity_tracking: boolean;
  website_tracking: boolean;
  inactivity_tracking: boolean;
  break_tracking: boolean;
  alert_monitoring: boolean;
};

export type SupabaseDesktopState = {
  enabled: boolean;
  user: {
    user_id?: string;
    name: string;
    email: string;
    organization_id?: string | null;
    organization_name?: string | null;
  } | null;
  team?: { id: string; name: string } | null;
  teamTrackingSettings?: TeamTrackingSettingsDTO;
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
  breakTypes: BreakTypeOption[];
  currentBreak: { name: string; allowedMinutes: number | null; elapsedSeconds: number } | null;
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
  control(action: 'start' | 'pause' | 'resume' | 'stop', consent?: boolean, reason?: string, breakTypeId?: string): Promise<SupabaseDesktopState>;
  openScreenPermission(): Promise<void>;
  applyBrowserPolicyAsAdmin(): Promise<SupabaseDesktopState>;
  getUpdateState(): Promise<AppUpdateState>;
  checkForUpdate(): Promise<AppUpdateState>;
  applyUpdate(): Promise<AppUpdateState>;
  onUpdateState(listener: (state: AppUpdateState) => void): () => void;
  chat<T = Record<string, unknown>>(operation: string, payload?: Record<string, unknown>): Promise<T>;
  chatNotify(payload: {
    title: string;
    body: string;
    conversationId: string;
    silent?: boolean;
    showPreviews?: boolean;
    flashTaskbar?: boolean;
  }): Promise<boolean>;
  chatSetUnreadCount(count: number): Promise<void>;
  chatSetWindowMode(mode: 'compact' | 'chat_compact' | 'chat_expanded'): Promise<void>;
  chatSetCallState(active: boolean, callId?: string | null): Promise<void>;
  chatRequestMediaAccess(kind: 'microphone' | 'camera'): Promise<{ granted: boolean; status: string }>;
  chatDownloadAttachment(transferId: string, attachmentId: string, suggestedFileName: string): Promise<{ saved: boolean; path?: string }>;
  chatUploadFile(
    transferId: string, request: ChatUploadRequest, data: ArrayBuffer,
  ): Promise<{ cancelled: boolean; message?: ChatMessage }>;
  chatCancelTransfer(transferId: string): Promise<void>;
  onChatTransferProgress(listener: (progress: ChatTransferProgress) => void): () => void;
  chatLoadOutbox(): Promise<ChatOutboxItem[]>;
  chatSaveOutbox(items: ChatOutboxItem[]): Promise<void>;
  onOpenChatConversation(listener: (conversationId: string) => void): () => void;
  onWindowFocusChange?(listener: (focused: boolean) => void): () => void;
};
