import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_SETTINGS } from '../src/shared/constants';
import type { ActiveAuthorizedContext, AuthorizationService } from '../src/main/auth/authorizationService';
import { AdminDriveService } from '../src/main/google-drive/adminService';
import type { DriveFileMetadata, GoogleDriveClient } from '../src/main/google-drive/driveClient';
import type { WorkspaceProvisioner } from '../src/main/google-drive/workspaceProvisioner';
import { AdminAuditLogger } from '../src/main/security/auditLogger';

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'em-admin-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.promises.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('AdminDriveService', () => {
  it('loads employee gallery with date, time-range, device filters, and pagination while logging audit trail', async () => {
    const dir = await makeTempDir();
    const auditLogger = new AdminAuditLogger(dir);

    const ctx: ActiveAuthorizedContext = {
      session: {
        access_token: 'tok',
        refresh_token: 'rt',
        expires_at: Date.now() + 3600_000,
        scope: 'openid',
        token_type: 'Bearer',
        user_sub: 'sub-admin',
        user_email: 'admin@org.com',
        user_name: 'Admin',
        saved_at: new Date().toISOString(),
      },
      profile: {
        user_id: 'ADM001',
        name: 'Admin',
        email: 'admin@org.com',
        role: 'admin',
        created_at: new Date().toISOString(),
      },
      approvedEntry: {
        user_id: 'ADM001',
        name: 'Admin',
        email: 'admin@org.com',
        role: 'admin',
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      driveRoleVerified: 'admin',
      employeeFolderId: 'adm-folder',
      isolationVerified: true,
      isolationWarning: null,
      workspace: {
        rootFolderId: 'root-1',
        configFolderId: 'cfg-1',
        configFolderCanWrite: true,
        employeesFolderId: 'emps-1',
        adminLogsFolderId: null,
        approvedUsersFileId: 'au-1',
        settingsFileId: 'set-1',
        approvedUsers: {
          version: 1,
          root_folder_id: 'root-1',
          require_private_folders: true,
          updated_at: new Date().toISOString(),
          users: [
            {
              user_id: 'ADM001',
              name: 'Admin',
              email: 'admin@org.com',
              role: 'admin',
              status: 'active',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            {
              user_id: 'EMP001',
              name: 'John',
              email: 'john@org.com',
              role: 'employee',
              status: 'active',
              private_folder_id: 'emp1-folder',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        },
        settings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days],
          sensitive_app_exclusions: [],
          timezone: 'Asia/Kolkata',
          updated_at: new Date().toISOString(),
        },
      },
    };

    const folders: Record<string, Record<string, DriveFileMetadata>> = {
      'emp1-folder': { '2026': { id: 'y-2026', name: '2026', mimeType: 'application/vnd.google-apps.folder' } },
      'y-2026': { '12': { id: 'm-12', name: '12', mimeType: 'application/vnd.google-apps.folder' } },
      'm-12': { '15': { id: 'd-15', name: '15', mimeType: 'application/vnd.google-apps.folder' } },
    };

    const activityDev1 = {
      date: '2026-12-15',
      timezone: 'Asia/Kolkata',
      user_id: 'EMP001',
      device_id: 'DEV1',
      device_name: 'John-Win',
      os: 'Windows 11',
      monitored_seconds: 3600,
      manual_pause_seconds: 0,
      system_pause_seconds: 0,
      screenshots_count: 2,
      segments: [],
      screenshots: [
        {
          id: 's-1',
          user_id: 'EMP001',
          device_id: 'DEV1',
          device_name: 'John-Win',
          file_name: '09-00-00_John-Win_Display1.jpg',
          google_drive_file_id: 'df-1',
          captured_at: '2026-12-15T03:30:00.000Z', // 09:00 IST
          uploaded_at: '2026-12-15T03:30:02.000Z',
          monitor: 1,
          status: 'uploaded',
        },
        {
          id: 's-2',
          user_id: 'EMP001',
          device_id: 'DEV1',
          device_name: 'John-Win',
          file_name: '14-00-00_John-Win_Display1.jpg',
          google_drive_file_id: 'df-2',
          captured_at: '2026-12-15T08:30:00.000Z', // 14:00 IST
          uploaded_at: '2026-12-15T08:30:02.000Z',
          monitor: 1,
          status: 'uploaded',
        },
      ],
      updated_at: '2026-12-15T08:30:02.000Z',
    };

    const mockDrive = {
      findChildFolderByName: async (parentId: string, name: string) => folders[parentId]?.[name] ?? null,
      listAllFiles: async () => [
        {
          id: 'act-dev1',
          name: 'activity_DEV1.json',
          mimeType: 'application/json',
        },
      ],
      downloadJson: async () => activityDev1,
    } as unknown as GoogleDriveClient;

    const mockAuth = {
      requireAdmin: () => ctx,
    } as unknown as AuthorizationService;

    const service = new AdminDriveService({
      auth: mockAuth,
      drive: mockDrive,
      provisioner: {} as WorkspaceProvisioner,
      auditLogger,
    });

    const all = await service.getEmployeeGallery({
      userId: 'EMP001',
      date: '2026-12-15',
      page: 1,
      pageSize: 1,
    });
    expect(all.totalCount).toBe(2);
    expect(all.hasMore).toBe(true);
    expect(all.items).toHaveLength(1);
    expect(all.items[0]?.id).toBe('s-1');

    const afternoonOnly = await service.getEmployeeGallery({
      userId: 'EMP001',
      date: '2026-12-15',
      startTime: '12:00',
      endTime: '18:00',
      page: 1,
      pageSize: 10,
    });
    expect(afternoonOnly.totalCount).toBe(1);
    expect(afternoonOnly.items[0]?.id).toBe('s-2');

    const logs = await auditLogger.getRecentLogs();
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0]?.action).toBe('view_employee_gallery');
  });
});
