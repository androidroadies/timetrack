"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server/bootstrap.ts
var import_node_crypto = __toESM(require("crypto"));
var import_promise = __toESM(require("mysql2/promise"));

// server/env.ts
var import_node_fs = __toESM(require("fs"));
var import_node_path = __toESM(require("path"));
function loadEnvFile(filePath) {
  const candidates = filePath ? [filePath] : [
    import_node_path.default.resolve(process.cwd(), ".env"),
    import_node_path.default.resolve(process.cwd(), "server", ".env"),
    import_node_path.default.resolve(__dirname, "..", ".env"),
    import_node_path.default.resolve(__dirname, "..", "..", ".env")
  ];
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (!import_node_fs.default.existsSync(candidate)) continue;
    const raw = import_node_fs.default.readFileSync(candidate, "utf8").replace(/^\uFEFF/, "");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (process.env[key] !== void 0 && process.env[key].trim() !== "") continue;
      let val = trimmed.slice(eq + 1).trim();
      if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
        val = val.slice(1, -1);
      }
      if (val !== "") process.env[key] = val;
    }
    console.log(`Loaded env file: ${candidate}`);
  }
}
function getMariaConfigFromEnv() {
  const host = (process.env.DB_HOST || "localhost").trim();
  const port = Number(process.env.DB_PORT || 3306);
  const database = (process.env.DB_NAME || "admin_skytrack").trim();
  const user = (process.env.DB_USER || "skytrack").trim();
  const password = process.env.DB_PASSWORD ?? "";
  const ssl = String(process.env.DB_SSL || "").toLowerCase() === "true";
  const connectionLimit = Math.max(2, Number(process.env.DB_POOL_LIMIT || 10));
  if (!database || !user) {
    throw new Error("DB_NAME and DB_USER must be configured");
  }
  return { host, port, database, user, password, ssl, connectionLimit };
}

