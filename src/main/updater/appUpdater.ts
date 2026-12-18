import type { AppUpdateState } from '@shared/supabaseDesktop';

export interface UpdaterAdapter {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'checking-for-update', listener: () => void): void;
  on(event: 'update-available', listener: (info: { version: string }) => void): void;
  on(event: 'update-not-available', listener: (info: { version: string }) => void): void;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): void;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface AppUpdaterDeps {
  currentVersion: string;
  isPackaged: boolean;
  adapter: UpdaterAdapter;
  manualMacUpdate?: {
    check: () => Promise<string | null>;
    open: (version: string) => Promise<void>;
  };
  beforeInstall?: () => Promise<void>;
  onStateChange?: (state: AppUpdateState) => void;
}

/**
 * Coordinates in-app desktop update checks, downloads, and clean restart-to-install.
 */
export class AppUpdaterService {
  private currentState: AppUpdateState;
  private installAfterDownload = false;
  private installing = false;
  private updateCheck: Promise<AppUpdateState> | null = null;

  constructor(private readonly deps: AppUpdaterDeps) {
    this.currentState = {
      currentVersion: deps.currentVersion,
      status: 'idle',
      availableVersion: null,
      progressPercent: null,
      message: deps.isPackaged
        ? `Version ${deps.currentVersion}`
        : `Version ${deps.currentVersion} (dev mode)`,
      canCheck: deps.isPackaged,
      manualUpdate: Boolean(deps.manualMacUpdate),
    };

    deps.adapter.autoDownload = false;
    deps.adapter.autoInstallOnAppQuit = false;
    this.bindEvents();
  }

  getState(): AppUpdateState {
    return { ...this.currentState };
  }

  private setState(patch: Partial<AppUpdateState>): AppUpdateState {
    this.currentState = { ...this.currentState, ...patch };
    this.deps.onStateChange?.(this.getState());
    return this.getState();
  }

  private bindEvents(): void {
    const { adapter, currentVersion } = this.deps;

    adapter.on('checking-for-update', () => {
      this.setState({
        status: 'checking',
        progressPercent: null,
        message: 'Checking for updates…',
      });
    });

    adapter.on('update-available', (info) => {
      this.setState({
        status: 'available',
        availableVersion: info.version,
        progressPercent: null,
        message: `Update v${info.version} is available.`,
      });
    });

    adapter.on('update-not-available', () => {
      this.installAfterDownload = false;
      this.setState({
        status: 'up_to_date',
        availableVersion: null,
        progressPercent: null,
        message: `You are on the latest version (v${currentVersion}).`,
      });
    });

    adapter.on('download-progress', (progress) => {
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
      this.setState({
        status: 'downloading',
        progressPercent: percent,
        message: `Downloading update… ${percent}%`,
      });
    });

    adapter.on('update-downloaded', (info) => {
      this.setState({
        status: 'downloaded',
        availableVersion: info.version,
        progressPercent: 100,
        message: `Update v${info.version} ready to install.`,
      });

      if (this.installAfterDownload) {
        this.installAfterDownload = false;
        void this.installDownloadedUpdate();
      }
    });

    adapter.on('error', (error) => {
      this.installAfterDownload = false;
      this.setState({
        status: 'error',
        progressPercent: null,
        message: sanitizeUpdaterError(error),
      });
    });
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    if (!this.deps.isPackaged) {
      return this.setState({
        status: 'idle',
        message: 'Update checks run only in the installed desktop app.',
      });
    }

    if (this.updateCheck) return this.updateCheck;
    if (this.currentState.status === 'downloading' || this.currentState.status === 'downloaded') {
      return this.getState();
    }
    this.updateCheck = this.performUpdateCheck().finally(() => { this.updateCheck = null; });
    return this.updateCheck;
  }

  async validateForCheckIn(): Promise<void> {
    if (!this.deps.isPackaged) return;
    const known = this.getState();
    const state = known.availableVersion ? known : await this.checkForUpdates();
    if (state.availableVersion) {
      throw new Error(`Update Sky Track to v${state.availableVersion} before checking in or resuming.`);
    }
    if (state.status !== 'up_to_date') {
      throw new Error('Could not verify the latest Sky Track version. Check your connection and try again.');
    }
  }

  private async performUpdateCheck(): Promise<AppUpdateState> {
    this.setState({
      status: 'checking',
      progressPercent: null,
      message: 'Checking for updates…',
    });

    try {
      if (this.deps.manualMacUpdate) {
        const version = await this.deps.manualMacUpdate.check();
        this.setState(version ? {
          status: 'available', availableVersion: version,
          message: `Update v${version} is available. Download the Mac installer from GitHub.`,
        } : {
          status: 'up_to_date', availableVersion: null,
          message: `You are on the latest version (v${this.deps.currentVersion}).`,
        });
      } else {
        await this.deps.adapter.checkForUpdates();
        if (this.currentState.status === 'checking') throw new Error('The update service did not return a version.');
      }
    } catch (error) {
      this.setState({
        status: 'error',
        progressPercent: null,
        message: sanitizeUpdaterError(error),
      });
    }

    return this.getState();
  }

  async applyUpdate(): Promise<AppUpdateState> {
    if (!this.deps.isPackaged) {
      return this.checkForUpdates();
    }

    if (this.currentState.status === 'downloaded') {
      return this.installDownloadedUpdate();
    }

    if (this.currentState.status === 'downloading' || this.currentState.status === 'checking') {
      return this.getState();
    }

    if (this.currentState.status !== 'available') {
      const checked = await this.checkForUpdates();
      if (checked.status !== 'available') {
        return checked;
      }
    }

    if (this.deps.manualMacUpdate && this.currentState.availableVersion) {
      try {
        await this.deps.manualMacUpdate.open(this.currentState.availableVersion);
      } catch (error) {
        this.setState({ status: 'error', message: sanitizeUpdaterError(error) });
      }
      return this.getState();
    }

    this.installAfterDownload = true;
    this.setState({
      status: 'downloading',
      progressPercent: 0,
      message: 'Downloading update…',
    });

    try {
      await this.deps.adapter.downloadUpdate();
    } catch (error) {
      this.installAfterDownload = false;
      this.setState({
        status: 'error',
        progressPercent: null,
        message: sanitizeUpdaterError(error),
      });
    }

    return this.getState();
  }

  private async installDownloadedUpdate(): Promise<AppUpdateState> {
    if (this.installing) {
      return this.getState();
    }
    this.installing = true;
    this.setState({
      status: 'downloaded',
      progressPercent: 100,
      message: 'Restarting to install update…',
    });

    try {
      await this.deps.beforeInstall?.();
      this.deps.adapter.quitAndInstall(false, true);
    } catch (error) {
      this.installing = false;
      this.setState({
        status: 'downloaded',
        message: `Update downloaded. Click Update to retry install (${sanitizeUpdaterError(error)}).`,
      });
    }

    return this.getState();
  }
}

export async function createElectronUpdaterAdapter(): Promise<UpdaterAdapter> {
  const mod = (await import('electron-updater')) as {
    autoUpdater?: UpdaterAdapter;
    default?: { autoUpdater?: UpdaterAdapter };
  };
  const updater = mod.autoUpdater ?? mod.default?.autoUpdater;
  if (!updater) {
    throw new Error('electron-updater autoUpdater export not found.');
  }
  return updater;
}

function sanitizeUpdaterError(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'Update check failed.';
  const firstLine = raw.split(/\r?\n/)[0]?.trim() || 'Update check failed.';
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
}
