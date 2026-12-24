import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { APP_NAME, IPC_CHANNELS } from '@shared/constants';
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
import { isAllowedExternalUrl } from '../security/urlValidator';
import type { SettingsStore } from '../storage/settingsStore';

export interface MainServicesContainer {
  appConfig: AppConfigService;
  auth: AuthorizationService;
  settingsStore: SettingsStore;
  monitoring: MonitoringEngine;
  captureService: ScreenshotCaptureService;
  adminService: AdminDriveService;
  driveClient: GoogleDriveClient;
  getMainWindow?: () => BrowserWindow | null;
}

export function registerIpcHandlers(services: MainServicesContainer): void {
  const {
    appConfig,
    auth,
    settingsStore,
    monitoring,
    captureService,
    adminService,
    driveClient,
    getMainWindow,
  } = services;

  const handle = <Args extends unknown[], Res>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: Args) => Res | Promise<Res>,
  ) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (getMainWindow) {
        const win = getMainWindow();
        if (!event.senderFrame || event.senderFrame !== win?.webContents.mainFrame) {
          throw new Error('Unauthorized IPC sender.');
        }
      }
      return listener(event, ...(args as Args));
    });
  };

  handle(IPC_CHANNELS.AUTH_GET_STATE, async () => {
    return auth.getAuthStateDto();
  });

  handle(IPC_CHANNELS.AUTH_SAVE_OAUTH_CONFIG, async (_event, rawInput: unknown) => {
    const input = oauthClientConfigInputSchema.parse(rawInput);
    await appConfig.saveUserOAuthConfig(input);
    return auth.initializeOrRefreshSession();
  });

  handle(IPC_CHANNELS.AUTH_SIGN_IN, async () => {
    const state = await auth.signIn();
    const ctx = auth.getActiveContext();
    if (ctx) {
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  handle(IPC_CHANNELS.AUTH_BOOTSTRAP_WORKSPACE, async () => {
    const state = await auth.bootstrapWorkspace();
    const ctx = auth.getActiveContext();
    if (ctx) {
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  handle(IPC_CHANNELS.AUTH_REFRESH_SESSION, async () => {
    const state = await auth.initializeOrRefreshSession();
    const ctx = auth.getActiveContext();
    if (ctx) {
      await monitoring.initializeForAuthenticatedUser();
    }
    return state;
  });

  handle(IPC_CHANNELS.AUTH_SIGN_OUT, async () => {
    await monitoring.resetOnSignOut();
    return auth.signOut();
  });

  // Monitoring & Employee Dashboard
  handle(IPC_CHANNELS.MONITOR_GET_STATE, async () => {
    return monitoring.getRuntimeState();
  });

  handle(IPC_CHANNELS.MONITOR_ACCEPT_CONSENT, async () => {
    auth.requireAuthenticated();
    await settingsStore.acceptConsent();
    return monitoring.getRuntimeState();
  });

  handle(IPC_CHANNELS.MONITOR_START, async () => {
    return monitoring.startMonitoring();
  });

  handle(IPC_CHANNELS.MONITOR_PAUSE, async () => {
    return monitoring.pauseMonitoring();
  });

  handle(IPC_CHANNELS.MONITOR_RESUME, async () => {
    return monitoring.resumeMonitoring();
  });

  handle(IPC_CHANNELS.MONITOR_STOP, async () => {
    return monitoring.stopMonitoring();
  });

  handle(IPC_CHANNELS.MONITOR_TRIGGER_SYNC, async () => {
    auth.requireAuthenticated();
    return monitoring.syncNow(true);
  });

  handle(IPC_CHANNELS.MONITOR_GET_TODAY_ACTIVITY, async () => {
    auth.requireAuthenticated();
    return monitoring.getTodayActivity();
  });

  // Settings
  handle(IPC_CHANNELS.SETTINGS_GET_ALL, async (): Promise<CombinedSettingsPayload> => {
    const ctx = auth.getActiveContext();
    return {
      local: settingsStore.getLocalPreferences(),
      global: settingsStore.getGlobalSettings(),
      canEditGlobal: ctx?.driveRoleVerified === 'admin',
    };
  });

  handle(IPC_CHANNELS.SETTINGS_UPDATE_LOCAL, async (_event, rawPatch: unknown) => {
    const patch = localPreferencesPatchSchema.parse(rawPatch);
    const local = await settingsStore.updateLocalPreferences(patch);
    return {
      local,
      global: settingsStore.getGlobalSettings(),
      canEditGlobal: auth.getActiveContext()?.driveRoleVerified === 'admin',
    };
  });

  handle(IPC_CHANNELS.SETTINGS_UPDATE_GLOBAL, async (_event, rawPatch: unknown) => {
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


    await monitoring.handleSettingsUpdated();
    return {
      local: settingsStore.getLocalPreferences(),
      global: settings,
      canEditGlobal: true,
    };
  });

  // System & External Links
  handle(IPC_CHANNELS.SYSTEM_CHECK_PERMISSIONS, async () => {
    return {
      macScreenPermission: captureService.getMacScreenPermissionStatus(),
      platform: process.platform,
    };
  });

  handle(IPC_CHANNELS.SYSTEM_OPEN_MAC_SCREEN_PREFS, async () => {
    if (process.platform === 'darwin') {
      const target = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
      if (isAllowedExternalUrl(target)) {
        await shell.openExternal(target);
      }
    }
    return captureService.getMacScreenPermissionStatus();
  });

  handle(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL_URL, async (_event, rawPayload: unknown) => {
    const { url } = openExternalUrlSchema.parse(rawPayload);
    if (!isAllowedExternalUrl(url)) {
      throw new Error('Blocked external URL: domain is not in the security allowlist.');
    }
    await shell.openExternal(url);
    return true;
  });

  handle(IPC_CHANNELS.SYSTEM_GET_APP_INFO, async () => {
    return {
      name: APP_NAME,
      version: app.getVersion(),
      platform: process.platform,
      electronVersion: process.versions.electron,
      autoLaunchSupported: process.platform === 'win32' || process.platform === 'darwin',
      appReady: app.isReady(),
    };
  });

  // Admin Dashboard (strictly guarded by auth.requireAdmin inside adminService)
  handle(IPC_CHANNELS.ADMIN_GET_DASHBOARD, async () => {
    return adminService.getDashboard();
  });

  handle(IPC_CHANNELS.ADMIN_GET_EMPLOYEE_GALLERY, async (_event, rawQuery: unknown) => {
    const query = adminGalleryQuerySchema.parse(rawQuery);
    return adminService.getEmployeeGallery(query);
  });

  handle(IPC_CHANNELS.ADMIN_GET_SCREENSHOT_DATA, async (_event, rawReq: unknown) => {
    const { fileId, targetUserId } = screenshotDataRequestSchema.parse(rawReq);
    return adminService.getScreenshotDataUrl(fileId, targetUserId);
  });

  handle(IPC_CHANNELS.ADMIN_LIST_APPROVED_USERS, async () => {
    return adminService.listApprovedUsers();
  });

  handle(IPC_CHANNELS.ADMIN_UPSERT_APPROVED_USER, async (_event, rawInput: unknown) => {
    const input = upsertApprovedUserInputSchema.parse(rawInput);
    return adminService.upsertApprovedUser(input);
  });

  handle(IPC_CHANNELS.ADMIN_REMOVE_APPROVED_USER, async (_event, rawInput: unknown) => {
    const { email } = removeApprovedUserInputSchema.parse(rawInput);
    return adminService.removeApprovedUser(email);
  });

  handle(IPC_CHANNELS.ADMIN_PROVISION_PRIVATE_FOLDER, async (_event, rawInput: unknown) => {
    const { user_id } = provisionFolderInputSchema.parse(rawInput);
    return adminService.provisionPrivateFolder(user_id);
  });

  handle(IPC_CHANNELS.ADMIN_AUDIT_ISOLATION, async () => {
    return adminService.auditIsolation();
  });

  handle(IPC_CHANNELS.ADMIN_GET_ACCESS_LOGS, async () => {
    auth.requireAdmin();
    return [];
  });

  handle(IPC_CHANNELS.ADMIN_RECORD_DRIVE_OPEN, async (_event, rawPayload: unknown) => {
    auth.requireAdmin();
    recordDriveOpenSchema.parse(rawPayload);
    return true;
  });
}
