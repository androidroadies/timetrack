import type { ElectronDesktopAPI } from '@shared/ipcApi';

declare global {
  interface Window {
    electronAPI: ElectronDesktopAPI;
  }
}

export function getDesktopApi(): ElectronDesktopAPI {
  if (!window.electronAPI) {
    throw new Error('Electron preload bridge is unavailable.');
  }
  return window.electronAPI;
}
