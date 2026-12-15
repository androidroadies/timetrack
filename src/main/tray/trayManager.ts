import { Menu, Tray, nativeImage } from 'electron';
import path from 'node:path';
import { APP_NAME } from '@shared/constants';
import { formatDurationHms } from '@shared/time';
import type { MonitorRuntimeState } from '@shared/types';

export interface TrayActions {
  onShowWindow: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onQuit: () => void;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly assetsDir: string;
  private readonly actions: TrayActions;
  private lastIconKey = '';
  private lastTooltip = '';
  private lastMenuKey = '';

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

  update(state: MonitorRuntimeState): void {
    if (!this.tray) return;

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
      statusLabel = 'Paused';
      macTitle = '❚❚';
    } else if (state.status === 'paused_system') {
      iconKey = 'tray-paused.png';
      statusLabel = 'System Paused';
      macTitle = '❚❚';
    }

    if (iconKey !== this.lastIconKey) {
      this.tray.setImage(this.loadIcon(iconKey));
      this.lastIconKey = iconKey;
      if (process.platform === 'darwin') {
        this.tray.setTitle(macTitle);
      }
    }

    const duration = formatDurationHms(state.todayMonitoredSeconds);
    const nextTooltip = `${APP_NAME} — ${statusLabel} (${duration})${state.pendingUploadsCount > 0 ? ` | ${state.pendingUploadsCount} pending` : ''}`;
    if (nextTooltip !== this.lastTooltip) {
      this.tray.setToolTip(nextTooltip);
      this.lastTooltip = nextTooltip;
    }

    const minuteBucket = Math.floor(state.todayMonitoredSeconds / 60);
    const menuKey = `${state.status}|${state.consentRequired}|${state.todayScreenshotsCount}|${minuteBucket}`;
    if (menuKey === this.lastMenuKey) {
      return;
    }
    this.lastMenuKey = menuKey;

    const menu = Menu.buildFromTemplate([
      { label: `${APP_NAME}: ${statusLabel}`, enabled: false },
      { label: `Today: ${duration} (${state.todayScreenshotsCount} shots)`, enabled: false },
      { type: 'separator' },
      { label: 'Open Dashboard', click: () => this.actions.onShowWindow() },
      { type: 'separator' },
      {
        label: 'Start Monitoring',
        enabled: state.status === 'idle' && !state.consentRequired,
        click: () => this.actions.onStart(),
      },
      {
        label: 'Pause Monitoring',
        enabled: state.status === 'monitoring',
        click: () => this.actions.onPause(),
      },
      {
        label: 'Resume Monitoring',
        enabled: state.status === 'paused_manual',
        click: () => this.actions.onResume(),
      },
      {
        label: 'Stop Monitoring',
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
