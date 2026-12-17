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
  user: { name: string; email: string } | null;
  status: 'idle' | 'monitoring' | 'paused_manual' | 'paused_system';
  seconds: number;
  idleSeconds: number;
  isIdle: boolean;
  screenshots: number;
  screenshotIntervalSeconds: number;
  pending: number;
  message: string;
  macPermission: string;
};
export type SupabaseDesktopApi = {
  getStartup(): Promise<{ enabled: boolean; supported: boolean }>;
  setStartup(enabled: boolean): Promise<{ enabled: boolean; supported: boolean }>;
  state(): Promise<SupabaseDesktopState>;
  login(email: string, password: string): Promise<SupabaseDesktopState>;
  logout(): Promise<SupabaseDesktopState>;
  control(action: 'start' | 'pause' | 'resume' | 'stop', consent?: boolean): Promise<SupabaseDesktopState>;
  openScreenPermission(): Promise<void>;
  getUpdateState(): Promise<AppUpdateState>;
  checkForUpdate(): Promise<AppUpdateState>;
  applyUpdate(): Promise<AppUpdateState>;
  onUpdateState(listener: (state: AppUpdateState) => void): () => void;
};
