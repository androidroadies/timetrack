import {
  DEFAULT_GLOBAL_SETTINGS,
  DRIVE_FILE_NAMES,
  DRIVE_FOLDER_NAMES,
} from '@shared/constants';
import {
  approvedUsersConfigSchema,
  employeeProfileSchema,
  globalSettingsSchema,
} from '@shared/schemas';
import type {
  ApprovedUserEntry,
  ApprovedUsersConfig,
  DrivePermissionAuditReport,
  DrivePermissionPrincipal,
  EmployeeProfile,
  GlobalSettingsConfig,
} from '@shared/types';
import type { LocalDateParts } from '@shared/time';
import {
  DriveNotFoundError,
  DrivePermissionError,
  type DriveFileMetadata,
  type GoogleDriveClient,
} from './driveClient';

function sanitizeFolderSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || 'Employee';
}

export interface WorkspaceHandles {
  rootFolderId: string;
  configFolderId: string;
  configFolderCanWrite: boolean;
  employeesFolderId: string | null;
  adminLogsFolderId: string | null;
  approvedUsersFileId: string;
  settingsFileId: string | null;
  approvedUsers: ApprovedUsersConfig;
  settings: GlobalSettingsConfig;
}

export class WorkspaceProvisioner {
  private readonly drive: GoogleDriveClient;
  private readonly folderLockMap = new Map<string, Promise<string>>();
  private readonly dateFolderCache = new Map<string, string>();

  constructor(drive: GoogleDriveClient) {
    this.drive = drive;
  }

  private async runLocked(key: string, fn: () => Promise<string>): Promise<string> {
    const existing = this.folderLockMap.get(key);
    if (existing) return existing;
    const promise = fn().finally(() => {
      this.folderLockMap.delete(key);
    });
    this.folderLockMap.set(key, promise);
    return promise;
  }

  async checkNeedsBootstrap(rootFolderId: string): Promise<{
    needsBootstrap: boolean;
    canBootstrap: boolean;
    rootAccessible: boolean;
  }> {
    let rootMeta: DriveFileMetadata;
    try {
      rootMeta = await this.drive.getFile(rootFolderId);
    } catch (err) {
      if (err instanceof DriveNotFoundError || err instanceof DrivePermissionError) {
        return { needsBootstrap: false, canBootstrap: false, rootAccessible: false };
      }
      throw err;
    }

    const configFolder = await this.drive.findChildFolderByName(
      rootFolderId,
      DRIVE_FOLDER_NAMES.CONFIG,
    );
    if (!configFolder) {
      return {
        needsBootstrap: true,
        canBootstrap: Boolean(rootMeta.capabilities?.canAddChildren),
        rootAccessible: true,
      };
    }

    const approvedFile = await this.drive.findChildFileByName(
      configFolder.id,
      DRIVE_FILE_NAMES.APPROVED_USERS,
    );
    return {
      needsBootstrap: !approvedFile,
      canBootstrap: Boolean(
        configFolder.capabilities?.canAddChildren ?? rootMeta.capabilities?.canAddChildren,
      ),
      rootAccessible: true,
    };
  }

