import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_SETTINGS } from '../src/shared/constants';
import type { AuthorizationService, ActiveAuthorizedContext } from '../src/main/auth/authorizationService';
import { NetworkUnavailableError } from '../src/main/auth/oauthService';
import type { GoogleDriveClient } from '../src/main/google-drive/driveClient';
import type { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';
import { MonitoringEngine, type CaptureAdapter } from '../src/main/scheduler/monitoringEngine';
import { SensitiveAppGuard } from '../src/main/screenshot/sensitiveAppGuard';
import { CryptoService, type SafeStorageAdapter } from '../src/main/security/cryptoService';
import { ActivityStore } from '../src/main/storage/activityStore';
import { OfflineQueueService } from '../src/main/storage/offlineQueue';
import { SettingsStore } from '../src/main/storage/settingsStore';

const mockSafe: SafeStorageAdapter = {
  isEncryptionAvailable: () => true,
  encryptString: (p) => Buffer.from(p, 'utf8'),
  decryptString: (b) => b.toString('utf8'),
};

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-engine-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.promises.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('MonitoringEngine & SensitiveAppGuard', () => {
  it('requires consent, pauses on lock-screen, skips excluded apps, and captures multi-monitor frames', async () => {
    const dir = await makeTempDir();
    const cryptoSvc = new CryptoService(dir, mockSafe);
    const settingsStore = new SettingsStore(dir);
    await settingsStore.init();

    const device = {
      device_id: 'DEV-TEST',
      device_name: 'TestHost',
      os: 'Windows 11',
      platform: 'win32' as const,
    };
    const activityStore = new ActivityStore(dir, device);
    const offlineQueue = new OfflineQueueService(dir, cryptoSvc);
    await offlineQueue.init();

    let visibleWindows = ['Visual Studio Code'];
    const sensitiveGuard = new SensitiveAppGuard({
      listWindowTitles: async () => visibleWindows,
    });

    let captureCalls = 0;
    const captureAdapter: CaptureAdapter = {
      getMacScreenPermissionStatus: () => 'not-applicable',
      captureAllMonitors: async () => {
        captureCalls += 1;
        return [
          {
            monitor: 1,
            displayId: '1',
            width: 1920,
            height: 1080,
            jpegBuffer: Buffer.from('FAKE_JPEG_1'),
          },
          {
            monitor: 2,
            displayId: '2',
            width: 1920,
            height: 1080,
            jpegBuffer: Buffer.from('FAKE_JPEG_2'),
          },
        ];
      },
    };

    const ctx: ActiveAuthorizedContext = {
      session: {
        access_token: 'tok',
        refresh_token: 'rt',
        expires_at: Date.now() + 3600_000,
        scope: 'openid',
        token_type: 'Bearer',
        user_sub: 'sub-1',
        user_email: 'john@org.com',
        user_name: 'John',
        saved_at: new Date().toISOString(),
      },
      profile: {
        user_id: 'EMP001',
        name: 'John',
        email: 'john@org.com',
        role: 'employee',
        created_at: new Date().toISOString(),
      },
      approvedEntry: {
        user_id: 'EMP001',
        name: 'John',
        email: 'john@org.com',
        role: 'employee',
        status: 'active',
        private_folder_id: 'emp-folder-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      driveRoleVerified: 'employee',
      employeeFolderId: 'emp-folder-1',
      isolationVerified: true,
      isolationWarning: null,
      workspace: {
        rootFolderId: 'root-1',
        configFolderId: 'cfg-1',
        configFolderCanWrite: false,
        employeesFolderId: null,
        adminLogsFolderId: null,
        approvedUsersFileId: 'au-1',
        settingsFileId: 'set-1',
        approvedUsers: {
          version: 1,
          root_folder_id: 'root-1',
          require_private_folders: true,
          updated_at: new Date().toISOString(),
          users: [],
        },
        settings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days],
          sensitive_app_exclusions: ['1Password', 'Incognito'],
          updated_at: new Date().toISOString(),
        },
      },
    };

    const mockAuth = {
      getActiveContext: () => ctx,
      requireAuthenticated: () => ctx,
      getDriveStatus: () => 'offline',
      setDriveStatus: () => undefined,
      signOut: async () => undefined,
    } as unknown as AuthorizationService;

    const mockDrive = {
      findChildFolderByName: async () => null,
      findChildFileByName: async () => null,
      findChildByAppProperty: async () => null,
      uploadBinaryFile: async () => {
        throw new NetworkUnavailableError();
      },
      uploadJsonFile: async () => {
        throw new NetworkUnavailableError();
      },
    } as unknown as GoogleDriveClient;

    const mockProvisioner = {
      ensureDateFolderPath: async () => 'day-folder-1',
    } as unknown as WorkspaceProvisioner;

    const engine = new MonitoringEngine({
      auth: mockAuth,
      settingsStore,
      activityStore,
      offlineQueue,
      captureService: captureAdapter,
      sensitiveAppGuard: sensitiveGuard,
      drive: mockDrive,
      provisioner: mockProvisioner,
      device,
    });

    await engine.initializeForAuthenticatedUser();

    // Cannot start without consent
    await expect(engine.startMonitoring()).rejects.toThrow(/consent/i);

    await settingsStore.acceptConsent();
    await engine.startMonitoring();
    expect(engine.getRuntimeState().status).toBe('monitoring');

    // Wait for initial captureTick() initiated by startMonitoring() to finish cleanly
    await engine.captureTick();
    expect(captureCalls).toBe(1);
    expect(offlineQueue.getPendingStats().count).toBe(2);

    // Excluded sensitive app active -> skip capture
    visibleWindows = ['1Password — Vault'];
    await engine.captureTick();
    expect(captureCalls).toBe(1);
    expect(engine.getRuntimeState().lastCaptureMessage).toMatch(/1Password/i);

    // System lock pauses, unlock resumes
    await engine.handleSystemPause('lock-screen');
    expect(engine.getRuntimeState().status).toBe('paused_system');
    await engine.handleSystemResume();
    expect(engine.getRuntimeState().status).toBe('monitoring');

    // Manual pause must NOT resume on unlock
    await engine.pauseMonitoring();
    expect(engine.getRuntimeState().status).toBe('paused_manual');
    await engine.handleSystemResume();
    expect(engine.getRuntimeState().status).toBe('paused_manual');

    await engine.handleShutdown();
    expect(engine.getRuntimeState().status).toBe('idle');
  });
});
