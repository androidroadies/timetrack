import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { AppUpdaterService, type UpdaterAdapter } from '../src/main/updater/appUpdater';

class MockUpdaterAdapter extends EventEmitter implements UpdaterAdapter {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  checkForUpdates = vi.fn(async () => undefined);
  downloadUpdate = vi.fn(async () => undefined);
  quitAndInstall = vi.fn();
}

describe('AppUpdaterService', () => {
  it('skips updater network calls when app is not packaged', async () => {
    const adapter = new MockUpdaterAdapter();
    const updater = new AppUpdaterService({
      currentVersion: '1.0.0',
      isPackaged: false,
      adapter,
    });

    const state = await updater.checkForUpdates();
    expect(adapter.checkForUpdates).not.toHaveBeenCalled();
    expect(state.canCheck).toBe(false);
    expect(state.status).toBe('idle');
    expect(state.message).toContain('installed desktop app');
  });

  it('checks, downloads with progress, shuts down cleanly, and installs when applyUpdate is clicked', async () => {
    const adapter = new MockUpdaterAdapter();
    const beforeInstall = vi.fn(async () => undefined);
    const states: string[] = [];

    adapter.checkForUpdates.mockImplementation(async () => {
      adapter.emit('checking-for-update');
      adapter.emit('update-available', { version: '1.0.1' });
    });

    adapter.downloadUpdate.mockImplementation(async () => {
      adapter.emit('download-progress', { percent: 42.4 });
      adapter.emit('update-downloaded', { version: '1.0.1' });
    });

    const updater = new AppUpdaterService({
      currentVersion: '1.0.0',
      isPackaged: true,
      adapter,
      beforeInstall,
      onStateChange: (s) => states.push(`${s.status}:${s.progressPercent ?? ''}`),
    });

    expect(adapter.autoDownload).toBe(false);
    expect(adapter.autoInstallOnAppQuit).toBe(false);

    const checked = await updater.checkForUpdates();
    expect(checked.status).toBe('available');
    expect(checked.availableVersion).toBe('1.0.1');

    const applied = await updater.applyUpdate();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adapter.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(beforeInstall).toHaveBeenCalledTimes(1);
    expect(adapter.quitAndInstall).toHaveBeenCalledWith(false, true);
    expect(applied.status).toBe('downloaded');
    expect(states).toContain('downloading:42');
    expect(states).toContain('downloaded:100');
  });

  it('reports up_to_date when no newer version is published and handles errors safely', async () => {
    const adapter = new MockUpdaterAdapter();
    adapter.checkForUpdates.mockImplementationOnce(async () => {
      adapter.emit('update-not-available', { version: '1.0.0' });
    });

    const updater = new AppUpdaterService({
      currentVersion: '1.0.0',
      isPackaged: true,
      adapter,
    });

    const latest = await updater.checkForUpdates();
    expect(latest.status).toBe('up_to_date');
    expect(latest.availableVersion).toBeNull();

    adapter.checkForUpdates.mockRejectedValueOnce(new Error('Network offline\nstack line'));
    const errored = await updater.checkForUpdates();
    expect(errored.status).toBe('error');
    expect(errored.message).toBe('Network offline');
  });

  it('waits for an in-flight version check and blocks work until the latest release is verified', async () => {
    const adapter = new MockUpdaterAdapter();
    const updater = new AppUpdaterService({ currentVersion: '1.0.0', isPackaged: true, adapter });
    adapter.checkForUpdates.mockRejectedValueOnce(new Error('Offline'));
    await expect(updater.validateForCheckIn()).rejects.toThrow('Could not verify');

    adapter.checkForUpdates.mockImplementationOnce(async () => {
      await Promise.resolve();
      adapter.emit('update-available', { version: '1.0.1' });
    });
    const startupCheck = updater.checkForUpdates();
    await expect(updater.validateForCheckIn()).rejects.toThrow('Update Sky Track to v1.0.1');
    await expect(startupCheck).resolves.toMatchObject({ status: 'available' });
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(2);

    adapter.checkForUpdates.mockImplementation(async () => {
      adapter.emit('update-not-available', { version: '1.0.0' });
    });
    await updater.checkForUpdates();
    await expect(updater.validateForCheckIn()).resolves.toBeUndefined();
  });
});
