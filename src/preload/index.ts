import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '@shared/constants';
import type { ElectronDesktopAPI } from '@shared/ipcApi';
import type { ChatTransferProgress } from '@shared/chat';
import type { AppUpdateState, SupabaseDesktopApi } from '@shared/supabaseDesktop';
import type {
  MonitorRuntimeState,
} from '@shared/types';

const desktopApi: ElectronDesktopAPI = {
  auth: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_GET_STATE),
    saveOAuthConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_SAVE_OAUTH_CONFIG, input),
    signIn: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_SIGN_IN),
    bootstrapWorkspace: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_BOOTSTRAP_WORKSPACE),
    refreshSession: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_REFRESH_SESSION),
    signOut: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_SIGN_OUT),
  },
  monitor: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_GET_STATE),
    acceptConsent: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_ACCEPT_CONSENT),
    start: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_START),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_PAUSE),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_RESUME),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_STOP),
    triggerSync: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_TRIGGER_SYNC),
    getTodayActivity: () => ipcRenderer.invoke(IPC_CHANNELS.MONITOR_GET_TODAY_ACTIVITY),
    onStateChanged: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, state: MonitorRuntimeState) => {
        listener(state);
      };
      ipcRenderer.on(IPC_CHANNELS.MONITOR_STATE_CHANGED, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.MONITOR_STATE_CHANGED, handler);
      };
    },
  },
  settings: {
    getAll: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_ALL),
    updateLocal: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE_LOCAL, patch),
    updateGlobal: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE_GLOBAL, patch),
  },
  system: {
    checkPermissions: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_CHECK_PERMISSIONS),
    openMacScreenPrefs: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_MAC_SCREEN_PREFS),
    openExternalUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL_URL, { url }),
    getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_APP_INFO),
  },
  admin: {
    getDashboard: () => ipcRenderer.invoke(IPC_CHANNELS.ADMIN_GET_DASHBOARD),
    getEmployeeGallery: (query) => ipcRenderer.invoke(IPC_CHANNELS.ADMIN_GET_EMPLOYEE_GALLERY, query),
    getScreenshotData: (fileId, targetUserId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ADMIN_GET_SCREENSHOT_DATA, { fileId, targetUserId }),
    listApprovedUsers: () => ipcRenderer.invoke(IPC_CHANNELS.ADMIN_LIST_APPROVED_USERS),
    upsertApprovedUser: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.ADMIN_UPSERT_APPROVED_USER, input),
    removeApprovedUser: (email) =>
      ipcRenderer.invoke(IPC_CHANNELS.ADMIN_REMOVE_APPROVED_USER, { email }),
    provisionPrivateFolder: (user_id) =>
      ipcRenderer.invoke(IPC_CHANNELS.ADMIN_PROVISION_PRIVATE_FOLDER, { user_id }),
    auditIsolation: () => ipcRenderer.invoke(IPC_CHANNELS.ADMIN_AUDIT_ISOLATION),
    getAccessLogs: () => ipcRenderer.invoke(IPC_CHANNELS.ADMIN_GET_ACCESS_LOGS),
    recordDriveOpen: (fileId, targetUserId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ADMIN_RECORD_DRIVE_OPEN, { fileId, targetUserId }),
  },
};

contextBridge.exposeInMainWorld('electronAPI', desktopApi);

let pendingOpenConversation: string | null = null;
const openConversationListeners = new Set<(conversationId: string) => void>();
ipcRenderer.on('chat:open-conversation', (_event: Electron.IpcRendererEvent, conversationId: string) => {
  if (openConversationListeners.size === 0) {
    pendingOpenConversation = conversationId;
    return;
  }
  for (const listener of openConversationListeners) {
    listener(conversationId);
  }
});

let latestWindowFocused: boolean | null = null;
const windowFocusListeners = new Set<(focused: boolean) => void>();
ipcRenderer.on('window:focus-changed', (_event: Electron.IpcRendererEvent, focused: boolean) => {
  const next = Boolean(focused);
  latestWindowFocused = next;
  for (const listener of windowFocusListeners) {
    listener(next);
  }
});

