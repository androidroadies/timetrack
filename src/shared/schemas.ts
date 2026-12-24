import { z } from 'zod';
import { isValidTimeZone } from './time';

export const weekdaySchema = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export const userRoleSchema = z.enum(['admin', 'employee']);
export const monitoringStatusSchema = z.enum([
  'idle',
  'monitoring',
  'paused_manual',
  'paused_system',
]);

export const driveIdSchema = z
  .string()
  .trim()
  .min(10, 'Invalid Google Drive ID')
  .max(128, 'Invalid Google Drive ID')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Drive ID contains invalid characters');

export const employeeIdSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, 'User ID may only contain letters, numbers, - and _');

export const hhMmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM (24-hour)');

export const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const oauthClientConfigInputSchema = z.object({
  clientId: z
    .string()
    .trim()
    .min(10, 'Google OAuth Client ID is required')
    .max(256)
    .refine(
      (v) => v.includes('.apps.googleusercontent.com') || v.length >= 16,
      'Must be a valid Google OAuth Client ID',
    ),
  clientSecret: z.string().trim().max(256).optional().default(''),
  rootFolderId: driveIdSchema,
});

export const localPreferencesPatchSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).optional(),
  auto_start: z.boolean().optional(),
  minimize_to_tray: z.boolean().optional(),
});

export const globalSettingsSchema = z.object({
  version: z.number().int().min(1).default(1),
  updated_at: z.string().default(() => new Date().toISOString()),
  screenshot_interval_seconds: z.number().int().min(30).max(3600),
  screenshot_quality: z.number().int().min(30).max(100),
  screenshot_max_width: z.number().int().min(800).max(3840),
  working_hours_start: hhMmSchema,
  working_hours_end: hhMmSchema,
  working_days: z.array(weekdaySchema).min(1).max(7),
  enforce_working_hours: z.boolean(),
  drive_sync_interval_seconds: z.number().int().min(15).max(1800),
  retention_days: z.number().int().min(1).max(3650),
  local_queue_max_mb: z.number().int().min(50).max(10240),
  local_queue_retention_days: z.number().int().min(1).max(90),
  sensitive_app_exclusions: z.array(z.string().trim().min(1).max(120)).max(100),
  timezone: z.string().trim().refine(isValidTimeZone, 'Invalid IANA timezone'),
  idle_timeout_seconds: z.number().int().min(60).max(3600).default(60),
});

export const globalSettingsPatchSchema = globalSettingsSchema
  .omit({ version: true, updated_at: true })
  .partial();

export const approvedUserEntrySchema = z.object({
  user_id: employeeIdSchema,
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  role: userRoleSchema,
  status: z.enum(['active', 'suspended']),
  google_sub: z.string().trim().max(128).optional(),
  private_folder_id: driveIdSchema.optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const approvedUsersConfigSchema = z.object({
  version: z.number().int().min(1),
  root_folder_id: driveIdSchema,
  require_private_folders: z.boolean().default(true),
  updated_at: z.string(),
  users: z.array(approvedUserEntrySchema),
});

export const upsertApprovedUserInputSchema = z.object({
  user_id: employeeIdSchema,
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  role: userRoleSchema,
  status: z.enum(['active', 'suspended']),
  private_folder_id: driveIdSchema.optional(),
});

export const removeApprovedUserInputSchema = z.object({
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
});

export const provisionFolderInputSchema = z.object({
  user_id: employeeIdSchema,
});

export const adminGalleryQuerySchema = z.object({
  userId: employeeIdSchema,
  date: dateKeySchema,
  startTime: hhMmSchema.optional(),
  endTime: hhMmSchema.optional(),
  deviceId: z.string().trim().max(128).optional(),
  page: z.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.number().int().min(1).max(100).optional().default(24),
});

export const screenshotDataRequestSchema = z.object({
  fileId: driveIdSchema,
  targetUserId: employeeIdSchema,
});

export const recordDriveOpenSchema = z.object({
  fileId: driveIdSchema,
  targetUserId: employeeIdSchema,
});

export const openExternalUrlSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});

export const employeeProfileSchema = z.object({
  user_id: employeeIdSchema,
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email(),
  role: userRoleSchema,
  created_at: z.string(),
  google_sub: z.string().optional(),
  updated_at: z.string().optional(),
});

export const employeeStatusRecordSchema = z.object({
  user_id: employeeIdSchema,
  device_id: z.string().min(1).max(128),
  device_name: z.string().min(1).max(128),
  os: z.string().min(1).max(128),
  status: monitoringStatusSchema,
  last_seen: z.string(),
  last_screenshot: z.string().nullable(),
  monitored_seconds: z.number().nonnegative(),
  screenshots_today: z.number().int().nonnegative(),
  updated_at: z.string().optional(),
});

export const screenshotRecordSchema = z.object({
  id: z.string().min(1),
  user_id: employeeIdSchema,
  device_id: z.string().min(1),
  device_name: z.string().optional(),
  file_name: z.string().min(1),
  google_drive_file_id: z.string(),
  captured_at: z.string(),
  uploaded_at: z.string(),
  monitor: z.number().int().min(1),
  status: z.enum(['uploaded', 'queued', 'failed']),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  sha256: z.string().optional(),
});

export const timeSegmentSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['monitoring', 'paused_manual', 'paused_system', 'idle']),
  start_at: z.string(),
  end_at: z.string().nullable(),
  duration_seconds: z.number().nonnegative(),
  reason: z.string().optional(),
  checkout_reason: z.string().optional(),
  pause_reason: z.string().optional(),
  break_type_id: z.string().optional(),
});

export const appUsageEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(['app', 'url']),
  duration_seconds: z.number().nonnegative(),
  category: z.enum(['productive', 'neutral', 'unproductive']),
});

export const dailyActivityRecordSchema = z.object({
  date: dateKeySchema,
  timezone: z.string().min(1),
  user_id: employeeIdSchema,
  device_id: z.string().min(1),
  device_name: z.string().min(1),
  os: z.string().min(1),
  monitored_seconds: z.number().nonnegative(),
  idle_seconds: z.number().nonnegative().default(0),
  active_input_seconds: z.number().nonnegative().default(0),
  last_input_at: z.string().nullable().optional(),
  manual_pause_seconds: z.number().nonnegative(),
  system_pause_seconds: z.number().nonnegative(),
  screenshots_count: z.number().int().nonnegative(),
  segments: z.array(timeSegmentSchema),
  screenshots: z.array(screenshotRecordSchema),
  app_usage: z.array(appUsageEntrySchema).optional(),
  updated_at: z.string(),
});
