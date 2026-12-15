import type {
  ApprovedUserEntry,
  AuthStateDTO,
  DriveConnectionStatus,
  EmployeeProfile,
  GlobalSettingsConfig,
  ScreenPermissionStatus,
  UserRole,
} from '@shared/types';
import type { AppConfigService } from '../config/appConfig';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import {
  DriveNotFoundError,
  DrivePermissionError,
} from '../google-drive/driveClient';
import type {
  WorkspaceHandles,
  WorkspaceProvisioner,
} from '../google-drive/workspaceProvisioner';
import type { CryptoService } from '../security/cryptoService';
import {
  AuthRevokedError,
  NetworkUnavailableError,
  type OAuthService,
} from './oauthService';
import type { StoredAuthSession } from './sessionStore';

const AUTH_CACHE_FILE = 'auth_context_cache.enc';

interface CachedAuthorizedSnapshot {
  profile: EmployeeProfile;
  approvedEntry: ApprovedUserEntry;
  driveRoleVerified: UserRole;
  rootFolderId: string;
  configFolderId: string;
  employeesFolderId: string | null;
  adminLogsFolderId: string | null;
  approvedUsersFileId: string;
  settingsFileId: string | null;
  settings: GlobalSettingsConfig;
  employeeFolderId: string | null;
  isolationVerified: boolean;
  isolationWarning: string | null;
  cachedAt: string;
}

export interface ActiveAuthorizedContext {
  session: StoredAuthSession;
  profile: EmployeeProfile;
  approvedEntry: ApprovedUserEntry;
  driveRoleVerified: UserRole;
  workspace: WorkspaceHandles;
  employeeFolderId: string | null;
  isolationVerified: boolean;
  isolationWarning: string | null;
}

export class AuthorizationService {
  private readonly appConfig: AppConfigService;
  private readonly oauth: OAuthService;
  private readonly drive: GoogleDriveClient;
  private readonly provisioner: WorkspaceProvisioner;
  private readonly crypto: CryptoService;
  private readonly getMacScreenPerm: () => ScreenPermissionStatus;

  private activeContext: ActiveAuthorizedContext | null = null;
  private driveStatus: DriveConnectionStatus = 'unconfigured';
  private lastAuthError: string | null = null;
  private needsBootstrap = false;

  constructor(params: {
    appConfig: AppConfigService;
    oauth: OAuthService;
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    crypto: CryptoService;
    getMacScreenPerm: () => ScreenPermissionStatus;
  }) {
    this.appConfig = params.appConfig;
    this.oauth = params.oauth;
    this.drive = params.drive;
    this.provisioner = params.provisioner;
    this.crypto = params.crypto;
    this.getMacScreenPerm = params.getMacScreenPerm;

    this.oauth.onSessionRevoked(() => {
      this.activeContext = null;
      this.driveStatus = 'auth_revoked';
      this.lastAuthError = 'Google authorization was revoked. Please sign in again.';
      void this.crypto.deleteSecretFile(AUTH_CACHE_FILE).catch(() => undefined);
    });
  }

  getActiveContext(): ActiveAuthorizedContext | null {
    return this.activeContext;
  }

  getDriveStatus(): DriveConnectionStatus {
    return this.driveStatus;
  }

  setDriveStatus(status: DriveConnectionStatus): void {
    this.driveStatus = status;
  }

  requireAuthenticated(): ActiveAuthorizedContext {
    if (!this.activeContext) {
      throw new Error('Authentication required. Please sign in with your authorized Google account.');
    }
    return this.activeContext;
  }

  requireAdmin(): ActiveAuthorizedContext {
    const ctx = this.requireAuthenticated();
    if (ctx.driveRoleVerified !== 'admin' || ctx.approvedEntry.role !== 'admin') {
      throw new DrivePermissionError(
        'Administrator privileges verified via Google Drive permissions are required.',
      );
    }
    if (!ctx.workspace.configFolderCanWrite) {
      throw new DrivePermissionError(
        'Current Google account lacks write permissions on the Drive Config folder.',
      );
    }
    return ctx;
  }

