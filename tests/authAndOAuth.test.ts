import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AuthRevokedError,
  NetworkUnavailableError,
  OAuthService,
} from '../src/main/auth/oauthService';
import { SessionStore } from '../src/main/auth/sessionStore';
import { AuthorizationService } from '../src/main/auth/authorizationService';
import { AppConfigService } from '../src/main/config/appConfig';
import type { GoogleDriveClient } from '../src/main/google-drive/driveClient';
import type { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';
import { CryptoService, type SafeStorageAdapter } from '../src/main/security/cryptoService';

function createMockSafeStorage(): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(Buffer.from(plain, 'utf8').toString('base64'), 'utf8'),
    decryptString: (enc) => Buffer.from(enc.toString('utf8'), 'base64').toString('utf8'),
  };
}

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-auth-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.promises.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('OAuthService & AuthorizationService', () => {
  it('refreshes expired tokens once across concurrent requests and persists new token', async () => {
    const dir = await makeTempDir();
    const crypto = new CryptoService(dir, createMockSafeStorage());
    const appConfig = new AppConfigService(crypto);
    await appConfig.saveUserOAuthConfig({
      clientId: '1234567890-client.apps.googleusercontent.com',
      clientSecret: 'secret-1',
      rootFolderId: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
    });

    const sessionStore = new SessionStore(crypto);
    await sessionStore.save({
      access_token: 'old-expired-token',
      refresh_token: 'rt-valid',
      expires_at: Date.now() - 10_000,
      scope: 'openid',
      token_type: 'Bearer',
      user_sub: 'sub-1',
      user_email: 'john@example.com',
      user_name: 'John',
      saved_at: new Date().toISOString(),
    });

    let refreshCalls = 0;
    const mockFetch = (async () => {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(
        JSON.stringify({
          access_token: 'fresh-token-xyz',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const oauth = new OAuthService(appConfig, sessionStore, async () => undefined, mockFetch);
    const [t1, t2, t3] = await Promise.all([
      oauth.getValidAccessToken(),
      oauth.getValidAccessToken(),
      oauth.getValidAccessToken(),
    ]);

    expect(refreshCalls).toBe(1);
    expect(t1).toBe('fresh-token-xyz');
    expect(t2).toBe('fresh-token-xyz');
    expect(t3).toBe('fresh-token-xyz');

    const persisted = await sessionStore.load();
    expect(persisted?.access_token).toBe('fresh-token-xyz');
  });

  it('clears session and invokes revocation callback when Google returns invalid_grant', async () => {
    const dir = await makeTempDir();
    const crypto = new CryptoService(dir, createMockSafeStorage());
    const appConfig = new AppConfigService(crypto);
    await appConfig.saveUserOAuthConfig({
      clientId: '1234567890-client.apps.googleusercontent.com',
      rootFolderId: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
    });

    const sessionStore = new SessionStore(crypto);
    await sessionStore.save({
      access_token: 'expired',
      refresh_token: 'revoked-rt',
      expires_at: Date.now() - 10_000,
      scope: 'openid',
      token_type: 'Bearer',
      user_sub: 'sub-1',
      user_email: 'john@example.com',
      user_name: 'John',
      saved_at: new Date().toISOString(),
    });

    const mockFetch = (async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as typeof fetch;

    const oauth = new OAuthService(appConfig, sessionStore, async () => undefined, mockFetch);
    let revokedNotified = false;
    oauth.onSessionRevoked(() => {
      revokedNotified = true;
    });

    await expect(oauth.getValidAccessToken()).rejects.toBeInstanceOf(AuthRevokedError);
    expect(revokedNotified).toBe(true);
    expect(await sessionStore.load()).toBeNull();
  });

  it('preserves session on network outage and enforces Drive write permissions for Admin role', async () => {
    const dir = await makeTempDir();
    const crypto = new CryptoService(dir, createMockSafeStorage());
    const appConfig = new AppConfigService(crypto);
    await appConfig.saveUserOAuthConfig({
      clientId: '1234567890-client.apps.googleusercontent.com',
      rootFolderId: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
    });

    const sessionStore = new SessionStore(crypto);
    await sessionStore.save({
      access_token: 'valid-token',
      refresh_token: 'rt-1',
      expires_at: Date.now() + 3_600_000,
      scope: 'openid',
      token_type: 'Bearer',
      user_sub: 'sub-fake-admin',
      user_email: 'viewer@example.com',
      user_name: 'Viewer',
      saved_at: new Date().toISOString(),
    });

    const oauth = new OAuthService(appConfig, sessionStore, async () => undefined, fetch);

    // Even if approved_users.json claims role=admin, lack of real Drive Config write capability must deny admin access
    const mockProvisioner = {
      checkNeedsBootstrap: async () => ({
        needsBootstrap: false,
        canBootstrap: false,
        rootAccessible: true,
      }),
      resolveWorkspace: async () => ({
        rootFolderId: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
        configFolderId: 'cfg-1',
        configFolderCanWrite: false,
        employeesFolderId: 'emp-root',
        adminLogsFolderId: null,
        approvedUsersFileId: 'au-1',
        settingsFileId: null,
        approvedUsers: {
          version: 1,
          root_folder_id: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
          require_private_folders: true,
          updated_at: new Date().toISOString(),
          users: [
            {
              user_id: 'ADM999',
              name: 'Viewer',
              email: 'viewer@example.com',
              role: 'admin',
              status: 'active',
              google_sub: 'sub-fake-admin',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        },
        settings: {} as never,
      }),
    } as unknown as WorkspaceProvisioner;

    const auth = new AuthorizationService({
      appConfig,
      oauth,
      drive: {} as GoogleDriveClient,
      provisioner: mockProvisioner,
      crypto,
      getMacScreenPerm: () => 'not-applicable',
    });

    const dto = await auth.initializeOrRefreshSession();
    expect(dto.authenticated).toBe(false);
    expect(dto.driveRoleVerified).toBeNull();
    expect(dto.authError).toMatch(/Admin role denied/i);

    // Ensure NetworkUnavailableError on refresh keeps stored session intact
    await sessionStore.save({
      access_token: 'old',
      refresh_token: 'rt-keep',
      expires_at: Date.now() - 5_000,
      scope: 'openid',
      token_type: 'Bearer',
      user_sub: 'sub-1',
      user_email: 'john@example.com',
      user_name: 'John',
      saved_at: new Date().toISOString(),
    });
    const offlineOauth = new OAuthService(
      appConfig,
      sessionStore,
      async () => undefined,
      (async () => {
        throw new Error('fetch failed: ENOTFOUND');
      }) as typeof fetch,
    );
    await expect(offlineOauth.getValidAccessToken()).rejects.toBeInstanceOf(
      NetworkUnavailableError,
    );
    expect((await sessionStore.load())?.refresh_token).toBe('rt-keep');
  });
});
