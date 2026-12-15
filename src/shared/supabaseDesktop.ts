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
  state(): Promise<SupabaseDesktopState>;
  login(email: string, password: string): Promise<SupabaseDesktopState>;
  logout(): Promise<SupabaseDesktopState>;
  control(action: 'start' | 'pause' | 'resume' | 'stop', consent?: boolean): Promise<SupabaseDesktopState>;
};
