import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { getMariaConfigFromEnv, loadEnvFile } from './env.ts';

loadEnvFile();

const ORG_ID = process.env.BOOTSTRAP_ORG_ID || 'org_001';
const ORG_NAME = process.env.BOOTSTRAP_ORG_NAME || 'Default Organization';
const ORG_SLUG = (process.env.BOOTSTRAP_ORG_SLUG || 'default').toLowerCase();
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_NAME = (process.env.ADMIN_NAME || 'Workspace Admin').trim();
const ADMIN_ROLE = process.env.ADMIN_ROLE === 'super_admin' ? 'super_admin' : 'admin';

async function main() {
  const cfg = getMariaConfigFromEnv();
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    ssl: cfg.ssl ? {} : undefined,
    timezone: 'Z',
    charset: 'utf8mb4',
  });

  try {
    await conn.beginTransaction();

    // 1. Default organization
    await conn.query(
      `INSERT IGNORE INTO \`organizations\` (\`id\`, \`name\`, \`slug\`, \`status\`, \`storage_provider\`)
       VALUES (?, ?, ?, 'active', 'local')`,
      [ORG_ID, ORG_NAME, ORG_SLUG],
    );

    // 2. Workspace, attendance & chat settings
    await conn.query(
      'INSERT IGNORE INTO `workspace_settings` (`organization_id`) VALUES (?)',
      [ORG_ID],
    );
    await conn.query(
      'INSERT IGNORE INTO `organization_attendance_settings` (`organization_id`) VALUES (?)',
      [ORG_ID],
    );
    await conn.query(
      'INSERT IGNORE INTO `chat_org_settings` (`organization_id`) VALUES (?)',
      [ORG_ID],
    );

    // 3. Default shifts
    const [existingShifts] = await conn.query(
      'SELECT COUNT(*) AS cnt FROM `work_shifts` WHERE `organization_id` = ?',
      [ORG_ID],
    );
    if (Number((existingShifts as Array<{ cnt: number }>)[0]?.cnt ?? 0) === 0) {
      await conn.query(
        `INSERT INTO \`work_shifts\` (\`id\`, \`organization_id\`, \`name\`, \`start_time\`, \`end_time\`, \`scheduled_duration_minutes\`, \`break_duration_minutes\`, \`paid_break_minutes\`, \`unpaid_break_minutes\`, \`is_default\`, \`is_active\`)
         VALUES (?, ?, 'Day Shift', '10:30:00', '19:30:00', 540, 60, 0, 60, 1, 1),
                (?, ?, 'Afternoon Shift', '12:00:00', '21:00:00', 540, 60, 0, 60, 0, 1)`,
        [crypto.randomUUID(), ORG_ID, crypto.randomUUID(), ORG_ID],
      );
    }

    // 4. Default break types (including Meeting)
    const breakTypes: Array<[string, string, number, number]> = [
      ['Lunch Break', 'lunch', 0, 45],
      ['Tea Break', 'tea', 1, 15],
      ['Personal Break', 'personal', 0, 15],
      ['Meeting', 'meeting', 1, 60],
      ['Other Break', 'other', 0, 15],
    ];
    for (const [name, code, isPaid, maxMin] of breakTypes) {
      await conn.query(
        `INSERT IGNORE INTO \`break_types\` (\`id\`, \`organization_id\`, \`name\`, \`code\`, \`is_paid\`, \`max_duration_minutes\`)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), ORG_ID, name, code, isPaid, maxMin],
      );
    }

    // 5. Default leave types
    const leaveTypes: Array<[string, string, number, number]> = [
      ['Casual Leave', 'casual', 1, 12.0],
      ['Sick Leave', 'sick', 1, 10.0],
      ['Paid Leave', 'paid', 1, 15.0],
      ['Unpaid Leave', 'unpaid', 0, 30.0],
      ['Emergency Leave', 'emergency', 1, 5.0],
      ['Other Leave', 'other', 0, 5.0],
    ];
    for (const [name, code, isPaid, quota] of leaveTypes) {
      await conn.query(
        `INSERT IGNORE INTO \`leave_types\` (\`id\`, \`organization_id\`, \`name\`, \`code\`, \`is_paid\`, \`default_annual_quota\`)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), ORG_ID, name, code, isPaid, quota],
      );
    }

    // 6. Retention cron secret (only created if missing)
    const [existingCron] = await conn.query(
      "SELECT `key` FROM `internal_cron_config` WHERE `key` = 'retention_cleanup' LIMIT 1",
    );
    let createdCronSecret = false;
    if ((existingCron as Array<unknown>).length === 0) {
      const secret = crypto.randomBytes(32).toString('hex');
      await conn.query(
        "INSERT INTO `internal_cron_config` (`key`, `secret_value`) VALUES ('retention_cleanup', ?)",
        [secret],
      );
      createdCronSecret = true;
    }

    // 7. Initial admin / super_admin account (optional if ADMIN_EMAIL & ADMIN_PASSWORD set)
    if (ADMIN_EMAIL || ADMIN_PASSWORD) {
      if (!ADMIN_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ADMIN_EMAIL)) {
        throw new Error('ADMIN_EMAIL must be a valid email address');
      }
      if (ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 128) {
        throw new Error('ADMIN_PASSWORD must be 12–128 characters');
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.pbkdf2Sync(ADMIN_PASSWORD, salt, 600000, 32, 'sha256').toString('hex');
      const [existingUser] = await conn.query(
        'SELECT `user_id` FROM `approved_users` WHERE `email` = ? LIMIT 1',
        [ADMIN_EMAIL],
      );
      const userId = (existingUser as Array<{ user_id: string }>)[0]?.user_id ?? crypto.randomBytes(16).toString('hex');
      await conn.query(
        `INSERT INTO \`approved_users\` (\`user_id\`, \`organization_id\`, \`name\`, \`email\`, \`role\`, \`status\`, \`password_hash\`, \`password_salt\`)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
         ON DUPLICATE KEY UPDATE
           \`role\` = VALUES(\`role\`),
           \`status\` = 'active',
           \`password_hash\` = VALUES(\`password_hash\`),
           \`password_salt\` = VALUES(\`password_salt\`),
           \`updated_at\` = UTC_TIMESTAMP(6)`,
        [userId, ORG_ID, ADMIN_NAME, ADMIN_EMAIL, ADMIN_ROLE, hash, salt],
      );
      await conn.query(
        'UPDATE `user_sessions` SET `revoked_at` = UTC_TIMESTAMP(6) WHERE `user_id` = ? AND `revoked_at` IS NULL',
        [userId],
      );
      console.log(`Admin account ready: ${ADMIN_EMAIL} (${ADMIN_ROLE})`);
    } else {
      console.log('No ADMIN_EMAIL/ADMIN_PASSWORD provided; skipped creating/resetting admin user.');
    }

    await conn.commit();
    console.log(`Bootstrap complete for organization ${ORG_ID}.`);
    if (createdCronSecret) {
      console.log('Retention cron secret created in internal_cron_config (key = retention_cleanup).');
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Bootstrap failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
