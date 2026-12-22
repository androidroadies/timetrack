import {
  BrowserWindow,
  Notification,
  app,
  dialog,
  ipcMain,
  powerMonitor,
  safeStorage,
  session,
  shell,
} from 'electron';
import path from 'node:path';
import { APP_NAME, IPC_CHANNELS } from '@shared/constants';
import { CHECK_IN_REMINDER_MESSAGE, EARLY_CHECKOUT_REASON_REQUIRED, PAUSE_REASON_REQUIRED } from '@shared/supabaseDesktop';
import { AuthorizationService } from './auth/authorizationService';
import { OAuthService } from './auth/oauthService';
import { SessionStore } from './auth/sessionStore';
import { AppConfigService } from './config/appConfig';
import { AdminDriveService } from './google-drive/adminService';
import { GoogleDriveClient } from './google-drive/driveClient';
import { WorkspaceProvisioner } from './google-drive/workspaceProvisioner';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { MonitoringEngine } from './scheduler/monitoringEngine';
import { ScreenshotCaptureService } from './screenshot/captureService';
import { SensitiveAppGuard, queryWindowsForegroundTitle } from './screenshot/sensitiveAppGuard';
import { CryptoService } from './security/cryptoService';
import { isAllowedAppNavigationUrl } from './security/urlValidator';
import { ActivityStore } from './storage/activityStore';
import { atomicWriteJson, readJsonFile } from './storage/atomicFs';
import { getOrCreateDeviceIdentity } from './storage/deviceIdentity';
import { OfflineQueueService } from './storage/offlineQueue';
import { SettingsStore } from './storage/settingsStore';
import { TrayManager } from './tray/trayManager';
import { SupabaseDesktopMonitor, supabaseDesktopConfig } from './supabase/desktopMonitor';
import { AppUpdaterService, createElectronUpdaterAdapter } from './updater/appUpdater';
import { createMacReleaseUpdate, getMacArchitecture, hasDeveloperIdSignature } from './updater/macReleaseUpdate';

let mainWindow: BrowserWindow | null = null;
let createWindow: (() => BrowserWindow) | null = null;
let isQuitting = false;
let installingUpdate = false;
let monitoringEngineRef: MonitoringEngine | null = null;
let trayManagerRef: TrayManager | null = null;
let supabaseMonitorRef: SupabaseDesktopMonitor | null = null;

async function createSettingsStore(userDataDir: string): Promise<SettingsStore> {
  const windowsStartup = process.platform === 'win32' && app.isPackaged;
  const setAutoStart = (enabled: boolean) => {
    if (windowsStartup || (process.platform === 'darwin' && app.isPackaged)) {
      app.setLoginItemSettings({ openAtLogin: enabled });
    }
  };
  const store = new SettingsStore(userDataDir, { setAutoStart }, windowsStartup);
  await store.init();
  if (windowsStartup) {
    setAutoStart(store.getLocalPreferences().auto_start);
  }
  return store;
}

function resolveAssetsDir(): string {
  if (app.isPackaged) {
    return path.join(app.getAppPath(), 'assets');
  }
  return path.resolve(process.cwd(), 'assets');
}