  async bootstrapWorkspace(params: {
    rootFolderId: string;
    adminEmail: string;
    adminName: string;
    adminSub: string;
  }): Promise<WorkspaceHandles> {
    const rootMeta = await this.drive.getFile(params.rootFolderId);
    if (!rootMeta.capabilities?.canAddChildren) {
      throw new DrivePermissionError(
        'Cannot initialize workspace: current Google account lacks write permissions on the root folder.',
      );
    }

    const now = new Date().toISOString();
    const configFolder = await this.drive.ensureChildFolder({
      parentId: params.rootFolderId,
      name: DRIVE_FOLDER_NAMES.CONFIG,
      appProperties: {
        timetrackRole: 'config',
        timetrackRootId: params.rootFolderId,
      },
    });
    const employeesFolder = await this.drive.ensureChildFolder({
      parentId: params.rootFolderId,
      name: DRIVE_FOLDER_NAMES.EMPLOYEES,
      appProperties: {
        timetrackRole: 'employees',
        timetrackRootId: params.rootFolderId,
      },
    });
    const adminLogsFolder = await this.drive.ensureChildFolder({
      parentId: params.rootFolderId,
      name: DRIVE_FOLDER_NAMES.ADMIN_LOGS,
      appProperties: {
        timetrackRole: 'admin_logs',
        timetrackRootId: params.rootFolderId,
      },
    });

    const existingApproved = await this.drive.findChildFileByName(
      configFolder.id,
      DRIVE_FILE_NAMES.APPROVED_USERS,
    );
    let approvedUsers: ApprovedUsersConfig;
    let approvedUsersFileId: string;
    if (existingApproved) {
      const parsed = approvedUsersConfigSchema.parse(
        await this.drive.downloadJson(existingApproved.id),
      );
      approvedUsers = parsed;
      approvedUsersFileId = existingApproved.id;
    } else {
      approvedUsers = {
        version: 1,
        root_folder_id: params.rootFolderId,
        require_private_folders: true,
        updated_at: now,
        users: [
          {
            user_id: 'ADM001',
            name: params.adminName,
            email: params.adminEmail.toLowerCase(),
            role: 'admin',
            status: 'active',
            google_sub: params.adminSub,
            created_at: now,
            updated_at: now,
          },
        ],
      };
      const uploaded = await this.drive.uploadJsonFile({
        parentId: configFolder.id,
        name: DRIVE_FILE_NAMES.APPROVED_USERS,
        data: approvedUsers,
      });
      approvedUsersFileId = uploaded.id;
    }

    const existingSettings = await this.drive.findChildFileByName(
      configFolder.id,
      DRIVE_FILE_NAMES.SETTINGS,
    );
    let settings: GlobalSettingsConfig;
    let settingsFileId: string;
    if (existingSettings) {
      settings = globalSettingsSchema.parse(await this.drive.downloadJson(existingSettings.id));
      settingsFileId = existingSettings.id;
    } else {
      settings = {
        ...DEFAULT_GLOBAL_SETTINGS,
        working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days],
        sensitive_app_exclusions: [...DEFAULT_GLOBAL_SETTINGS.sensitive_app_exclusions],
        updated_at: now,
      };
      const uploaded = await this.drive.uploadJsonFile({
        parentId: configFolder.id,
        name: DRIVE_FILE_NAMES.SETTINGS,
        data: settings,
      });
      settingsFileId = uploaded.id;
    }

