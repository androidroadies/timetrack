import type {
  AdminAccessLogEntry,
  AdminDashboardResponse,
  AdminGalleryQuery,
  AdminGalleryResult,
  ApprovedUsersConfig,
  AuthStateDTO,
  CombinedSettingsPayload,
  DailyActivityRecord,
  DrivePermissionAuditReport,
  GlobalSettingsConfig,
  LocalPreferences,
  MonitorRuntimeState,
  OAuthClientConfigInput,
  ScreenPermissionStatus,
  UserRole,
} from './types';

export interface ElectronDesktopAPI {
  auth: {
    getState(): Promise<AuthStateDTO>;
    saveOAuthConfig(input: OAuthClientConfigInput): Promise<AuthStateDTO>;
    signIn(): Promise<AuthStateDTO>;
    bootstrapWorkspace(): Promise<AuthStateDTO>;
    refreshSession(): Promise<AuthStateDTO>;
    signOut(): Promise<AuthStateDTO>;
  };
  monitor: {
    getState(): Promise<MonitorRuntimeState>;
    acceptConsent(): Promise<MonitorRuntimeState>;
    start(): Promise<MonitorRuntimeState>;
    pause(): Promise<MonitorRuntimeState>;
    resume(): Promise<MonitorRuntimeState>;
    stop(): Promise<MonitorRuntimeState>;
    triggerSync(): Promise<MonitorRuntimeState>;
    getTodayActivity(): Promise<DailyActivityRecord | null>;
    onStateChanged(listener: (state: MonitorRuntimeState) => void): () => void;
  };
  settings: {
    getAll(): Promise<CombinedSettingsPayload>;
    updateLocal(
      patch: Partial<Pick<LocalPreferences, 'theme' | 'auto_start' | 'minimize_to_tray'>>,
    ): Promise<CombinedSettingsPayload>;
    updateGlobal(
      patch: Partial<Omit<GlobalSettingsConfig, 'version' | 'updated_at'>>,
    ): Promise<CombinedSettingsPayload>;
  };
  system: {
    checkPermissions(): Promise<{ macScreenPermission: ScreenPermissionStatus; platform: string }>;
    openMacScreenPrefs(): Promise<ScreenPermissionStatus>;
    openExternalUrl(url: string): Promise<boolean>;
    getAppInfo(): Promise<{
      name: string;
      version: string;
      platform: string;
      electronVersion: string;
      autoLaunchSupported: boolean;
      appReady: boolean;
    }>;
  };
  admin: {
    getDashboard(): Promise<AdminDashboardResponse>;
    getEmployeeGallery(query: AdminGalleryQuery): Promise<AdminGalleryResult>;
    getScreenshotData(fileId: string, targetUserId: string): Promise<string>;
    listApprovedUsers(): Promise<ApprovedUsersConfig>;
    upsertApprovedUser(input: {
      user_id: string;
      name: string;
      email: string;
      role: UserRole;
      status: 'active' | 'suspended';
      private_folder_id?: string;
    }): Promise<ApprovedUsersConfig>;
    removeApprovedUser(email: string): Promise<ApprovedUsersConfig>;
    provisionPrivateFolder(userId: string): Promise<{
      folderId: string;
      audit: DrivePermissionAuditReport;
      users: ApprovedUsersConfig;
    }>;
    auditIsolation(): Promise<DrivePermissionAuditReport>;
    getAccessLogs(): Promise<AdminAccessLogEntry[]>;
    recordDriveOpen(fileId: string, targetUserId: string): Promise<boolean>;
  };
}