function showOrFocusWindow(): void {
  if ((!mainWindow || mainWindow.isDestroyed()) && createWindow) {
    mainWindow = createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function startWindowsCheckInReminder(monitor: SupabaseDesktopMonitor, userDataDir: string): Promise<void> {
  if (process.platform !== 'win32' || !Notification.isSupported()) return;

  const reminderPath = path.join(userDataDir, 'check-in-reminders.json');
  const saved = await readJsonFile<Record<string, string>>(reminderPath).catch(() => null);
  const lastReminders = new Map(Object.entries(saved ?? {}));
  let visible: { userId: string; date: string; toast: Notification } | null = null;
  let saving = false;

  const check = () => {
    if (isQuitting) return;
    const reminder = monitor.checkInReminder();
    if (visible && (visible.userId !== reminder?.userId || visible.date !== reminder.date)) {
      visible.toast.close();
      visible = null;
    }
    if (!reminder || saving || lastReminders.get(reminder.userId) === reminder.date) return;
    if (powerMonitor.getSystemIdleState(60) !== 'active') return;

    const toast = new Notification({ title: APP_NAME, body: CHECK_IN_REMINDER_MESSAGE });
    toast.on('click', showOrFocusWindow);
    toast.on('failed', (_event, error) => console.warn('Check-in notification failed:', error));
    toast.show();
    visible = { ...reminder, toast };
    lastReminders.set(reminder.userId, reminder.date);
    saving = true;
    void atomicWriteJson(reminderPath, Object.fromEntries(lastReminders))
      .catch(error => console.warn('Could not save check-in reminder date:', error))
      .finally(() => { saving = false; });
  };

  const timer = setInterval(check, 5000);
  app.once('before-quit', () => {
    clearInterval(timer);
    visible?.toast.close();
  });
  check();
}

function createMainWindow(
  assetsDir: string,
  settingsStore: SettingsStore,
  compact = false,
): BrowserWindow {
  const win = new BrowserWindow({
    width: compact ? 440 : 1280,
    height: compact ? 610 : 820,
    minWidth: compact ? 380 : 980,
    minHeight: compact ? 500 : 680,
    backgroundColor: '#000000',
    autoHideMenuBar: compact,
    title: APP_NAME,
    icon: path.join(assetsDir, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  if (compact) {
    win.removeMenu();
  }

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppNavigationUrl(targetUrl, devServerUrl)) {
      event.preventDefault();
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('close', (event) => {
    if (!isQuitting && settingsStore.getLocalPreferences().minimize_to_tray) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

async function bootstrap(): Promise<void> {
  const singleInstance = app.requestSingleInstanceLock();
  if (!singleInstance) {
    app.quit();
    return;
  }
  app.on('second-instance', () => {
    showOrFocusWindow();
  });

  await app.whenReady();
  app.setAppUserModelId('com.timetrack.employeemonitor');

  // Block all renderer web permission requests (webcam, microphone, geolocation, etc.)
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  if (supabaseDesktopConfig().enabled) {
    const userDataDir = app.getPath('userData');
    const assetsDir = resolveAssetsDir();
    const cryptoService = new CryptoService(userDataDir, safeStorage);
    const settingsStore = await createSettingsStore(userDataDir);
    ipcMain.handle('supabase:startup-get', () => ({
      enabled: settingsStore.getLocalPreferences().auto_start,
      supported: app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin'),
    }));
    ipcMain.handle('supabase:startup-set', async (_event, enabled: unknown) => {
      if (typeof enabled !== 'boolean' || !app.isPackaged ||
          (process.platform !== 'win32' && process.platform !== 'darwin')) {
        throw new Error('Startup setting unavailable.');
      }
      await settingsStore.updateLocalPreferences({ auto_start: enabled });
      return { enabled, supported: true };
    });
    const capture = new ScreenshotCaptureService();
    const device = await getOrCreateDeviceIdentity(userDataDir);
    const guard = new SensitiveAppGuard({
      listWindowTitles: () => capture.listVisibleWindowTitles(),
      getForegroundWindowLabel: process.platform === 'win32' ? () => queryWindowsForegroundTitle() : undefined,
    });
    let appUpdater: AppUpdaterService | null = null;
    const monitor = new SupabaseDesktopMonitor({
      dir: userDataDir, crypto: cryptoService, device, capture, guard,
      getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      validateAppVersion: async () => {
        if (!app.isPackaged) return;
        if (!appUpdater) throw new Error('Sky Track could not verify the latest version. Restart the app and try again.');
        await appUpdater.validateForCheckIn();
      },
      windowsMouseScript: process.platform === 'win32'
        ? path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...(app.isPackaged
          ? ['input', 'windowsMouseMonitor.ps1'] : ['src', 'main', 'input', 'windowsMouseMonitor.ps1']))
        : undefined,
      windowsUsbScript: process.platform === 'win32'
        ? path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...(app.isPackaged
          ? ['input', 'windowsUsbMonitor.ps1'] : ['src', 'main', 'input', 'windowsUsbMonitor.ps1']))
        : undefined,
    });
    supabaseMonitorRef = monitor;
    // Offline or invalid credentials should still allow a fresh login.
    await monitor.restoreSession().catch(() => undefined);
    ipcMain.handle('supabase:state', () => monitor.state());
    ipcMain.handle('supabase:login', (_event, email: unknown, password: unknown) => {
      if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128)
        throw new Error('Invalid credentials.');
      return monitor.login(email, password);
    });
    ipcMain.handle('supabase:logout', () => monitor.logout());
    ipcMain.handle('supabase:browser-policy-apply', () => monitor.applyBrowserPolicyAsAdmin());
    ipcMain.handle('supabase:screen-permission', async () => {
      if (process.platform !== 'darwin') return;
      await capture.requestMacScreenPermission();
      if (capture.getMacScreenPermissionStatus() !== 'granted') {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
      }
    });
    ipcMain.handle('supabase:control', (_event, action: unknown, consent: unknown, reason: unknown) => {
      if (action !== 'start' && action !== 'pause' && action !== 'resume' && action !== 'stop')
        throw new Error('Invalid action.');
      return monitor.control(action, consent === true, reason);
    });
    try {
      const updaterAdapter = await createElectronUpdaterAdapter();
      const useManualMacUpdate = process.platform === 'darwin' && app.isPackaged &&
        !(await hasDeveloperIdSignature(path.resolve(process.execPath, '../../..')));
      appUpdater = new AppUpdaterService({
        currentVersion: app.getVersion(),
        isPackaged: app.isPackaged,
        adapter: updaterAdapter,
        manualMacUpdate: useManualMacUpdate
          ? createMacReleaseUpdate(app.getVersion(), await getMacArchitecture(), url => shell.openExternal(url))
          : undefined,
        beforeInstall: async () => {
          isQuitting = true;
          installingUpdate = true;
          await monitor.shutdown().catch(() => undefined);
          trayManagerRef?.destroy();
        },
        onStateChange: (state) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('supabase:update-changed', state);
          }
        },
      });
    } catch (err) {
      console.error('Updater initialization failed:', err);
    }
    const fallbackUpdateState = {
      currentVersion: app.getVersion(),
      status: 'error' as const,
      availableVersion: null,
      progressPercent: null,
      message: 'Updater unavailable in this session.',
      canCheck: false,
    };
    ipcMain.handle('supabase:update-state', () => appUpdater?.getState() ?? fallbackUpdateState);
    ipcMain.handle('supabase:update-check', () => appUpdater?.checkForUpdates() ?? fallbackUpdateState);
    ipcMain.handle('supabase:update-apply', () => appUpdater?.applyUpdate() ?? fallbackUpdateState);
    createWindow = () => createMainWindow(assetsDir, settingsStore, true);
    mainWindow = createWindow();
    if (app.isPackaged && appUpdater) {
      const updaterRef = appUpdater;
      mainWindow.once('ready-to-show', () => {
        void updaterRef.checkForUpdates();
      });
    }
    const controlFromTray = (action: 'start' | 'pause' | 'resume' | 'stop') => {
      void monitor.control(action).catch((error: unknown) => {
        showOrFocusWindow();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const message = error instanceof Error ? error.message : 'The action could not be completed.';
        let detail: string | undefined;
        if (message === PAUSE_REASON_REQUIRED) detail = 'Select Pause in Sky Track to enter your reason.';
        if (message === EARLY_CHECKOUT_REASON_REQUIRED) detail = 'Select Check out in Sky Track to enter your reason.';
        void dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: APP_NAME,
          message,
          detail,
        });
      });
    };
    const tray = new TrayManager(assetsDir, {
      onShowWindow: showOrFocusWindow,
      onStart: () => controlFromTray('start'),
      onPause: () => controlFromTray('pause'),
      onResume: () => controlFromTray('resume'),
      onStop: () => controlFromTray('stop'),
      onQuit: () => app.quit(),
    });
    tray.init(monitor.trayState());
    trayManagerRef = tray;
    const trayTimer = setInterval(() => tray.update(monitor.trayState()), 1000);
    app.once('will-quit', () => clearInterval(trayTimer));
    powerMonitor.on('suspend', () => void monitor.systemPause());
    powerMonitor.on('lock-screen', () => void monitor.systemPause());
    app.on('activate', showOrFocusWindow);
    void startWindowsCheckInReminder(monitor, userDataDir).catch(error => {
      console.warn('Could not start the check-in reminder:', error);
    });
    return;
  }

  ipcMain.handle('supabase:state', () => ({ enabled: false }));
  const userDataDir = app.getPath('userData');
  const assetsDir = resolveAssetsDir();

  const cryptoService = new CryptoService(userDataDir, safeStorage);
  const appConfig = new AppConfigService(cryptoService);
  const sessionStore = new SessionStore(cryptoService);
  const oauthService = new OAuthService(appConfig, sessionStore, async (url) => {
    await shell.openExternal(url);
  });
  const driveClient = new GoogleDriveClient(oauthService);
  const provisioner = new WorkspaceProvisioner(driveClient);
  const captureService = new ScreenshotCaptureService();

  const authService = new AuthorizationService({
    appConfig,
    oauth: oauthService,
    drive: driveClient,
    provisioner,
    crypto: cryptoService,
    getMacScreenPerm: () => captureService.getMacScreenPermissionStatus(),
  });

  const settingsStore = await createSettingsStore(userDataDir);

  const device = await getOrCreateDeviceIdentity(userDataDir);
  const activityStore = new ActivityStore(userDataDir, device);
  const offlineQueue = new OfflineQueueService(userDataDir, cryptoService);
  await offlineQueue.init();

  const sensitiveAppGuard = new SensitiveAppGuard({
    listWindowTitles: () => captureService.listVisibleWindowTitles(),
    getForegroundWindowLabel:
      process.platform === 'win32' ? () => queryWindowsForegroundTitle() : undefined,
  });

  const adminService = new AdminDriveService({
    auth: authService,
    drive: driveClient,
    provisioner,
  });

  const monitoringEngine = new MonitoringEngine({
    auth: authService,
    settingsStore,
    activityStore,
    offlineQueue,
    captureService,
    sensitiveAppGuard,
    drive: driveClient,
    provisioner,
    device,
  });
  monitoringEngineRef = monitoringEngine;

  // Wire IPC handlers cleanly
  registerIpcHandlers({
    appConfig,
    auth: authService,
    settingsStore,
    monitoring: monitoringEngine,
    captureService,
    adminService,
    driveClient,
  });

  createWindow = () => createMainWindow(assetsDir, settingsStore);
  mainWindow = createWindow();

  const trayManager = new TrayManager(assetsDir, {
    onShowWindow: () => showOrFocusWindow(),
    onStart: () => void monitoringEngine.startMonitoring().catch(() => undefined),
    onPause: () => void monitoringEngine.pauseMonitoring().catch(() => undefined),
    onResume: () => void monitoringEngine.resumeMonitoring().catch(() => undefined),
    onStop: () => void monitoringEngine.stopMonitoring().catch(() => undefined),
    onQuit: () => app.quit(),
  });
  trayManager.init(monitoringEngine.getRuntimeState());
  trayManagerRef = trayManager;

  monitoringEngine.subscribe((state) => {
    trayManager.update(state);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.MONITOR_STATE_CHANGED, state);
    }
  });

  // Pause monitoring automatically on OS sleep or screen lock
  powerMonitor.on('suspend', () => {
    void monitoringEngine.handleSystemPause('sleep');
  });
  powerMonitor.on('lock-screen', () => {
    void monitoringEngine.handleSystemPause('lock-screen');
  });
  powerMonitor.on('resume', () => {
    void monitoringEngine.handleSystemResume();
  });
  powerMonitor.on('unlock-screen', () => {
    void monitoringEngine.handleSystemResume();
  });

  // Restore persistent session on launch
  await authService.initializeOrRefreshSession();
  const activeCtx = authService.getActiveContext();
  if (activeCtx) {
    await monitoringEngine.initializeForAuthenticatedUser();
  }

  app.on('activate', () => {
    showOrFocusWindow();
  });
}

app.on('before-quit', async (event) => {
  if (installingUpdate) {
    return;
  }
  if (!isQuitting) {
    isQuitting = true;
    if (supabaseMonitorRef) {
      event.preventDefault();
      await supabaseMonitorRef.shutdown().catch(() => undefined);
      trayManagerRef?.destroy();
      app.exit(0);
      return;
    }
    if (monitoringEngineRef) {
      event.preventDefault();
      await monitoringEngineRef.handleShutdown().catch(() => undefined);
      trayManagerRef?.destroy();
      app.exit(0);
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

void bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  app.quit();
});
