import { Menu, Tray, nativeImage } from 'electron';
import path from 'node:path';
import { APP_NAME } from '@shared/constants';
import { formatDurationHms } from '@shared/time';
import type { BreakTypeOption } from '@shared/supabaseDesktop';
import type { MonitorRuntimeState } from '@shared/types';

export interface TrayActions {
  onShowWindow: () => void;
  onOpenChat?: () => void;
  onStart: () => void;
  onPause?: () => void;
  /** Offered in place of a plain pause when the state lists break types. */
  onBreak?: (type: BreakTypeOption) => void;
  onResume: () => void;
  onStop: () => void;
  onStopLiveScreen?: () => void;
  onQuit: () => void;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly assetsDir: string;
  private readonly actions: TrayActions;
  private lastIconKey = '';
  private lastTooltip = '';
  private lastMenuKey = '';
  private unreadChatCount = 0;
  private chatEnabled = false;
  private lastState: MonitorRuntimeState | null = null;
  private lastSharingScreen?: 'live' | 'ready';
  private lastLifetimeApproval = false;
  private balloonClickHandler: (() => void) | null = null;

  constructor(assetsDir: string, actions: TrayActions) {
    this.assetsDir = assetsDir;
    this.actions = actions;
  }

  init(initialState: MonitorRuntimeState): void {
    const icon = this.loadIcon('tray-idle.png');
    this.tray = new Tray(icon);
    this.tray.setToolTip(APP_NAME);
    this.tray.on('double-click', () => {
      this.actions.onShowWindow();
    });
    this.update(initialState);
  }

  setChatEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    const nextUnread = next ? this.unreadChatCount : 0;
    if (next === this.chatEnabled && nextUnread === this.unreadChatCount) return;
    this.chatEnabled = next;
    this.unreadChatCount = nextUnread;
    if (this.lastState) {
      this.update(this.lastState, this.lastSharingScreen, this.lastLifetimeApproval);
    }
  }

  setUnreadChatCount(count: number): void {
    const safeCount = this.chatEnabled ? Math.max(0, Math.floor(count)) : 0;
    if (safeCount === this.unreadChatCount) return;
    this.unreadChatCount = safeCount;
    if (this.lastState) {
      this.update(this.lastState, this.lastSharingScreen, this.lastLifetimeApproval);
    }
  }

  displayNotificationFallback(title: string, content: string, onClick?: () => void): void {
    if (!this.tray || process.platform !== 'win32') return;
    if (this.balloonClickHandler) {
      this.tray.removeListener('balloon-click', this.balloonClickHandler);
      this.balloonClickHandler = null;
    }
    if (onClick) {
      this.balloonClickHandler = () => {
        if (this.tray && this.balloonClickHandler) {
          this.tray.removeListener('balloon-click', this.balloonClickHandler);
        }
        this.balloonClickHandler = null;
        onClick();
      };
      this.tray.on('balloon-click', this.balloonClickHandler);
    }
    this.tray.displayBalloon({
      iconType: 'info',
      title,
      content,
    });
  }

  update(state: MonitorRuntimeState, sharingScreen?: 'live' | 'ready', lifetimeApproval = false): void {
    this.lastState = state;
    this.lastSharingScreen = sharingScreen;
    this.lastLifetimeApproval = lifetimeApproval;
    if (!this.tray) return;

    const { onBreak } = this.actions;
    const breakTypes = onBreak ? state.breakTypes ?? [] : [];
    const offersBreaks = breakTypes.length > 0;
    let iconKey = 'tray-idle.png';
    let statusLabel = 'Idle';
    let macTitle = '';

    if (state.driveStatus === 'offline' && state.status === 'idle') {
      iconKey = 'tray-offline.png';
      statusLabel = 'Offline';
    } else if (state.status === 'monitoring') {
      iconKey = 'tray-monitoring.png';
      statusLabel = 'Monitoring';
      macTitle = '●';
    } else if (state.status === 'paused_manual') {
      iconKey = 'tray-paused.png';
      statusLabel = offersBreaks ? 'On break' : 'Paused';
      macTitle = '❚❚';
    } else if (state.status === 'paused_system') {
      iconKey = 'tray-paused.png';
      statusLabel = 'System Paused';
      macTitle = '❚❚';
    }

    if (sharingScreen) {
      iconKey = 'tray-monitoring.png';
      statusLabel = sharingScreen === 'live' ? 'Sharing screen live' : 'Live screen access ready';
      macTitle = sharingScreen === 'live' ? 'LIVE' : 'SHARE';
    }
    const appearance = `${iconKey}|${macTitle}`;
    if (appearance !== this.lastIconKey) {
      this.tray.setImage(this.loadIcon(iconKey));
      this.lastIconKey = appearance;
      if (process.platform === 'darwin') {
        this.tray.setTitle(macTitle);
      }
    }

    const duration = formatDurationHms(state.todayMonitoredSeconds);
    const unreadSuffix =
      this.chatEnabled && this.unreadChatCount > 0
        ? ` · ${this.unreadChatCount} unread ${this.unreadChatCount === 1 ? 'message' : 'messages'}`
        : '';
    const nextTooltip = `${APP_NAME} — ${statusLabel} (${duration})${unreadSuffix}`;
    if (nextTooltip !== this.lastTooltip) {
      this.tray.setToolTip(nextTooltip);
      this.lastTooltip = nextTooltip;
    }

    const minuteBucket = Math.floor(state.todayMonitoredSeconds / 60);
    const breakKey = JSON.stringify(breakTypes);
    const menuKey = `${breakKey}|${state.status}|${state.consentRequired}|${minuteBucket}|${sharingScreen}|${lifetimeApproval}|${this.chatEnabled}|${this.unreadChatCount}`;
    if (menuKey === this.lastMenuKey) {
      return;
    }
    this.lastMenuKey = menuKey;

    const menu = Menu.buildFromTemplate([
      { label: `${APP_NAME}: ${statusLabel}`, enabled: false },
      { label: `Today: ${duration}`, enabled: false },
      { type: 'separator' },
      { label: 'Open Dashboard', click: () => this.actions.onShowWindow() },
      {
        label: this.unreadChatCount > 0 ? `Open Chat (${this.unreadChatCount} unread)` : 'Open Chat',
        visible: Boolean(this.actions.onOpenChat) && this.chatEnabled,
        click: () => this.actions.onOpenChat?.(),
      },
      { label: 'Stop live screen access', visible: !!sharingScreen && !lifetimeApproval, click: () => this.actions.onStopLiveScreen?.() },
      { type: 'separator' },
      {
        label: 'Check In',
        enabled: state.status === 'idle' && !state.consentRequired,
        click: () => this.actions.onStart(),
      },
      offersBreaks ? {
        label: 'Take a break',
        enabled: state.status === 'monitoring',
        submenu: breakTypes.map(type => ({
          // Electron reads a single & as a keyboard shortcut marker
          label: (type.allowedMinutes === null ? type.name : `${type.name} (${type.allowedMinutes} min)`).replace(/&/g, '&&'),
          click: () => onBreak?.(type),
        })),
      } : {
        label: 'Pause',
        enabled: state.status === 'monitoring',
        click: () => this.actions.onPause?.(),
      },
      {
        label: offersBreaks && state.status === 'paused_manual' ? 'End break' : 'Resume',
        enabled: state.status === 'paused_manual' || state.status === 'paused_system',
        click: () => this.actions.onResume(),
      },
      {
        label: 'Check Out',
        enabled: state.status !== 'idle',
        click: () => this.actions.onStop(),
      },
      { type: 'separator' },
      { label: 'Quit Employee Monitor', click: () => this.actions.onQuit() },
    ]);

    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }

  private loadIcon(fileName: string) {
    const fullPath = path.join(this.assetsDir, fileName);
    const img = nativeImage.createFromPath(fullPath);
    if (process.platform === 'darwin') {
      return img.resize({ width: 18, height: 18 });
    }
    return img;
  }
}
