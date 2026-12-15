import { app, ipcMain, shell } from 'electron';
import { APP_NAME, APP_VERSION, IPC_CHANNELS } from '@shared/constants';
import {
  adminGalleryQuerySchema,
  globalSettingsPatchSchema,
  localPreferencesPatchSchema,
  oauthClientConfigInputSchema,
  openExternalUrlSchema,
  provisionFolderInputSchema,
  recordDriveOpenSchema,
  removeApprovedUserInputSchema,
  screenshotDataRequestSchema,
  upsertApprovedUserInputSchema,
} from '@shared/schemas';
import type { CombinedSettingsPayload } from '@shared/types';
import type { AuthorizationService } from '../auth/authorizationService';
import type { AppConfigService } from '../config/appConfig';
import type { AdminDriveService } from '../google-drive/adminService';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import type { MonitoringEngine } from '../scheduler/monitoringEngine';
import type { ScreenshotCaptureService } from '../screenshot/captureService';
import type { AdminAuditLogger } from '../security/auditLogger';
import { isAllowedExternalUrl } from '../security/urlValidator';
import type { SettingsStore } from '../storage/settingsStore';

export interface MainServicesContainer {
  appConfig: AppConfigService;
  auth: AuthorizationService;
  settingsStore: SettingsStore;
  monitoring: MonitoringEngine;
  captureService: ScreenshotCaptureService;
  adminService: AdminDriveService;
  auditLogger: AdminAuditLogger;
  driveClient: GoogleDriveClient;
}

