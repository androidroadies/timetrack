-- Sky Track / Employee Monitor — MariaDB Schema (Plesk `admin_skytrack`)
-- Converted from all 27 Supabase PostgreSQL migrations (202612150001 through 202612240009).
-- Target: MariaDB 10.5+ / 10.6+ / 10.11+ / 11.x (InnoDB, utf8mb4_unicode_ci)
--
-- Notes:
-- - All timestamps are stored as DATETIME(6) in UTC.
-- - All UUID columns are stored as CHAR(36) (application-generated UUID v4 strings).
-- - Postgres text[] and jsonb columns are stored as JSON (LONGTEXT + json_valid in MariaDB).
-- - No DELIMITER blocks are used in this file so it imports cleanly via both Plesk
--   "Import dump" and phpMyAdmin. Optional audit/cycle triggers live in 002_triggers.sql.
-- - pg_cron jobs are replaced by Plesk Scheduled Tasks (Cron) calling the Node.js API.
-- - Direct database access is replaced by API-layer session, RBAC, and organization_id checks.

SET NAMES utf8mb4;
SET TIME_ZONE = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ============================================================================
-- 1. ORGANIZATIONS & WORKSPACE SETTINGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS `organizations` (
  `id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `slug` VARCHAR(191) NOT NULL,
  `logo_url` TEXT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `storage_provider` VARCHAR(32) NOT NULL DEFAULT 'supabase',
  `storage_config` JSON NOT NULL DEFAULT '{}',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_organizations_slug` (`slug`),
  CONSTRAINT `chk_organizations_status` CHECK (`status` IN ('active', 'inactive')),
  CONSTRAINT `chk_organizations_storage_provider` CHECK (`storage_provider` IN ('supabase', 'google_drive', 's3', 'local'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `workspace_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `organization_id` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `screenshot_interval_seconds` INT NOT NULL DEFAULT 300,
  `screenshot_quality` INT NOT NULL DEFAULT 75,
  `screenshot_max_width` INT NOT NULL DEFAULT 1920,
  `working_hours_start` VARCHAR(16) NOT NULL DEFAULT '09:00',
  `working_hours_end` VARCHAR(16) NOT NULL DEFAULT '18:00',
  `working_days` JSON NOT NULL DEFAULT '["mon","tue","wed","thu","fri"]',
  `enforce_working_hours` TINYINT(1) NOT NULL DEFAULT 0,
  `sync_interval_seconds` INT NOT NULL DEFAULT 60,
  `retention_days` INT NOT NULL DEFAULT 7,
  `local_queue_max_mb` INT NOT NULL DEFAULT 500,
  `local_queue_retention_days` INT NOT NULL DEFAULT 7,
  `sensitive_app_exclusions` JSON NOT NULL DEFAULT '["1Password","Bitwarden","KeePass","KeePassXC","Keychain Access","LastPass","Dashlane","Private Browsing","InPrivate","Incognito"]',
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  `idle_timeout_seconds` INT NOT NULL DEFAULT 60,
  `blocked_urls` JSON NOT NULL DEFAULT '[]',
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_workspace_settings_org` (`organization_id`),
  CONSTRAINT `fk_workspace_settings_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_ws_screenshot_interval` CHECK (`screenshot_interval_seconds` BETWEEN 30 AND 3600),
  CONSTRAINT `chk_ws_screenshot_quality` CHECK (`screenshot_quality` BETWEEN 30 AND 100),
  CONSTRAINT `chk_ws_screenshot_max_width` CHECK (`screenshot_max_width` BETWEEN 800 AND 3840),
  CONSTRAINT `chk_ws_sync_interval` CHECK (`sync_interval_seconds` BETWEEN 15 AND 1800),
  CONSTRAINT `chk_ws_retention_days` CHECK (`retention_days` BETWEEN 1 AND 3650),
  CONSTRAINT `chk_ws_local_queue_max_mb` CHECK (`local_queue_max_mb` BETWEEN 50 AND 10240),
  CONSTRAINT `chk_ws_local_queue_retention_days` CHECK (`local_queue_retention_days` BETWEEN 1 AND 90),
  CONSTRAINT `chk_ws_idle_timeout` CHECK (`idle_timeout_seconds` BETWEEN 60 AND 3600),
  CONSTRAINT `chk_ws_blocked_urls_limit` CHECK (JSON_LENGTH(`blocked_urls`) <= 40)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 2. USERS, SESSIONS & LOGIN RATE LIMITS
-- ============================================================================

CREATE TABLE IF NOT EXISTS `approved_users` (
  `user_id` VARCHAR(128) NOT NULL,
  `organization_id` VARCHAR(128) NULL,
  `name` VARCHAR(255) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `employee_code` VARCHAR(128) NULL,
  `department` VARCHAR(191) NULL,
  `role` VARCHAR(32) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `is_hr` TINYINT(1) NOT NULL DEFAULT 0,
  `password_hash` VARCHAR(255) NOT NULL,
  `password_salt` VARCHAR(255) NOT NULL,
  `last_login_at` DATETIME(6) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `uq_approved_users_email` (`email`),
  UNIQUE KEY `uq_approved_users_org_employee_code` (`organization_id`, `employee_code`),
  KEY `idx_approved_users_org_role_status` (`organization_id`, `role`, `status`),
  KEY `idx_approved_users_org_role_name` (`organization_id`, `role`, `name`),
  KEY `idx_approved_users_org_name` (`organization_id`, `name`),
  CONSTRAINT `fk_approved_users_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_approved_users_role` CHECK (`role` IN ('super_admin', 'admin', 'manager', 'employee')),
  CONSTRAINT `chk_approved_users_status` CHECK (`status` IN ('active', 'suspended'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_sessions` (
  `id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `organization_id` VARCHAR(128) NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `client_type` VARCHAR(16) NOT NULL DEFAULT 'desktop',
  `device_id` VARCHAR(128) NULL,
  `device_name` VARCHAR(255) NULL,
  `expires_at` DATETIME(6) NULL,
  `revoked_at` DATETIME(6) NULL,
  `last_seen_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_sessions_token_hash` (`token_hash`),
  KEY `idx_user_sessions_user_id` (`user_id`),
  KEY `idx_user_sessions_org_id` (`organization_id`),
  KEY `idx_user_sessions_expires_at` (`expires_at`),
  KEY `idx_user_sessions_user_revoked` (`user_id`, `revoked_at`),
  CONSTRAINT `fk_user_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_sessions_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_user_sessions_client_type` CHECK (`client_type` IN ('desktop', 'web')),
  CONSTRAINT `chk_web_sessions_require_expiry` CHECK (`client_type` = 'desktop' OR `expires_at` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_login_limits` (
  `key_hash` VARCHAR(128) NOT NULL,
  `window_started_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `attempts` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`key_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 3. MONITORING, SCREENSHOTS, AUDIT & LIVE SCREEN
-- ============================================================================

CREATE TABLE IF NOT EXISTS `attendance_sessions` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `device_name` VARCHAR(255) NOT NULL,
  `os` VARCHAR(128) NOT NULL DEFAULT '',
  `local_date` DATE NOT NULL,
  `checked_in_at` DATETIME(6) NOT NULL,
  `checked_out_at` DATETIME(6) NULL,
  `status` VARCHAR(32) NOT NULL,
  `monitored_seconds` INT NOT NULL DEFAULT 0,
  `break_seconds` INT NOT NULL DEFAULT 0,
  `system_pause_seconds` INT NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_attendance_sessions_user_date` (`user_id`, `local_date`, `checked_in_at`),
  KEY `idx_attendance_sessions_date` (`local_date`, `checked_in_at`),
  KEY `idx_attendance_sessions_org_date` (`organization_id`, `local_date`),
  KEY `idx_attendance_sessions_org_status_out` (`organization_id`, `status`, `checked_out_at`),
  CONSTRAINT `fk_attendance_sessions_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_attendance_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_att_sess_status` CHECK (`status` IN ('checked_in', 'on_break', 'checked_out')),
  CONSTRAINT `chk_att_sess_nonneg` CHECK (`monitored_seconds` >= 0 AND `break_seconds` >= 0 AND `system_pause_seconds` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `device_status` (
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `device_name` VARCHAR(255) NOT NULL,
  `os` VARCHAR(128) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `last_seen` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `last_screenshot` DATETIME(6) NULL,
  `monitored_seconds` INT NOT NULL DEFAULT 0,
  `screenshots_today` INT NOT NULL DEFAULT 0,
  `idle_seconds` INT NOT NULL DEFAULT 0,
  `is_idle` TINYINT(1) NOT NULL DEFAULT 0,
  `active_input_seconds` INT NOT NULL DEFAULT 0,
  `last_input_at` DATETIME(6) NULL,
  `local_date` DATE NULL,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`, `device_id`),
  KEY `idx_device_status_last_seen` (`last_seen`),
  KEY `idx_device_status_org_last_seen` (`organization_id`, `last_seen`),
  CONSTRAINT `fk_device_status_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_device_status_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_device_status_state` CHECK (`status` IN ('idle', 'monitoring', 'paused_manual', 'paused_system')),
  CONSTRAINT `chk_device_status_nonneg` CHECK (`monitored_seconds` >= 0 AND `screenshots_today` >= 0 AND `idle_seconds` >= 0 AND `active_input_seconds` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_activities` (
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `local_date` DATE NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `timezone` VARCHAR(64) NOT NULL,
  `device_name` VARCHAR(255) NOT NULL,
  `os` VARCHAR(128) NOT NULL,
  `monitored_seconds` INT NOT NULL DEFAULT 0,
  `manual_pause_seconds` INT NOT NULL DEFAULT 0,
  `system_pause_seconds` INT NOT NULL DEFAULT 0,
  `idle_seconds` INT NOT NULL DEFAULT 0,
  `active_input_seconds` INT NOT NULL DEFAULT 0,
  `screenshots_count` INT NOT NULL DEFAULT 0,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`, `device_id`, `local_date`),
  KEY `idx_daily_activities_date_user` (`local_date`, `user_id`),
  KEY `idx_daily_activities_org_date` (`organization_id`, `local_date`),
  KEY `idx_daily_activities_org_date_user_dev` (`organization_id`, `local_date`, `user_id`, `device_id`),
  KEY `idx_daily_activities_org_user_date_dev` (`organization_id`, `user_id`, `local_date`, `device_id`),
  CONSTRAINT `fk_daily_activities_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_daily_activities_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_daily_activities_nonneg` CHECK (`monitored_seconds` >= 0 AND `manual_pause_seconds` >= 0 AND `system_pause_seconds` >= 0 AND `idle_seconds` >= 0 AND `active_input_seconds` >= 0 AND `screenshots_count` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `time_segments` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `local_date` DATE NOT NULL,
  `type` VARCHAR(32) NOT NULL,
  `start_at` DATETIME(6) NOT NULL,
  `end_at` DATETIME(6) NULL,
  `duration_seconds` INT NOT NULL DEFAULT 0,
  `reason` TEXT NULL,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_time_segments_user_date_start` (`user_id`, `local_date`, `start_at`),
  KEY `idx_time_segments_local_date_start` (`local_date`, `start_at`),
  KEY `idx_time_segments_org_date_start` (`organization_id`, `local_date`, `start_at`),
  KEY `idx_time_segments_org_user_date_start` (`organization_id`, `user_id`, `local_date`, `start_at`),
  KEY `idx_time_segments_org_end_start` (`organization_id`, `end_at`, `start_at`),
  CONSTRAINT `fk_time_segments_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_time_segments_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_time_segments_type` CHECK (`type` IN ('monitoring', 'paused_manual', 'paused_system', 'idle')),
  CONSTRAINT `chk_time_segments_duration` CHECK (`duration_seconds` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `screenshots` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `device_name` VARCHAR(255) NOT NULL,
  `local_date` DATE NOT NULL,
  `storage_bucket` VARCHAR(64) NOT NULL DEFAULT 'screenshots',
  `storage_path` VARCHAR(512) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `captured_at` DATETIME(6) NOT NULL,
  `uploaded_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `monitor` INT NOT NULL DEFAULT 1,
  `status` VARCHAR(32) NOT NULL DEFAULT 'uploaded',
  `width` INT NULL,
  `height` INT NULL,
  `size_bytes` BIGINT NULL,
  `sha256` VARCHAR(128) NULL,
  `is_flagged` TINYINT(1) NOT NULL DEFAULT 0,
  `flagged_by` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_screenshots_storage_path` (`storage_path`),
  KEY `idx_screenshots_user_date_captured` (`user_id`, `local_date`, `captured_at`),
  KEY `idx_screenshots_captured_at` (`captured_at`),
  KEY `idx_screenshots_org_user_date` (`organization_id`, `user_id`, `local_date`),
  KEY `idx_screenshots_org_flagged` (`organization_id`, `is_flagged`),
  KEY `idx_screenshots_org_user_date_status_cap` (`organization_id`, `user_id`, `local_date`, `status`, `captured_at`),
  KEY `idx_screenshots_org_flag_captured` (`organization_id`, `is_flagged`, `captured_at`),
  KEY `idx_screenshots_org_status_size` (`organization_id`, `status`, `size_bytes`),
  CONSTRAINT `fk_screenshots_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_screenshots_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_screenshots_monitor` CHECK (`monitor` >= 1),
  CONSTRAINT `chk_screenshots_status` CHECK (`status` IN ('uploaded', 'queued', 'failed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_access_logs` (
  `id` CHAR(36) NOT NULL,
  `timestamp` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `admin_user_id` VARCHAR(128) NOT NULL,
  `admin_email` VARCHAR(255) NOT NULL,
  `action` VARCHAR(128) NOT NULL,
  `target_user_id` VARCHAR(128) NULL,
  `target_resource_id` VARCHAR(255) NULL,
  `details` TEXT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_admin_access_logs_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_audit_logs` (
  `id` CHAR(36) NOT NULL,
  `timestamp` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `actor_user_id` VARCHAR(128) NOT NULL,
  `actor_email` VARCHAR(255) NOT NULL,
  `actor_role` VARCHAR(32) NOT NULL,
  `organization_id` VARCHAR(128) NULL,
  `action` VARCHAR(128) NOT NULL,
  `target_id` VARCHAR(255) NULL,
  `details` TEXT NULL,
  `metadata` JSON NOT NULL DEFAULT '{}',
  PRIMARY KEY (`id`),
  KEY `idx_admin_audit_logs_ts` (`timestamp`),
  KEY `idx_admin_audit_logs_org_ts` (`organization_id`, `timestamp`),
  KEY `idx_admin_audit_logs_actor` (`actor_user_id`),
  CONSTRAINT `fk_admin_audit_logs_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_admin_audit_logs_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `retention_cleanup_logs` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NULL,
  `ran_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `triggered_by` VARCHAR(32) NOT NULL,
  `retention_days` INT NOT NULL,
  `cutoff_at` DATETIME(6) NOT NULL,
  `deleted_storage_count` INT NOT NULL DEFAULT 0,
  `deleted_db_count` INT NOT NULL DEFAULT 0,
  `error_message` TEXT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_retention_cleanup_logs_ran_at` (`ran_at`),
  KEY `idx_retention_cleanup_logs_org` (`organization_id`),
  CONSTRAINT `fk_retention_cleanup_logs_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_retention_triggered_by` CHECK (`triggered_by` IN ('cron', 'admin'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `internal_cron_config` (
  `key` VARCHAR(128) NOT NULL,
  `secret_value` TEXT NOT NULL,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `employee_audit_logs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `timestamp` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NULL,
  `device_name` VARCHAR(255) NULL,
  `action` VARCHAR(128) NOT NULL,
  `details` TEXT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_employee_audit_logs_timestamp` (`timestamp`),
  KEY `idx_employee_audit_logs_user_ts` (`user_id`, `timestamp`),
  KEY `idx_employee_audit_logs_org_ts` (`organization_id`, `timestamp`),
  KEY `idx_employee_audit_logs_org_action_ts` (`organization_id`, `action`, `timestamp`),
  CONSTRAINT `fk_employee_audit_logs_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_employee_audit_logs_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `usb_events` (
  `id` VARCHAR(191) NOT NULL,
  `timestamp` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `user_id` VARCHAR(128) NOT NULL,
  `organization_id` VARCHAR(128) NULL,
  `device_id` VARCHAR(128) NULL,
  `device_name` VARCHAR(255) NULL,
  `event_type` VARCHAR(32) NOT NULL,
  `drive_letter` VARCHAR(16) NULL,
  `volume_label` VARCHAR(255) NULL,
  `serial_number` VARCHAR(255) NULL,
  `size_bytes` BIGINT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_usb_events_timestamp` (`timestamp`),
  KEY `idx_usb_events_user_timestamp` (`user_id`, `timestamp`),
  KEY `idx_usb_events_org_timestamp` (`organization_id`, `timestamp`),
  KEY `idx_usb_events_org_type_ts` (`organization_id`, `event_type`, `timestamp`),
  CONSTRAINT `fk_usb_events_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_usb_events_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_usb_events_type` CHECK (`event_type` IN ('connected', 'disconnected'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `application_logs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL DEFAULT 'org_001',
  `user_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `local_date` DATE NOT NULL,
  `window_start` DATETIME(6) NOT NULL,
  `window_end` DATETIME(6) NOT NULL,
  `app_name` VARCHAR(255) NOT NULL,
  `window_title` TEXT NULL,
  `url` TEXT NULL,
  `duration_seconds` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_application_logs_user_date_window` (`user_id`, `local_date`, `window_start`),
  KEY `idx_application_logs_window_start` (`window_start`),
  KEY `idx_application_logs_date_user` (`local_date`, `user_id`),
  KEY `idx_application_logs_org_date_user` (`organization_id`, `local_date`, `user_id`),
  KEY `idx_application_logs_org_date_user_dur` (`organization_id`, `local_date`, `user_id`, `duration_seconds`),
  CONSTRAINT `fk_application_logs_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_application_logs_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_application_logs_duration` CHECK (`duration_seconds` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `live_screen_sessions` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `employee_id` VARCHAR(128) NOT NULL,
  `device_id` VARCHAR(128) NOT NULL,
  `admin_session` VARCHAR(128) NOT NULL,
  `employee_session` VARCHAR(128) NULL,
  `requester_email` VARCHAR(255) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
  `offer` LONGTEXT NULL,
  `answer` LONGTEXT NULL,
  `expires_at` DATETIME(6) NOT NULL,
  `viewer_until` DATETIME(6) NOT NULL,
  -- Emulates Postgres partial unique index WHERE status IN ('pending', 'approved')
  `active_lock_key` TINYINT AS (IF(`status` IN ('pending', 'approved'), 1, NULL)) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_live_screen_one_active` (`organization_id`, `employee_id`, `device_id`, `active_lock_key`),
  KEY `idx_live_screen_admin_session` (`admin_session`),
  KEY `idx_live_screen_employee_session` (`employee_session`),
  KEY `idx_live_screen_expires` (`expires_at`, `viewer_until`),
  CONSTRAINT `fk_live_screen_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_live_screen_employee` FOREIGN KEY (`employee_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_live_screen_admin_sess` FOREIGN KEY (`admin_session`) REFERENCES `user_sessions`(`token_hash`) ON DELETE CASCADE,
  CONSTRAINT `fk_live_screen_emp_sess` FOREIGN KEY (`employee_session`) REFERENCES `user_sessions`(`token_hash`) ON DELETE CASCADE,
  CONSTRAINT `chk_live_screen_status` CHECK (`status` IN ('pending', 'approved', 'declined', 'ended'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 4. WORK SCHEDULES, ATTENDANCE, BREAKS & LEAVE
-- ============================================================================

CREATE TABLE IF NOT EXISTS `organization_attendance_settings` (
  `organization_id` VARCHAR(128) NOT NULL,
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  `weekly_offs` JSON NOT NULL DEFAULT '["sun"]',
  `late_grace_minutes` INT NOT NULL DEFAULT 15,
  `early_departure_grace_minutes` INT NOT NULL DEFAULT 15,
  `overtime_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `overtime_min_minutes` INT NOT NULL DEFAULT 30,
  `half_day_threshold_minutes` INT NOT NULL DEFAULT 240,
  `auto_mark_missing_checkout_hours` INT NOT NULL DEFAULT 16,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`organization_id`),
  CONSTRAINT `fk_org_att_settings_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_org_att_settings_valid` CHECK (
    `late_grace_minutes` >= 0
    AND `early_departure_grace_minutes` >= 0
    AND `overtime_min_minutes` >= 0
    AND `half_day_threshold_minutes` >= 0
    AND `auto_mark_missing_checkout_hours` >= 1
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `work_shifts` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `start_time` TIME NOT NULL,
  `end_time` TIME NOT NULL,
  `scheduled_duration_minutes` INT NOT NULL,
  `break_duration_minutes` INT NOT NULL DEFAULT 60,
  `paid_break_minutes` INT NOT NULL DEFAULT 0,
  `unpaid_break_minutes` INT NOT NULL DEFAULT 60,
  `late_grace_minutes` INT NOT NULL DEFAULT 15,
  `early_departure_grace_minutes` INT NOT NULL DEFAULT 15,
  `working_days` JSON NOT NULL DEFAULT '["mon","tue","wed","thu","fri","sat"]',
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_work_shifts_org` (`organization_id`, `is_active`),
  KEY `idx_work_shifts_org_default` (`organization_id`, `is_default`, `is_active`),
  CONSTRAINT `fk_work_shifts_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_work_shifts_valid` CHECK (
    `scheduled_duration_minutes` > 0
    AND `break_duration_minutes` >= 0
    AND `paid_break_minutes` >= 0
    AND `unpaid_break_minutes` >= 0
    AND `late_grace_minutes` >= 0
    AND `early_departure_grace_minutes` >= 0
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `employee_shift_assignments` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `shift_id` CHAR(36) NOT NULL,
  `effective_from` DATE NOT NULL,
  `effective_to` DATE NULL,
  `assigned_by` VARCHAR(255) NULL,
  `notes` TEXT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_shift_assign_org_user` (`organization_id`, `user_id`, `effective_from`),
  KEY `idx_shift_assign_org_effective` (`organization_id`, `effective_from`, `effective_to`),
  KEY `idx_shift_assign_user_id` (`user_id`),
  KEY `idx_shift_assign_shift_id` (`shift_id`),
  CONSTRAINT `fk_shift_assign_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_shift_assign_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_shift_assign_shift` FOREIGN KEY (`shift_id`) REFERENCES `work_shifts`(`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_shift_assignment_dates` CHECK (`effective_to` IS NULL OR `effective_to` >= `effective_from`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `organization_holidays` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `holiday_date` DATE NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `holiday_type` VARCHAR(64) NOT NULL DEFAULT 'public',
  `is_optional` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_org_holidays_org_date` (`organization_id`, `holiday_date`),
  CONSTRAINT `fk_org_holidays_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attendance_records` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `attendance_date` DATE NOT NULL,
  `shift_id` CHAR(36) NULL,
  `shift_name_snapshot` VARCHAR(191) NULL,
  `scheduled_start_at` DATETIME(6) NULL,
  `scheduled_end_at` DATETIME(6) NULL,
  `scheduled_duration_minutes` INT NOT NULL DEFAULT 540,
  `scheduled_unpaid_break_minutes` INT NOT NULL DEFAULT 60,
  `check_in_at` DATETIME(6) NULL,
  `check_out_at` DATETIME(6) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'present',
  `is_late` TINYINT(1) NOT NULL DEFAULT 0,
  `late_minutes` INT NOT NULL DEFAULT 0,
  `is_early_departure` TINYINT(1) NOT NULL DEFAULT 0,
  `early_departure_minutes` INT NOT NULL DEFAULT 0,
  `gross_minutes` INT NOT NULL DEFAULT 0,
  `total_break_minutes` INT NOT NULL DEFAULT 0,
  `paid_break_minutes` INT NOT NULL DEFAULT 0,
  `unpaid_break_minutes` INT NOT NULL DEFAULT 0,
  `net_minutes` INT NOT NULL DEFAULT 0,
  `overtime_minutes` INT NOT NULL DEFAULT 0,
  `shortfall_minutes` INT NOT NULL DEFAULT 0,
  `is_manual_override` TINYINT(1) NOT NULL DEFAULT 0,
  `override_reason` TEXT NULL,
  `idempotency_key` VARCHAR(128) NULL,
  `updated_by` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_records_org_user_date` (`organization_id`, `user_id`, `attendance_date`),
  UNIQUE KEY `uq_attendance_records_idempotency` (`organization_id`, `user_id`, `idempotency_key`),
  KEY `idx_attendance_org_date` (`organization_id`, `attendance_date`),
  KEY `idx_attendance_user_date` (`user_id`, `attendance_date`),
  KEY `idx_attendance_org_date_status` (`organization_id`, `attendance_date`, `status`),
  KEY `idx_attendance_shift_id` (`shift_id`),
  KEY `idx_attendance_open_lookup` (`organization_id`, `user_id`, `attendance_date`, `check_out_at`),
  CONSTRAINT `fk_att_records_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_records_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_records_shift` FOREIGN KEY (`shift_id`) REFERENCES `work_shifts`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_attendance_records_nonneg` CHECK (
    (`check_out_at` IS NULL OR `check_in_at` IS NULL OR `check_out_at` >= `check_in_at`)
    AND `gross_minutes` >= 0
    AND `total_break_minutes` >= 0
    AND `paid_break_minutes` >= 0
    AND `unpaid_break_minutes` >= 0
    AND `net_minutes` >= 0
    AND `overtime_minutes` >= 0
    AND `shortfall_minutes` >= 0
    AND `late_minutes` >= 0
    AND `early_departure_minutes` >= 0
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attendance_audit_logs` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `attendance_record_id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `actor_user_id` VARCHAR(128) NOT NULL,
  `actor_email` VARCHAR(255) NOT NULL,
  `reason` TEXT NOT NULL,
  `previous_data` JSON NOT NULL DEFAULT '{}',
  `new_data` JSON NOT NULL DEFAULT '{}',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_attendance_audit_record_id` (`attendance_record_id`),
  KEY `idx_attendance_audit_org_created` (`organization_id`, `created_at`),
  CONSTRAINT `fk_att_audit_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_audit_record` FOREIGN KEY (`attendance_record_id`) REFERENCES `attendance_records`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `break_types` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `is_paid` TINYINT(1) NOT NULL DEFAULT 0,
  `max_duration_minutes` INT NOT NULL DEFAULT 60,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_break_types_org_code` (`organization_id`, `code`),
  CONSTRAINT `fk_break_types_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `break_sessions` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `attendance_record_id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `break_type_id` CHAR(36) NULL,
  `break_type_name` VARCHAR(191) NOT NULL,
  `is_paid` TINYINT(1) NOT NULL DEFAULT 0,
  `allowed_minutes` INT NOT NULL DEFAULT 0,
  `start_at` DATETIME(6) NOT NULL,
  `end_at` DATETIME(6) NULL,
  `duration_minutes` INT NOT NULL DEFAULT 0,
  `excess_minutes` INT NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  -- Emulates Postgres partial unique index WHERE end_at IS NULL
  `active_break_key` TINYINT AS (IF(`end_at` IS NULL, 1, NULL)) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_break_sessions_one_active` (`organization_id`, `user_id`, `active_break_key`),
  KEY `idx_break_sessions_attendance` (`attendance_record_id`),
  KEY `idx_break_sessions_org_user` (`organization_id`, `user_id`, `start_at`),
  KEY `idx_break_sessions_org_start` (`organization_id`, `start_at`),
  KEY `idx_break_sessions_org_att_open` (`organization_id`, `attendance_record_id`, `end_at`),
  KEY `idx_break_sessions_user_id` (`user_id`),
  CONSTRAINT `fk_break_sessions_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_break_sessions_att` FOREIGN KEY (`attendance_record_id`) REFERENCES `attendance_records`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_break_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_break_sessions_type` FOREIGN KEY (`break_type_id`) REFERENCES `break_types`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_break_sessions_valid_interval` CHECK (
    (`end_at` IS NULL OR `end_at` >= `start_at`)
    AND `duration_minutes` >= 0
    AND `excess_minutes` >= 0
    AND `allowed_minutes` >= 0
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_types` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `is_paid` TINYINT(1) NOT NULL DEFAULT 1,
  `default_annual_quota` DECIMAL(5,1) NOT NULL DEFAULT 12.0,
  `requires_approval` TINYINT(1) NOT NULL DEFAULT 1,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_types_org_code` (`organization_id`, `code`),
  CONSTRAINT `fk_leave_types_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_balances` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `leave_type_id` CHAR(36) NOT NULL,
  `year` INT NOT NULL,
  `allocated_days` DECIMAL(5,1) NOT NULL DEFAULT 0.0,
  `used_days` DECIMAL(5,1) NOT NULL DEFAULT 0.0,
  `pending_days` DECIMAL(5,1) NOT NULL DEFAULT 0.0,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_balances_key` (`organization_id`, `user_id`, `leave_type_id`, `year`),
  KEY `idx_leave_balances_org_year_user` (`organization_id`, `year`, `user_id`),
  KEY `idx_leave_balances_user_id` (`user_id`),
  KEY `idx_leave_balances_leave_type_id` (`leave_type_id`),
  CONSTRAINT `fk_leave_balances_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_leave_balances_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_leave_balances_type` FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_leave_balances_nonneg` CHECK (`allocated_days` >= 0 AND `used_days` >= 0 AND `pending_days` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_requests` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `leave_type_id` CHAR(36) NOT NULL,
  `leave_type_name` VARCHAR(191) NOT NULL,
  `from_date` DATE NOT NULL,
  `to_date` DATE NOT NULL,
  `is_half_day` TINYINT(1) NOT NULL DEFAULT 0,
  `half_day_period` VARCHAR(32) NULL,
  `total_days` DECIMAL(5,1) NOT NULL,
  `reason` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
  `reviewed_by` VARCHAR(255) NULL,
  `reviewed_at` DATETIME(6) NULL,
  `remarks` TEXT NULL,
  `applied_by` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_leave_requests_org_status` (`organization_id`, `status`, `from_date`),
  KEY `idx_leave_requests_org_user_status_dates` (`organization_id`, `user_id`, `status`, `from_date`, `to_date`),
  KEY `idx_leave_requests_org_created` (`organization_id`, `created_at`),
  KEY `idx_leave_requests_org_user_created` (`organization_id`, `user_id`, `created_at`),
  KEY `idx_leave_requests_org_status_dates` (`organization_id`, `status`, `from_date`, `to_date`),
  KEY `idx_leave_requests_user_id` (`user_id`),
  KEY `idx_leave_requests_leave_type_id` (`leave_type_id`),
  CONSTRAINT `fk_leave_requests_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_leave_requests_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_leave_requests_type` FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_leave_dates` CHECK (`to_date` >= `from_date`),
  CONSTRAINT `chk_leave_requests_valid` CHECK (
    `total_days` > 0
    AND `status` IN ('pending', 'approved', 'rejected', 'cancelled')
    AND (`is_half_day` = 0 OR `from_date` = `to_date`)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 5. INTERNAL CHAT, FILE SHARING, MODERATION & WEBRTC CALLS
-- ============================================================================

CREATE TABLE IF NOT EXISTS `chat_conversations` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `type` VARCHAR(16) NOT NULL,
  `name` VARCHAR(255) NULL,
  `description` TEXT NULL,
  `avatar_url` TEXT NULL,
  `direct_pair_key` VARCHAR(320) NULL,
  `created_by` VARCHAR(255) NULL,
  `archived_at` DATETIME(6) NULL,
  `last_message_at` DATETIME(6) NULL,
  `last_message_preview` TEXT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  -- Emulates Postgres partial unique index WHERE type = 'direct' AND direct_pair_key IS NOT NULL
  `direct_lock_key` VARCHAR(320) AS (IF(`type` = 'direct', `direct_pair_key`, NULL)) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_conversations_direct_pair` (`organization_id`, `direct_lock_key`),
  KEY `idx_chat_conversations_org_last_msg` (`organization_id`, `last_message_at`),
  KEY `idx_chat_conversations_org_type_created` (`organization_id`, `type`, `created_at`),
  CONSTRAINT `fk_chat_conversations_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_conversations_type` CHECK (`type` IN ('direct', 'group'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_conversation_members` (
  `id` CHAR(36) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `employee_email` VARCHAR(255) NOT NULL,
  `role` VARCHAR(32) NOT NULL DEFAULT 'member',
  `joined_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `removed_at` DATETIME(6) NULL,
  `muted_until` DATETIME(6) NULL,
  `pinned_at` DATETIME(6) NULL,
  `last_read_at` DATETIME(6) NULL,
  `mark_unread` TINYINT(1) NOT NULL DEFAULT 0,
  `notification_pref` VARCHAR(32) NOT NULL DEFAULT 'all',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_conv_members` (`conversation_id`, `employee_email`),
  KEY `idx_chat_conv_members_emp_org` (`employee_email`, `organization_id`, `removed_at`),
  KEY `idx_chat_conv_members_org_email` (`organization_id`, `employee_email`, `removed_at`),
  KEY `idx_chat_conv_members_org_conv` (`organization_id`, `conversation_id`, `removed_at`),
  CONSTRAINT `fk_chat_members_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_members_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_members_role` CHECK (`role` IN ('owner', 'admin', 'member')),
  CONSTRAINT `chk_chat_members_notif` CHECK (`notification_pref` IN ('all', 'mentions', 'none'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_messages` (
  `id` CHAR(36) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `sender_email` VARCHAR(255) NOT NULL,
  `client_message_id` VARCHAR(128) NOT NULL,
  `content` LONGTEXT NOT NULL,
  `message_type` VARCHAR(32) NOT NULL DEFAULT 'text',
  `reply_to_id` CHAR(36) NULL,
  `forwarded_from_id` CHAR(36) NULL,
  `mentions` JSON NOT NULL DEFAULT '[]',
  `is_pinned` TINYINT(1) NOT NULL DEFAULT 0,
  `is_announcement` TINYINT(1) NOT NULL DEFAULT 0,
  `edited_at` DATETIME(6) NULL,
  `deleted_at` DATETIME(6) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_messages_client_dedup` (`conversation_id`, `sender_email`, `client_message_id`),
  KEY `idx_chat_messages_conv_created` (`conversation_id`, `created_at`),
  KEY `idx_chat_messages_org_created` (`organization_id`, `created_at`),
  KEY `idx_chat_messages_org_sender_created` (`organization_id`, `sender_email`, `created_at`),
  KEY `idx_chat_messages_org_conv_created` (`organization_id`, `conversation_id`, `created_at`),
  KEY `idx_chat_messages_org_conv_del_created` (`organization_id`, `conversation_id`, `deleted_at`, `created_at`),
  KEY `idx_chat_messages_reply_to` (`reply_to_id`),
  KEY `idx_chat_messages_forwarded_from` (`forwarded_from_id`),
  CONSTRAINT `fk_chat_messages_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_messages_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_messages_reply` FOREIGN KEY (`reply_to_id`) REFERENCES `chat_messages`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_chat_messages_forward` FOREIGN KEY (`forwarded_from_id`) REFERENCES `chat_messages`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_chat_messages_type` CHECK (`message_type` IN ('text', 'file', 'system', 'announcement'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_message_attachments` (
  `id` CHAR(36) NOT NULL,
  `message_id` CHAR(36) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `uploader_email` VARCHAR(255) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_size` BIGINT NOT NULL,
  `mime_type` VARCHAR(191) NOT NULL,
  `file_ext` VARCHAR(32) NOT NULL,
  `storage_path` VARCHAR(512) NOT NULL,
  `thumbnail_path` VARCHAR(512) NULL,
  `checksum` VARCHAR(128) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_chat_attachments_conv_created` (`conversation_id`, `created_at`),
  KEY `idx_chat_attachments_org_created` (`organization_id`, `created_at`),
  KEY `idx_chat_attachments_msg_org` (`message_id`, `organization_id`),
  KEY `idx_chat_attachments_org_uploader_created` (`organization_id`, `uploader_email`, `created_at`),
  CONSTRAINT `fk_chat_att_msg` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_att_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_att_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_att_size` CHECK (`file_size` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_message_reactions` (
  `id` CHAR(36) NOT NULL,
  `message_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `employee_email` VARCHAR(255) NOT NULL,
  `emoji` VARCHAR(32) NOT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_reactions_unique` (`message_id`, `employee_email`, `emoji`),
  CONSTRAINT `fk_chat_reactions_msg` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_reactions_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_message_receipts` (
  `id` CHAR(36) NOT NULL,
  `message_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `employee_email` VARCHAR(255) NOT NULL,
  `delivered_at` DATETIME(6) NULL,
  `read_at` DATETIME(6) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_receipts_unique` (`message_id`, `employee_email`),
  CONSTRAINT `fk_chat_receipts_msg` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_receipts_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_user_presence` (
  `employee_email` VARCHAR(255) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'offline',
  `last_seen_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `typing_conversation_id` CHAR(36) NULL,
  `typing_at` DATETIME(6) NULL,
  PRIMARY KEY (`employee_email`),
  KEY `idx_chat_presence_org` (`organization_id`, `status`),
  KEY `idx_chat_presence_typing_conv` (`typing_conversation_id`),
  CONSTRAINT `fk_chat_presence_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_presence_typing_conv` FOREIGN KEY (`typing_conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_chat_presence_status` CHECK (`status` IN ('online', 'away', 'offline'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_org_settings` (
  `organization_id` VARCHAR(128) NOT NULL,
  `chat_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_group_creation` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_file_sharing` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_calls` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_video_calls` TINYINT(1) NOT NULL DEFAULT 1,
  `max_file_size_bytes` BIGINT NOT NULL DEFAULT 26214400,
  `allowed_file_types` JSON NOT NULL DEFAULT '["jpg","jpeg","png","webp","pdf","doc","docx","txt","xls","xlsx","csv","ppt","pptx","zip","mp3","wav","mp4"]',
  `message_retention_days` INT NOT NULL DEFAULT 365,
  `allow_after_hours` TINYINT(1) NOT NULL DEFAULT 1,
  `notification_policy` VARCHAR(32) NOT NULL DEFAULT 'all',
  `moderation_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`organization_id`),
  CONSTRAINT `fk_chat_org_settings_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_org_notif_policy` CHECK (`notification_policy` IN ('all', 'mentions_only', 'disabled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_employee_permissions` (
  `employee_email` VARCHAR(255) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `chat_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `can_create_groups` TINYINT(1) NOT NULL DEFAULT 1,
  `can_share_files` TINYINT(1) NOT NULL DEFAULT 1,
  `can_make_calls` TINYINT(1) NOT NULL DEFAULT 1,
  `dnd_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `show_previews` TINYINT(1) NOT NULL DEFAULT 1,
  `sound_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`employee_email`),
  KEY `idx_chat_emp_perms_org` (`organization_id`),
  CONSTRAINT `fk_chat_emp_perms_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_reported_messages` (
  `id` CHAR(36) NOT NULL,
  `message_id` CHAR(36) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `reported_by` VARCHAR(255) NOT NULL,
  `reason` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'open',
  `reviewed_by` VARCHAR(255) NULL,
  `reviewed_at` DATETIME(6) NULL,
  `message_snapshot` LONGTEXT NULL,
  `message_sender_email` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_chat_reported_org_status` (`organization_id`, `status`, `created_at`),
  KEY `idx_chat_reported_org_created` (`organization_id`, `created_at`),
  KEY `idx_chat_reported_message_id` (`message_id`),
  KEY `idx_chat_reported_conversation_id` (`conversation_id`),
  CONSTRAINT `fk_chat_reported_msg` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_reported_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_reported_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_reported_status` CHECK (`status` IN ('open', 'reviewed', 'dismissed', 'action_taken'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_audit_events` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `actor_email` VARCHAR(255) NULL,
  `action` VARCHAR(128) NOT NULL,
  `target_type` VARCHAR(64) NOT NULL,
  `target_id` VARCHAR(255) NOT NULL,
  `metadata` JSON NOT NULL DEFAULT '{}',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_chat_audit_events_org_created` (`organization_id`, `created_at`),
  CONSTRAINT `fk_chat_audit_events_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_calls` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `call_type` VARCHAR(16) NOT NULL DEFAULT 'audio',
  `mode` VARCHAR(16) NOT NULL DEFAULT 'direct',
  `status` VARCHAR(32) NOT NULL DEFAULT 'ringing',
  `initiated_by` VARCHAR(255) NOT NULL,
  `started_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `connected_at` DATETIME(6) NULL,
  `ended_at` DATETIME(6) NULL,
  `end_reason` VARCHAR(128) NULL,
  `peak_participants` INT NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  -- Emulates Postgres partial unique index WHERE status IN ('ringing', 'active')
  `active_call_key` TINYINT AS (IF(`status` IN ('ringing', 'active'), 1, NULL)) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_calls_one_active` (`conversation_id`, `active_call_key`),
  KEY `idx_chat_calls_org_status` (`organization_id`, `status`, `created_at`),
  KEY `idx_chat_calls_conv_created` (`conversation_id`, `created_at`),
  KEY `idx_chat_calls_org_completed` (`organization_id`, `status`, `ended_at`, `created_at`),
  CONSTRAINT `fk_chat_calls_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_calls_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_calls_type` CHECK (`call_type` IN ('audio', 'video')),
  CONSTRAINT `chk_chat_calls_mode` CHECK (`mode` IN ('direct', 'group')),
  CONSTRAINT `chk_chat_calls_status` CHECK (`status` IN ('ringing', 'active', 'ended', 'missed', 'declined')),
  CONSTRAINT `chk_chat_calls_peak` CHECK (`peak_participants` >= 1),
  CONSTRAINT `chk_chat_calls_timestamps` CHECK (`ended_at` IS NULL OR `ended_at` >= `started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_call_participants` (
  `id` CHAR(36) NOT NULL,
  `call_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `employee_email` VARCHAR(255) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'ringing',
  `audio_muted` TINYINT(1) NOT NULL DEFAULT 0,
  `video_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `screen_sharing` TINYINT(1) NOT NULL DEFAULT 0,
  `joined_at` DATETIME(6) NULL,
  `left_at` DATETIME(6) NULL,
  `last_heartbeat_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_call_participants` (`call_id`, `employee_email`),
  KEY `idx_chat_call_parts_org_emp_status` (`organization_id`, `employee_email`, `status`),
  KEY `idx_chat_call_parts_call_status` (`call_id`, `status`),
  KEY `idx_chat_call_parts_org_call_created` (`organization_id`, `call_id`, `created_at`),
  CONSTRAINT `fk_chat_call_parts_call` FOREIGN KEY (`call_id`) REFERENCES `chat_calls`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_call_parts_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_call_parts_status` CHECK (`status` IN ('ringing', 'joined', 'declined', 'left', 'missed')),
  CONSTRAINT `chk_chat_call_parts_timestamps` CHECK (`left_at` IS NULL OR `joined_at` IS NULL OR `left_at` >= `joined_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_call_signals` (
  `id` CHAR(36) NOT NULL,
  `call_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `from_email` VARCHAR(255) NOT NULL,
  `to_email` VARCHAR(255) NOT NULL,
  `signal_type` VARCHAR(32) NOT NULL,
  `payload` JSON NOT NULL DEFAULT '{}',
  `consumed_at` DATETIME(6) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_chat_call_signals_pending` (`call_id`, `to_email`, `consumed_at`, `created_at`),
  KEY `idx_chat_call_signals_cleanup` (`created_at`),
  KEY `idx_chat_call_signals_org_sender` (`organization_id`, `from_email`, `created_at`),
  KEY `idx_chat_call_signals_consumed_at` (`consumed_at`),
  CONSTRAINT `fk_chat_call_signals_call` FOREIGN KEY (`call_id`) REFERENCES `chat_calls`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_call_signals_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_call_signals_type` CHECK (`signal_type` IN ('offer', 'answer', 'ice', 'renegotiate'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chat_pending_uploads` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `conversation_id` CHAR(36) NOT NULL,
  `uploader_email` VARCHAR(255) NOT NULL,
  `purpose` VARCHAR(32) NOT NULL DEFAULT 'attachment',
  `client_message_id` VARCHAR(128) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_size` BIGINT NOT NULL,
  `mime_type` VARCHAR(191) NOT NULL,
  `file_ext` VARCHAR(32) NOT NULL,
  `storage_path` VARCHAR(512) NOT NULL,
  `caption` TEXT NOT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `expires_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chat_pending_uploads_path` (`storage_path`),
  KEY `idx_chat_pending_uploads_expires` (`expires_at`),
  KEY `idx_chat_pending_uploads_org_uploader` (`organization_id`, `uploader_email`, `created_at`),
  KEY `idx_chat_pending_uploads_conversation` (`conversation_id`),
  CONSTRAINT `fk_chat_pending_uploads_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_chat_pending_uploads_conv` FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_chat_pending_purpose` CHECK (`purpose` IN ('attachment', 'group_avatar')),
  CONSTRAINT `chk_chat_pending_size` CHECK (`file_size` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 6. HIERARCHICAL TEAMS & ALERT RULES
-- ============================================================================

CREATE TABLE IF NOT EXISTS `teams` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `code` VARCHAR(128) NULL,
  `description` TEXT NULL,
  `parent_team_id` CHAR(36) NULL,
  `manager_user_id` VARCHAR(128) NULL,
  `default_shift_id` CHAR(36) NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_teams_org_code` (`organization_id`, `code`),
  KEY `idx_teams_org_parent` (`organization_id`, `parent_team_id`, `name`),
  KEY `idx_teams_org_name` (`organization_id`, `name`),
  KEY `idx_teams_org_manager` (`organization_id`, `manager_user_id`),
  KEY `idx_teams_parent_id` (`parent_team_id`),
  KEY `idx_teams_default_shift` (`default_shift_id`),
  KEY `idx_teams_manager_user_id` (`manager_user_id`),
  CONSTRAINT `fk_teams_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_teams_parent` FOREIGN KEY (`parent_team_id`) REFERENCES `teams`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_teams_manager` FOREIGN KEY (`manager_user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE SET NULL,
  CONSTRAINT `fk_teams_default_shift` FOREIGN KEY (`default_shift_id`) REFERENCES `work_shifts`(`id`) ON DELETE SET NULL,
  -- Note: self-parent & cycle checks are enforced by 002_triggers.sql and the API layer
  -- because MariaDB disallows CHECK constraints on columns referenced by ON DELETE SET NULL FKs.
  CONSTRAINT `chk_teams_name_nonempty` CHECK (CHAR_LENGTH(TRIM(`name`)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `team_members` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `team_id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `assigned_by` VARCHAR(255) NULL,
  `assigned_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_team_members_org_user` (`organization_id`, `user_id`),
  KEY `idx_team_members_org_team` (`organization_id`, `team_id`),
  KEY `idx_team_members_team_id` (`team_id`),
  KEY `idx_team_members_user_id` (`user_id`),
  CONSTRAINT `fk_team_members_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_team_members_team` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_team_members_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `team_tracking_settings` (
  `team_id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `inherit_from_parent` TINYINT(1) NOT NULL DEFAULT 1,
  `screenshot_tracking` TINYINT(1) NULL,
  `screenshot_interval_seconds` INT NULL,
  `activity_tracking` TINYINT(1) NULL,
  `website_tracking` TINYINT(1) NULL,
  `inactivity_tracking` TINYINT(1) NULL,
  `break_tracking` TINYINT(1) NULL,
  `alert_monitoring` TINYINT(1) NULL,
  `updated_by` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`team_id`),
  KEY `idx_team_tracking_settings_org` (`organization_id`),
  CONSTRAINT `fk_team_tracking_team` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_team_tracking_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_tts_interval` CHECK (`screenshot_interval_seconds` IS NULL OR `screenshot_interval_seconds` BETWEEN 30 AND 3600)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_rules` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `rule_type` VARCHAR(32) NOT NULL,
  `scope_type` VARCHAR(32) NOT NULL DEFAULT 'selected_teams',
  `include_child_teams` TINYINT(1) NOT NULL DEFAULT 0,
  `in_app_notification` TINYINT(1) NOT NULL DEFAULT 1,
  `email_notification` TINYINT(1) NOT NULL DEFAULT 1,
  `cooldown_minutes` INT NOT NULL DEFAULT 30,
  `priority` INT NOT NULL DEFAULT 100,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `max_duration_value` INT NULL,
  `duration_unit` VARCHAR(16) NULL,
  `grace_period_minutes` INT NOT NULL DEFAULT 0,
  `use_shift_break_policy` TINYINT(1) NOT NULL DEFAULT 0,
  `default_match_type` VARCHAR(32) NULL,
  `created_by` VARCHAR(255) NULL,
  `updated_by` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_alert_rules_org_type_active` (`organization_id`, `rule_type`, `is_active`),
  KEY `idx_alert_rules_org_updated` (`organization_id`, `updated_at`),
  KEY `idx_alert_rules_org_active_updated` (`organization_id`, `is_active`, `updated_at`),
  CONSTRAINT `fk_alert_rules_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_alert_rules_type` CHECK (`rule_type` IN ('overtime_break', 'inactivity', 'restricted_website', 'job_portal')),
  CONSTRAINT `chk_alert_rules_scope` CHECK (`scope_type` IN ('all_teams', 'selected_teams')),
  CONSTRAINT `chk_alert_rules_cooldown` CHECK (`cooldown_minutes` BETWEEN 0 AND 1440),
  CONSTRAINT `chk_alert_rules_priority` CHECK (`priority` BETWEEN 1 AND 1000),
  CONSTRAINT `chk_alert_rules_max_dur` CHECK (`max_duration_value` IS NULL OR `max_duration_value` > 0),
  CONSTRAINT `chk_alert_rules_dur_unit` CHECK (`duration_unit` IS NULL OR `duration_unit` IN ('minutes', 'hours')),
  CONSTRAINT `chk_alert_rules_grace` CHECK (`grace_period_minutes` BETWEEN 0 AND 240),
  CONSTRAINT `chk_alert_rules_match_type` CHECK (`default_match_type` IS NULL OR `default_match_type` IN ('exact_domain', 'domain_and_subdomains', 'specific_url_path')),
  CONSTRAINT `chk_alert_rules_name_nonempty` CHECK (CHAR_LENGTH(TRIM(`name`)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_rule_teams` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `rule_id` CHAR(36) NOT NULL,
  `team_id` CHAR(36) NOT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_alert_rule_teams_rule_team` (`rule_id`, `team_id`),
  KEY `idx_alert_rule_teams_org_team` (`organization_id`, `team_id`),
  KEY `idx_alert_rule_teams_rule` (`rule_id`),
  KEY `idx_alert_rule_teams_team` (`team_id`),
  CONSTRAINT `fk_alert_rule_teams_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_teams_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_teams_team` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_rule_websites` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `rule_id` CHAR(36) NOT NULL,
  `website_name` VARCHAR(255) NULL,
  `url_pattern` VARCHAR(255) NOT NULL,
  `match_type` VARCHAR(32) NOT NULL DEFAULT 'domain_and_subdomains',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_alert_rule_websites_rule_pattern` (`rule_id`, `url_pattern`, `match_type`),
  KEY `idx_alert_rule_websites_org_rule` (`organization_id`, `rule_id`),
  KEY `idx_alert_rule_websites_rule` (`rule_id`),
  CONSTRAINT `fk_alert_rule_websites_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_websites_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_alert_rule_websites_match` CHECK (`match_type` IN ('exact_domain', 'domain_and_subdomains', 'specific_url_path'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_rule_recipients` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `rule_id` CHAR(36) NOT NULL,
  `recipient_type` VARCHAR(32) NOT NULL,
  `user_id` VARCHAR(128) NULL,
  `email` VARCHAR(255) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `idx_alert_rule_recipients_org_rule` (`organization_id`, `rule_id`),
  KEY `idx_alert_rule_recipients_rule` (`rule_id`),
  KEY `idx_alert_rule_recipients_user` (`user_id`),
  CONSTRAINT `fk_alert_rule_recipients_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_recipients_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_recipients_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_alert_rule_recipients_type` CHECK (`recipient_type` IN ('org_admin', 'team_manager', 'hr_user', 'custom_email'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_rule_exceptions` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `rule_id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(128) NOT NULL,
  `reason` TEXT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_alert_rule_exceptions_rule_user` (`rule_id`, `user_id`),
  KEY `idx_alert_rule_exceptions_org_user` (`organization_id`, `user_id`),
  KEY `idx_alert_rule_exceptions_rule` (`rule_id`),
  KEY `idx_alert_rule_exceptions_user` (`user_id`),
  CONSTRAINT `fk_alert_rule_exceptions_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_exceptions_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_rule_exceptions_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_logs` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `rule_id` CHAR(36) NULL,
  `rule_name_snapshot` VARCHAR(255) NOT NULL,
  `rule_type` VARCHAR(32) NOT NULL,
  `event_classification` VARCHAR(32) NOT NULL DEFAULT 'policy_alert',
  `user_id` VARCHAR(128) NOT NULL,
  `employee_name_snapshot` VARCHAR(255) NOT NULL,
  `employee_email_snapshot` VARCHAR(255) NOT NULL,
  `employee_code_snapshot` VARCHAR(128) NULL,
  `team_id` CHAR(36) NULL,
  `team_name_snapshot` VARCHAR(191) NULL,
  `local_date` DATE NOT NULL,
  `triggered_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `session_key` VARCHAR(255) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `details` TEXT NOT NULL,
  `matched_url` TEXT NULL,
  `matched_domain` VARCHAR(255) NULL,
  `app_name` VARCHAR(255) NULL,
  `duration_seconds` INT NULL,
  `allowed_seconds` INT NULL,
  `exceeded_seconds` INT NULL,
  `notification_status` VARCHAR(32) NOT NULL DEFAULT 'pending',
  `review_status` VARCHAR(32) NOT NULL DEFAULT 'open',
  `reviewed_by` VARCHAR(255) NULL,
  `reviewed_at` DATETIME(6) NULL,
  `resolved_by` VARCHAR(255) NULL,
  `resolved_at` DATETIME(6) NULL,
  `resolution_notes` TEXT NULL,
  `metadata` JSON NOT NULL DEFAULT '{}',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_alert_logs_org_session_key` (`organization_id`, `session_key`),
  KEY `idx_alert_logs_org_triggered` (`organization_id`, `triggered_at`),
  KEY `idx_alert_logs_org_date_type` (`organization_id`, `local_date`, `rule_type`),
  KEY `idx_alert_logs_org_team_triggered` (`organization_id`, `team_id`, `triggered_at`),
  KEY `idx_alert_logs_org_user_triggered` (`organization_id`, `user_id`, `triggered_at`),
  KEY `idx_alert_logs_org_review_triggered` (`organization_id`, `review_status`, `triggered_at`),
  KEY `idx_alert_logs_org_rule_triggered` (`organization_id`, `rule_id`, `triggered_at`),
  KEY `idx_alert_logs_rule_id` (`rule_id`),
  KEY `idx_alert_logs_user_id` (`user_id`),
  KEY `idx_alert_logs_team_id` (`team_id`),
  CONSTRAINT `fk_alert_logs_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_logs_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_alert_logs_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_logs_team` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_alert_logs_rule_type` CHECK (`rule_type` IN ('overtime_break', 'inactivity', 'restricted_website', 'job_portal')),
  CONSTRAINT `chk_alert_logs_class` CHECK (`event_classification` IN ('policy_alert', 'policy_event')),
  CONSTRAINT `chk_alert_logs_dur` CHECK (
    (`duration_seconds` IS NULL OR `duration_seconds` >= 0)
    AND (`allowed_seconds` IS NULL OR `allowed_seconds` >= 0)
    AND (`exceeded_seconds` IS NULL OR `exceeded_seconds` >= 0)
  ),
  CONSTRAINT `chk_alert_logs_notif_status` CHECK (`notification_status` IN ('pending', 'sent', 'partial', 'failed', 'skipped', 'in_app_only')),
  CONSTRAINT `chk_alert_logs_review_status` CHECK (`review_status` IN ('open', 'reviewed', 'resolved'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_notification_logs` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(128) NOT NULL,
  `alert_log_id` CHAR(36) NOT NULL,
  `rule_id` CHAR(36) NULL,
  `user_id` VARCHAR(128) NULL,
  `channel` VARCHAR(16) NOT NULL DEFAULT 'email',
  `recipient_email` VARCHAR(255) NOT NULL,
  `recipient_type` VARCHAR(32) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'queued',
  `attempt_count` INT NOT NULL DEFAULT 0,
  `last_error` TEXT NULL,
  `provider_message_id` VARCHAR(255) NULL,
  `subject` VARCHAR(512) NULL,
  `sent_at` DATETIME(6) NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_alert_notif_logs_dedupe` (`alert_log_id`, `channel`, `recipient_email`),
  KEY `idx_alert_notif_logs_cooldown` (`organization_id`, `rule_id`, `user_id`, `status`, `created_at`),
  KEY `idx_alert_notif_logs_alert` (`alert_log_id`),
  KEY `idx_alert_notif_logs_rule` (`rule_id`),
  KEY `idx_alert_notif_logs_user` (`user_id`),
  CONSTRAINT `fk_alert_notif_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_notif_alert` FOREIGN KEY (`alert_log_id`) REFERENCES `alert_logs`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_alert_notif_rule` FOREIGN KEY (`rule_id`) REFERENCES `alert_rules`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_alert_notif_user` FOREIGN KEY (`user_id`) REFERENCES `approved_users`(`user_id`) ON DELETE SET NULL,
  CONSTRAINT `chk_alert_notif_channel` CHECK (`channel` IN ('email', 'in_app')),
  CONSTRAINT `chk_alert_notif_status` CHECK (`status` IN ('queued', 'sent', 'failed', 'skipped_cooldown', 'skipped_unconfigured', 'skipped_duplicate')),
  CONSTRAINT `chk_alert_notif_attempts` CHECK (`attempt_count` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
