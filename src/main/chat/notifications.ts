import { Notification, app, BrowserWindow } from 'electron';

export interface DesktopChatNotificationPayload {
  title: string;
  body: string;
  conversationId: string;
  silent?: boolean;
  showPreviews?: boolean;
}

export function showDesktopChatNotification(
  payload: DesktopChatNotificationPayload,
  onClick?: (conversationId: string) => void,
): boolean {
  if (!Notification.isSupported()) {
    return false;
  }

  const displayBody = payload.showPreviews === false ? 'New message received' : payload.body;
  const notification = new Notification({
    title: payload.title,
    body: displayBody,
    silent: Boolean(payload.silent),
  });

  notification.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send('chat:open-conversation', payload.conversationId);
    }
    onClick?.(payload.conversationId);
  });

  notification.show();
  return true;
}

export function updateAppUnreadBadge(count: number): void {
  const safeCount = Math.max(0, Math.floor(count));
  if (process.platform === 'darwin') {
    app.setBadgeCount(safeCount);
  }
}
