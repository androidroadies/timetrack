import { DRIVE_FILE_NAMES } from '@shared/constants';
import {
  dailyActivityRecordSchema,
  employeeStatusRecordSchema,
} from '@shared/schemas';
import { formatDisplayTime, getLocalDateParts } from '@shared/time';
import type {
  AdminDashboardResponse,
  AdminEmployeeRow,
  AdminGalleryItem,
  AdminGalleryQuery,
  AdminGalleryResult,
  ApprovedUserEntry,
  ApprovedUsersConfig,
  DailyActivityRecord,
  DrivePermissionAuditReport,
  EmployeeStatusRecord,
  ScreenshotRecord,
} from '@shared/types';
import type { AuthorizationService } from '../auth/authorizationService';
import type { AdminAuditLogger } from '../security/auditLogger';
import { mergeDailyActivities } from '../storage/activityStore';
import type { GoogleDriveClient } from './driveClient';
import type { WorkspaceProvisioner } from './workspaceProvisioner';

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export class AdminDriveService {
  private readonly auth: AuthorizationService;
  private readonly drive: GoogleDriveClient;
  private readonly provisioner: WorkspaceProvisioner;
  private readonly auditLogger: AdminAuditLogger;
  private readonly imageCache = new Map<string, { dataUrl: string; cachedAt: number }>();

  constructor(params: {
    auth: AuthorizationService;
    drive: GoogleDriveClient;
    provisioner: WorkspaceProvisioner;
    auditLogger: AdminAuditLogger;
  }) {
    this.auth = params.auth;
    this.drive = params.drive;
    this.provisioner = params.provisioner;
    this.auditLogger = params.auditLogger;
  }

  async getDashboard(): Promise<AdminDashboardResponse> {
    const ctx = this.auth.requireAdmin();
    // Refresh workspace snapshot directly from Drive
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    ctx.workspace = workspace;

    const settings = workspace.settings;
    const todayDate = getLocalDateParts(new Date(), settings.timezone).dateKey;
    const onlineThresholdMs = Math.max(
      180_000,
      settings.drive_sync_interval_seconds * 3 * 1000,
    );

    const employeeFolders = workspace.employeesFolderId
      ? await this.drive.listAllFiles({
          q: `'${workspace.employeesFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        })
      : [];

    const folderByUserId = new Map<string, string>();
    for (const folder of employeeFolders) {
      const propId = folder.appProperties?.employeeUserId;
      if (propId) {
        folderByUserId.set(propId, folder.id);
        continue;
      }
      const prefix = folder.name.split('_')[0];
      if (prefix) folderByUserId.set(prefix, folder.id);
    }

    const approvedEntries = workspace.approvedUsers.users.filter((u) => u.status === 'active');

    const rows = await mapConcurrent<ApprovedUserEntry, AdminEmployeeRow>(
      approvedEntries,
      5,
      async (entry) => {
        const folderId = entry.private_folder_id || folderByUserId.get(entry.user_id) || '';
        const devices: EmployeeStatusRecord[] = [];

        if (folderId) {
          const files = await this.drive
            .listAllFiles({
              q: `'${folderId}' in parents and trashed = false and name contains 'status'`,
            })
            .catch(() => []);

          const deviceStatusFiles = files.filter(
            (f) => f.name.startsWith('status_') && f.name.endsWith('.json'),
          );
          const targetFiles =
            deviceStatusFiles.length > 0
              ? deviceStatusFiles
              : files.filter((f) => f.name === DRIVE_FILE_NAMES.STATUS);

          for (const sf of targetFiles) {
            try {
              const raw = await this.drive.downloadJson<unknown>(sf.id);
              const parsed = employeeStatusRecordSchema.safeParse(raw);
              if (parsed.success) devices.push(parsed.data);
            } catch {
              // skip unreadable status file
            }
          }
        }

        devices.sort((a, b) => b.last_seen.localeCompare(a.last_seen));
        const primary = devices[0];

        const online = devices.some(
          (d) => Date.now() - Date.parse(d.last_seen) <= onlineThresholdMs,
        );

        const todayDevices = devices.filter(
          (d) => getLocalDateParts(new Date(d.last_seen), settings.timezone).dateKey === todayDate,
        );
        const monitoredSeconds = todayDevices.reduce((sum, d) => sum + d.monitored_seconds, 0);
        const screenshotsToday = todayDevices.reduce((sum, d) => sum + d.screenshots_today, 0);
        const latestShot = devices
          .map((d) => d.last_screenshot)
          .filter((v): v is string => Boolean(v))
          .sort((a, b) => b.localeCompare(a))[0] ?? null;

        let aggregateStatus = primary?.status ?? 'idle';
        if (!online && aggregateStatus === 'monitoring') {
          aggregateStatus = 'idle';
        }

        return {
          user_id: entry.user_id,
          name: entry.name,
          email: entry.email,
          role: entry.role,
          folder_id: folderId,
          device_id: primary?.device_id ?? '—',
          device_name:
            devices.length > 1
              ? `${primary?.device_name ?? 'Device'} (+${devices.length - 1})`
              : (primary?.device_name ?? 'Not connected'),
          os: primary?.os ?? '—',
          status: aggregateStatus,
          online,
          monitored_seconds: monitoredSeconds,
          screenshots_today: screenshotsToday,
          last_screenshot: latestShot,
          last_seen: primary?.last_seen ?? null,
          devices,
        };
      },
    );

    const isolationReport = await this.provisioner.auditWorkspaceIsolation(workspace);

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'view_dashboard',
      details: `Loaded ${rows.length} users`,
    });

    const summary = {
      totalEmployees: rows.length,
      onlineEmployees: rows.filter((r) => r.online).length,
      offlineEmployees: rows.filter((r) => !r.online).length,
      monitoringEmployees: rows.filter((r) => r.online && r.status === 'monitoring').length,
      pausedEmployees: rows.filter(
        (r) => r.online && (r.status === 'paused_manual' || r.status === 'paused_system'),
      ).length,
      todayTotalScreenshots: rows.reduce((sum, r) => sum + r.screenshots_today, 0),
      todayMonitoredSeconds: rows.reduce((sum, r) => sum + r.monitored_seconds, 0),
      lastSyncAt: new Date().toISOString(),
    };

    return {
      summary,
      employees: rows,
      isolationReport,
    };
  }

  private async resolveEmployeeFolderIdForAdmin(userId: string): Promise<{
    entry: ApprovedUserEntry;
    folderId: string | null;
  }> {
    const ctx = this.auth.requireAdmin();
    const entry = ctx.workspace.approvedUsers.users.find((u) => u.user_id === userId);
    if (!entry) {
      throw new Error(`Employee ${userId} was not found in approved_users.json.`);
    }

    if (entry.private_folder_id) {
      return { entry, folderId: entry.private_folder_id };
    }

    if (ctx.workspace.employeesFolderId) {
      const byProp = await this.drive.findChildByAppProperty(
        ctx.workspace.employeesFolderId,
        'employeeUserId',
        userId,
        true,
      );
      if (byProp) return { entry, folderId: byProp.id };

      const children = await this.drive.listAllFiles({
        q: `'${ctx.workspace.employeesFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      });
      const prefix = children.find((f) => f.name.startsWith(`${userId}_`));
      if (prefix) return { entry, folderId: prefix.id };
    }

    return { entry, folderId: null };
  }

  async getEmployeeGallery(query: AdminGalleryQuery): Promise<AdminGalleryResult> {
    const ctx = this.auth.requireAdmin();
    const settings = ctx.workspace.settings;
    const { entry, folderId } = await this.resolveEmployeeFolderIdForAdmin(query.userId);

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'view_employee_gallery',
      target_user_id: query.userId,
      details: `Date=${query.date}`,
    });

    const emptyResult: AdminGalleryResult = {
      userId: query.userId,
      employeeName: entry.name,
      date: query.date,
      totalCount: 0,
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 24,
      hasMore: false,
      availableDevices: [],
      items: [],
      activitySummary: {
        monitored_seconds: 0,
        manual_pause_seconds: 0,
        system_pause_seconds: 0,
        segments: [],
      },
    };

    if (!folderId) return emptyResult;

    const [year = '', month = '', day = ''] = query.date.split('-');
    const yearFolder = await this.drive.findChildFolderByName(folderId, year);
    if (!yearFolder) return emptyResult;
    const monthFolder = await this.drive.findChildFolderByName(yearFolder.id, month);
    if (!monthFolder) return emptyResult;
    const dayFolder = await this.drive.findChildFolderByName(monthFolder.id, day);
    if (!dayFolder) return emptyResult;

    const dayFiles = await this.drive.listAllFiles({
      q: `'${dayFolder.id}' in parents and trashed = false`,
      orderBy: 'createdTime asc',
    });

    const deviceActivities: DailyActivityRecord[] = [];
    for (const file of dayFiles) {
      if (file.name.startsWith('activity_') && file.name.endsWith('.json')) {
        try {
          const raw = await this.drive.downloadJson<unknown>(file.id);
          const parsed = dailyActivityRecordSchema.safeParse(raw);
          if (parsed.success) deviceActivities.push(parsed.data);
        } catch {
          // ignore
        }
      }
    }

    if (deviceActivities.length === 0) {
      const canonical = dayFiles.find((f) => f.name === DRIVE_FILE_NAMES.ACTIVITY);
      if (canonical) {
        try {
          const raw = await this.drive.downloadJson<unknown>(canonical.id);
          const parsed = dailyActivityRecordSchema.safeParse(raw);
          if (parsed.success) deviceActivities.push(parsed.data);
        } catch {
          // ignore
        }
      }
    }

    const merged = mergeDailyActivities(deviceActivities);
    const shotMap = new Map<string, ScreenshotRecord>();
    const webUrlById = new Map<string, string>();
    const deviceNames = new Map<string, string>();

    for (const f of dayFiles) {
      if (f.webViewLink) webUrlById.set(f.id, f.webViewLink);
    }

    if (merged) {
      for (const shot of merged.screenshots) {
        shotMap.set(shot.google_drive_file_id || shot.id, shot);
        deviceNames.set(shot.device_id, shot.device_name || shot.device_id);
      }
    }

    // Fallback: include any .jpg directly inside dayFolder even if activity JSON is delayed
    for (const f of dayFiles) {
      if (!f.name.toLowerCase().endsWith('.jpg') && !f.name.toLowerCase().endsWith('.jpeg')) {
        continue;
      }
      if (!shotMap.has(f.id)) {
        const deviceId = f.appProperties?.deviceId || 'UNKNOWN';
        shotMap.set(f.id, {
          id: f.appProperties?.screenshotId || f.id,
          user_id: query.userId,
          device_id: deviceId,
          device_name: f.name.split('_')[1] || deviceId,
          file_name: f.name,
          google_drive_file_id: f.id,
          captured_at: f.createdTime || new Date().toISOString(),
          uploaded_at: f.modifiedTime || f.createdTime || new Date().toISOString(),
          monitor: 1,
          status: 'uploaded',
          size_bytes: f.size ? Number(f.size) : undefined,
        });
        deviceNames.set(deviceId, f.name.split('_')[1] || deviceId);
      }
    }

    let items: Array<AdminGalleryItem & { _hhMm: string }> = Array.from(shotMap.values())
      .map((s) => {
        const parts = getLocalDateParts(new Date(s.captured_at), settings.timezone);
        return {
          ...s,
          local_date: parts.dateKey,
          display_time: formatDisplayTime(s.captured_at, settings.timezone),
          drive_web_url:
            webUrlById.get(s.google_drive_file_id) ||
            `https://drive.google.com/file/d/${s.google_drive_file_id}/view`,
          _hhMm: parts.hhMm,
        };
      })
      .sort((a, b) => a.captured_at.localeCompare(b.captured_at));

    if (query.deviceId && query.deviceId !== 'ALL') {
      items = items.filter((i) => i.device_id === query.deviceId);
    }

    if (query.startTime) {
      items = items.filter((i) => i._hhMm >= query.startTime!);
    }
    if (query.endTime) {
      items = items.filter((i) => i._hhMm <= query.endTime!);
    }

    const totalCount = items.length;
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 24;
    const startIdx = (page - 1) * pageSize;
    const paged: AdminGalleryItem[] = items
      .slice(startIdx, startIdx + pageSize)
      .map(({ _hhMm: _discard, ...rest }) => rest);

    return {
      userId: query.userId,
      employeeName: entry.name,
      date: query.date,
      totalCount,
      page,
      pageSize,
      hasMore: startIdx + pageSize < totalCount,
      availableDevices: Array.from(deviceNames.entries()).map(([device_id, device_name]) => ({
        device_id,
        device_name,
      })),
      items: paged,
      activitySummary: {
        monitored_seconds: merged?.monitored_seconds ?? 0,
        manual_pause_seconds: merged?.manual_pause_seconds ?? 0,
        system_pause_seconds: merged?.system_pause_seconds ?? 0,
        segments: merged?.segments ?? [],
      },
    };
  }

  async getScreenshotDataUrl(fileId: string, targetUserId: string): Promise<string> {
    const ctx = this.auth.requireAdmin();
    const cached = this.imageCache.get(fileId);
    if (cached && Date.now() - cached.cachedAt < 10 * 60_000) {
      return cached.dataUrl;
    }

    // Validate the requested file physically resides within the target employee's folder hierarchy
    const meta = await this.drive.getFile(fileId);
    const { folderId } = await this.resolveEmployeeFolderIdForAdmin(targetUserId);
    const belongsToEmployee =
      folderId !== null && (await this.isDescendantOfFolder(meta, folderId, 5));

    if (!belongsToEmployee) {
      throw new Error('Requested file does not belong to the target employee workspace.');
    }

    const { buffer, mimeType } = await this.drive.downloadBinary(fileId);
    const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;

    if (this.imageCache.size >= 150) {
      const oldestKey = this.imageCache.keys().next().value;
      if (oldestKey) this.imageCache.delete(oldestKey);
    }
    this.imageCache.set(fileId, { dataUrl, cachedAt: Date.now() });

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'view_screenshot',
      target_user_id: targetUserId,
      target_resource_id: fileId,
      details: meta.name,
    });

    return dataUrl;
  }

  private async isDescendantOfFolder(
    fileMeta: { id: string; parents?: string[] },
    ancestorFolderId: string,
    maxDepth: number,
  ): Promise<boolean> {
    let currentParents = fileMeta.parents ?? [];
    for (let depth = 0; depth < maxDepth && currentParents.length > 0; depth++) {
      if (currentParents.includes(ancestorFolderId)) return true;
      const parentId = currentParents[0];
      if (!parentId) break;
      const parentMeta = await this.drive.getFile(parentId, 'id,parents').catch(() => null);
      currentParents = parentMeta?.parents ?? [];
    }
    return false;
  }

  async listApprovedUsers(): Promise<ApprovedUsersConfig> {
    const ctx = this.auth.requireAdmin();
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    ctx.workspace = workspace;
    return workspace.approvedUsers;
  }

  async upsertApprovedUser(input: {
    user_id: string;
    name: string;
    email: string;
    role: 'admin' | 'employee';
    status: 'active' | 'suspended';
    private_folder_id?: string;
  }): Promise<ApprovedUsersConfig> {
    const ctx = this.auth.requireAdmin();
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    const now = new Date().toISOString();
    const emailLower = input.email.toLowerCase();

    const existingIdx = workspace.approvedUsers.users.findIndex(
      (u) => u.user_id === input.user_id || u.email.toLowerCase() === emailLower,
    );

    if (
      existingIdx >= 0 &&
      workspace.approvedUsers.users[existingIdx]!.email.toLowerCase() === ctx.profile.email.toLowerCase() &&
      (input.role !== 'admin' || input.status !== 'active')
    ) {
      throw new Error('You cannot demote or suspend your own active Admin account.');
    }

    const updatedList = [...workspace.approvedUsers.users];
    if (existingIdx >= 0) {
      const prev = updatedList[existingIdx]!;
      updatedList[existingIdx] = {
        ...prev,
        user_id: input.user_id,
        name: input.name,
        email: emailLower,
        role: input.role,
        status: input.status,
        private_folder_id: input.private_folder_id ?? prev.private_folder_id,
        updated_at: now,
      };
    } else {
      updatedList.push({
        user_id: input.user_id,
        name: input.name,
        email: emailLower,
        role: input.role,
        status: input.status,
        ...(input.private_folder_id ? { private_folder_id: input.private_folder_id } : {}),
        created_at: now,
        updated_at: now,
      });
    }

    const nextConfig: ApprovedUsersConfig = {
      ...workspace.approvedUsers,
      updated_at: now,
      users: updatedList,
    };

    await this.drive.uploadJsonFile({
      parentId: workspace.configFolderId,
      name: DRIVE_FILE_NAMES.APPROVED_USERS,
      data: nextConfig,
      existingFileId: workspace.approvedUsersFileId,
    });
    workspace.approvedUsers = nextConfig;
    ctx.workspace = workspace;

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'upsert_user',
      target_user_id: input.user_id,
      details: `${emailLower} (${input.role}, ${input.status})`,
    });

    return nextConfig;
  }

  async removeApprovedUser(email: string): Promise<ApprovedUsersConfig> {
    const ctx = this.auth.requireAdmin();
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    const emailLower = email.toLowerCase();

    if (emailLower === ctx.profile.email.toLowerCase()) {
      throw new Error('You cannot remove your own active Admin account.');
    }

    const remaining = workspace.approvedUsers.users.filter(
      (u) => u.email.toLowerCase() !== emailLower,
    );
    const activeAdmins = remaining.filter((u) => u.role === 'admin' && u.status === 'active');
    if (activeAdmins.length === 0) {
      throw new Error('At least one active Admin must remain in approved_users.json.');
    }

    const nextConfig: ApprovedUsersConfig = {
      ...workspace.approvedUsers,
      updated_at: new Date().toISOString(),
      users: remaining,
    };

    await this.drive.uploadJsonFile({
      parentId: workspace.configFolderId,
      name: DRIVE_FILE_NAMES.APPROVED_USERS,
      data: nextConfig,
      existingFileId: workspace.approvedUsersFileId,
    });
    workspace.approvedUsers = nextConfig;
    ctx.workspace = workspace;

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'remove_user',
      details: emailLower,
    });

    return nextConfig;
  }

  async provisionPrivateFolder(userId: string): Promise<{
    folderId: string;
    audit: DrivePermissionAuditReport;
    users: ApprovedUsersConfig;
  }> {
    const ctx = this.auth.requireAdmin();
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    const entry = workspace.approvedUsers.users.find((u) => u.user_id === userId);
    if (!entry) {
      throw new Error(`Approved user ${userId} not found.`);
    }

    const { folderId, audit } = await this.provisioner.provisionEmployeePrivateFolder({
      workspace,
      entry,
    });
    ctx.workspace = workspace;

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'provision_folder',
      target_user_id: userId,
      target_resource_id: folderId,
      details: `Provisioned private folder for ${entry.email}`,
    });

    return { folderId, audit, users: workspace.approvedUsers };
  }

  async auditIsolation(): Promise<DrivePermissionAuditReport> {
    const ctx = this.auth.requireAdmin();
    const workspace = await this.provisioner.resolveWorkspace(ctx.workspace.rootFolderId);
    const report = await this.provisioner.auditWorkspaceIsolation(workspace);

    await this.auditLogger.log({
      admin_user_id: ctx.profile.user_id,
      admin_email: ctx.profile.email,
      action: 'audit_isolation',
      details: report.parentProvidesIsolation
        ? 'Isolation verified'
        : `${report.issues.length} issue(s) found`,
    });

    return report;
  }
}