// server/bootstrap.ts
loadEnvFile();
var ORG_ID = process.env.BOOTSTRAP_ORG_ID || "org_001";
var ORG_NAME = process.env.BOOTSTRAP_ORG_NAME || "Default Organization";
var ORG_SLUG = (process.env.BOOTSTRAP_ORG_SLUG || "default").toLowerCase();
var ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
var ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
var ADMIN_NAME = (process.env.ADMIN_NAME || "Workspace Admin").trim();
var ADMIN_ROLE = process.env.ADMIN_ROLE === "super_admin" ? "super_admin" : "admin";
async function main() {
  const cfg = getMariaConfigFromEnv();
  const conn = await import_promise.default.createConnection({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    ssl: cfg.ssl ? {} : void 0,
    timezone: "Z",
    charset: "utf8mb4"
  });
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT IGNORE INTO \`organizations\` (\`id\`, \`name\`, \`slug\`, \`status\`, \`storage_provider\`)
       VALUES (?, ?, ?, 'active', 'local')`,
      [ORG_ID, ORG_NAME, ORG_SLUG]
    );
    await conn.query(
      "INSERT IGNORE INTO `workspace_settings` (`organization_id`) VALUES (?)",
      [ORG_ID]
    );
    await conn.query(
      "INSERT IGNORE INTO `organization_attendance_settings` (`organization_id`) VALUES (?)",
      [ORG_ID]
    );
    await conn.query(
      "INSERT IGNORE INTO `chat_org_settings` (`organization_id`) VALUES (?)",
      [ORG_ID]
    );
    const [existingShifts] = await conn.query(
      "SELECT COUNT(*) AS cnt FROM `work_shifts` WHERE `organization_id` = ?",
      [ORG_ID]
    );
    if (Number(existingShifts[0]?.cnt ?? 0) === 0) {
      await conn.query(
        `INSERT INTO \`work_shifts\` (\`id\`, \`organization_id\`, \`name\`, \`start_time\`, \`end_time\`, \`scheduled_duration_minutes\`, \`break_duration_minutes\`, \`paid_break_minutes\`, \`unpaid_break_minutes\`, \`is_default\`, \`is_active\`)
         VALUES (?, ?, 'Day Shift', '10:30:00', '19:30:00', 540, 60, 0, 60, 1, 1),
                (?, ?, 'Afternoon Shift', '12:00:00', '21:00:00', 540, 60, 0, 60, 0, 1)`,
        [import_node_crypto.default.randomUUID(), ORG_ID, import_node_crypto.default.randomUUID(), ORG_ID]
      );
    }
    const breakTypes = [
      ["Lunch Break", "lunch", 0, 45],
      ["Tea Break", "tea", 1, 15],
      ["Personal Break", "personal", 0, 15],
      ["Meeting", "meeting", 1, 60],
      ["Other Break", "other", 0, 15]
    ];
    for (const [name, code, isPaid, maxMin] of breakTypes) {
      await conn.query(
        `INSERT IGNORE INTO \`break_types\` (\`id\`, \`organization_id\`, \`name\`, \`code\`, \`is_paid\`, \`max_duration_minutes\`)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [import_node_crypto.default.randomUUID(), ORG_ID, name, code, isPaid, maxMin]
      );
    }
    const leaveTypes = [
      ["Casual Leave", "casual", 1, 12],
      ["Sick Leave", "sick", 1, 10],
      ["Paid Leave", "paid", 1, 15],
      ["Unpaid Leave", "unpaid", 0, 30],
      ["Emergency Leave", "emergency", 1, 5],
      ["Other Leave", "other", 0, 5]
    ];
    for (const [name, code, isPaid, quota] of leaveTypes) {
      await conn.query(
        `INSERT IGNORE INTO \`leave_types\` (\`id\`, \`organization_id\`, \`name\`, \`code\`, \`is_paid\`, \`default_annual_quota\`)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [import_node_crypto.default.randomUUID(), ORG_ID, name, code, isPaid, quota]
      );
    }
    const [existingCron] = await conn.query(
      "SELECT `key` FROM `internal_cron_config` WHERE `key` = 'retention_cleanup' LIMIT 1"
    );
    let createdCronSecret = false;
    if (existingCron.length === 0) {
      const secret = import_node_crypto.default.randomBytes(32).toString("hex");
      await conn.query(
        "INSERT INTO `internal_cron_config` (`key`, `secret_value`) VALUES ('retention_cleanup', ?)",
        [secret]
      );
      createdCronSecret = true;
    }
    if (ADMIN_EMAIL || ADMIN_PASSWORD) {
      if (!ADMIN_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ADMIN_EMAIL)) {
        throw new Error("ADMIN_EMAIL must be a valid email address");
      }
      if (ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 128) {
        throw new Error("ADMIN_PASSWORD must be 12\u2013128 characters");
      }
      const salt = import_node_crypto.default.randomBytes(16).toString("hex");
      const hash = import_node_crypto.default.pbkdf2Sync(ADMIN_PASSWORD, salt, 6e5, 32, "sha256").toString("hex");
      const [existingUser] = await conn.query(
        "SELECT `user_id` FROM `approved_users` WHERE `email` = ? LIMIT 1",
        [ADMIN_EMAIL]
      );
      const userId = existingUser[0]?.user_id ?? import_node_crypto.default.randomBytes(16).toString("hex");
      await conn.query(
        `INSERT INTO \`approved_users\` (\`user_id\`, \`organization_id\`, \`name\`, \`email\`, \`role\`, \`status\`, \`password_hash\`, \`password_salt\`)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
         ON DUPLICATE KEY UPDATE
           \`role\` = VALUES(\`role\`),
           \`status\` = 'active',
           \`password_hash\` = VALUES(\`password_hash\`),
           \`password_salt\` = VALUES(\`password_salt\`),
           \`updated_at\` = UTC_TIMESTAMP(6)`,
        [userId, ORG_ID, ADMIN_NAME, ADMIN_EMAIL, ADMIN_ROLE, hash, salt]
      );
      await conn.query(
        "UPDATE `user_sessions` SET `revoked_at` = UTC_TIMESTAMP(6) WHERE `user_id` = ? AND `revoked_at` IS NULL",
        [userId]
      );
      console.log(`Admin account ready: ${ADMIN_EMAIL} (${ADMIN_ROLE})`);
    } else {
      console.log("No ADMIN_EMAIL/ADMIN_PASSWORD provided; skipped creating/resetting admin user.");
    }
    await conn.commit();
    console.log(`Bootstrap complete for organization ${ORG_ID}.`);
    if (createdCronSecret) {
      console.log("Retention cron secret created in internal_cron_config (key = retention_cleanup).");
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.end();
  }
}
main().catch((err) => {
  console.error("Bootstrap failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
//# sourceMappingURL=bootstrap.cjs.map