  async initializeOrRefreshSession(): Promise<AuthStateDTO> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    if (!oauthConfig.clientId) {
      this.activeContext = null;
      this.driveStatus = 'unconfigured';
      return this.buildAuthStateDto(oauthConfig);
    }

    const stored = await this.oauth.getStoredSession();
    if (!stored) {
      this.activeContext = null;
      this.driveStatus = 'unconfigured';
      return this.buildAuthStateDto(oauthConfig);
    }

    return this.evaluateSession(stored, oauthConfig.rootFolderId);
  }

  async signIn(): Promise<AuthStateDTO> {
    this.lastAuthError = null;
    this.needsBootstrap = false;
    this.driveStatus = 'connecting';
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    const session = await this.oauth.signInWithLoopback();
    return this.evaluateSession(session, oauthConfig.rootFolderId);
  }

  async bootstrapWorkspace(): Promise<AuthStateDTO> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    const stored = await this.oauth.getStoredSession();
    if (!stored) {
      throw new Error('Sign in with Google first before initializing the workspace.');
    }

    const handles = await this.provisioner.bootstrapWorkspace({
      rootFolderId: oauthConfig.rootFolderId,
      adminEmail: stored.user_email,
      adminName: stored.user_name,
      adminSub: stored.user_sub,
    });
    this.needsBootstrap = false;
    return this.applyWorkspaceAuthorization(stored, handles);
  }

  async signOut(): Promise<AuthStateDTO> {
    await this.oauth.signOut();
    await this.crypto.deleteSecretFile(AUTH_CACHE_FILE).catch(() => undefined);
    this.activeContext = null;
    this.needsBootstrap = false;
    this.lastAuthError = null;
    this.driveStatus = 'unconfigured';
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    return this.buildAuthStateDto(oauthConfig);
  }

  private async saveCachedContext(ctx: ActiveAuthorizedContext): Promise<void> {
    const snapshot: CachedAuthorizedSnapshot = {
      profile: ctx.profile,
      approvedEntry: ctx.approvedEntry,
      driveRoleVerified: ctx.driveRoleVerified,
      rootFolderId: ctx.workspace.rootFolderId,
      configFolderId: ctx.workspace.configFolderId,
      employeesFolderId: ctx.workspace.employeesFolderId,
      adminLogsFolderId: ctx.workspace.adminLogsFolderId,
      approvedUsersFileId: ctx.workspace.approvedUsersFileId,
      settingsFileId: ctx.workspace.settingsFileId,
      settings: ctx.workspace.settings,
      employeeFolderId: ctx.employeeFolderId,
      isolationVerified: ctx.isolationVerified,
      isolationWarning: ctx.isolationWarning,
      cachedAt: new Date().toISOString(),
    };
    await this.crypto.encryptSecretJson(AUTH_CACHE_FILE, snapshot).catch(() => undefined);
  }

  private async restoreOfflineContext(
    session: StoredAuthSession,
    rootFolderId: string,
  ): Promise<boolean> {
    if (this.activeContext) return true;
    const cached = await this.crypto
      .decryptSecretJson<CachedAuthorizedSnapshot>(AUTH_CACHE_FILE)
      .catch(() => null);
    if (!cached) return false;
    if (
      cached.rootFolderId !== rootFolderId ||
      cached.profile.email.toLowerCase() !== session.user_email.toLowerCase()
    ) {
      return false;
    }

    this.activeContext = {
      session,
      profile: cached.profile,
      approvedEntry: cached.approvedEntry,
      driveRoleVerified: cached.driveRoleVerified,
      employeeFolderId: cached.employeeFolderId,
      isolationVerified: cached.isolationVerified,
      isolationWarning: cached.isolationWarning,
      workspace: {
        rootFolderId: cached.rootFolderId,
        configFolderId: cached.configFolderId,
        configFolderCanWrite: cached.driveRoleVerified === 'admin',
        employeesFolderId: cached.employeesFolderId,
        adminLogsFolderId: cached.adminLogsFolderId,
        approvedUsersFileId: cached.approvedUsersFileId,
        settingsFileId: cached.settingsFileId,
        settings: cached.settings,
        approvedUsers: {
          version: 1,
          root_folder_id: cached.rootFolderId,
          require_private_folders: true,
          updated_at: cached.cachedAt,
          users: [cached.approvedEntry],
        },
      },
    };
    return true;
  }

  private async evaluateSession(
    session: StoredAuthSession,
    rootFolderId: string,
  ): Promise<AuthStateDTO> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();

    try {
      await this.oauth.getValidAccessToken(false);
    } catch (err) {
      if (err instanceof AuthRevokedError) {
        this.activeContext = null;
        this.driveStatus = 'auth_revoked';
        this.lastAuthError = err.message;
        await this.crypto.deleteSecretFile(AUTH_CACHE_FILE).catch(() => undefined);
        return this.buildAuthStateDto(oauthConfig);
      }
      if (err instanceof NetworkUnavailableError) {
        await this.restoreOfflineContext(session, rootFolderId);
        this.driveStatus = 'offline';
        return this.buildAuthStateDto(oauthConfig, session);
      }
      this.lastAuthError = err instanceof Error ? err.message : 'Session validation failed.';
      return this.buildAuthStateDto(oauthConfig);
    }

    try {
      const bootstrap = await this.provisioner.checkNeedsBootstrap(rootFolderId);
      if (bootstrap.needsBootstrap) {
        this.activeContext = null;
        this.needsBootstrap = bootstrap.canBootstrap;
        this.driveStatus = 'connected';
        this.lastAuthError = bootstrap.canBootstrap
          ? null
          : 'Google Drive workspace is not initialized yet and your account cannot create Config/.';
        return this.buildAuthStateDto(oauthConfig, session);
      }

      const workspace = await this.provisioner.resolveWorkspace(rootFolderId);
      return await this.applyWorkspaceAuthorization(session, workspace);
    } catch (err) {
      if (err instanceof AuthRevokedError) {
        this.activeContext = null;
        this.driveStatus = 'auth_revoked';
        this.lastAuthError = err.message;
        await this.crypto.deleteSecretFile(AUTH_CACHE_FILE).catch(() => undefined);
      } else if (err instanceof NetworkUnavailableError) {
        await this.restoreOfflineContext(session, rootFolderId);
        this.driveStatus = 'offline';
        this.lastAuthError = null;
      } else if (err instanceof DriveNotFoundError || err instanceof DrivePermissionError) {
        this.activeContext = null;
        this.driveStatus = 'connected';
        this.lastAuthError = err.message;
        await this.crypto.deleteSecretFile(AUTH_CACHE_FILE).catch(() => undefined);
      } else {
        await this.restoreOfflineContext(session, rootFolderId);
        this.driveStatus = 'offline';
        this.lastAuthError = err instanceof Error ? err.message : 'Authorization failed.';
      }
      return this.buildAuthStateDto(oauthConfig, session);
    }
  }

  private async applyWorkspaceAuthorization(
    session: StoredAuthSession,
    workspace: WorkspaceHandles,
  ): Promise<AuthStateDTO> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    const email = session.user_email.toLowerCase();

    const entry = workspace.approvedUsers.users.find(
      (u) =>
        (u.google_sub && u.google_sub === session.user_sub) ||
        u.email.toLowerCase() === email,
    );

    if (!entry) {
      this.activeContext = null;
      this.driveStatus = 'connected';
      this.lastAuthError = `Access denied: ${email} is not listed in Config/approved_users.json.`;
      return this.buildAuthStateDto(oauthConfig, session);
    }

    if (entry.status !== 'active') {
      this.activeContext = null;
      this.driveStatus = 'connected';
      this.lastAuthError = `Access suspended for ${email}. Contact your administrator.`;
      return this.buildAuthStateDto(oauthConfig, session);
    }

    if (entry.google_sub && entry.google_sub !== session.user_sub) {
      this.activeContext = null;
      this.driveStatus = 'connected';
      this.lastAuthError =
        'Google Account ID mismatch against approved user record. Contact your administrator.';
      return this.buildAuthStateDto(oauthConfig, session);
    }

    // Bind google_sub on approved_users.json if admin has write permission
    if (!entry.google_sub && workspace.configFolderCanWrite) {
      const now = new Date().toISOString();
      const updatedUsers = {
        ...workspace.approvedUsers,
        updated_at: now,
        users: workspace.approvedUsers.users.map((u) =>
          u.user_id === entry.user_id
            ? { ...u, google_sub: session.user_sub, updated_at: now }
            : u,
        ),
      };
      await this.drive
        .uploadJsonFile({
          parentId: workspace.configFolderId,
          name: 'approved_users.json',
          data: updatedUsers,
          existingFileId: workspace.approvedUsersFileId,
        })
        .catch(() => undefined);
      workspace.approvedUsers = updatedUsers;
      entry.google_sub = session.user_sub;
    }

    // Enforce real Google Drive permissions for Admin role
    let driveRoleVerified: UserRole = 'employee';
    if (entry.role === 'admin') {
      if (!workspace.configFolderCanWrite || !workspace.employeesFolderId) {
        this.activeContext = null;
        this.driveStatus = 'connected';
        this.lastAuthError =
          'Admin role denied: Google Drive permissions on Config/ and Employees/ do not grant write/admin capabilities to your Google account.';
        return this.buildAuthStateDto(oauthConfig, session);
      }
      driveRoleVerified = 'admin';
    }

    const folderResolution = await this.provisioner.resolveEmployeeFolder({
      entry,
      workspace,
    });

    const baseProfile: EmployeeProfile = {
      user_id: entry.user_id,
      name: entry.name || session.user_name,
      email,
      role: driveRoleVerified,
      created_at: entry.created_at,
      google_sub: session.user_sub,
    };

    let resolvedProfile = baseProfile;
    if (folderResolution.folderId && folderResolution.isolationVerified) {
      resolvedProfile = await this.provisioner.ensureEmployeeProfileFile(
        folderResolution.folderId,
        baseProfile,
      );
    }

    this.activeContext = {
      session,
      profile: resolvedProfile,
      approvedEntry: entry,
      driveRoleVerified,
      workspace,
      employeeFolderId: folderResolution.folderId,
      isolationVerified: folderResolution.isolationVerified,
      isolationWarning: folderResolution.isolationWarning,
    };
    await this.saveCachedContext(this.activeContext);
    this.needsBootstrap = false;
    this.driveStatus = 'connected';
    this.lastAuthError = null;

    return this.buildAuthStateDto(oauthConfig);
  }

  async getAuthStateDto(): Promise<AuthStateDTO> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    const stored = this.activeContext ? this.activeContext.session : await this.oauth.getStoredSession();
    return this.buildAuthStateDto(oauthConfig, stored ?? undefined);
  }

  private buildAuthStateDto(
    oauthConfig: { clientId: string; rootFolderId: string; source: 'env' | 'user_config' | 'none' },
    sessionFallback?: StoredAuthSession,
  ): AuthStateDTO {
    const ctx = this.activeContext;
    return {
      authenticated: Boolean(ctx),
      user:
        ctx?.profile ??
        (sessionFallback && this.needsBootstrap
          ? {
              user_id: 'PENDING',
              name: sessionFallback.user_name,
              email: sessionFallback.user_email,
              role: 'employee',
              created_at: sessionFallback.saved_at,
              google_sub: sessionFallback.user_sub,
            }
          : null),
      driveRoleVerified: ctx?.driveRoleVerified ?? null,
      isolationVerified: ctx?.isolationVerified ?? false,
      isolationWarning: ctx?.isolationWarning ?? null,
      employeeFolderId: ctx?.employeeFolderId ?? null,
      configFolderId: ctx?.workspace.configFolderId ?? null,
      driveStatus: this.driveStatus,
      needsWorkspaceBootstrap: this.needsBootstrap,
      needsOAuthConfig: !oauthConfig.clientId,
      oauthConfigSource: oauthConfig.source,
      rootFolderId: oauthConfig.rootFolderId,
      macScreenPermission: this.getMacScreenPerm(),
      authError: this.lastAuthError,
    };
  }
}
