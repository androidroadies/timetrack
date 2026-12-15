import { describe, expect, it } from 'vitest';
import {
  DriveNotFoundError,
  type DriveFileMetadata,
  type GoogleDriveClient,
} from '../src/main/google-drive/driveClient';
import { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';
import type { DrivePermissionPrincipal } from '../src/shared/types';

class InMemoryDriveMock {
  private seq = 1;
  files = new Map<string, DriveFileMetadata>();
  contents = new Map<string, unknown>();
  perms = new Map<string, DrivePermissionPrincipal[]>();

  seedFolder(
    id: string,
    name: string,
    parentId?: string,
    opts?: {
      canEdit?: boolean;
      canAddChildren?: boolean;
      appProperties?: Record<string, string>;
      permissions?: DrivePermissionPrincipal[];
    },
  ) {
    this.files.set(id, {
      id,
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: parentId ? [parentId] : [],
      trashed: false,
      capabilities: {
        canEdit: opts?.canEdit ?? true,
        canAddChildren: opts?.canAddChildren ?? true,
      },
      appProperties: opts?.appProperties,
    });
    this.perms.set(id, opts?.permissions ?? []);
  }

  asDriveClient(): GoogleDriveClient {
    return {
      getFile: async (id: string) => {
        const f = this.files.get(id);
        if (!f) throw new DriveNotFoundError();
        return f;
      },
      findChildFolderByName: async (parentId: string, name: string) => {
        return (
          Array.from(this.files.values()).find(
            (f) =>
              !f.trashed &&
              f.mimeType === 'application/vnd.google-apps.folder' &&
              f.parents?.includes(parentId) &&
              f.name === name,
          ) ?? null
        );
      },
      findChildFileByName: async (parentId: string, name: string) => {
        return (
          Array.from(this.files.values()).find(
            (f) =>
              !f.trashed &&
              f.mimeType !== 'application/vnd.google-apps.folder' &&
              f.parents?.includes(parentId) &&
              f.name === name,
          ) ?? null
        );
      },
      findChildByAppProperty: async (
        parentId: string,
        key: string,
        value: string,
        onlyFolders = false,
      ) => {
        return (
          Array.from(this.files.values()).find(
            (f) =>
              !f.trashed &&
              f.parents?.includes(parentId) &&
              (!onlyFolders || f.mimeType === 'application/vnd.google-apps.folder') &&
              f.appProperties?.[key] === value,
          ) ?? null
        );
      },
      listAllFiles: async ({ q }: { q: string }) => {
        const m = /'([^']+)' in parents/.exec(q);
        const parentId = m?.[1];
        const foldersOnly = q.includes("mimeType = 'application/vnd.google-apps.folder'");
        return Array.from(this.files.values()).filter(
          (f) =>
            !f.trashed &&
            (!parentId || f.parents?.includes(parentId)) &&
            (!foldersOnly || f.mimeType === 'application/vnd.google-apps.folder'),
        );
      },
      createFolder: async ({
        name,
        parentId,
        appProperties,
      }: {
        name: string;
        parentId: string;
        appProperties?: Record<string, string>;
      }) => {
        const id = `folder-${this.seq++}`;
        this.seedFolder(id, name, parentId, { appProperties });
        return this.files.get(id)!;
      },
      ensureChildFolder: async ({
        parentId,
        name,
        appProperties,
      }: {
        parentId: string;
        name: string;
        appProperties?: Record<string, string>;
      }) => {
        const existing = Array.from(this.files.values()).find(
          (f) =>
            !f.trashed &&
            f.mimeType === 'application/vnd.google-apps.folder' &&
            f.parents?.includes(parentId) &&
            f.name === name,
        );
        if (existing) return existing;
        const id = `folder-${this.seq++}`;
        this.seedFolder(id, name, parentId, { appProperties });
        return this.files.get(id)!;
      },
      downloadJson: async <T>(id: string): Promise<T> => {
        return this.contents.get(id) as T;
      },
      uploadJsonFile: async ({
        parentId,
        name,
        data,
        existingFileId,
      }: {
        parentId: string;
        name: string;
        data: unknown;
        existingFileId?: string;
      }) => {
        const id = existingFileId ?? `file-${this.seq++}`;
        this.files.set(id, {
          id,
          name,
          mimeType: 'application/json',
          parents: [parentId],
          trashed: false,
        });
        this.contents.set(id, data);
        return this.files.get(id)!;
      },
      listPermissions: async (id: string) => this.perms.get(id) ?? [],
      ensureUserPermission: async (
        fileId: string,
        email: string,
        role: 'reader' | 'writer',
      ) => {
        const list = this.perms.get(fileId) ?? [];
        const existing = list.find((p) => p.emailAddress === email);
        if (existing) {
          existing.role = role;
        } else {
          list.push({
            id: `perm-${this.seq++}`,
            type: 'user',
            role,
            emailAddress: email,
          });
        }
        this.perms.set(fileId, list);
      },
    } as unknown as GoogleDriveClient;
  }
}

describe('WorkspaceProvisioner & Isolation Enforcement', () => {
  it('bootstraps workspace, prevents duplicate employee folders, and audits/enforces private folder isolation', async () => {
    const mock = new InMemoryDriveMock();
    const rootId = '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM';
    mock.seedFolder(rootId, 'Employee Monitoring', undefined, {
      permissions: [{ id: 'p-admin', type: 'user', role: 'owner', emailAddress: 'admin@org.com' }],
    });

    const provisioner = new WorkspaceProvisioner(mock.asDriveClient());
    const handles = await provisioner.bootstrapWorkspace({
      rootFolderId: rootId,
      adminEmail: 'admin@org.com',
      adminName: 'Admin User',
      adminSub: 'sub-admin',
    });

    expect(handles.approvedUsers.users).toHaveLength(1);
    expect(handles.approvedUsers.require_private_folders).toBe(true);

    // Add two approved employees
    const emp1 = {
      user_id: 'EMP001',
      name: 'John',
      email: 'john@org.com',
      role: 'employee' as const,
      status: 'active' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    handles.approvedUsers.users.push(emp1);

    // Without private_folder_id when require_private_folders=true, employee cannot use shared parent
    const unisolated = await provisioner.resolveEmployeeFolder({
      entry: emp1,
      workspace: handles,
    });
    expect(unisolated.isolationVerified).toBe(false);
    expect(unisolated.isolationWarning).toMatch(/private folder/i);

    // Admin provisions private folder for EMP001
    const { folderId, audit } = await provisioner.provisionEmployeePrivateFolder({
      workspace: handles,
      entry: emp1,
    });
    expect(folderId).toBeTruthy();
    expect(audit.parentProvidesIsolation).toBe(true);

    // Calling findOrCreateEmployeeFolder concurrently must never create duplicates
    const [f1, f2] = await Promise.all([
      provisioner.findOrCreateEmployeeFolder(handles.employeesFolderId!, emp1, rootId),
      provisioner.findOrCreateEmployeeFolder(handles.employeesFolderId!, emp1, rootId),
    ]);
    expect(f1).toBe(folderId);
    expect(f2).toBe(folderId);

    // Simulate unsafe public link sharing on root folder -> audit must flag it!
    mock.perms.get(rootId)!.push({ id: 'p-anyone', type: 'anyone', role: 'reader' });
    const badAudit = await provisioner.auditWorkspaceIsolation(handles);
    expect(badAudit.parentProvidesIsolation).toBe(false);
    expect(badAudit.issues.some((i) => i.includes('anyone'))).toBe(true);
  });
});