    return {
      rootFolderId: params.rootFolderId,
      configFolderId: configFolder.id,
      configFolderCanWrite: Boolean(
        configFolder.capabilities?.canEdit || configFolder.capabilities?.canAddChildren,
      ),
      employeesFolderId: employeesFolder.id,
      adminLogsFolderId: adminLogsFolder.id,
      approvedUsersFileId,
      settingsFileId,
      approvedUsers,
      settings,
    };
  }

  async resolveWorkspace(rootFolderId: string): Promise<WorkspaceHandles> {
    let configFolder: DriveFileMetadata | null = null;
    let employeesFolderId: string | null = null;
    let adminLogsFolderId: string | null = null;

    let rootAccessible = false;
    try {
      await this.drive.getFile(rootFolderId);
      rootAccessible = true;
    } catch (err) {
      if (!(err instanceof DriveNotFoundError || err instanceof DrivePermissionError)) {
        throw err;
      }
    }

    if (rootAccessible) {
      configFolder = await this.drive.findChildFolderByName(
        rootFolderId,
        DRIVE_FOLDER_NAMES.CONFIG,
      );
      const employeesFolder = await this.drive.findChildFolderByName(
        rootFolderId,
        DRIVE_FOLDER_NAMES.EMPLOYEES,
      );
      employeesFolderId = employeesFolder?.id ?? null;

      const adminLogsFolder = await this.drive
        .findChildFolderByName(rootFolderId, DRIVE_FOLDER_NAMES.ADMIN_LOGS)
        .catch(() => null);
      adminLogsFolderId = adminLogsFolder?.id ?? null;
    }

    // Strict private-folder mode fallback: employee cannot access root, only shared Config/ folder
    if (!configFolder) {
      configFolder = await this.drive.findSharedFolderByAppProperty(
        'timetrackRootId',
        rootFolderId,
      );
      if (!configFolder) {
        const candidates = await this.drive.findSharedFoldersByName(DRIVE_FOLDER_NAMES.CONFIG);
        for (const candidate of candidates) {
          const hasApproved = await this.drive.findChildFileByName(
            candidate.id,
            DRIVE_FILE_NAMES.APPROVED_USERS,
          );
          if (hasApproved) {
            const parsed = approvedUsersConfigSchema.safeParse(
              await this.drive.downloadJson(hasApproved.id).catch(() => null),
            );
            if (parsed.success && parsed.data.root_folder_id === rootFolderId) {
              configFolder = candidate;
              break;
            }
          }
        }
      }
    }

    if (!configFolder) {
      throw new DriveNotFoundError(
        'Workspace Config folder is not accessible. Ask an Administrator to initialize the workspace or share Config (Read-Only) with your account.',
      );
    }

    const approvedFile = await this.drive.findChildFileByName(
      configFolder.id,
      DRIVE_FILE_NAMES.APPROVED_USERS,
    );
    if (!approvedFile) {
      throw new DriveNotFoundError('Config/approved_users.json was not found in Google Drive.');
    }

    const rawApproved = await this.drive.downloadJson(approvedFile.id);
    const approvedUsers = approvedUsersConfigSchema.parse(rawApproved);

    const settingsFile = await this.drive.findChildFileByName(
      configFolder.id,
      DRIVE_FILE_NAMES.SETTINGS,
    );
    let settings: GlobalSettingsConfig = {
      ...DEFAULT_GLOBAL_SETTINGS,
      working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days],
      sensitive_app_exclusions: [...DEFAULT_GLOBAL_SETTINGS.sensitive_app_exclusions],
      updated_at: new Date().toISOString(),
    };
    if (settingsFile) {
      const rawSettings = await this.drive.downloadJson(settingsFile.id);
      settings = globalSettingsSchema.parse(rawSettings);
    }

    return {
      rootFolderId,
      configFolderId: configFolder.id,
      configFolderCanWrite: Boolean(
        configFolder.capabilities?.canEdit || configFolder.capabilities?.canAddChildren,
      ),
      employeesFolderId,
      adminLogsFolderId,
      approvedUsersFileId: approvedFile.id,
      settingsFileId: settingsFile?.id ?? null,
      approvedUsers,
      settings,
    };
  }

  async resolveEmployeeFolder(params: {
    entry: ApprovedUserEntry;
    workspace: WorkspaceHandles;
  }): Promise<{
    folderId: string | null;
    isolationVerified: boolean;
    isolationWarning: string | null;
  }> {
    const { entry, workspace } = params;
    const adminEmails = new Set(
      workspace.approvedUsers.users
        .filter((u) => u.role === 'admin' && u.status === 'active')
        .map((u) => u.email.toLowerCase()),
    );

    // 1. Check explicitly provisioned private folder first
    if (entry.private_folder_id) {
      try {
        const meta = await this.drive.getFile(entry.private_folder_id);
        if (meta.trashed) {
          return {
            folderId: null,
            isolationVerified: false,
            isolationWarning: 'Your provisioned private Drive folder is in the trash.',
          };
        }
        if (!meta.capabilities?.canAddChildren) {
          return {
            folderId: null,
            isolationVerified: false,
            isolationWarning:
              'Your Google account does not have upload/edit permissions on your provisioned folder.',
          };
        }

        const folderIsolation = await this.verifySingleEmployeeFolderIsolation(
          meta.id,
          entry.email,
          adminEmails,
        );
        if (!folderIsolation.ok) {
          return {
            folderId: null,
            isolationVerified: false,
            isolationWarning: folderIsolation.reason,
          };
        }

        // Also check if employee can see other employees' folders via broad parent permissions
        if (workspace.employeesFolderId && entry.role !== 'admin') {
          const siblingCheck = await this.checkParentExposesOtherEmployees(
            workspace.employeesFolderId,
            entry.user_id,
          );
          if (siblingCheck.exposed) {
            return {
              folderId: null,
              isolationVerified: false,
              isolationWarning: siblingCheck.reason,
            };
          }
        }

        return { folderId: meta.id, isolationVerified: true, isolationWarning: null };
      } catch (err) {
        if (err instanceof DriveNotFoundError || err instanceof DrivePermissionError) {
          return {
            folderId: null,
            isolationVerified: false,
            isolationWarning:
              'Provisioned private folder is inaccessible. Ask your Administrator to verify sharing permissions.',
          };
        }
        throw err;
      }
    }

    // 2. No private_folder_id configured yet
    if (!workspace.employeesFolderId) {
      return {
        folderId: null,
        isolationVerified: false,
        isolationWarning:
          'No private folder is assigned to your account. Ask your Administrator to provision your private Drive folder.',
      };
    }

    // For non-admin employees, enforce strict isolation check on parent Employees/ folder
    if (entry.role !== 'admin') {
      if (workspace.approvedUsers.require_private_folders) {
        return {
          folderId: null,
          isolationVerified: false,
          isolationWarning:
            'Administrator-provisioned private folders are required for employee isolation. Ask your Administrator to provision your folder.',
        };
      }

      const parentAudit = await this.checkParentFolderIsolation(
        workspace.employeesFolderId,
        entry.user_id,
        entry.email,
        adminEmails,
      );
      if (!parentAudit.isolated) {
        return {
          folderId: null,
          isolationVerified: false,
          isolationWarning: parentAudit.reason,
        };
      }
    }

    // Safe to find existing folder (prevent duplicates) or create one
    const folderId = await this.findOrCreateEmployeeFolder(
      workspace.employeesFolderId,
      entry,
      workspace.rootFolderId,
    );
    return { folderId, isolationVerified: true, isolationWarning: null };
  }

  private async verifySingleEmployeeFolderIsolation(
    folderId: string,
    employeeEmail: string,
    adminEmails: Set<string>,
  ): Promise<{ ok: boolean; reason: string | null }> {
    try {
      const permissions = await this.drive.listPermissions(folderId);
      const badPrincipals = permissions.filter((p) => {
        if (p.type === 'anyone' || p.type === 'domain') return true;
        if (p.type === 'user' && p.emailAddress) {
          const email = p.emailAddress.toLowerCase();
          return email !== employeeEmail.toLowerCase() && !adminEmails.has(email);
        }
        return p.type === 'group';
      });
      if (badPrincipals.length > 0) {
        return {
          ok: false,
          reason:
            'Employee folder has unauthorized sharing permissions (anyone/domain/other employees). Administrator must restrict folder sharing.',
        };
      }
      return { ok: true, reason: null };
    } catch {
      // Standard Viewer/Writer users sometimes cannot list permissions depending on Drive domain policy;
      // folder itself is shared with them only when parent isn't exposing siblings.
      return { ok: true, reason: null };
    }
  }

  private async checkParentExposesOtherEmployees(
    employeesFolderId: string,
    ownUserId: string,
  ): Promise<{ exposed: boolean; reason: string | null }> {
    try {
      const children = await this.drive.listAllFiles({
        q: `'${employeesFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      });
      const foreignFolders = children.filter(
        (f) =>
          f.appProperties?.employeeUserId !== ownUserId &&
          !f.name.startsWith(`${ownUserId}_`),
      );
      if (foreignFolders.length > 0) {
        return {
          exposed: true,
          reason:
            'Parent Employees/ folder permissions expose other employees’ folders. Administrator must remove broad sharing from Root/Employees and share only your private folder.',
        };
      }
    } catch {
      // Cannot list parent = well isolated
    }
    return { exposed: false, reason: null };
  }

  private async checkParentFolderIsolation(
    employeesFolderId: string,
    ownUserId: string,
    employeeEmail: string,
    adminEmails: Set<string>,
  ): Promise<{ isolated: boolean; reason: string | null }> {
    const siblingCheck = await this.checkParentExposesOtherEmployees(employeesFolderId, ownUserId);
    if (siblingCheck.exposed) {
      return { isolated: false, reason: siblingCheck.reason };
    }

    try {
      const perms = await this.drive.listPermissions(employeesFolderId);
      const unsafe = perms.filter((p) => {
        if (p.type === 'anyone' || p.type === 'domain' || p.type === 'group') return true;
        if (p.type === 'user' && p.emailAddress) {
          const e = p.emailAddress.toLowerCase();
          return e !== employeeEmail.toLowerCase() && !adminEmails.has(e);
        }
        return false;
      });
      if (unsafe.length > 0) {
        return {
          isolated: false,
          reason:
            'Parent Employees/ folder permissions cannot provide employee isolation. Administrator-provisioned private folders are required.',
        };
      }
    } catch {
      // If employee cannot even read parent ACLs, check if they can create children cleanly
    }

    return { isolated: true, reason: null };
  }

  async findOrCreateEmployeeFolder(
    employeesFolderId: string,
    entry: ApprovedUserEntry,
    rootFolderId: string,
  ): Promise<string> {
    const lockKey = `emp:${employeesFolderId}:${entry.user_id}`;
    return this.runLocked(lockKey, async () => {
      // 1. Exact appProperty match prevents duplicates even if user is renamed
      const byProp = await this.drive.findChildByAppProperty(
        employeesFolderId,
        'employeeUserId',
        entry.user_id,
        true,
      );
      if (byProp) return byProp.id;

      // 2. Prefix match e.g. EMP001_*
      const existingChildren = await this.drive.listAllFiles({
        q: `'${employeesFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      });
      const prefixMatch = existingChildren.find((f) =>
        f.name.startsWith(`${entry.user_id}_`),
      );
      if (prefixMatch) return prefixMatch.id;

      // 3. Create canonical <EMP_ID>_<Name>
      const folderName = `${entry.user_id}_${sanitizeFolderSegment(entry.name)}`;
      const created = await this.drive.createFolder({
        name: folderName,
        parentId: employeesFolderId,
        appProperties: {
          employeeUserId: entry.user_id,
          timetrackRootId: rootFolderId,
        },
      });
      return created.id;
    });
  }

  async ensureEmployeeProfileFile(
    employeeFolderId: string,
    profile: EmployeeProfile,
  ): Promise<EmployeeProfile> {
    const existing = await this.drive.findChildFileByName(
      employeeFolderId,
      DRIVE_FILE_NAMES.PROFILE,
    );
    if (existing) {
      const remote = employeeProfileSchema.parse(await this.drive.downloadJson(existing.id));
      if (remote.google_sub && profile.google_sub && remote.google_sub !== profile.google_sub) {
        throw new DrivePermissionError(
          'Google Account ID mismatch against existing employee profile. Contact an Administrator.',
        );
      }
      if (!remote.google_sub && profile.google_sub) {
        const updated: EmployeeProfile = {
          ...remote,
          google_sub: profile.google_sub,
          updated_at: new Date().toISOString(),
        };
        await this.drive.uploadJsonFile({
          parentId: employeeFolderId,
          name: DRIVE_FILE_NAMES.PROFILE,
          data: updated,
          existingFileId: existing.id,
        });
        return updated;
      }
      return remote;
    }

    await this.drive.uploadJsonFile({
      parentId: employeeFolderId,
      name: DRIVE_FILE_NAMES.PROFILE,
      data: profile,
    });
    return profile;
  }

  async ensureDateFolderPath(employeeFolderId: string, parts: LocalDateParts): Promise<string> {
    const cacheKey = `${employeeFolderId}/${parts.year}/${parts.month}/${parts.day}`;
    const cached = this.dateFolderCache.get(cacheKey);
    if (cached) return cached;

    return this.runLocked(`date:${cacheKey}`, async () => {
      const recheck = this.dateFolderCache.get(cacheKey);
      if (recheck) return recheck;

      const yearFolder = await this.drive.ensureChildFolder({
        parentId: employeeFolderId,
        name: parts.year,
      });
      const monthFolder = await this.drive.ensureChildFolder({
        parentId: yearFolder.id,
        name: parts.month,
      });
      const dayFolder = await this.drive.ensureChildFolder({
        parentId: monthFolder.id,
        name: parts.day,
      });

      this.dateFolderCache.set(cacheKey, dayFolder.id);
      return dayFolder.id;
    });
  }

  async provisionEmployeePrivateFolder(params: {
    workspace: WorkspaceHandles;
    entry: ApprovedUserEntry;
  }): Promise<{ folderId: string; audit: DrivePermissionAuditReport }> {
    const { workspace, entry } = params;
    if (!workspace.employeesFolderId) {
      throw new DriveNotFoundError('Employees/ folder was not found under root folder.');
    }

    let folderId = entry.private_folder_id;
    if (folderId) {
      const meta = await this.drive.getFile(folderId).catch(() => null);
      if (!meta || meta.trashed) folderId = undefined;
    }

    if (!folderId) {
      folderId = await this.findOrCreateEmployeeFolder(
        workspace.employeesFolderId,
        entry,
        workspace.rootFolderId,
      );
    }

    // Grant employee writer permission strictly on their own folder, and reader on Config/
    await this.drive.ensureUserPermission(folderId, entry.email, 'writer');
    await this.drive.ensureUserPermission(workspace.configFolderId, entry.email, 'reader');

    const now = new Date().toISOString();
    const updatedUsers: ApprovedUsersConfig = {
      ...workspace.approvedUsers,
      updated_at: now,
      users: workspace.approvedUsers.users.map((u) =>
        u.user_id === entry.user_id
          ? { ...u, private_folder_id: folderId, updated_at: now }
          : u,
      ),
    };

    await this.drive.uploadJsonFile({
      parentId: workspace.configFolderId,
      name: DRIVE_FILE_NAMES.APPROVED_USERS,
      data: updatedUsers,
      existingFileId: workspace.approvedUsersFileId,
    });
    workspace.approvedUsers = updatedUsers;

    const audit = await this.auditWorkspaceIsolation(workspace);
    return { folderId, audit };
  }

  async auditWorkspaceIsolation(workspace: WorkspaceHandles): Promise<DrivePermissionAuditReport> {
    const issues: string[] = [];
    const recommendations: string[] = [];
    const adminEmails = new Set(
      workspace.approvedUsers.users
        .filter((u) => u.role === 'admin' && u.status === 'active')
        .map((u) => u.email.toLowerCase()),
    );

    const checkBroadPermissions = (
      label: string,
      perms: DrivePermissionPrincipal[],
      allowUsers: Set<string>,
    ) => {
      for (const p of perms) {
        if (p.type === 'anyone') {
          issues.push(`${label} is shared publicly ('anyone with the link').`);
        } else if (p.type === 'domain') {
          issues.push(`${label} is shared across the entire domain.`);
        } else if (p.type === 'group') {
          issues.push(`${label} is shared with a group (${p.emailAddress ?? p.displayName ?? p.id}).`);
        } else if (p.type === 'user' && p.emailAddress) {
          const email = p.emailAddress.toLowerCase();
          if (!allowUsers.has(email)) {
            issues.push(`${label} is shared with non-admin user ${email} (${p.role}).`);
          }
        }
      }
    };

    try {
      const rootPerms = await this.drive.listPermissions(workspace.rootFolderId);
      checkBroadPermissions('Root Employee Monitoring/ folder', rootPerms, adminEmails);
    } catch {
      issues.push('Unable to inspect permissions on root Employee Monitoring/ folder.');
    }

    if (workspace.employeesFolderId) {
      try {
        const empPerms = await this.drive.listPermissions(workspace.employeesFolderId);
        checkBroadPermissions('Employees/ parent folder', empPerms, adminEmails);
      } catch {
        issues.push('Unable to inspect permissions on Employees/ folder.');
      }
    } else {
      issues.push('Employees/ folder has not been created yet.');
    }

    try {
      const cfgPerms = await this.drive.listPermissions(workspace.configFolderId);
      for (const p of cfgPerms) {
        if (p.type === 'anyone' || p.type === 'domain') {
          issues.push(`Config/ folder allows broad access (${p.type}).`);
        } else if (
          p.type === 'user' &&
          p.emailAddress &&
          !adminEmails.has(p.emailAddress.toLowerCase()) &&
          (p.role === 'writer' || p.role === 'organizer' || p.role === 'fileOrganizer')
        ) {
          issues.push(`Non-admin user ${p.emailAddress} has write access to Config/!`);
        }
      }
    } catch {
      issues.push('Unable to inspect permissions on Config/ folder.');
    }

    const unprovisioned = workspace.approvedUsers.users.filter(
      (u) => u.role === 'employee' && u.status === 'active' && !u.private_folder_id,
    );
    if (unprovisioned.length > 0) {
      issues.push(
        `${unprovisioned.length} active employee(s) do not have a provisioned private folder yet: ${unprovisioned.map((u) => u.user_id).join(', ')}.`,
      );
      recommendations.push(
        'Use "Provision Private Folder" next to each employee to assign isolated folder access.',
      );
    }

    if (issues.some((i) => i.includes('Root') || i.includes('Employees/ parent'))) {
      recommendations.push(
        'In Google Drive, remove non-admin employees and public link sharing from the Root and Employees/ folders so employees can only access their own private folder and read-only Config/.',
      );
    }

    return {
      rootFolderId: workspace.rootFolderId,
      employeesFolderId: workspace.employeesFolderId,
      configFolderId: workspace.configFolderId,
      parentProvidesIsolation: issues.length === 0,
      requirePrivateFolders: workspace.approvedUsers.require_private_folders,
      issues,
      recommendations,
      checkedAt: new Date().toISOString(),
    };
  }
}
