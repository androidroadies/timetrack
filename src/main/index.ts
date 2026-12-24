import {
  BrowserWindow,
  Notification,
  app,
  desktopCapturer,
  dialog,
  ipcMain,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { APP_NAME, IPC_CHANNELS } from '@shared/constants';
import { isDesktopChatEnabled, type ChatUploadRequest } from '@shared/chat';
import { ChatTransferService } from './chat/transfers';
import {
  sendOpenConversationToWindow,
  showDesktopChatNotification,
  updateAppUnreadBadge,
} from './chat/notifications';
import type { LiveScreenRequest } from '@shared/liveScreen';
import { CHECK_IN_REMINDER_MESSAGE, EARLY_CHECKOUT_REASON_REQUIRED } from '@shared/supabaseDesktop';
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
import { isAllowedAppNavigationUrl, isAllowedSupabaseStorageUrl } from './security/urlValidator';
import { ActivityStore } from './storage/activityStore';
import { atomicWriteJson, readJsonFile } from './storage/atomicFs';
import { getOrCreateDeviceIdentity } from './storage/deviceIdentity';
import { OfflineQueueService } from './storage/offlineQueue';
import { SettingsStore } from './storage/settingsStore';
import { TrayManager } from './tray/trayManager';
import { IdleNotificationController } from './notifications/idleNotifier';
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

if (
  process.platform === 'win32' &&
  !process.argv.includes('--force-renderer-accessibility') &&
  process.env.SKYTRACK_ENABLE_ACCESSIBILITY !== '1'
) {
  // Prevent external Windows UI Automation clients (e.g., Grammarly Desktop, overlay/text helpers)
  // from deadlocking Chromium's CrBrowserMain thread via UiaProvider / AXTree serialization floods.
  const existingDisabled = app.commandLine.getSwitchValue('disable-features');
  const features = new Set(
    existingDisabled
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  features.add('UiaProvider');
  app.commandLine.appendSwitch('disable-features', Array.from(features).join(','));
  app.commandLine.appendSwitch('disable-renderer-accessibility');
}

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

function showOrFocusWindow(): BrowserWindow | null {
  if ((!mainWindow || mainWindow.isDestroyed()) && createWindow) {
    mainWindow = createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  return mainWindow;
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
    backgroundColor: '#090b10',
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
      // Keep chat notification polling responsive even when minimized or hidden to tray
      backgroundThrottling: false,
    },
  });

  if (compact) {
    win.removeMenu();
  }

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const rendererFileUrl = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppNavigationUrl(targetUrl, devServerUrl, rendererFileUrl)) {
      event.preventDefault();
    }
  });

  const emitFocusState = () => {
    if (win.isDestroyed()) return;
    const focused = win.isVisible() && !win.isMinimized() && win.isFocused();
    if (focused && process.platform === 'win32') {
      win.flashFrame(false);
    }
    win.webContents.send('window:focus-changed', focused);
  };
  win.on('focus', emitFocusState);
  win.on('blur', emitFocusState);
  win.on('show', emitFocusState);
  win.on('hide', emitFocusState);
  win.on('minimize', emitFocusState);
  win.on('restore', emitFocusState);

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
  if (process.platform === 'win32') {
    // In packaged NSIS builds, match electron-builder's appId; in unpackaged dev runs,
    // use process.execPath so Windows Action Center does not drop notifications for an unregistered AUMID.
    app.setAppUserModelId(app.isPackaged ? 'com.timetrack.employeemonitor' : process.execPath);
  }

  // Block all renderer web permission requests (webcam, microphone, geolocation, etc.)
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  // Enforce dynamic Content-Security-Policy (dev origins only in dev; exact Supabase origin for chat image previews)
  const devServerOrigin = process.env.VITE_DEV_SERVER_URL ? (() => {
    try {
      const u = new URL(process.env.VITE_DEV_SERVER_URL);
      return `${u.origin} ws://${u.host}`;
    } catch {
      return '';
    }
  })() : '';
  const supabaseOrigin = (() => {
    try {
      const cfg = supabaseDesktopConfig();
      return cfg.enabled && cfg.url ? new URL(cfg.url).origin : '';
    } catch {
      return '';
    }
  })();
  const cspHeader = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${supabaseOrigin ? ` ${supabaseOrigin}` : ''}`,
    "font-src 'self' data:",
    `connect-src 'self'${devServerOrigin ? ` ${devServerOrigin}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType === 'mainFrame') {
      const headers = { ...(details.responseHeaders ?? {}) };
      delete headers['content-security-policy'];
      delete headers['Content-Security-Policy'];
      headers['Content-Security-Policy'] = [cspHeader];
      callback({ responseHeaders: headers });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });

  const requireMainFrame = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean =>
    Boolean(event.senderFrame && event.senderFrame === mainWindow?.webContents.mainFrame);
  const assertMainFrame = (event: Electron.IpcMainInvokeEvent): void => {
    if (!requireMainFrame(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
  };

  if (supabaseDesktopConfig().enabled) {
    const userDataDir = app.getPath('userData');
    const assetsDir = resolveAssetsDir();
    const cryptoService = new CryptoService(userDataDir, safeStorage);
    const settingsStore = await createSettingsStore(userDataDir);
    ipcMain.handle('supabase:startup-get', (event) => {
      assertMainFrame(event);
      return {
        enabled: settingsStore.getLocalPreferences().auto_start,
        supported: app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin'),
      };
    });
    ipcMain.handle('supabase:startup-set', async (event, enabled: unknown) => {
      assertMainFrame(event);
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
    });
    supabaseMonitorRef = monitor;
    // Offline or invalid credentials should still allow a fresh login.
    await monitor.restoreSession().catch(() => undefined);
    ipcMain.handle('supabase:state', (event) => {
      assertMainFrame(event);
      return monitor.state();
    });
    ipcMain.handle('supabase:login', (event, email: unknown, password: unknown) => {
      assertMainFrame(event);
      if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128)
        throw new Error('Invalid credentials.');
      return monitor.login(email, password);
    });
    let screenRequest: LiveScreenRequest | null = null;
    let sharingScreen = false;
    let viewerActive = false;
    let captureRequestId: string | undefined;
    let captureDisplay: { id: string; label: string } | undefined;
    let lifetimeRequestId: string | undefined;
    let lifetimePermissionUntil = 0;
    let shiftRequesterId: string | undefined;
    let choosingScreen = false;
    let chatCallActive = false;
    let activeChatCallId: string | null = null;
    const verifiedChatCallIds = new Set<string>();
    let choosingChatCallScreen = false;
    let screenLocked = false;
    let sleeping = false;
    let captureGeneration = 0;
    const idleNotifier = new IdleNotificationController({
      isSupported: () => Notification.isSupported(),
      showNotification: (payload, onClose) => {
        const toast = new Notification({
          title: payload.title,
          body: payload.body,
          silent: Boolean(payload.silent),
        });
        toast.on('click', showOrFocusWindow);
        toast.on('close', onClose);
        toast.on('failed', (_event, error) => {
          console.warn('Idle notification failed:', error);
          onClose();
        });
        toast.show();
        return toast;
      },
    });
    type LifetimeApproval = { adminId: string; adminEmail: string; display: { id: string; label: string } };
    const blockedLifetimeFiles = new Set<string>();
    let lifetimeWrite = Promise.resolve();
    const lifetimeAvailable = process.platform === 'win32' && safeStorage.isEncryptionAvailable();
    async function readLifetimeApproval(file: string | null) {
      await lifetimeWrite;
      return lifetimeAvailable && file && !blockedLifetimeFiles.has(file)
        ? cryptoService.decryptSecretJson<LifetimeApproval>(file).catch(() => null)
        : null;
    }
    function writeLifetimeApproval(action: () => Promise<void>) {
      const write = lifetimeWrite.then(action);
      lifetimeWrite = write.catch(() => undefined);
      return write;
    }
    function clearLiveScreen() {
      captureGeneration++;
      sharingScreen = false;
      viewerActive = false;
      captureRequestId = undefined;
      captureDisplay = undefined;
      lifetimeRequestId = undefined;
      lifetimePermissionUntil = 0;
      shiftRequesterId = undefined;
      screenRequest = null;
    }
    function stopLiveScreen() {
      clearLiveScreen();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('supabase:live-screen-stop');
      }
    }
    function canSelectScreen() {
      return screenRequest?.status === 'pending' && !!monitor.state().user && !screenLocked && !sleeping;
    }
    function isMainFrame(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
      return !!event.senderFrame && event.senderFrame === mainWindow?.webContents.mainFrame;
    }
    ipcMain.handle('supabase:live-screen-poll', async (event) => {
      if (!isMainFrame(event) || screenLocked || sleeping) return { request: null };
      const generation = captureGeneration;
      const file = monitor.lifetimeScreenFile();
      const [inbox, lifetime] = await Promise.all([
        monitor.liveScreen('poll').catch(() => null),
        readLifetimeApproval(file),
      ]);
      if (generation !== captureGeneration) return { request: null };
      screenRequest = inbox?.request ?? null;
      return {
        ...inbox, request: screenRequest, unavailable: !inbox, lifetimeAvailable, lifetimeOnly: process.platform === 'win32',
        lifetimeApproval: lifetime ? { adminId: lifetime.adminId, adminEmail: lifetime.adminEmail } : undefined,
      };
    });
    ipcMain.handle('supabase:live-screen-lifetime-prepare', async (event, id: unknown) => {
      const pending = screenRequest;
      const generation = captureGeneration;
      const file = monitor.lifetimeScreenFile();
      if (!isMainFrame(event) || !pending || pending.id !== id || sharingScreen || choosingScreen ||
          !canSelectScreen() || monitor.state().status !== 'monitoring') throw new Error('Lifetime approval is unavailable');
      const lifetime = await readLifetimeApproval(file);
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const primary = screen.getPrimaryDisplay();
      const display = lifetime && lifetime.adminId === pending.requester_id
        ? screen.getAllDisplays().find(item => String(item.id) === lifetime.display.id && item.label === lifetime.display.label)
        : primary;
      const source = (display && sources.find(item => item.display_id === String(display.id))) ?? sources[0];
      if (!source) throw new Error('The approved display is unavailable');
      if (generation !== captureGeneration || screenRequest?.id !== id || file !== monitor.lifetimeScreenFile() ||
          sharingScreen || choosingScreen || !canSelectScreen() || monitor.state().status !== 'monitoring') {
        throw new Error('Lifetime approval is unavailable');
      }
      sharingScreen = true;
      lifetimeRequestId = pending.id;
      lifetimePermissionUntil = Date.now() + 5000;
      mainWindow?.webContents.setBackgroundThrottling(false);
      return source.id;
    });
    ipcMain.handle('supabase:live-screen-lifetime-revoke', async (event) => {
      const file = monitor.lifetimeScreenFile();
      if (!isMainFrame(event) || !file) throw new Error('Lifetime approval is unavailable');
      blockedLifetimeFiles.add(file);
      stopLiveScreen();
      await writeLifetimeApproval(() => cryptoService.deleteSecretFile(file));
      blockedLifetimeFiles.delete(file);
    });
    ipcMain.handle('supabase:live-screen-respond', async (event, operation: unknown, id: unknown, answer: unknown) => {
      const approving = operation === 'approve' || operation === 'approve_shift' || operation === 'approve_with_shift' ||
        operation === 'approve_lifetime' || operation === 'approve_with_lifetime';
      if (!isMainFrame(event) || typeof id !== 'string' || id.length !== 36 ||
          (!approving && operation !== 'decline' && operation !== 'end')) throw new Error('Invalid live screen response');
      if (!approving) {
        await monitor.liveScreen(operation as 'decline' | 'end', id);
        return;
      }
      const pending = screenRequest;
      const generation = captureGeneration;
      const duringShift = monitor.state().status === 'monitoring';
      const file = monitor.lifetimeScreenFile();
      const selectedDisplay = captureDisplay;
      const allowed = operation === 'approve_with_shift'
        ? duringShift && !!shiftRequesterId && pending?.requester_id === shiftRequesterId
        : operation === 'approve_with_lifetime'
          ? duringShift && lifetimeRequestId === id
          : captureRequestId === id && (operation === 'approve' || duringShift);
      if (!allowed || !sharingScreen || !canSelectScreen() || pending?.id !== id ||
          typeof answer !== 'string' || answer.length > 12000) throw new Error('The live screen request has ended');
      if (operation === 'approve_lifetime' && (!lifetimeAvailable || !file || !selectedDisplay ||
          blockedLifetimeFiles.has(file) || !pending.requester_id)) throw new Error('Unable to save approval for this display');
      await monitor.liveScreen(operation, id, answer);
      lifetimePermissionUntil = 0;
      if (operation === 'approve_lifetime') {
        if (generation !== captureGeneration || !file || !selectedDisplay || monitor.state().status !== 'monitoring') {
          throw new Error('The live screen request has ended');
        }
        await writeLifetimeApproval(() => cryptoService.encryptSecretJson(file, {
          adminId: pending.requester_id, adminEmail: pending.requester_email, display: selectedDisplay,
        }));
        lifetimeRequestId = generation === captureGeneration ? id : undefined;
      }
      if (operation === 'approve_shift' && generation === captureGeneration && monitor.state().status === 'monitoring') {
        shiftRequesterId = pending.requester_id;
      }
    });
    ipcMain.on('supabase:live-screen-viewer', (event, active: unknown) => {
      if (!isMainFrame(event) || typeof active !== 'boolean' || !sharingScreen || viewerActive === active) return;
      viewerActive = active;
    });
    ipcMain.on('supabase:live-screen-clear', (event) => {
      if (isMainFrame(event)) clearLiveScreen();
    });
    const canCaptureLifetime = () => Date.now() < lifetimePermissionUntil && lifetimeRequestId === screenRequest?.id &&
      canSelectScreen() && monitor.state().status === 'monitoring';
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      const isMain = contents === mainWindow?.webContents && Boolean(details.isMainFrame);
      if (isMain && permission === 'media' && chatCallActive) {
        callback(true);
        return;
      }
      if (isMain && permission === 'display-capture') {
        callback((!sharingScreen && canSelectScreen()) || canCaptureLifetime() || (chatCallActive && !choosingChatCallScreen));
        return;
      }
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
      const isMain = contents === mainWindow?.webContents && Boolean(details.isMainFrame);
      if (isMain && permission === 'media') return chatCallActive;
      if (isMain && permission === 'display-capture') return canSelectScreen() || chatCallActive;
      return false;
    });
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const win = mainWindow;
      if (!win || !request.frame || request.frame !== win.webContents.mainFrame || !request.userGesture || !request.videoRequested) {
        callback({});
        return;
      }
      // Prioritize Active Chat Call screen share so a pending live-screen request cannot hijack an active call share
      if (chatCallActive && !choosingChatCallScreen) {
        const expectedCallId = activeChatCallId;
        choosingChatCallScreen = true;
        void (async () => {
          try {
            const displays = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
            if (!displays.length || win.isDestroyed() || !chatCallActive || activeChatCallId !== expectedCallId) {
              return callback({});
            }
            const cancel = displays.length;
            const { response } = await dialog.showMessageBox(win, {
              title: 'Share screen in call',
              message: 'Choose a display to share in your team call.',
              detail: 'Participants in this call will see everything on the selected display until you stop sharing.',
              buttons: [...displays.map(source => `Share ${source.name}`), 'Cancel'],
              defaultId: cancel,
              cancelId: cancel,
            });
            const display = displays[response];
            if (!display || win.isDestroyed() || !chatCallActive || activeChatCallId !== expectedCallId) {
              return callback({});
            }
            win.webContents.setBackgroundThrottling(false);
            callback({ video: display });
          } catch {
            callback({});
          } finally {
            choosingChatCallScreen = false;
          }
        })();
        return;
      }
      // Admin Live Screen Monitoring approval
      if (!request.audioRequested && canSelectScreen() && !choosingScreen && !sharingScreen) {
        const generation = captureGeneration;
        const pending = screenRequest;
        choosingScreen = true;
        void (async () => {
          try {
            const displays = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
            if (!displays.length || win.isDestroyed() || generation !== captureGeneration) return callback({});
            const cancel = displays.length;
            const { response } = await dialog.showMessageBox(win, {
              title: 'Share your screen',
              message: `Choose a display to share with ${pending?.requester_email}.`,
              detail: 'Everything visible on the selected display can be seen. You can stop sharing from Sky Track or its tray menu.',
              buttons: [...displays.map(source => `Share ${source.name}`), 'Cancel'],
              defaultId: cancel,
              cancelId: cancel,
            });
            const display = displays[response];
            if (!display || generation !== captureGeneration || pending?.id !== screenRequest?.id ||
                !canSelectScreen() || win.isDestroyed()) return callback({});
            sharingScreen = true;
            captureRequestId = pending?.id;
            const identity = screen.getAllDisplays().find(item => String(item.id) === display.display_id && item.label);
            captureDisplay = identity ? { id: display.display_id, label: identity.label } : undefined;
            win.webContents.setBackgroundThrottling(false);
            callback({ video: display });
          } catch {
            clearLiveScreen();
            callback({});
          } finally {
            choosingScreen = false;
          }
        })();
        return;
      }
      callback({});
    });
    const chatTransfers = new ChatTransferService({
      chat: (operation, payload) => monitor.chat(operation, payload),
      isAllowedUrl: (url) => isAllowedSupabaseStorageUrl(url, supabaseDesktopConfig().url),
      notify: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('chat:transfer-progress', progress);
      },
    });
    ipcMain.handle('supabase:logout', async (event) => {
      assertMainFrame(event);
      const next = await monitor.logout();
      chatTransfers.cancelAll();
      stopLiveScreen();
      chatCallActive = false;
      activeChatCallId = null;
      verifiedChatCallIds.clear();
      trayManagerRef?.setChatEnabled(false);
      updateAppUnreadBadge(0, mainWindow);
      idleNotifier.dismiss();
      return next;
    });
    ipcMain.handle('supabase:browser-policy-apply', (event) => {
      assertMainFrame(event);
      return monitor.applyBrowserPolicyAsAdmin();
    });
    ipcMain.handle('supabase:screen-permission', async (event) => {
      assertMainFrame(event);
      if (process.platform !== 'darwin') return;
      await capture.requestMacScreenPermission();
      if (capture.getMacScreenPermissionStatus() !== 'granted') {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
      }
    });
    ipcMain.handle('supabase:control', async (event, action: unknown, consent: unknown, reason: unknown, breakTypeId: unknown) => {
      assertMainFrame(event);
      if (action !== 'start' && action !== 'pause' && action !== 'resume' && action !== 'stop')
        throw new Error('Invalid action.');
      // Only tear down active live screen / idle notice AFTER monitor.control succeeds (never on validation error)
      const next = await monitor.control(action, consent === true, reason, breakTypeId);
      if (action === 'stop' || action === 'pause') {
        stopLiveScreen();
        idleNotifier.dismiss();
      }
      return next;
    });
    ipcMain.handle('supabase:chat', async (event, operation: unknown, payload: unknown) => {
      assertMainFrame(event);
      if (typeof operation !== 'string' || !operation.trim()) {
        throw new Error('Invalid chat operation.');
      }
      const op = operation.trim();
      const data = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
      const res = await monitor.chat(op, data);
      if (op === 'bootstrap' || op === 'sync') {
        const boot = res as {
          orgSettings?: { chat_enabled?: boolean } | null;
          myPermissions?: { chat_enabled?: boolean } | null;
        };
        const enabled = isDesktopChatEnabled(boot?.orgSettings, boot?.myPermissions);
        trayManagerRef?.setChatEnabled(enabled);
        if (!enabled) {
          updateAppUnreadBadge(0, mainWindow);
        }
      }
      if (op === 'call_start' || op === 'call_join') {
        const callObj = (res as { call?: { id?: unknown; status?: unknown } })?.call;
        if (callObj && typeof callObj.id === 'string' && (callObj.status === 'ringing' || callObj.status === 'active')) {
          verifiedChatCallIds.add(callObj.id);
        }
      } else if (op === 'call_leave' || op === 'call_end') {
        const cid = typeof data.callId === 'string' ? data.callId.trim() : '';
        if (cid) verifiedChatCallIds.delete(cid);
        if (cid && activeChatCallId === cid) {
          chatCallActive = false;
          activeChatCallId = null;
        }
      }
      return res;
    });
    ipcMain.handle('supabase:chat-notify', (event, payload: unknown) => {
      assertMainFrame(event);
      if (!payload || typeof payload !== 'object') return false;
      const p = payload as {
        title?: string;
        body?: string;
        conversationId?: string;
        silent?: boolean;
        showPreviews?: boolean;
        flashTaskbar?: boolean;
      };
      if (!p.title || !p.conversationId) return false;
      const convId = String(p.conversationId);
      return showDesktopChatNotification(
        {
          title: String(p.title),
          body: String(p.body ?? ''),
          conversationId: convId,
          silent: Boolean(p.silent),
          showPreviews: p.showPreviews !== false,
          flashTaskbar: p.flashTaskbar !== false,
        },
        {
          iconPath: path.join(assetsDir, 'icon.png'),
          window: mainWindow,
          onClick: () => showOrFocusWindow(),
          onFailed: (title, body, failedConvId) => {
            trayManagerRef?.displayNotificationFallback(title, body, () => {
              const win = showOrFocusWindow();
              if (win && !win.isDestroyed()) {
                sendOpenConversationToWindow(win, failedConvId);
              }
            });
          },
        },
      );
    });
    ipcMain.handle('supabase:chat-unread', (event, count: unknown) => {
      assertMainFrame(event);
      const n = typeof count === 'number' && Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
      updateAppUnreadBadge(n, mainWindow);
      trayManagerRef?.setUnreadChatCount(n);
    });
    let resizeOnRestore: (() => void) | null = null;
    const applyWindowMode = (mode: unknown): void => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (resizeOnRestore) mainWindow.removeListener('restore', resizeOnRestore);
      resizeOnRestore = null;
      if (mainWindow.isMaximized()) return;
      // Windows ignores size changes while minimised: apply the latest one when the window comes back
      if (mainWindow.isMinimized()) {
        resizeOnRestore = () => applyWindowMode(mode);
        mainWindow.once('restore', resizeOnRestore);
        return;
      }
      const display = screen.getDisplayMatching(mainWindow.getBounds());
      const work = display.workArea;
      const target =
        mode === 'chat_expanded'
          ? { width: Math.min(980, work.width - 40), height: Math.min(720, work.height - 40) }
          : mode === 'chat_compact'
            ? { width: Math.min(460, work.width - 40), height: Math.min(680, work.height - 40) }
            : { width: Math.min(440, work.width - 40), height: Math.min(610, work.height - 40) };
      mainWindow.setSize(target.width, target.height, true);
    };
    ipcMain.handle('supabase:chat-resize', (event, mode: unknown) => {
      assertMainFrame(event);
      applyWindowMode(mode);
    });
    ipcMain.handle('supabase:chat-call-state', (event, active: unknown, callId: unknown) => {
      if (!isMainFrame(event)) return;
      if (active !== true) {
        chatCallActive = false;
        activeChatCallId = null;
        return;
      }
      const id = typeof callId === 'string' && callId.trim() ? callId.trim() : null;
      // Only unlock media/display permissions for a server-verified active call ID
      if (!id || !verifiedChatCallIds.has(id)) return;
      chatCallActive = true;
      activeChatCallId = id;
      mainWindow?.webContents.setBackgroundThrottling(false);
    });
    ipcMain.handle('supabase:chat-media-permission', async (event, kind: unknown) => {
      if (!isMainFrame(event) || (kind !== 'microphone' && kind !== 'camera')) {
        return { granted: false, status: 'denied' };
      }
      if (process.platform !== 'darwin') {
        return { granted: true, status: 'granted' };
      }
      const status = systemPreferences.getMediaAccessStatus(kind);
      if (status === 'granted') return { granted: true, status };
      if (status === 'not-determined') {
        const granted = await systemPreferences.askForMediaAccess(kind);
        return { granted, status: granted ? 'granted' : 'denied' };
      }
      return { granted: false, status };
    });
    const chatId = (value: unknown, label: string): string => {
      const id = typeof value === 'string' ? value.trim() : '';
      if (!id || id.length > 128) throw new Error(`Invalid ${label}.`);
      return id;
    };
    ipcMain.handle('supabase:chat-upload', (event, transferId: unknown, request: unknown, data: unknown) => {
      assertMainFrame(event);
      if (!(data instanceof ArrayBuffer) || !request || typeof request !== 'object') throw new Error('Invalid file.');
      const r = request as Record<string, unknown>;
      const clean: ChatUploadRequest = {
        conversationId: chatId(r.conversationId, 'conversation ID'),
        clientMessageId: chatId(r.clientMessageId, 'message ID'),
        fileName: String(r.fileName ?? '').slice(0, 255),
        mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(String(r.mimeType)) ? String(r.mimeType) : 'application/octet-stream',
        ...(typeof r.caption === 'string' && r.caption ? { caption: r.caption } : {}),
        ...(r.purpose === 'group_avatar' ? { purpose: 'group_avatar' as const } : {}),
      };
      return chatTransfers.upload(chatId(transferId, 'transfer ID'), clean, Buffer.from(data));
    });
    ipcMain.handle('supabase:chat-transfer-cancel', (event, transferId: unknown) => {
      assertMainFrame(event);
      chatTransfers.cancel(chatId(transferId, 'transfer ID'));
    });
    ipcMain.handle('supabase:chat-outbox-load', (event) => {
      assertMainFrame(event);
      return monitor.loadChatOutbox();
    });
    ipcMain.handle('supabase:chat-outbox-save', (event, items: unknown) => {
      assertMainFrame(event);
      return monitor.saveChatOutbox(items);
    });
    ipcMain.handle('supabase:chat-download', async (event, transferId: unknown, attachmentId: unknown, suggestedFileName: unknown) => {
      assertMainFrame(event);
      const id = chatId(transferId, 'transfer ID');
      const attachment = chatId(attachmentId, 'attachment ID');
      const defaultName = typeof suggestedFileName === 'string' && suggestedFileName.trim()
        ? path.basename(suggestedFileName.trim())
        : 'attachment';
      const saveOptions = { defaultPath: path.join(app.getPath('downloads'), defaultName) };
      const saveTarget = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (saveTarget.canceled || !saveTarget.filePath) return { saved: false };
      // The link is requested after the dialog, so access is checked now and it cannot expire while the user chooses
      const res = await monitor.chat<{ signedUrl: string; fileSize?: number }>('get_attachment_url', { attachmentId: attachment });
      if (!res?.signedUrl) throw new Error('Download link unavailable.');
      if (!isAllowedSupabaseStorageUrl(res.signedUrl, supabaseDesktopConfig().url)) {
        throw new Error('Blocked download URL outside configured storage origin.');
      }
      const { cancelled } = await chatTransfers.download(id, res.signedUrl, saveTarget.filePath, res.fileSize);
      return cancelled ? { saved: false } : { saved: true, path: saveTarget.filePath };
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
          idleNotifier.dismiss();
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
    ipcMain.handle('supabase:update-state', (event) => {
      assertMainFrame(event);
      return appUpdater?.getState() ?? fallbackUpdateState;
    });
    ipcMain.handle('supabase:update-check', (event) => {
      assertMainFrame(event);
      return appUpdater?.checkForUpdates() ?? fallbackUpdateState;
    });
    ipcMain.handle('supabase:update-apply', (event) => {
      assertMainFrame(event);
      return appUpdater?.applyUpdate() ?? fallbackUpdateState;
    });
    createWindow = () => {
      const win = createMainWindow(assetsDir, settingsStore, true);
      win.webContents.on('render-process-gone', clearLiveScreen);
      win.on('closed', clearLiveScreen);
      return win;
    };
    mainWindow = createWindow();
    if (app.isPackaged && appUpdater) {
      const updaterRef = appUpdater;
      mainWindow.once('ready-to-show', () => {
        void updaterRef.checkForUpdates();
      });
    }
    const controlFromTray = (action: 'start' | 'pause' | 'resume' | 'stop', reason?: string, breakTypeId?: string) => {
      if (action === 'stop' || action === 'pause') stopLiveScreen();
      void monitor.control(action, true, reason, breakTypeId).then(() => {
        if (action === 'stop' || action === 'pause') idleNotifier.dismiss();
      }).catch((error: unknown) => {
        showOrFocusWindow();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const message = error instanceof Error ? error.message : 'The action could not be completed.';
        let detail: string | undefined;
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
      onOpenChat: () => {
        const win = showOrFocusWindow();
        if (win && !win.isDestroyed()) {
          sendOpenConversationToWindow(win, '');
        }
      },
      onStart: () => controlFromTray('start'),
      onBreak: type => type.id ? controlFromTray('pause', undefined, type.id) : controlFromTray('pause', type.name),
      onResume: () => controlFromTray('resume'),
      onStop: () => controlFromTray('stop'),
      onStopLiveScreen: stopLiveScreen,
      onQuit: () => app.quit(),
    });
    tray.init(monitor.trayState());
    trayManagerRef = tray;
    const trayTimer = setInterval(() => {
      const state = monitor.trayState();
      if ((shiftRequesterId || lifetimeRequestId) && state.status !== 'monitoring') stopLiveScreen();
      tray.update(state, sharingScreen ? (viewerActive ? 'live' : 'ready') : undefined, !!lifetimeRequestId);
      if (isQuitting || screenLocked || sleeping) {
        idleNotifier.dismiss();
      } else {
        idleNotifier.evaluate(monitor.idleNotificationState());
      }
    }, 1000);
    app.once('before-quit', () => {
      clearInterval(trayTimer);
      idleNotifier.dismiss();
    });
    app.once('will-quit', () => {
      clearInterval(trayTimer);
      idleNotifier.dismiss();
    });
    screen.on('display-removed', () => {
      if (lifetimeRequestId) stopLiveScreen();
    });
    powerMonitor.on('suspend', () => {
      sleeping = true;
      idleNotifier.dismiss();
      stopLiveScreen();
      void monitor.systemPause();
    });
    powerMonitor.on('resume', () => { sleeping = false; });
    powerMonitor.on('lock-screen', () => {
      screenLocked = true;
      idleNotifier.dismiss();
      stopLiveScreen();
      void monitor.systemPause();
    });
    powerMonitor.on('unlock-screen', () => { screenLocked = false; });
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

  // Wire IPC handlers cleanly with main-frame sender guard
  registerIpcHandlers({
    appConfig,
    auth: authService,
    settingsStore,
    monitoring: monitoringEngine,
    captureService,
    adminService,
    driveClient,
    getMainWindow: () => mainWindow,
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
