import { BrowserWindow, Notification, app, nativeImage, type NativeImage } from 'electron';
import { decodeChatNotificationText } from '@shared/chatNotifications';
import { createUnreadBadgePng } from './badgeIcon';

export interface DesktopChatNotificationPayload {
  title: string;
  body: string;
  conversationId: string;
  silent?: boolean;
  showPreviews?: boolean;
  flashTaskbar?: boolean;
}

export interface DesktopChatNotificationOptions {
  iconPath?: string;
  window?: BrowserWindow | null;
  onClick?: (conversationId: string) => BrowserWindow | null | void;
  onFailed?: (title: string, body: string, conversationId: string) => void;
}

// Retain active Electron Notification instances until closed/clicked/failed so V8 GC
// cannot drop click handlers or dismiss toasts prematurely on Windows/macOS.
const activeNotifications = new Set<Notification>();
const badgeImageCache = new Map<string, NativeImage>();
const lastBadgeCountByWindow = new WeakMap<BrowserWindow, number>();
let lastAppBadgeCount: number | null = null;
let cachedAppIcon: NativeImage | null | undefined;

function resolveAppIcon(iconPath?: string): NativeImage | undefined {
  if (!iconPath) return undefined;
  if (cachedAppIcon === undefined) {
    try {
      const img = nativeImage.createFromPath(iconPath);
      cachedAppIcon = img.isEmpty() ? null : img;
    } catch {
      cachedAppIcon = null;
    }
  }
  return cachedAppIcon ?? undefined;
}

export function sendOpenConversationToWindow(win: BrowserWindow, conversationId: string): void {
  if (win.isDestroyed()) return;
  const deliver = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('chat:open-conversation', conversationId);
    }
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', deliver);
  } else {
    deliver();
  }
}

export function showDesktopChatNotification(
  payload: DesktopChatNotificationPayload,
  options?: DesktopChatNotificationOptions,
): boolean {
  const title = decodeChatNotificationText(payload.title) || 'New Message';
  const displayBody =
    payload.showPreviews === false
      ? 'New message received'
      : decodeChatNotificationText(payload.body) || 'New message';

  const targetWin = options?.window && !options.window.isDestroyed()
    ? options.window
    : BrowserWindow.getAllWindows()[0];

  if (
    process.platform === 'win32' &&
    payload.flashTaskbar !== false &&
    targetWin &&
    !targetWin.isDestroyed() &&
    (!targetWin.isFocused() || !targetWin.isVisible() || targetWin.isMinimized())
  ) {
    targetWin.flashFrame(true);
  }

  if (!Notification.isSupported()) {
    options?.onFailed?.(title, displayBody, payload.conversationId);
    return false;
  }

  try {
    const icon = resolveAppIcon(options?.iconPath);
    const notification = new Notification({
      title,
      body: displayBody,
      silent: Boolean(payload.silent),
      ...(icon ? { icon } : {}),
    });

    activeNotifications.add(notification);
    if (activeNotifications.size > 25) {
      const oldest = activeNotifications.values().next().value;
      if (oldest) activeNotifications.delete(oldest);
    }
    const safetyTimer = setTimeout(() => {
      activeNotifications.delete(notification);
    }, 5 * 60_000);
    safetyTimer.unref?.();

    const release = () => {
      clearTimeout(safetyTimer);
      activeNotifications.delete(notification);
    };

    notification.on('click', () => {
      release();
      const focusedWin = options?.onClick?.(payload.conversationId) ?? BrowserWindow.getAllWindows()[0];
      if (focusedWin && !focusedWin.isDestroyed()) {
        if (focusedWin.isMinimized()) focusedWin.restore();
        focusedWin.show();
        focusedWin.focus();
        sendOpenConversationToWindow(focusedWin, payload.conversationId);
      }
    });

    notification.on('close', () => {
      release();
    });

    notification.on('failed', (_event, error) => {
      release();
      console.warn('Desktop chat notification failed:', error);
      options?.onFailed?.(title, displayBody, payload.conversationId);
    });

    notification.show();
    return true;
  } catch (error) {
    console.warn('Could not show desktop chat notification:', error);
    options?.onFailed?.(title, displayBody, payload.conversationId);
    return false;
  }
}

function getWindowsUnreadOverlayIcon(count: number): NativeImage {
  const key = count > 9 ? '9+' : String(count);
  const cached = badgeImageCache.get(key);
  if (cached) return cached;
  const img = nativeImage.createFromBuffer(createUnreadBadgePng(count));
  badgeImageCache.set(key, img);
  return img;
}

export function updateAppUnreadBadge(count: number, win?: BrowserWindow | null): void {
  const safeCount = Math.max(0, Math.floor(count));
  if (process.platform === 'darwin' || process.platform === 'linux') {
    if (lastAppBadgeCount === safeCount) return;
    lastAppBadgeCount = safeCount;
    app.setBadgeCount(safeCount);
    return;
  }
  if (process.platform === 'win32') {
    const targetWin = win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0];
    if (!targetWin || targetWin.isDestroyed()) return;
    const prevCount = lastBadgeCountByWindow.get(targetWin);
    if (prevCount === safeCount) return;
    lastBadgeCountByWindow.set(targetWin, safeCount);
    if (safeCount === 0 && prevCount === undefined) return;
    if (safeCount > 0) {
      targetWin.setOverlayIcon(
        getWindowsUnreadOverlayIcon(safeCount),
        `${safeCount} unread chat ${safeCount === 1 ? 'message' : 'messages'}`,
      );
    } else {
      targetWin.setOverlayIcon(null, '');
    }
  }
}
