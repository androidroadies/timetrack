// Auto-generated from database/mariadb/001_schema.sql — do not hand-edit.
export interface TableMeta {
  pk: string[];
  autoUuid: boolean;
  cols: string[];
  booleans: string[];
  jsons: string[];
  datetimes: string[];
  dates: string[];
  numbers: string[];
  virtuals: string[];
  uniques: Array<{ name: string; cols: string[] }>;
  fks: Array<{ name: string; col: string; refTable: string; refCol: string }>;
}

export const SCHEMA_META: Record<string, TableMeta> = {
  "organizations": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "name",
      "slug",
      "logo_url",
      "status",
      "storage_provider",
      "storage_config",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [
      "storage_config"
    ],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_organizations_slug",
        "cols": [
          "slug"
        ]
      }
    ],
    "fks": []
  },
  "workspace_settings": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "organization_id",
      "version",
      "screenshot_interval_seconds",
      "screenshot_quality",
      "screenshot_max_width",
      "working_hours_start",
      "working_hours_end",
      "working_days",
      "enforce_working_hours",
      "sync_interval_seconds",
      "retention_days",
      "local_queue_max_mb",
      "local_queue_retention_days",
      "sensitive_app_exclusions",
      "timezone",
      "idle_timeout_seconds",
      "blocked_urls",
      "updated_at"
    ],
    "booleans": [
      "enforce_working_hours"
    ],
    "jsons": [
      "working_days",
      "sensitive_app_exclusions",
      "blocked_urls"
    ],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "id",
      "version",
      "screenshot_interval_seconds",
      "screenshot_quality",
      "screenshot_max_width",
      "sync_interval_seconds",
      "retention_days",
      "local_queue_max_mb",
      "local_queue_retention_days",
      "idle_timeout_seconds"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_workspace_settings_org",
        "cols": [
          "organization_id"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_workspace_settings_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "approved_users": {
    "pk": [
      "user_id"
    ],
    "autoUuid": false,
    "cols": [
      "user_id",
      "organization_id",
      "name",
      "email",
      "employee_code",
      "department",
      "role",
      "status",
      "is_hr",
      "password_hash",
      "password_salt",
      "last_login_at",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "is_hr"
    ],
    "jsons": [],
    "datetimes": [
      "last_login_at",
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_approved_users_email",
        "cols": [
          "email"
        ]
      },
      {
        "name": "uq_approved_users_org_employee_code",
        "cols": [
          "organization_id",
          "employee_code"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_approved_users_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "user_sessions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "user_id",
      "organization_id",
      "token_hash",
      "client_type",
      "device_id",
      "device_name",
      "expires_at",
      "revoked_at",
      "last_seen_at",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "expires_at",
      "revoked_at",
      "last_seen_at",
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_user_sessions_token_hash",
        "cols": [
          "token_hash"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_user_sessions_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_user_sessions_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "admin_login_limits": {
    "pk": [
      "key_hash"
    ],
    "autoUuid": false,
    "cols": [
      "key_hash",
      "window_started_at",
      "attempts"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "window_started_at"
    ],
    "dates": [],
    "numbers": [
      "attempts"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": []
  },
  "attendance_sessions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "device_id",
      "device_name",
      "os",
      "local_date",
      "checked_in_at",
      "checked_out_at",
      "status",
      "monitored_seconds",
      "break_seconds",
      "system_pause_seconds",
      "notes",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "checked_in_at",
      "checked_out_at",
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "monitored_seconds",
      "break_seconds",
      "system_pause_seconds"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_attendance_sessions_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_attendance_sessions_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "device_status": {
    "pk": [
      "user_id",
      "device_id"
    ],
    "autoUuid": false,
    "cols": [
      "user_id",
      "device_id",
      "organization_id",
      "device_name",
      "os",
      "status",
      "last_seen",
      "last_screenshot",
      "monitored_seconds",
      "screenshots_today",
      "idle_seconds",
      "is_idle",
      "active_input_seconds",
      "last_input_at",
      "local_date",
      "updated_at"
    ],
    "booleans": [
      "is_idle"
    ],
    "jsons": [],
    "datetimes": [
      "last_seen",
      "last_screenshot",
      "last_input_at",
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "monitored_seconds",
      "screenshots_today",
      "idle_seconds",
      "active_input_seconds"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_device_status_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_device_status_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "daily_activities": {
    "pk": [
      "user_id",
      "device_id",
      "local_date"
    ],
    "autoUuid": false,
    "cols": [
      "user_id",
      "device_id",
      "local_date",
      "organization_id",
      "timezone",
      "device_name",
      "os",
      "monitored_seconds",
      "manual_pause_seconds",
      "system_pause_seconds",
      "idle_seconds",
      "active_input_seconds",
      "screenshots_count",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "monitored_seconds",
      "manual_pause_seconds",
      "system_pause_seconds",
      "idle_seconds",
      "active_input_seconds",
      "screenshots_count"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_daily_activities_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_daily_activities_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "time_segments": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "device_id",
      "local_date",
      "type",
      "start_at",
      "end_at",
      "duration_seconds",
      "reason",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "start_at",
      "end_at",
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "duration_seconds"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_time_segments_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_time_segments_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "screenshots": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "device_id",
      "device_name",
      "local_date",
      "storage_bucket",
      "storage_path",
      "file_name",
      "captured_at",
      "uploaded_at",
      "monitor",
      "status",
      "width",
      "height",
      "size_bytes",
      "sha256",
      "is_flagged",
      "flagged_by"
    ],
    "booleans": [
      "is_flagged"
    ],
    "jsons": [],
    "datetimes": [
      "captured_at",
      "uploaded_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "monitor",
      "width",
      "height",
      "size_bytes"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_screenshots_storage_path",
        "cols": [
          "storage_path"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_screenshots_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_screenshots_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "admin_access_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "timestamp",
      "admin_user_id",
      "admin_email",
      "action",
      "target_user_id",
      "target_resource_id",
      "details"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "timestamp"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": []
  },
  "admin_audit_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "timestamp",
      "actor_user_id",
      "actor_email",
      "actor_role",
      "organization_id",
      "action",
      "target_id",
      "details",
      "metadata"
    ],
    "booleans": [],
    "jsons": [
      "metadata"
    ],
    "datetimes": [
      "timestamp"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_admin_audit_logs_actor",
        "col": "actor_user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_admin_audit_logs_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "retention_cleanup_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "ran_at",
      "triggered_by",
      "retention_days",
      "cutoff_at",
      "deleted_storage_count",
      "deleted_db_count",
      "error_message"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "ran_at",
      "cutoff_at"
    ],
    "dates": [],
    "numbers": [
      "retention_days",
      "deleted_storage_count",
      "deleted_db_count"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_retention_cleanup_logs_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "internal_cron_config": {
    "pk": [
      "key"
    ],
    "autoUuid": false,
    "cols": [
      "key",
      "secret_value",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": []
  },
  "employee_audit_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "organization_id",
      "timestamp",
      "user_id",
      "device_id",
      "device_name",
      "action",
      "details"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "timestamp"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_employee_audit_logs_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_employee_audit_logs_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "usb_events": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "timestamp",
      "user_id",
      "organization_id",
      "device_id",
      "device_name",
      "event_type",
      "drive_letter",
      "volume_label",
      "serial_number",
      "size_bytes"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "timestamp"
    ],
    "dates": [],
    "numbers": [
      "size_bytes"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_usb_events_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_usb_events_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "application_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": false,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "device_id",
      "local_date",
      "window_start",
      "window_end",
      "app_name",
      "window_title",
      "url",
      "duration_seconds",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "window_start",
      "window_end",
      "created_at",
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "duration_seconds"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_application_logs_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_application_logs_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "live_screen_sessions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "employee_id",
      "device_id",
      "admin_session",
      "employee_session",
      "requester_email",
      "status",
      "offer",
      "answer",
      "expires_at",
      "viewer_until"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "expires_at",
      "viewer_until"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [
      "active_lock_key"
    ],
    "uniques": [
      {
        "name": "uq_live_screen_one_active",
        "cols": [
          "organization_id",
          "employee_id",
          "device_id",
          "active_lock_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_live_screen_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_live_screen_employee",
        "col": "employee_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_live_screen_admin_sess",
        "col": "admin_session",
        "refTable": "user_sessions",
        "refCol": "token_hash"
      },
      {
        "name": "fk_live_screen_emp_sess",
        "col": "employee_session",
        "refTable": "user_sessions",
        "refCol": "token_hash"
      }
    ]
  },
  "organization_attendance_settings": {
    "pk": [
      "organization_id"
    ],
    "autoUuid": false,
    "cols": [
      "organization_id",
      "timezone",
      "weekly_offs",
      "late_grace_minutes",
      "early_departure_grace_minutes",
      "overtime_enabled",
      "overtime_min_minutes",
      "half_day_threshold_minutes",
      "auto_mark_missing_checkout_hours",
      "updated_at",
      "late_grace_minutes"
    ],
    "booleans": [
      "overtime_enabled"
    ],
    "jsons": [
      "weekly_offs"
    ],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "late_grace_minutes",
      "early_departure_grace_minutes",
      "overtime_min_minutes",
      "half_day_threshold_minutes",
      "auto_mark_missing_checkout_hours"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_org_att_settings_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "work_shifts": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "name",
      "start_time",
      "end_time",
      "scheduled_duration_minutes",
      "break_duration_minutes",
      "paid_break_minutes",
      "unpaid_break_minutes",
      "late_grace_minutes",
      "early_departure_grace_minutes",
      "working_days",
      "is_default",
      "is_active",
      "created_at",
      "updated_at",
      "scheduled_duration_minutes"
    ],
    "booleans": [
      "is_default",
      "is_active"
    ],
    "jsons": [
      "working_days"
    ],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "scheduled_duration_minutes",
      "break_duration_minutes",
      "paid_break_minutes",
      "unpaid_break_minutes",
      "late_grace_minutes",
      "early_departure_grace_minutes"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_work_shifts_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "employee_shift_assignments": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "shift_id",
      "effective_from",
      "effective_to",
      "assigned_by",
      "notes",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [
      "effective_from",
      "effective_to"
    ],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_shift_assign_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_shift_assign_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_shift_assign_shift",
        "col": "shift_id",
        "refTable": "work_shifts",
        "refCol": "id"
      }
    ]
  },
  "organization_holidays": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "holiday_date",
      "name",
      "holiday_type",
      "is_optional",
      "created_at"
    ],
    "booleans": [
      "is_optional"
    ],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [
      "holiday_date"
    ],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_org_holidays_org_date",
        "cols": [
          "organization_id",
          "holiday_date"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_org_holidays_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "attendance_records": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "attendance_date",
      "shift_id",
      "shift_name_snapshot",
      "scheduled_start_at",
      "scheduled_end_at",
      "scheduled_duration_minutes",
      "scheduled_unpaid_break_minutes",
      "check_in_at",
      "check_out_at",
      "status",
      "is_late",
      "late_minutes",
      "is_early_departure",
      "early_departure_minutes",
      "gross_minutes",
      "total_break_minutes",
      "paid_break_minutes",
      "unpaid_break_minutes",
      "net_minutes",
      "overtime_minutes",
      "shortfall_minutes",
      "is_manual_override",
      "override_reason",
      "idempotency_key",
      "updated_by",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "is_late",
      "is_early_departure",
      "is_manual_override"
    ],
    "jsons": [],
    "datetimes": [
      "scheduled_start_at",
      "scheduled_end_at",
      "check_in_at",
      "check_out_at",
      "created_at",
      "updated_at"
    ],
    "dates": [
      "attendance_date"
    ],
    "numbers": [
      "scheduled_duration_minutes",
      "scheduled_unpaid_break_minutes",
      "late_minutes",
      "early_departure_minutes",
      "gross_minutes",
      "total_break_minutes",
      "paid_break_minutes",
      "unpaid_break_minutes",
      "net_minutes",
      "overtime_minutes",
      "shortfall_minutes"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_attendance_records_org_user_date",
        "cols": [
          "organization_id",
          "user_id",
          "attendance_date"
        ]
      },
      {
        "name": "uq_attendance_records_idempotency",
        "cols": [
          "organization_id",
          "user_id",
          "idempotency_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_att_records_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_att_records_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_att_records_shift",
        "col": "shift_id",
        "refTable": "work_shifts",
        "refCol": "id"
      }
    ]
  },
  "attendance_audit_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "attendance_record_id",
      "user_id",
      "actor_user_id",
      "actor_email",
      "reason",
      "previous_data",
      "new_data",
      "created_at"
    ],
    "booleans": [],
    "jsons": [
      "previous_data",
      "new_data"
    ],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_att_audit_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_att_audit_record",
        "col": "attendance_record_id",
        "refTable": "attendance_records",
        "refCol": "id"
      }
    ]
  },
  "break_types": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "name",
      "code",
      "is_paid",
      "max_duration_minutes",
      "is_active",
      "created_at"
    ],
    "booleans": [
      "is_paid",
      "is_active"
    ],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [
      "max_duration_minutes"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_break_types_org_code",
        "cols": [
          "organization_id",
          "code"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_break_types_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "break_sessions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "attendance_record_id",
      "user_id",
      "break_type_id",
      "break_type_name",
      "is_paid",
      "allowed_minutes",
      "start_at",
      "end_at",
      "duration_minutes",
      "excess_minutes",
      "notes",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "is_paid"
    ],
    "jsons": [],
    "datetimes": [
      "start_at",
      "end_at",
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "allowed_minutes",
      "duration_minutes",
      "excess_minutes"
    ],
    "virtuals": [
      "active_break_key"
    ],
    "uniques": [
      {
        "name": "uq_break_sessions_one_active",
        "cols": [
          "organization_id",
          "user_id",
          "active_break_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_break_sessions_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_break_sessions_att",
        "col": "attendance_record_id",
        "refTable": "attendance_records",
        "refCol": "id"
      },
      {
        "name": "fk_break_sessions_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_break_sessions_type",
        "col": "break_type_id",
        "refTable": "break_types",
        "refCol": "id"
      }
    ]
  },
  "leave_types": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "name",
      "code",
      "is_paid",
      "default_annual_quota",
      "requires_approval",
      "is_active",
      "created_at"
    ],
    "booleans": [
      "is_paid",
      "requires_approval",
      "is_active"
    ],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [
      "default_annual_quota"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_leave_types_org_code",
        "cols": [
          "organization_id",
          "code"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_leave_types_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "leave_balances": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "leave_type_id",
      "year",
      "allocated_days",
      "used_days",
      "pending_days",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "year",
      "allocated_days",
      "used_days",
      "pending_days"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_leave_balances_key",
        "cols": [
          "organization_id",
          "user_id",
          "leave_type_id",
          "year"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_leave_balances_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_leave_balances_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_leave_balances_type",
        "col": "leave_type_id",
        "refTable": "leave_types",
        "refCol": "id"
      }
    ]
  },
  "leave_requests": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "user_id",
      "leave_type_id",
      "leave_type_name",
      "from_date",
      "to_date",
      "is_half_day",
      "half_day_period",
      "total_days",
      "reason",
      "status",
      "reviewed_by",
      "reviewed_at",
      "remarks",
      "applied_by",
      "created_at",
      "updated_at",
      "total_days"
    ],
    "booleans": [
      "is_half_day"
    ],
    "jsons": [],
    "datetimes": [
      "reviewed_at",
      "created_at",
      "updated_at"
    ],
    "dates": [
      "from_date",
      "to_date"
    ],
    "numbers": [
      "total_days"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_leave_requests_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_leave_requests_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_leave_requests_type",
        "col": "leave_type_id",
        "refTable": "leave_types",
        "refCol": "id"
      }
    ]
  },
  "chat_conversations": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "type",
      "name",
      "description",
      "avatar_url",
      "direct_pair_key",
      "created_by",
      "archived_at",
      "last_message_at",
      "last_message_preview",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "archived_at",
      "last_message_at",
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [
      "direct_lock_key"
    ],
    "uniques": [
      {
        "name": "uq_chat_conversations_direct_pair",
        "cols": [
          "organization_id",
          "direct_lock_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_conversations_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_conversation_members": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "conversation_id",
      "organization_id",
      "employee_email",
      "role",
      "joined_at",
      "removed_at",
      "muted_until",
      "pinned_at",
      "last_read_at",
      "mark_unread",
      "notification_pref"
    ],
    "booleans": [
      "mark_unread"
    ],
    "jsons": [],
    "datetimes": [
      "joined_at",
      "removed_at",
      "muted_until",
      "pinned_at",
      "last_read_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_conv_members",
        "cols": [
          "conversation_id",
          "employee_email"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_members_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_members_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_messages": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "conversation_id",
      "organization_id",
      "sender_email",
      "client_message_id",
      "content",
      "message_type",
      "reply_to_id",
      "forwarded_from_id",
      "mentions",
      "is_pinned",
      "is_announcement",
      "edited_at",
      "deleted_at",
      "created_at"
    ],
    "booleans": [
      "is_pinned",
      "is_announcement"
    ],
    "jsons": [
      "mentions"
    ],
    "datetimes": [
      "edited_at",
      "deleted_at",
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_messages_client_dedup",
        "cols": [
          "conversation_id",
          "sender_email",
          "client_message_id"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_messages_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_messages_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_messages_reply",
        "col": "reply_to_id",
        "refTable": "chat_messages",
        "refCol": "id"
      },
      {
        "name": "fk_chat_messages_forward",
        "col": "forwarded_from_id",
        "refTable": "chat_messages",
        "refCol": "id"
      }
    ]
  },
  "chat_message_attachments": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "message_id",
      "conversation_id",
      "organization_id",
      "uploader_email",
      "file_name",
      "file_size",
      "mime_type",
      "file_ext",
      "storage_path",
      "thumbnail_path",
      "checksum",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [
      "file_size"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_att_msg",
        "col": "message_id",
        "refTable": "chat_messages",
        "refCol": "id"
      },
      {
        "name": "fk_chat_att_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_att_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_message_reactions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "message_id",
      "organization_id",
      "employee_email",
      "emoji",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_reactions_unique",
        "cols": [
          "message_id",
          "employee_email",
          "emoji"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_reactions_msg",
        "col": "message_id",
        "refTable": "chat_messages",
        "refCol": "id"
      },
      {
        "name": "fk_chat_reactions_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_message_receipts": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "message_id",
      "organization_id",
      "employee_email",
      "delivered_at",
      "read_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "delivered_at",
      "read_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_receipts_unique",
        "cols": [
          "message_id",
          "employee_email"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_receipts_msg",
        "col": "message_id",
        "refTable": "chat_messages",
        "refCol": "id"
      },
      {
        "name": "fk_chat_receipts_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_user_presence": {
    "pk": [
      "employee_email"
    ],
    "autoUuid": false,
    "cols": [
      "employee_email",
      "organization_id",
      "status",
      "last_seen_at",
      "typing_conversation_id",
      "typing_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "last_seen_at",
      "typing_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_presence_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_presence_typing_conv",
        "col": "typing_conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      }
    ]
  },
  "chat_org_settings": {
    "pk": [
      "organization_id"
    ],
    "autoUuid": false,
    "cols": [
      "organization_id",
      "chat_enabled",
      "allow_group_creation",
      "allow_file_sharing",
      "allow_calls",
      "allow_video_calls",
      "max_file_size_bytes",
      "allowed_file_types",
      "message_retention_days",
      "allow_after_hours",
      "notification_policy",
      "moderation_enabled",
      "updated_at"
    ],
    "booleans": [
      "chat_enabled",
      "allow_group_creation",
      "allow_file_sharing",
      "allow_calls",
      "allow_video_calls",
      "allow_after_hours",
      "moderation_enabled"
    ],
    "jsons": [
      "allowed_file_types"
    ],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "max_file_size_bytes",
      "message_retention_days"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_org_settings_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_employee_permissions": {
    "pk": [
      "employee_email"
    ],
    "autoUuid": false,
    "cols": [
      "employee_email",
      "organization_id",
      "chat_enabled",
      "can_create_groups",
      "can_share_files",
      "can_make_calls",
      "dnd_enabled",
      "show_previews",
      "sound_enabled",
      "updated_at"
    ],
    "booleans": [
      "chat_enabled",
      "can_create_groups",
      "can_share_files",
      "can_make_calls",
      "dnd_enabled",
      "show_previews",
      "sound_enabled"
    ],
    "jsons": [],
    "datetimes": [
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_emp_perms_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_reported_messages": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "message_id",
      "conversation_id",
      "organization_id",
      "reported_by",
      "reason",
      "status",
      "reviewed_by",
      "reviewed_at",
      "message_snapshot",
      "message_sender_email",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "reviewed_at",
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_reported_msg",
        "col": "message_id",
        "refTable": "chat_messages",
        "refCol": "id"
      },
      {
        "name": "fk_chat_reported_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_reported_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_audit_events": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "actor_email",
      "action",
      "target_type",
      "target_id",
      "metadata",
      "created_at"
    ],
    "booleans": [],
    "jsons": [
      "metadata"
    ],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_audit_events_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_calls": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "conversation_id",
      "call_type",
      "mode",
      "status",
      "initiated_by",
      "started_at",
      "connected_at",
      "ended_at",
      "end_reason",
      "peak_participants",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "started_at",
      "connected_at",
      "ended_at",
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "peak_participants"
    ],
    "virtuals": [
      "active_call_key"
    ],
    "uniques": [
      {
        "name": "uq_chat_calls_one_active",
        "cols": [
          "conversation_id",
          "active_call_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_calls_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_calls_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      }
    ]
  },
  "chat_call_participants": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "call_id",
      "organization_id",
      "employee_email",
      "status",
      "audio_muted",
      "video_enabled",
      "screen_sharing",
      "joined_at",
      "left_at",
      "last_heartbeat_at",
      "created_at"
    ],
    "booleans": [
      "audio_muted",
      "video_enabled",
      "screen_sharing"
    ],
    "jsons": [],
    "datetimes": [
      "joined_at",
      "left_at",
      "last_heartbeat_at",
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_call_participants",
        "cols": [
          "call_id",
          "employee_email"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_call_parts_call",
        "col": "call_id",
        "refTable": "chat_calls",
        "refCol": "id"
      },
      {
        "name": "fk_chat_call_parts_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_call_signals": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "call_id",
      "organization_id",
      "from_email",
      "to_email",
      "signal_type",
      "payload",
      "consumed_at",
      "created_at"
    ],
    "booleans": [],
    "jsons": [
      "payload"
    ],
    "datetimes": [
      "consumed_at",
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_chat_call_signals_call",
        "col": "call_id",
        "refTable": "chat_calls",
        "refCol": "id"
      },
      {
        "name": "fk_chat_call_signals_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "chat_pending_uploads": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "conversation_id",
      "uploader_email",
      "purpose",
      "client_message_id",
      "file_name",
      "file_size",
      "mime_type",
      "file_ext",
      "storage_path",
      "caption",
      "created_at",
      "expires_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at",
      "expires_at"
    ],
    "dates": [],
    "numbers": [
      "file_size"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_chat_pending_uploads_path",
        "cols": [
          "storage_path"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_chat_pending_uploads_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_chat_pending_uploads_conv",
        "col": "conversation_id",
        "refTable": "chat_conversations",
        "refCol": "id"
      }
    ]
  },
  "teams": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "name",
      "code",
      "description",
      "parent_team_id",
      "manager_user_id",
      "default_shift_id",
      "is_active",
      "created_by",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "is_active"
    ],
    "jsons": [],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_teams_org_code",
        "cols": [
          "organization_id",
          "code"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_teams_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_teams_parent",
        "col": "parent_team_id",
        "refTable": "teams",
        "refCol": "id"
      },
      {
        "name": "fk_teams_manager",
        "col": "manager_user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_teams_default_shift",
        "col": "default_shift_id",
        "refTable": "work_shifts",
        "refCol": "id"
      }
    ]
  },
  "team_members": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "team_id",
      "user_id",
      "assigned_by",
      "assigned_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "assigned_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_team_members_org_user",
        "cols": [
          "organization_id",
          "user_id"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_team_members_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_team_members_team",
        "col": "team_id",
        "refTable": "teams",
        "refCol": "id"
      },
      {
        "name": "fk_team_members_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "team_tracking_settings": {
    "pk": [
      "team_id"
    ],
    "autoUuid": false,
    "cols": [
      "team_id",
      "organization_id",
      "inherit_from_parent",
      "screenshot_tracking",
      "screenshot_interval_seconds",
      "activity_tracking",
      "website_tracking",
      "inactivity_tracking",
      "break_tracking",
      "alert_monitoring",
      "updated_by",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "inherit_from_parent",
      "screenshot_tracking",
      "activity_tracking",
      "website_tracking",
      "inactivity_tracking",
      "break_tracking",
      "alert_monitoring"
    ],
    "jsons": [],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "screenshot_interval_seconds"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_team_tracking_team",
        "col": "team_id",
        "refTable": "teams",
        "refCol": "id"
      },
      {
        "name": "fk_team_tracking_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "alert_rules": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "name",
      "description",
      "rule_type",
      "scope_type",
      "include_child_teams",
      "in_app_notification",
      "email_notification",
      "cooldown_minutes",
      "priority",
      "is_active",
      "max_duration_value",
      "duration_unit",
      "grace_period_minutes",
      "use_shift_break_policy",
      "default_match_type",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at"
    ],
    "booleans": [
      "include_child_teams",
      "in_app_notification",
      "email_notification",
      "is_active",
      "use_shift_break_policy"
    ],
    "jsons": [],
    "datetimes": [
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "cooldown_minutes",
      "priority",
      "max_duration_value",
      "grace_period_minutes"
    ],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_alert_rules_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      }
    ]
  },
  "alert_rule_teams": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "rule_id",
      "team_id",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_alert_rule_teams_rule_team",
        "cols": [
          "rule_id",
          "team_id"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_alert_rule_teams_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_teams_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_teams_team",
        "col": "team_id",
        "refTable": "teams",
        "refCol": "id"
      }
    ]
  },
  "alert_rule_websites": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "rule_id",
      "website_name",
      "url_pattern",
      "match_type",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_alert_rule_websites_rule_pattern",
        "cols": [
          "rule_id",
          "url_pattern",
          "match_type"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_alert_rule_websites_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_websites_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      }
    ]
  },
  "alert_rule_recipients": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "rule_id",
      "recipient_type",
      "user_id",
      "email",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [],
    "fks": [
      {
        "name": "fk_alert_rule_recipients_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_recipients_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_recipients_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "alert_rule_exceptions": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "rule_id",
      "user_id",
      "reason",
      "created_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "created_at"
    ],
    "dates": [],
    "numbers": [],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_alert_rule_exceptions_rule_user",
        "cols": [
          "rule_id",
          "user_id"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_alert_rule_exceptions_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_exceptions_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      },
      {
        "name": "fk_alert_rule_exceptions_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  },
  "alert_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "rule_id",
      "rule_name_snapshot",
      "rule_type",
      "event_classification",
      "user_id",
      "employee_name_snapshot",
      "employee_email_snapshot",
      "employee_code_snapshot",
      "team_id",
      "team_name_snapshot",
      "local_date",
      "triggered_at",
      "session_key",
      "title",
      "details",
      "matched_url",
      "matched_domain",
      "app_name",
      "duration_seconds",
      "allowed_seconds",
      "exceeded_seconds",
      "notification_status",
      "review_status",
      "reviewed_by",
      "reviewed_at",
      "resolved_by",
      "resolved_at",
      "resolution_notes",
      "metadata",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [
      "metadata"
    ],
    "datetimes": [
      "triggered_at",
      "reviewed_at",
      "resolved_at",
      "created_at",
      "updated_at"
    ],
    "dates": [
      "local_date"
    ],
    "numbers": [
      "duration_seconds",
      "allowed_seconds",
      "exceeded_seconds"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_alert_logs_org_session_key",
        "cols": [
          "organization_id",
          "session_key"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_alert_logs_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_logs_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      },
      {
        "name": "fk_alert_logs_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      },
      {
        "name": "fk_alert_logs_team",
        "col": "team_id",
        "refTable": "teams",
        "refCol": "id"
      }
    ]
  },
  "alert_notification_logs": {
    "pk": [
      "id"
    ],
    "autoUuid": true,
    "cols": [
      "id",
      "organization_id",
      "alert_log_id",
      "rule_id",
      "user_id",
      "channel",
      "recipient_email",
      "recipient_type",
      "status",
      "attempt_count",
      "last_error",
      "provider_message_id",
      "subject",
      "sent_at",
      "created_at",
      "updated_at"
    ],
    "booleans": [],
    "jsons": [],
    "datetimes": [
      "sent_at",
      "created_at",
      "updated_at"
    ],
    "dates": [],
    "numbers": [
      "attempt_count"
    ],
    "virtuals": [],
    "uniques": [
      {
        "name": "uq_alert_notif_logs_dedupe",
        "cols": [
          "alert_log_id",
          "channel",
          "recipient_email"
        ]
      }
    ],
    "fks": [
      {
        "name": "fk_alert_notif_org",
        "col": "organization_id",
        "refTable": "organizations",
        "refCol": "id"
      },
      {
        "name": "fk_alert_notif_alert",
        "col": "alert_log_id",
        "refTable": "alert_logs",
        "refCol": "id"
      },
      {
        "name": "fk_alert_notif_rule",
        "col": "rule_id",
        "refTable": "alert_rules",
        "refCol": "id"
      },
      {
        "name": "fk_alert_notif_user",
        "col": "user_id",
        "refTable": "approved_users",
        "refCol": "user_id"
      }
    ]
  }
};