const supabaseDesktop: SupabaseDesktopApi = {
  getStartup: () => ipcRenderer.invoke('supabase:startup-get'),
  pollLiveScreen: () => ipcRenderer.invoke('supabase:live-screen-poll'),
  prepareLifetimeScreen: (requestId) => ipcRenderer.invoke('supabase:live-screen-lifetime-prepare', requestId),
  revokeLifetimeScreen: () => ipcRenderer.invoke('supabase:live-screen-lifetime-revoke'),
  respondToLiveScreen: (operation, id, answer) => ipcRenderer.invoke('supabase:live-screen-respond', operation, id, answer),
  clearLiveScreenIndicator: () => ipcRenderer.send('supabase:live-screen-clear'),
  setLiveScreenViewer: (active) => ipcRenderer.send('supabase:live-screen-viewer', active),
  onStopLiveScreen: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('supabase:live-screen-stop', handler);
    return () => { ipcRenderer.removeListener('supabase:live-screen-stop', handler); };
  },
  setStartup: (enabled) => ipcRenderer.invoke('supabase:startup-set', enabled),
  state: () => ipcRenderer.invoke('supabase:state'),
  login: (email, password) => ipcRenderer.invoke('supabase:login', email, password),
  logout: () => ipcRenderer.invoke('supabase:logout'),
  control: (action, consent, reason, breakTypeId) =>
    ipcRenderer.invoke('supabase:control', action, consent, reason, breakTypeId),
  openScreenPermission: () => ipcRenderer.invoke('supabase:screen-permission'),
  applyBrowserPolicyAsAdmin: () => ipcRenderer.invoke('supabase:browser-policy-apply'),
  getUpdateState: () => ipcRenderer.invoke('supabase:update-state'),
  checkForUpdate: () => ipcRenderer.invoke('supabase:update-check'),
  applyUpdate: () => ipcRenderer.invoke('supabase:update-apply'),
  onUpdateState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AppUpdateState) => {
      listener(state);
    };
    ipcRenderer.on('supabase:update-changed', handler);
    return () => {
      ipcRenderer.removeListener('supabase:update-changed', handler);
    };
  },
  chat: (operation, payload) => ipcRenderer.invoke('supabase:chat', operation, payload),
  chatNotify: (payload) => ipcRenderer.invoke('supabase:chat-notify', payload),
  chatSetUnreadCount: (count) => ipcRenderer.invoke('supabase:chat-unread', count),
  chatSetWindowMode: (mode) => ipcRenderer.invoke('supabase:chat-resize', mode),
  chatSetCallState: (active, callId) => ipcRenderer.invoke('supabase:chat-call-state', active, callId),
  chatRequestMediaAccess: (kind) => ipcRenderer.invoke('supabase:chat-media-permission', kind),
  chatDownloadAttachment: (transferId, attachmentId, suggestedFileName) =>
    ipcRenderer.invoke('supabase:chat-download', transferId, attachmentId, suggestedFileName),
  chatUploadFile: (transferId, request, data) => ipcRenderer.invoke('supabase:chat-upload', transferId, request, data),
  chatCancelTransfer: (transferId) => ipcRenderer.invoke('supabase:chat-transfer-cancel', transferId),
  onChatTransferProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ChatTransferProgress) => listener(progress);
    ipcRenderer.on('chat:transfer-progress', handler);
    return () => { ipcRenderer.removeListener('chat:transfer-progress', handler); };
  },
  chatLoadOutbox: () => ipcRenderer.invoke('supabase:chat-outbox-load'),
  chatSaveOutbox: (items) => ipcRenderer.invoke('supabase:chat-outbox-save', items),
  onOpenChatConversation: (listener) => {
    openConversationListeners.add(listener);
    if (pendingOpenConversation !== null) {
      const queued = pendingOpenConversation;
      pendingOpenConversation = null;
      queueMicrotask(() => listener(queued));
    }
    return () => {
      openConversationListeners.delete(listener);
    };
  },
  onWindowFocusChange: (listener) => {
    windowFocusListeners.add(listener);
    if (latestWindowFocused !== null) {
      const current = latestWindowFocused;
      queueMicrotask(() => listener(current));
    }
    return () => {
      windowFocusListeners.delete(listener);
    };
  },
};
contextBridge.exposeInMainWorld('supabaseDesktop', supabaseDesktop);