export function registerIpcHandlers(services: MainServicesContainer): void {
  const {
    appConfig,
    auth,
    settingsStore,
    monitoring,
    captureService,
    adminService,
    auditLogger,
    driveClient,
  } = services;

  ipcMain.handle(IPC_CHANNELS.AUTH_GET_STATE, async () => {
    return auth.getAuthStateDto();
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_SAVE_OAUTH_CONFIG, async (_event, rawInput: unknown) => {
    const input = oauthClientConfigInputSchema.parse(rawInput);
    await appConfig.saveUserOAuthConfig(input);
    return auth.initializeOrRefreshSession();
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_SIGN_IN, async () => {
    const state = await auth.signIn();
    const ctx = auth.getActiveContext();
    if (ctx) {
      auditLogger.configureDriveTarget(driveClient, ctx.workspace.adminLogsFolderId);
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_BOOTSTRAP_WORKSPACE, async () => {
    const state = await auth.bootstrapWorkspace();
    const ctx = auth.getActiveContext();
    if (ctx) {
      auditLogger.configureDriveTarget(driveClient, ctx.workspace.adminLogsFolderId);
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_REFRESH_SESSION, async () => {
    const state = await auth.initializeOrRefreshSession();
    const ctx = auth.getActiveContext();
    if (ctx) {
      auditLogger.configureDriveTarget(driveClient, ctx.workspace.adminLogsFolderId);
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_SIGN_OUT, async () => {
    await monitoring.stopMonitoring();
    return auth.signOut();
  });

  // Monitoring & Employee Dashboard
  ipcMain.handle(IPC_CHANNELS.MONITOR_GET_STATE, async () => {
    return monitoring.getRuntimeState();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_ACCEPT_CONSENT, async () => {
    auth.requireAuthenticated();
    await settingsStore.acceptConsent();
    return monitoring.getRuntimeState();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_START, async () => {
    return monitoring.startMonitoring();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_PAUSE, async () => {
    return monitoring.pauseMonitoring();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_RESUME, async () => {
    return monitoring.resumeMonitoring();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_STOP, async () => {
    return monitoring.stopMonitoring();
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_TRIGGER_SYNC, async () => {
    auth.requireAuthenticated();
    return monitoring.syncNow(true);
  });

  ipcMain.handle(IPC_CHANNELS.MONITOR_GET_TODAY_ACTIVITY, async () => {
    auth.requireAuthenticated();
    return monitoring.getTodayActivity();
  });

  // Settings
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_ALL, async (): Promise<CombinedSettingsPayload> => {
    const ctx = auth.getActiveContext();
    return {
      local: settingsStore.getLocalPreferences(),
      global: settingsStore.getGlobalSettings(),
      canEditGlobal: ctx?.driveRoleVerified === 'admin',
    };
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE_LOCAL, async (_event, rawPatch: unknown) => {
    const patch = localPreferencesPatchSchema.parse(rawPatch);
    const local = await settingsStore.updateLocalPreferences(patch);
    return {
      local,
      global: settingsStore.getGlobalSettings(),
      canEditGlobal: auth.getActiveContext()?.driveRoleVerified === 'admin',
    };
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE_GLOBAL, async (_event, rawPatch: unknown) => {
    const ctx = auth.requireAdmin();
    const patch = globalSettingsPatchSchema.parse(rawPatch);
    const { settings, fileId } = await settingsStore.saveGlobalSettingsToDrive({
      drive: driveClient,
      configFolderId: ctx.workspace.configFolderId,
      existingSettingsFileId: ctx.workspace.settingsFileId,
      patch,
    });
    ctx.workspace.settings = settings;
    ctx.workspace.settingsFileId = fileId;

    await auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'update_settings',
      details: `Updated global settings (v${settings.version})`,
    });

    await monitoring.handleSettingsUpdated();
    return {
      local: settingsStore.getLocalPreferences(),
      global: settings,
      canEditGlobal: true,
    };
  });

  // System & External Links
  ipcMain.handle(IPC_CHANNELS.SYSTEM_CHECK_PERMISSIONS, async () => {
    return {
      macScreenPermission: captureService.getMacScreenPermissionStatus(),
      platform: process.platform,
    };
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_MAC_SCREEN_PREFS, async () => {
    if (process.platform === 'darwin') {
      const target = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
      if (isAllowedExternalUrl(target)) {
        await shell.openExternal(target);
      }
    }
    return captureService.getMacScreenPermissionStatus();
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL_URL, async (_event, rawPayload: unknown) => {
    const { url } = openExternalUrlSchema.parse(rawPayload);
    if (!isAllowedExternalUrl(url)) {
      throw new Error('Blocked external URL: domain is not in the security allowlist.');
    }
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_APP_INFO, async () => {
    return {
      name: APP_NAME,
      version: APP_VERSION,
      platform: process.platform,
      electronVersion: process.versions.electron,
      autoLaunchSupported: process.platform === 'win32' || process.platform === 'darwin',
      appReady: app.isReady(),
    };
  });

  // Admin Dashboard (strictly guarded by auth.requireAdmin inside adminService)
  ipcMain.handle(IPC_CHANNELS.ADMIN_GET_DASHBOARD, async () => {
    return adminService.getDashboard();
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_GET_EMPLOYEE_GALLERY, async (_event, rawQuery: unknown) => {
    const query = adminGalleryQuerySchema.parse(rawQuery);
    return adminService.getEmployeeGallery(query);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_GET_SCREENSHOT_DATA, async (_event, rawReq: unknown) => {
    const { fileId, targetUserId } = screenshotDataRequestSchema.parse(rawReq);
    return adminService.getScreenshotDataUrl(fileId, targetUserId);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_LIST_APPROVED_USERS, async () => {
    return adminService.listApprovedUsers();
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_UPSERT_APPROVED_USER, async (_event, rawInput: unknown) => {
    const input = upsertApprovedUserInputSchema.parse(rawInput);
    return adminService.upsertApprovedUser(input);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_REMOVE_APPROVED_USER, async (_event, rawInput: unknown) => {
    const { email } = removeApprovedUserInputSchema.parse(rawInput);
    return adminService.removeApprovedUser(email);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_PROVISION_PRIVATE_FOLDER, async (_event, rawInput: unknown) => {
    const { user_id } = provisionFolderInputSchema.parse(rawInput);
    return adminService.provisionPrivateFolder(user_id);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_AUDIT_ISOLATION, async () => {
    return adminService.auditIsolation();
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_GET_ACCESS_LOGS, async () => {
    auth.requireAdmin();
    return auditLogger.getRecentLogs(200);
  });

  ipcMain.handle(IPC_CHANNELS.ADMIN_RECORD_DRIVE_OPEN, async (_event, rawPayload: unknown) => {
    const ctx = auth.requireAdmin();
    const { fileId, targetUserId } = recordDriveOpenSchema.parse(rawPayload);
    await auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'open_in_drive',
      target_user_id: targetUserId,
      target_resource_id: fileId,
    });
    return true;
  });
}
