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

// server/index.ts
var import_node_http = __toESM(require("http"));
var import_node_fs2 = __toESM(require("fs"));
var import_promises2 = __toESM(require("fs/promises"));
var import_node_path3 = __toESM(require("path"));

// server/supabaseStub.ts
function createClient() {
  throw new Error("Supabase client is disabled in Plesk MariaDB mode.");
}

// supabase/functions/_shared/blockedUrls.ts
var MAX_BLOCKED_URLS = 40;
var domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function normalizeBlockedUrls(value) {
  if (!Array.isArray(value) || value.length > MAX_BLOCKED_URLS) {
    throw new Error(`Enter at most ${MAX_BLOCKED_URLS} blocked sites.`);
  }
  const normalized = /* @__PURE__ */ new Set();
  for (const entry of value) {
    if (typeof entry !== "string") throw new Error("Enter a domain or an HTTP(S) URL per line.");
    const rule = entry.trim();
    const parts = /^(https?:\/\/)?([^/:]+)(\/[^\s?#*@\\]*)?$/i.exec(rule);
    const domain = parts?.[2]?.toLowerCase();
    if (rule.length > 300 || !parts || !domain || !domainPattern.test(domain) || domain.length > 253 || !parts[1] && parts[3] && parts[3] !== "/") {
      throw new Error("Enter a domain or an HTTP(S) URL without a port, query, fragment, or wildcard.");
    }
    const url = parts[1] ? new URL(rule) : null;
    const canonical = url ? url.origin + url.pathname : domain;
    if (canonical.length > 300) throw new Error("Blocked sites must be 300 characters or fewer.");
    normalized.add(canonical);
  }
  return [...normalized];
}

// supabase/functions/_shared/emailService.ts
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function formatAlertTypeLabel(ruleType) {
  switch (ruleType) {
    case "overtime_break":
      return "Overtime Break";
    case "inactivity":
      return "Inactivity";
    case "restricted_website":
      return "Restricted Website";
    case "job_portal":
      return "Job Portal (Policy Event)";
  }
}
function formatAlertTimestamp(iso, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
function buildAlertEmailContent(input) {
  const typeLabel = formatAlertTypeLabel(input.alertType);
  const formattedTime = formatAlertTimestamp(input.triggeredAtIso, input.timeZone);
  const subjectPrefix = input.alertType === "job_portal" ? "Policy Event" : "Alert";
  const subject = `[${input.organizationName}] ${subjectPrefix}: ${typeLabel} \u2014 ${input.employeeName} (${input.ruleName})`;
  const rows = [
    ["Organization", input.organizationName],
    ["Employee Name", input.employeeName],
    ["Employee ID", input.employeeId],
    ["Team", input.teamName],
    ["Alert Rule", input.ruleName],
    ["Alert Type", typeLabel],
    ["Date & Time", `${formattedTime} (${input.timeZone})`],
    ["Details", input.details]
  ];
  if (input.durationLabel) {
    rows.push(["Duration", input.durationLabel]);
  }
  const policyNote = input.alertType === "job_portal" ? "Note: Job portal access is logged as a policy event for review and is not automatically classified as misconduct." : "This alert was generated automatically by TimeTrack based on your organization's configured team alert rules.";
  const text = [
    `${input.organizationName} \u2014 TimeTrack ${subjectPrefix}`,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    policyNote
  ].join("\n");
  const htmlRows = rows.map(
    ([k, v]) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-weight:600;width:160px;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${escapeHtml(v)}</td></tr>`
  ).join("");
  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <div style="background:#0f172a;color:#f8fafc;padding:18px 22px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:#93c5fd;">${escapeHtml(input.organizationName)} \xB7 TimeTrack</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:600;">${escapeHtml(typeLabel)}: ${escapeHtml(input.ruleName)}</h2>
    </div>
    <div style="padding:18px 22px;">
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tbody>${htmlRows}</tbody>
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;line-height:1.5;">${escapeHtml(policyNote)}</p>
    </div>
  </div>
</body>
</html>`;
  return {
    to: input.to,
    subject,
    html,
    text,
    organizationName: input.organizationName,
    employeeName: input.employeeName,
    employeeId: input.employeeId,
    teamName: input.teamName,
    ruleName: input.ruleName,
    alertType: input.alertType,
    alertDateTime: formattedTime,
    details: input.details,
    durationLabel: input.durationLabel ?? null
  };
}
function createDefaultEmailTransport(getEnv) {
  const resendKey = getEnv("RESEND_API_KEY")?.trim();
  const fromAddress = getEnv("ALERT_EMAIL_FROM")?.trim() || "TimeTrack Alerts <alerts@timetrack.local>";
  if (resendKey) {
    return async (payload) => {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [payload.to],
            subject: payload.subject,
            html: payload.html,
            text: payload.text
          }),
          signal: AbortSignal.timeout(1e4)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return { ok: true, messageId: data.id ?? null };
        }
        return {
          ok: false,
          error: data.message || `Email provider returned HTTP ${res.status}`,
          retryable: res.status >= 500 || res.status === 429
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Network error sending email",
          retryable: true
        };
      }
    };
  }
  const webhookUrl = getEnv("EMAIL_WEBHOOK_URL")?.trim();
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    const secret = getEnv("EMAIL_WEBHOOK_SECRET")?.trim();
    return async (payload) => {
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...secret ? { Authorization: `Bearer ${secret}` } : {}
          },
          body: JSON.stringify({ from: fromAddress, ...payload }),
          signal: AbortSignal.timeout(1e4)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) return { ok: true, messageId: data.id ?? null };
        return {
          ok: false,
          error: data.error || `Email webhook returned HTTP ${res.status}`,
          retryable: res.status >= 500 || res.status === 429
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Network error calling email webhook",
          retryable: true
        };
      }
    };
  }
  return null;
}
async function sendAlertEmailWithRetry(payload, transport, options = {}) {
  if (!transport) {
    return {
      status: "skipped_unconfigured",
      attempts: 0,
      error: "Email delivery provider is not configured (set RESEND_API_KEY or EMAIL_WEBHOOK_URL)"
    };
  }
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 3, 5));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 150);
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await transport(payload);
      if (result.ok) {
        return {
          status: "sent",
          attempts: attempt,
          providerMessageId: result.messageId ?? null
        };
      }
      lastError = result.error || "Email send failed";
      if (!result.retryable || attempt >= maxAttempts) {
        return {
          status: "failed",
          attempts: attempt,
          error: lastError
        };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Unexpected email send error";
      if (attempt >= maxAttempts) {
        return {
          status: "failed",
          attempts: attempt,
          error: lastError
        };
      }
    }
    if (baseDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
    }
  }
  return {
    status: "failed",
    attempts: maxAttempts,
    error: lastError || "Email send failed"
  };
}

// supabase/functions/_shared/googleDrive.ts
var cachedToken = null;
function base64Url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = atob(body);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}
function readEnv(key) {
  if (typeof Deno !== "undefined" && Deno?.env?.get) return Deno.env.get(key);
  if (typeof process !== "undefined" && process?.env) return process.env[key];
  return void 0;
}
function isGoogleDriveConfigured() {
  return Boolean(readEnv("GOOGLE_SERVICE_ACCOUNT_JSON")?.trim());
}
async function getGoogleDriveToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 6e4) {
    return cachedToken.token;
  }
  const rawJson = readEnv("GOOGLE_SERVICE_ACCOUNT_JSON");
  if (!rawJson) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON secret is not configured");
  const sa = JSON.parse(rawJson);
  if (!sa.client_email || !sa.private_key) throw new Error("Invalid GOOGLE_SERVICE_ACCOUNT_JSON");
  const now = Math.floor(Date.now() / 1e3);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64Url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/drive",
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
  }));
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput)));
  const assertion = `${signingInput}.${base64Url(sig)}`;
  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    }),
    signal: AbortSignal.timeout(15e3)
  });
  if (!res.ok) throw new Error(`Google OAuth token exchange failed (${res.status})`);
  const data = await res.json();
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1e3
  };
  return cachedToken.token;
}
var DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
var MAX_DRIVE_IMAGE_BYTES = 12 * 1024 * 1024;
var inflightFolderLookups = /* @__PURE__ */ new Map();
async function findOrCreateFolder(token, name, parentId) {
  if (!DRIVE_ID_RE.test(parentId)) {
    throw new Error("Invalid Google Drive parent folder ID");
  }
  const cacheKey = `${parentId}:${name}`;
  const inflight = inflightFolderLookups.get(cacheKey);
  if (inflight) return inflight;
  const run = (async () => {
    const safeName = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const q = `name = '${safeName}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15e3)
    });
    if (!searchRes.ok) throw new Error(`Google Drive folder lookup failed (${searchRes.status})`);
    const searchData = await searchRes.json();
    if (searchData.files?.[0]?.id) return searchData.files[0].id;
    const createRes = await fetch("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId]
      }),
      signal: AbortSignal.timeout(15e3)
    });
    if (!createRes.ok) throw new Error(`Google Drive folder creation failed (${createRes.status})`);
    const created = await createRes.json();
    return created.id;
  })();
  inflightFolderLookups.set(cacheKey, run);
  try {
    return await run;
  } finally {
    inflightFolderLookups.delete(cacheKey);
  }
}
async function ensureDriveFolderPath(rootFolderId, segments) {
  const token = await getGoogleDriveToken();
  let current = rootFolderId;
  for (const segment of segments) {
    current = await findOrCreateFolder(token, segment, current);
  }
  return current;
}
async function uploadDriveJpeg(folderId, fileName, bytes) {
  const token = await getGoogleDriveToken();
  const boundary = "timetrack_" + crypto.randomUUID().replace(/-/g, "");
  const meta = JSON.stringify({ name: fileName, parents: [folderId], mimeType: "image/jpeg" });
  const encoder2 = new TextEncoder();
  const part1 = encoder2.encode(`--${boundary}\r
Content-Type: application/json; charset=UTF-8\r
\r
${meta}\r
--${boundary}\r
Content-Type: image/jpeg\r
\r
`);
  const part3 = encoder2.encode(`\r
--${boundary}--`);
  const body = new Uint8Array(part1.length + bytes.length + part3.length);
  body.set(part1, 0);
  body.set(bytes, part1.length);
  body.set(part3, part1.length + bytes.length);
  const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`
    },
    body,
    signal: AbortSignal.timeout(3e4)
  });
  if (!res.ok) throw new Error(`Google Drive upload failed (${res.status})`);
  const data = await res.json();
  return data.id;
}
async function fetchDriveDataUrl(fileId) {
  if (!DRIVE_ID_RE.test(fileId)) return null;
  const token = await getGoogleDriveToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(2e4)
  });
  if (!res.ok) return null;
  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > MAX_DRIVE_IMAGE_BYTES) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_DRIVE_IMAGE_BYTES) return null;
  let binary = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
async function deleteDriveFile(fileId) {
  if (!DRIVE_ID_RE.test(fileId)) {
    throw new Error("Invalid Google Drive file ID");
  }
  const token = await getGoogleDriveToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15e3)
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Google Drive delete failed (${res.status})`);
  }
}

// supabase/functions/admin-api/teams.ts
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value.trim());
}
async function loadTeamHierarchy(db2, checked3, orgId) {
  const [teamsRes, membersRes, trackingRes] = await Promise.all([
    db2.from("teams").select("*").eq("organization_id", orgId).order("name"),
    db2.from("team_members").select("*").eq("organization_id", orgId),
    db2.from("team_tracking_settings").select("*").eq("organization_id", orgId)
  ]);
  const teams = checked3(teamsRes) ?? [];
  const members = checked3(membersRes) ?? [];
  const trackingRows = checked3(trackingRes) ?? [];
  const teamById = /* @__PURE__ */ new Map();
  const childrenByParent = /* @__PURE__ */ new Map();
  for (const t of teams) {
    teamById.set(t.id, t);
    const key = t.parent_team_id ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(t);
    childrenByParent.set(key, list);
  }
  const memberTeamByUserId = /* @__PURE__ */ new Map();
  const memberUserIdsByTeamId = /* @__PURE__ */ new Map();
  for (const m of members) {
    if (!teamById.has(m.team_id)) continue;
    memberTeamByUserId.set(m.user_id, m.team_id);
    const list = memberUserIdsByTeamId.get(m.team_id) ?? [];
    list.push(m.user_id);
    memberUserIdsByTeamId.set(m.team_id, list);
  }
  const trackingByTeamId = /* @__PURE__ */ new Map();
  for (const row of trackingRows) {
    trackingByTeamId.set(row.team_id, row);
  }
  return {
    teams,
    teamById,
    childrenByParent,
    members,
    memberTeamByUserId,
    memberUserIdsByTeamId,
    trackingByTeamId
  };
}
function getAncestorChain(ctx, teamId) {
  const chain = [];
  const visited = /* @__PURE__ */ new Set();
  let cur = teamId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const team = ctx.teamById.get(cur);
    if (!team) break;
    chain.push(team);
    cur = team.parent_team_id;
  }
  return chain;
}
function getDescendantIds(ctx, teamId, includeSelf = false) {
  const result = /* @__PURE__ */ new Set();
  if (includeSelf && ctx.teamById.has(teamId)) result.add(teamId);
  const queue = [teamId];
  const seen = /* @__PURE__ */ new Set([teamId]);
  while (queue.length > 0) {
    const current = queue.shift();
    const children = ctx.childrenByParent.get(current) ?? [];
    for (const child of children) {
      if (!seen.has(child.id)) {
        seen.add(child.id);
        result.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return result;
}
function wouldCreateTeamCycle(ctx, teamId, candidateParentId) {
  if (!candidateParentId) return false;
  if (candidateParentId === teamId) return true;
  const descendants = getDescendantIds(ctx, teamId, true);
  return descendants.has(candidateParentId);
}
function getAuthorizedTeamIds(actor, ctx) {
  if (actor.role === "super_admin" || actor.role === "admin") return null;
  const allowed = /* @__PURE__ */ new Set();
  for (const team of ctx.teams) {
    if (team.manager_user_id === actor.user_id) {
      const subtree = getDescendantIds(ctx, team.id, true);
      for (const id of subtree) allowed.add(id);
    }
  }
  return allowed;
}
function getAuthorizedUserIdsForManager(actor, ctx) {
  const allowedTeams = getAuthorizedTeamIds(actor, ctx);
  if (allowedTeams === null) return null;
  const allowedUsers = /* @__PURE__ */ new Set();
  for (const teamId of allowedTeams) {
    for (const uid of ctx.memberUserIdsByTeamId.get(teamId) ?? []) {
      allowedUsers.add(uid);
    }
  }
  return allowedUsers;
}
function resolveEffectiveTeamTrackingSettings(ctx, teamId, orgSettings) {
  const orgDefaults = {
    screenshot_tracking: true,
    screenshot_interval_seconds: Number(orgSettings?.screenshot_interval_seconds ?? 300),
    activity_tracking: true,
    website_tracking: true,
    inactivity_tracking: true,
    break_tracking: true,
    alert_monitoring: true,
    inherited_from: "organization",
    source_team_id: null,
    source_team_name: null
  };
  if (!teamId) return orgDefaults;
  const chain = getAncestorChain(ctx, teamId).reverse();
  const resolved = { ...orgDefaults };
  for (const node of chain) {
    const cfg = ctx.trackingByTeamId.get(node.id);
    if (!cfg || cfg.inherit_from_parent) continue;
    const isDirect = node.id === teamId;
    resolved.inherited_from = isDirect ? "team" : "parent_team";
    resolved.source_team_id = node.id;
    resolved.source_team_name = node.name;
    if (typeof cfg.screenshot_tracking === "boolean") resolved.screenshot_tracking = cfg.screenshot_tracking;
    if (typeof cfg.screenshot_interval_seconds === "number") resolved.screenshot_interval_seconds = cfg.screenshot_interval_seconds;
    if (typeof cfg.activity_tracking === "boolean") resolved.activity_tracking = cfg.activity_tracking;
    if (typeof cfg.website_tracking === "boolean") resolved.website_tracking = cfg.website_tracking;
    if (typeof cfg.inactivity_tracking === "boolean") resolved.inactivity_tracking = cfg.inactivity_tracking;
    if (typeof cfg.break_tracking === "boolean") resolved.break_tracking = cfg.break_tracking;
    if (typeof cfg.alert_monitoring === "boolean") resolved.alert_monitoring = cfg.alert_monitoring;
  }
  return resolved;
}
function resolveTeamDefaultShiftId(ctx, teamId) {
  if (!teamId) return null;
  const chain = getAncestorChain(ctx, teamId);
  for (const team of chain) {
    if (team.is_active && team.default_shift_id) return team.default_shift_id;
  }
  return null;
}
function cleanOptionalText(value, maxLen) {
  if (value === void 0 || value === null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}
async function handleTeamAction(action, body, actor, orgId, h) {
  const { db: db2, fail: fail2, checked: checked3, adminAudit } = h;
  if (action !== "list_teams" && action !== "get_team_details" && action !== "save_team" && action !== "delete_team" && action !== "add_team_members" && action !== "remove_team_members" && action !== "move_team_members" && action !== "save_team_tracking_settings" && action !== "assign_user_team" && action !== "bulk_update_users_team") {
    return void 0;
  }
  const ctx = await loadTeamHierarchy(db2, checked3, orgId);
  const authorizedTeamIds = getAuthorizedTeamIds(actor, ctx);
  const isFullAdmin = authorizedTeamIds === null;
  function assertTeamAccess(teamId) {
    if (!ctx.teamById.has(teamId)) fail2(404, "Team not found");
    if (authorizedTeamIds !== null && !authorizedTeamIds.has(teamId)) {
      fail2(403, "You do not have access to this team");
    }
  }
  if (action === "list_teams") {
    const [usersRes, shiftsRes, orgSettingsRes, rulesRes, ruleTeamsRes] = await Promise.all([
      db2.from("approved_users").select("user_id,name,email,employee_code,role,status,department,is_hr,created_at").eq("organization_id", orgId).neq("role", "super_admin").order("name"),
      db2.from("work_shifts").select("id,name,start_time,end_time,break_duration_minutes,is_default,is_active").eq("organization_id", orgId).eq("is_active", true).order("name"),
      db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle(),
      db2.from("alert_rules").select("id,scope_type,include_child_teams,is_active").eq("organization_id", orgId),
      db2.from("alert_rule_teams").select("rule_id,team_id").eq("organization_id", orgId)
    ]);
    const allUsers = checked3(usersRes) ?? [];
    const shifts = checked3(shiftsRes) ?? [];
    const orgSettings = checked3(orgSettingsRes);
    const rules = checked3(rulesRes) ?? [];
    const ruleTeams = checked3(ruleTeamsRes) ?? [];
    const userById = new Map(allUsers.map((u) => [u.user_id, u]));
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const ruleTeamsByRule = /* @__PURE__ */ new Map();
    for (const rt of ruleTeams) {
      const s = ruleTeamsByRule.get(rt.rule_id) ?? /* @__PURE__ */ new Set();
      s.add(rt.team_id);
      ruleTeamsByRule.set(rt.rule_id, s);
    }
    const visibleTeams = ctx.teams.filter((t) => authorizedTeamIds === null || authorizedTeamIds.has(t.id));
    const enrichedTeams = visibleTeams.map((team) => {
      const directUserIds = (ctx.memberUserIdsByTeamId.get(team.id) ?? []).filter((uid) => userById.has(uid));
      const subtreeIds = getDescendantIds(ctx, team.id, true);
      let totalMemberCount = 0;
      for (const sid of subtreeIds) {
        totalMemberCount += (ctx.memberUserIdsByTeamId.get(sid) ?? []).filter((uid) => userById.has(uid)).length;
      }
      const ancestors = getAncestorChain(ctx, team.id);
      const ancestorIds = new Set(ancestors.slice(1).map((a) => a.id));
      let applicableRulesCount = 0;
      for (const rule of rules) {
        if (!rule.is_active) continue;
        if (rule.scope_type === "all_teams") {
          applicableRulesCount++;
        } else {
          const assigned = ruleTeamsByRule.get(rule.id) ?? /* @__PURE__ */ new Set();
          if (assigned.has(team.id)) {
            applicableRulesCount++;
          } else if (rule.include_child_teams) {
            for (const aid of ancestorIds) {
              if (assigned.has(aid)) {
                applicableRulesCount++;
                break;
              }
            }
          }
        }
      }
      const mgr = team.manager_user_id ? userById.get(team.manager_user_id) ?? null : null;
      const shift = team.default_shift_id ? shiftById.get(team.default_shift_id) ?? null : null;
      const ownTracking = ctx.trackingByTeamId.get(team.id) ?? null;
      const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, team.id, orgSettings);
      return {
        ...team,
        parent_team_name: team.parent_team_id ? ctx.teamById.get(team.parent_team_id)?.name ?? null : null,
        manager_name: mgr?.name ?? null,
        manager_email: mgr?.email ?? null,
        default_shift_name: shift?.name ?? null,
        direct_member_count: directUserIds.length,
        total_member_count: totalMemberCount,
        child_count: (ctx.childrenByParent.get(team.id) ?? []).filter((c) => authorizedTeamIds === null || authorizedTeamIds.has(c.id)).length,
        applicable_rules_count: applicableRulesCount,
        tracking_settings: ownTracking,
        effective_tracking_settings: effectiveTracking
      };
    });
    const employeeUsers = allUsers.filter((u) => u.role === "employee" || u.role === "manager");
    const unassignedEmployees = isFullAdmin ? employeeUsers.filter((u) => !ctx.memberTeamByUserId.has(u.user_id)) : [];
    const authorizedUserIds = getAuthorizedUserIdsForManager(actor, ctx);
    const visibleManagerIds = /* @__PURE__ */ new Set();
    if (!isFullAdmin) {
      visibleManagerIds.add(actor.user_id);
      if (authorizedUserIds) {
        for (const uid of authorizedUserIds) visibleManagerIds.add(uid);
      }
      for (const team of visibleTeams) {
        if (team.manager_user_id) visibleManagerIds.add(team.manager_user_id);
      }
    }
    return {
      teams: enrichedTeams,
      totalTeams: enrichedTeams.length,
      unassignedCount: unassignedEmployees.length,
      canManageAllTeams: isFullAdmin,
      shifts,
      managers: allUsers.filter(
        (u) => u.status === "active" && (isFullAdmin || visibleManagerIds.has(u.user_id))
      )
    };
  }
  if (action === "get_team_details") {
    const isUnassigned = body.teamId === "unassigned" || body.teamId === null;
    if (isUnassigned && !isFullAdmin) {
      fail2(403, "Only organization administrators can view unassigned employees");
    }
    const teamId = isUnassigned ? null : String(body.teamId ?? "").trim();
    if (teamId) {
      if (!isValidUuid(teamId)) fail2(400, "Invalid team ID");
      assertTeamAccess(teamId);
    }
    const [usersRes, shiftsRes, shiftAssignRes, orgSettingsRes, rulesRes, ruleTeamsRes, ruleExceptionsRes] = await Promise.all([
      db2.from("approved_users").select("user_id,name,email,employee_code,role,status,department,is_hr,created_at,last_login_at").eq("organization_id", orgId).neq("role", "super_admin").order("name"),
      db2.from("work_shifts").select("id,name,start_time,end_time,break_duration_minutes,is_default,is_active").eq("organization_id", orgId).eq("is_active", true),
      db2.from("employee_shift_assignments").select("user_id,shift_id,effective_from,effective_to").eq("organization_id", orgId).order("effective_from", { ascending: false }),
      db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle(),
      db2.from("alert_rules").select("*").eq("organization_id", orgId).order("updated_at", { ascending: false }),
      db2.from("alert_rule_teams").select("rule_id,team_id").eq("organization_id", orgId),
      db2.from("alert_rule_exceptions").select("rule_id,user_id").eq("organization_id", orgId)
    ]);
    const allUsers = checked3(usersRes) ?? [];
    const shifts = checked3(shiftsRes) ?? [];
    const shiftAssigns = checked3(shiftAssignRes) ?? [];
    const orgSettings = checked3(orgSettingsRes);
    const rules = checked3(rulesRes) ?? [];
    const ruleTeams = checked3(ruleTeamsRes) ?? [];
    const ruleExceptions = checked3(ruleExceptionsRes) ?? [];
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const defaultOrgShift = shifts.find((s) => s.is_default) ?? shifts[0] ?? null;
    const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const userDirectShiftMap = /* @__PURE__ */ new Map();
    for (const a of shiftAssigns) {
      if (userDirectShiftMap.has(a.user_id)) continue;
      if (a.effective_from <= todayStr && (!a.effective_to || a.effective_to >= todayStr)) {
        if (shiftById.has(a.shift_id)) userDirectShiftMap.set(a.user_id, a.shift_id);
      }
    }
    const resolveShiftName = (uid, assignedTeamId) => {
      const explicitShiftId = userDirectShiftMap.get(uid);
      if (explicitShiftId) return shiftById.get(explicitShiftId)?.name ?? null;
      const teamShiftId = resolveTeamDefaultShiftId(ctx, assignedTeamId);
      if (teamShiftId && shiftById.has(teamShiftId)) return shiftById.get(teamShiftId).name;
      return defaultOrgShift?.name ?? null;
    };
    if (isUnassigned) {
      const members2 = allUsers.filter((u) => (u.role === "employee" || u.role === "manager") && !ctx.memberTeamByUserId.has(u.user_id)).map((u) => ({
        ...u,
        team_id: null,
        team_name: "Unassigned",
        assigned_shift_name: resolveShiftName(u.user_id, null)
      }));
      const orgWideRules = rules.filter((r) => r.scope_type === "all_teams").map((r) => ({
        ...r,
        assignment_source: "organization_wide"
      }));
      return {
        team: null,
        isUnassigned: true,
        members: members2,
        trackingSettings: null,
        effectiveTrackingSettings: resolveEffectiveTeamTrackingSettings(ctx, null, orgSettings),
        alertRules: orgWideRules,
        childTeams: []
      };
    }
    const team = ctx.teamById.get(teamId);
    const memberIds = new Set(ctx.memberUserIdsByTeamId.get(team.id) ?? []);
    const memberAssignedAt = new Map(
      ctx.members.filter((m) => m.team_id === team.id).map((m) => [m.user_id, m.assigned_at])
    );
    const members = allUsers.filter((u) => memberIds.has(u.user_id)).map((u) => ({
      ...u,
      team_id: team.id,
      team_name: team.name,
      assigned_at: memberAssignedAt.get(u.user_id) ?? null,
      assigned_shift_name: resolveShiftName(u.user_id, team.id)
    }));
    const ancestors = getAncestorChain(ctx, team.id);
    const ancestorMap = new Map(ancestors.slice(1).map((a) => [a.id, a]));
    const ruleTeamsByRule = /* @__PURE__ */ new Map();
    for (const rt of ruleTeams) {
      const s = ruleTeamsByRule.get(rt.rule_id) ?? /* @__PURE__ */ new Set();
      s.add(rt.team_id);
      ruleTeamsByRule.set(rt.rule_id, s);
    }
    const exceptionCountByRule = /* @__PURE__ */ new Map();
    for (const ex of ruleExceptions) {
      exceptionCountByRule.set(ex.rule_id, (exceptionCountByRule.get(ex.rule_id) ?? 0) + 1);
    }
    const applicableRules = [];
    for (const rule of rules) {
      const rid = String(rule.id);
      if (rule.scope_type === "all_teams") {
        applicableRules.push({
          ...rule,
          assignment_source: "organization_wide",
          inherited_from_team_name: null,
          exception_count: exceptionCountByRule.get(rid) ?? 0
        });
        continue;
      }
      const assigned = ruleTeamsByRule.get(rid) ?? /* @__PURE__ */ new Set();
      if (assigned.has(team.id)) {
        applicableRules.push({
          ...rule,
          assignment_source: "direct",
          inherited_from_team_name: null,
          exception_count: exceptionCountByRule.get(rid) ?? 0
        });
      } else if (rule.include_child_teams === true) {
        for (const anc of ancestors.slice(1)) {
          if (assigned.has(anc.id)) {
            applicableRules.push({
              ...rule,
              assignment_source: "inherited_parent",
              inherited_from_team_name: anc.name,
              exception_count: exceptionCountByRule.get(rid) ?? 0
            });
            break;
          }
        }
      }
    }
    const mgr = team.manager_user_id ? allUsers.find((u) => u.user_id === team.manager_user_id) ?? null : null;
    const shift = team.default_shift_id ? shiftById.get(team.default_shift_id) ?? null : null;
    const childTeams = (ctx.childrenByParent.get(team.id) ?? []).filter((c) => authorizedTeamIds === null || authorizedTeamIds.has(c.id)).map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      is_active: c.is_active,
      direct_member_count: (ctx.memberUserIdsByTeamId.get(c.id) ?? []).length
    }));
    const parentEffective = team.parent_team_id ? resolveEffectiveTeamTrackingSettings(ctx, team.parent_team_id, orgSettings) : resolveEffectiveTeamTrackingSettings(ctx, null, orgSettings);
    return {
      team: {
        ...team,
        parent_team_name: team.parent_team_id ? ancestorMap.get(team.parent_team_id)?.name ?? null : null,
        breadcrumb: ancestors.reverse().map((a) => ({ id: a.id, name: a.name })),
        manager_name: mgr?.name ?? null,
        manager_email: mgr?.email ?? null,
        default_shift_name: shift?.name ?? null,
        direct_member_count: members.length
      },
      isUnassigned: false,
      members,
      trackingSettings: ctx.trackingByTeamId.get(team.id) ?? null,
      parentEffectiveTrackingSettings: parentEffective,
      effectiveTrackingSettings: resolveEffectiveTeamTrackingSettings(ctx, team.id, orgSettings),
      alertRules: applicableRules,
      childTeams
    };
  }
  if (action === "save_team") {
    const teamId = body.teamId ? String(body.teamId).trim() : null;
    if (teamId && !isValidUuid(teamId)) fail2(400, "Invalid team ID");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 120) fail2(400, "Team name is required (1\u2013120 characters)");
    const code = cleanOptionalText(body.code, 40);
    const description = cleanOptionalText(body.description, 500);
    const parentTeamId = body.parentTeamId === void 0 || body.parentTeamId === null || body.parentTeamId === "" ? null : String(body.parentTeamId).trim();
    if (parentTeamId && !isValidUuid(parentTeamId)) fail2(400, "Invalid parent team ID");
    const managerUserId = body.managerUserId === void 0 || body.managerUserId === null || body.managerUserId === "" ? null : String(body.managerUserId).trim();
    const defaultShiftId = body.defaultShiftId === void 0 || body.defaultShiftId === null || body.defaultShiftId === "" ? null : String(body.defaultShiftId).trim();
    if (defaultShiftId && !isValidUuid(defaultShiftId)) fail2(400, "Invalid default work shift ID");
    const isActive = body.isActive === void 0 ? true : Boolean(body.isActive);
    if (parentTeamId) {
      if (!ctx.teamById.has(parentTeamId)) fail2(404, "Parent team not found in this organization");
    }
    if (!isFullAdmin) {
      if (teamId) {
        assertTeamAccess(teamId);
        const existing = ctx.teamById.get(teamId);
        if (parentTeamId !== existing.parent_team_id) {
          if (!parentTeamId || !authorizedTeamIds.has(parentTeamId)) {
            fail2(403, "Team managers can only move teams within their authorized hierarchy");
          }
        }
      } else {
        if (!parentTeamId || !authorizedTeamIds.has(parentTeamId)) {
          fail2(403, "Team managers can only create child teams under teams they manage");
        }
      }
    }
    if (teamId) {
      assertTeamAccess(teamId);
      if (wouldCreateTeamCycle(ctx, teamId, parentTeamId)) {
        fail2(400, "Circular parent-child team hierarchy is not allowed");
      }
    }
    if (managerUserId) {
      const mgr = checked3(
        await db2.from("approved_users").select("user_id,organization_id,status,role").eq("user_id", managerUserId).eq("organization_id", orgId).maybeSingle()
      );
      if (!mgr || mgr.role === "super_admin") fail2(404, "Selected team manager not found in this organization");
      if (mgr.status !== "active") fail2(400, "Selected team manager must be an active account");
    }
    if (defaultShiftId) {
      const shift = checked3(
        await db2.from("work_shifts").select("id,organization_id,is_active").eq("id", defaultShiftId).eq("organization_id", orgId).maybeSingle()
      );
      if (!shift || !shift.is_active) fail2(404, "Selected work shift not found in this organization");
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (teamId) {
      const existing = ctx.teamById.get(teamId);
      const res = await db2.from("teams").update({
        name,
        code,
        description,
        parent_team_id: parentTeamId,
        manager_user_id: managerUserId,
        default_shift_id: defaultShiftId,
        is_active: isActive,
        updated_at: nowIso
      }).eq("id", teamId).eq("organization_id", orgId).select("*").single();
      if (res.error?.code === "23505") fail2(409, "A team with this name or code already exists at this level");
      const updated = checked3(res);
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: "team_updated",
        target_id: teamId,
        details: `Updated team "${name}"`,
        metadata: {
          previous: { name: existing.name, parent_team_id: existing.parent_team_id, is_active: existing.is_active },
          updated: { name, parent_team_id: parentTeamId, is_active: isActive }
        }
      });
      return { ok: true, team: updated };
    }
    const insertRes = await db2.from("teams").insert({
      organization_id: orgId,
      name,
      code,
      description,
      parent_team_id: parentTeamId,
      manager_user_id: managerUserId,
      default_shift_id: defaultShiftId,
      is_active: isActive,
      created_by: actor.user_id,
      updated_at: nowIso
    }).select("*").single();
    if (insertRes.error?.code === "23505") fail2(409, "A team with this name or code already exists at this level");
    const created = checked3(insertRes);
    await db2.from("team_tracking_settings").upsert({
      team_id: created.id,
      organization_id: orgId,
      inherit_from_parent: true,
      updated_by: actor.user_id,
      updated_at: nowIso
    }, { onConflict: "team_id" });
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "team_created",
      target_id: created.id,
      details: `Created team "${name}"`,
      metadata: { parent_team_id: parentTeamId, manager_user_id: managerUserId, default_shift_id: defaultShiftId }
    });
    return { ok: true, team: created };
  }
  if (action === "delete_team") {
    const teamId = String(body.teamId ?? "").trim();
    if (!isValidUuid(teamId)) fail2(400, "Invalid team ID");
    assertTeamAccess(teamId);
    const team = ctx.teamById.get(teamId);
    if (!isFullAdmin && (!team.parent_team_id || !authorizedTeamIds.has(team.parent_team_id))) {
      fail2(403, "Only organization administrators can delete top-level managed teams");
    }
    const reassignEmployeesTo = body.reassignEmployeesToTeamId === void 0 || body.reassignEmployeesToTeamId === null || body.reassignEmployeesToTeamId === "" ? null : String(body.reassignEmployeesToTeamId).trim();
    const reassignChildrenTo = body.reassignChildrenToParentId === void 0 || body.reassignChildrenToParentId === null || body.reassignChildrenToParentId === "" ? null : String(body.reassignChildrenToParentId).trim();
    if (reassignEmployeesTo) {
      if (!isValidUuid(reassignEmployeesTo) || reassignEmployeesTo === teamId) {
        fail2(400, "Invalid reassignment target team for employees");
      }
      assertTeamAccess(reassignEmployeesTo);
    }
    const directChildren = ctx.childrenByParent.get(teamId) ?? [];
    if (reassignChildrenTo) {
      if (!isValidUuid(reassignChildrenTo) || reassignChildrenTo === teamId) {
        fail2(400, "Invalid reassignment target parent team for child teams");
      }
      assertTeamAccess(reassignChildrenTo);
      const subtree = getDescendantIds(ctx, teamId, true);
      if (subtree.has(reassignChildrenTo)) {
        fail2(400, "Cannot reassign child teams under a descendant of the deleted team");
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const existingMemberIds = ctx.memberUserIdsByTeamId.get(teamId) ?? [];
    if (!isFullAdmin) {
      if (existingMemberIds.length > 0 && !reassignEmployeesTo) {
        fail2(403, "Team managers must reassign existing team members to an authorized team before deleting this team");
      }
      if (directChildren.length > 0 && reassignChildrenTo === null && !team.parent_team_id) {
        fail2(403, "Team managers must reassign sub-teams to an authorized parent team before deleting this team");
      }
    }
    if (existingMemberIds.length > 0) {
      if (reassignEmployeesTo) {
        checked3(
          await db2.from("team_members").update({ team_id: reassignEmployeesTo, assigned_by: actor.user_id, updated_at: nowIso }).eq("organization_id", orgId).eq("team_id", teamId)
        );
      } else {
        checked3(
          await db2.from("team_members").delete().eq("organization_id", orgId).eq("team_id", teamId)
        );
      }
    }
    if (directChildren.length > 0) {
      const targetParent = reassignChildrenTo !== null ? reassignChildrenTo : !isFullAdmin ? team.parent_team_id : body.promoteChildrenToParent === true ? team.parent_team_id : null;
      checked3(
        await db2.from("teams").update({ parent_team_id: targetParent, updated_at: nowIso }).eq("organization_id", orgId).eq("parent_team_id", teamId)
      );
    }
    checked3(await db2.from("teams").delete().eq("id", teamId).eq("organization_id", orgId));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "team_deleted",
      target_id: teamId,
      details: `Deleted team "${team.name}" (${existingMemberIds.length} member(s), ${directChildren.length} child team(s))`,
      metadata: {
        reassigned_employees_to: reassignEmployeesTo,
        reassigned_children_to: reassignChildrenTo,
        member_count: existingMemberIds.length,
        child_count: directChildren.length
      }
    });
    return {
      ok: true,
      deletedTeamId: teamId,
      reassignedMembers: existingMemberIds.length,
      reassignedChildren: directChildren.length
    };
  }
  if (action === "add_team_members" || action === "move_team_members") {
    const targetTeamId = action === "move_team_members" && (body.targetTeamId === null || body.targetTeamId === "" || body.targetTeamId === "unassigned") ? null : String(body.targetTeamId ?? body.teamId ?? "").trim();
    if (targetTeamId) {
      if (!isValidUuid(targetTeamId)) fail2(400, "Invalid target team ID");
      assertTeamAccess(targetTeamId);
    } else if (!isFullAdmin) {
      fail2(403, "Only organization administrators can move employees to Unassigned");
    }
    const rawIds = Array.isArray(body.userIds) ? body.userIds : [];
    const userIds = [...new Set(rawIds.map((v) => String(v ?? "").trim()).filter(Boolean))];
    if (!userIds.length || userIds.length > 500) fail2(400, "Select between 1 and 500 employees");
    const orgUsers = checked3(
      await db2.from("approved_users").select("user_id,organization_id,role").eq("organization_id", orgId).in("user_id", userIds)
    ) ?? [];
    if (orgUsers.length !== userIds.length || orgUsers.some((u) => u.role === "super_admin")) {
      fail2(404, "One or more selected employees do not belong to this organization");
    }
    if (!isFullAdmin) {
      if (orgUsers.some((u) => u.role === "admin")) {
        fail2(403, "Team managers cannot reassign organization administrators");
      }
      for (const uid of userIds) {
        const currentTeamId = ctx.memberTeamByUserId.get(uid);
        if (!currentTeamId || !authorizedTeamIds.has(currentTeamId)) {
          fail2(403, "Cannot assign or move employees outside your management scope");
        }
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (!targetTeamId) {
      checked3(
        await db2.from("team_members").delete().eq("organization_id", orgId).in("user_id", userIds)
      );
    } else {
      const rows = userIds.map((uid) => ({
        organization_id: orgId,
        team_id: targetTeamId,
        user_id: uid,
        assigned_by: actor.user_id,
        assigned_at: nowIso,
        updated_at: nowIso
      }));
      checked3(await db2.from("team_members").upsert(rows, { onConflict: "organization_id,user_id" }));
    }
    const targetName = targetTeamId ? ctx.teamById.get(targetTeamId)?.name ?? targetTeamId : "Unassigned";
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: action === "add_team_members" ? "team_members_added" : "team_members_moved",
      target_id: targetTeamId,
      details: `Assigned ${userIds.length} employee(s) to ${targetName}`,
      metadata: { user_ids: userIds, target_team_id: targetTeamId }
    });
    return { ok: true, count: userIds.length, teamId: targetTeamId };
  }
  if (action === "remove_team_members") {
    if (!isFullAdmin) {
      fail2(403, "Only organization administrators can unassign employees from teams");
    }
    const teamId = String(body.teamId ?? "").trim();
    if (!isValidUuid(teamId)) fail2(400, "Invalid team ID");
    assertTeamAccess(teamId);
    const rawIds = Array.isArray(body.userIds) ? body.userIds : [];
    const userIds = [...new Set(rawIds.map((v) => String(v ?? "").trim()).filter(Boolean))];
    if (!userIds.length || userIds.length > 500) fail2(400, "Select between 1 and 500 employees");
    checked3(
      await db2.from("team_members").delete().eq("organization_id", orgId).eq("team_id", teamId).in("user_id", userIds)
    );
    const team = ctx.teamById.get(teamId);
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "team_members_removed",
      target_id: teamId,
      details: `Removed ${userIds.length} employee(s) from team "${team.name}" (accounts preserved as Unassigned)`,
      metadata: { user_ids: userIds }
    });
    return { ok: true, count: userIds.length };
  }
  if (action === "assign_user_team" || action === "bulk_update_users_team") {
    const targetTeamId = body.teamId === void 0 || body.teamId === null || body.teamId === "" || body.teamId === "unassigned" ? null : String(body.teamId).trim();
    if (targetTeamId) {
      if (!isValidUuid(targetTeamId)) fail2(400, "Invalid team ID");
      assertTeamAccess(targetTeamId);
    } else if (!isFullAdmin) {
      fail2(403, "Only organization administrators can unassign employees from teams");
    }
    const userIds = action === "assign_user_team" ? [String(body.userId ?? "").trim()].filter(Boolean) : [...new Set((Array.isArray(body.userIds) ? body.userIds : []).map((v) => String(v ?? "").trim()).filter(Boolean))];
    if (!userIds.length || userIds.length > 500) fail2(400, "Select at least one employee");
    const orgUsers = checked3(
      await db2.from("approved_users").select("user_id,organization_id,role").eq("organization_id", orgId).in("user_id", userIds)
    ) ?? [];
    if (orgUsers.length !== userIds.length || orgUsers.some((u) => u.role === "super_admin")) {
      fail2(404, "Employee not found in this organization");
    }
    if (!isFullAdmin) {
      for (const uid of userIds) {
        const currentTeamId = ctx.memberTeamByUserId.get(uid);
        if (!currentTeamId || !authorizedTeamIds.has(currentTeamId)) {
          fail2(403, "You can only reassign employees within your authorized teams");
        }
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (!targetTeamId) {
      checked3(await db2.from("team_members").delete().eq("organization_id", orgId).in("user_id", userIds));
    } else {
      const rows = userIds.map((uid) => ({
        organization_id: orgId,
        team_id: targetTeamId,
        user_id: uid,
        assigned_by: actor.user_id,
        assigned_at: nowIso,
        updated_at: nowIso
      }));
      checked3(await db2.from("team_members").upsert(rows, { onConflict: "organization_id,user_id" }));
    }
    const targetName = targetTeamId ? ctx.teamById.get(targetTeamId)?.name ?? targetTeamId : "Unassigned";
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: action === "assign_user_team" ? "user_team_assigned" : "users_team_bulk_updated",
      target_id: targetTeamId,
      details: `Updated team assignment for ${userIds.length} employee(s) to ${targetName}`,
      metadata: { user_ids: userIds, team_id: targetTeamId }
    });
    return { ok: true, count: userIds.length, teamId: targetTeamId, teamName: targetName };
  }
  if (action === "save_team_tracking_settings") {
    const teamId = String(body.teamId ?? "").trim();
    if (!isValidUuid(teamId)) fail2(400, "Invalid team ID");
    assertTeamAccess(teamId);
    const inheritFromParent = body.inheritFromParent !== false;
    const boolOrNull = (val, label) => {
      if (val === void 0 || val === null) return null;
      if (typeof val !== "boolean") fail2(400, `Invalid ${label}`);
      return val;
    };
    let screenshotInterval = null;
    if (body.screenshotIntervalSeconds !== void 0 && body.screenshotIntervalSeconds !== null && body.screenshotIntervalSeconds !== "") {
      const num = Number(body.screenshotIntervalSeconds);
      if (!Number.isInteger(num) || num < 30 || num > 3600) {
        fail2(400, "Screenshot interval must be between 30 and 3600 seconds");
      }
      screenshotInterval = num;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const payload = {
      team_id: teamId,
      organization_id: orgId,
      inherit_from_parent: inheritFromParent,
      screenshot_tracking: inheritFromParent ? null : boolOrNull(body.screenshotTracking, "screenshot tracking"),
      screenshot_interval_seconds: inheritFromParent ? null : screenshotInterval,
      activity_tracking: inheritFromParent ? null : boolOrNull(body.activityTracking, "activity tracking"),
      website_tracking: inheritFromParent ? null : boolOrNull(body.websiteTracking, "website tracking"),
      inactivity_tracking: inheritFromParent ? null : boolOrNull(body.inactivityTracking, "inactivity tracking"),
      break_tracking: inheritFromParent ? null : boolOrNull(body.breakTracking, "break tracking"),
      alert_monitoring: inheritFromParent ? null : boolOrNull(body.alertMonitoring, "alert monitoring"),
      updated_by: actor.user_id,
      updated_at: nowIso
    };
    checked3(await db2.from("team_tracking_settings").upsert(payload, { onConflict: "team_id" }));
    const refreshedCtx = await loadTeamHierarchy(db2, checked3, orgId);
    const orgSettings = checked3(await db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const effective = resolveEffectiveTeamTrackingSettings(refreshedCtx, teamId, orgSettings);
    const team = ctx.teamById.get(teamId);
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "team_tracking_settings_updated",
      target_id: teamId,
      details: `Updated tracking settings for team "${team.name}" (${inheritFromParent ? "Inherited" : "Custom"})`,
      metadata: payload
    });
    return { ok: true, trackingSettings: payload, effectiveTrackingSettings: effective };
  }
  return void 0;
}

// supabase/functions/admin-api/attendance.ts
var VALID_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
var VALID_ATTENDANCE_STATUSES = /* @__PURE__ */ new Set([
  "present",
  "absent",
  "half_day",
  "leave",
  "missing_checkout",
  "holiday",
  "weekly_off"
]);
var VALID_HOLIDAY_TYPES = /* @__PURE__ */ new Set(["public", "company", "optional"]);
var VALID_HALF_DAY_PERIODS = /* @__PURE__ */ new Set(["first_half", "second_half"]);
function isValidTimeZone(tz) {
  if (!tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
function isValidDateStr(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}
function isValidTimeStr(value) {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
}
function normalizeTimeStr(value) {
  return value.length === 5 ? `${value}:00` : value;
}
function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}
function getLocalDate(date = /* @__PURE__ */ new Date(), timeZone = "Asia/Kolkata") {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "Asia/Kolkata";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: safeTz
  }).format(date);
}
function getWeekdayName(dateStr) {
  const d = /* @__PURE__ */ new Date(`${dateStr}T00:00:00Z`);
  return VALID_WEEKDAYS[d.getUTCDay()] ?? "sun";
}
function diffSeconds(startIso, endIso) {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.floor((e - s) / 1e3);
}
function diffMinutes(startIso, endIso) {
  return Math.floor(diffSeconds(startIso, endIso) / 60);
}
function getTimeZoneOffsetMinutes(date, timeZone) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "Asia/Kolkata";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const utcFromLocal = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  return Math.round((utcFromLocal - date.getTime()) / 6e4);
}
function buildScheduledTimestamp(dateStr, timeStr, timeZone = "Asia/Kolkata") {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "Asia/Kolkata";
  const cleanTime = normalizeTimeStr(timeStr);
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm, ss] = cleanTime.split(":").map(Number);
  const approxUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss);
  const offset1 = getTimeZoneOffsetMinutes(new Date(approxUtcMs), safeTz);
  const candidateMs = approxUtcMs - offset1 * 6e4;
  const offset2 = getTimeZoneOffsetMinutes(new Date(candidateMs), safeTz);
  return new Date(approxUtcMs - offset2 * 6e4).toISOString();
}
function buildShiftWindow(dateStr, startTime, endTime, timeZone = "Asia/Kolkata") {
  const normStart = normalizeTimeStr(startTime);
  const normEnd = normalizeTimeStr(endTime);
  const isOvernight = normEnd <= normStart;
  const endDateStr = isOvernight ? shiftDateStr(dateStr, 1) : dateStr;
  return {
    scheduledStartAt: buildScheduledTimestamp(dateStr, normStart, timeZone),
    scheduledEndAt: buildScheduledTimestamp(endDateStr, normEnd, timeZone),
    isOvernight
  };
}
function localDayRangeIso(dateStr, timeZone = "Asia/Kolkata") {
  const startIso = buildScheduledTimestamp(dateStr, "00:00:00", timeZone);
  const nextDayStartIso = buildScheduledTimestamp(shiftDateStr(dateStr, 1), "00:00:00", timeZone);
  const endIso = new Date(Date.parse(nextDayStartIso) - 1).toISOString();
  return { startIso, nextDayStartIso, endIso };
}
function computeBreakTotals(breaks) {
  let total_break_seconds = 0;
  let paid_break_seconds = 0;
  let unpaid_break_seconds = 0;
  for (const b of breaks) {
    if (!b.end_at) continue;
    const s = diffSeconds(b.start_at, b.end_at);
    total_break_seconds += s;
    if (b.is_paid) paid_break_seconds += s;
    else unpaid_break_seconds += s;
  }
  return {
    total_break_seconds,
    paid_break_seconds,
    unpaid_break_seconds,
    total_break_minutes: Math.floor(total_break_seconds / 60),
    paid_break_minutes: Math.floor(paid_break_seconds / 60),
    unpaid_break_minutes: Math.floor(unpaid_break_seconds / 60)
  };
}
function computeMetrics(params) {
  const expected = Math.max(0, params.scheduledDurationMinutes - params.scheduledUnpaidBreakMinutes);
  const breakTotals = computeBreakTotals(params.breaks);
  const gross_seconds = params.checkInAt && params.checkOutAt ? diffSeconds(params.checkInAt, params.checkOutAt) : 0;
  const net_seconds = Math.max(0, gross_seconds - breakTotals.unpaid_break_seconds);
  const gross_minutes = Math.floor(gross_seconds / 60);
  const net_minutes = Math.floor(net_seconds / 60);
  let is_late = false;
  let late_minutes = 0;
  if (params.checkInAt && params.scheduledStartAt) {
    const rawLate = diffMinutes(params.scheduledStartAt, params.checkInAt);
    if (rawLate > params.lateGraceMinutes) {
      is_late = true;
      late_minutes = rawLate;
    }
  }
  let is_early_departure = false;
  let early_departure_minutes = 0;
  if (params.checkOutAt && params.scheduledEndAt) {
    const rawEarly = diffMinutes(params.checkOutAt, params.scheduledEndAt);
    if (rawEarly > params.earlyDepartureGraceMinutes) {
      is_early_departure = true;
      early_departure_minutes = rawEarly;
    }
  }
  let overtime_minutes = 0;
  if (params.overtimeEnabled && params.checkOutAt) {
    const rawOt = net_minutes - expected;
    if (rawOt >= params.overtimeMinMinutes) overtime_minutes = rawOt;
  }
  const shortfall_minutes = params.checkOutAt ? Math.max(0, expected - net_minutes) : 0;
  return {
    gross_minutes,
    total_break_minutes: breakTotals.total_break_minutes,
    paid_break_minutes: breakTotals.paid_break_minutes,
    unpaid_break_minutes: breakTotals.unpaid_break_minutes,
    net_minutes,
    overtime_minutes,
    shortfall_minutes,
    is_late,
    late_minutes,
    is_early_departure,
    early_departure_minutes
  };
}
function calculateLeaveDays(fromDate, toDate, isHalfDay, weeklyOffs = ["sun"], holidayDates = []) {
  if (!isValidDateStr(fromDate) || !isValidDateStr(toDate) || toDate < fromDate) return 0;
  const offSet = new Set(weeklyOffs.map((d) => d.toLowerCase()));
  const holidaySet = new Set(holidayDates);
  if (isHalfDay) {
    if (fromDate !== toDate) return 0;
    return offSet.has(getWeekdayName(fromDate)) || holidaySet.has(fromDate) ? 0 : 0.5;
  }
  let count = 0;
  let cursor = fromDate;
  while (cursor <= toDate) {
    if (!offSet.has(getWeekdayName(cursor)) && !holidaySet.has(cursor)) {
      count += 1;
    }
    cursor = shiftDateStr(cursor, 1);
  }
  return count;
}
function computeMonthlyAttendanceSummary(input) {
  const daysInMonth = new Date(Date.UTC(input.year, input.month, 0)).getUTCDate();
  const offSet = new Set(input.weeklyOffs.map((d) => d.toLowerCase()));
  const holidaySet = new Set(input.holidays.map((h) => h.holiday_date));
  const recordMap = new Map(input.records.map((r) => [`${r.user_id}:${r.attendance_date}`, r]));
  const leavesByUser = /* @__PURE__ */ new Map();
  for (const lv of input.leaves) {
    const arr = leavesByUser.get(lv.user_id) ?? [];
    arr.push(lv);
    leavesByUser.set(lv.user_id, arr);
  }
  const defaultExpected = input.defaultShiftExpectedMinutes ?? 480;
  const missingHours = input.autoMarkMissingCheckoutHours ?? 16;
  const nowMs = Date.now();
  const employee_summaries = input.employees.map((emp) => {
    const joinDate = emp.created_at && Number.isFinite(Date.parse(emp.created_at)) ? getLocalDate(new Date(emp.created_at), input.timezone) : null;
    const empLeaves = leavesByUser.get(emp.user_id) ?? [];
    let scheduled_working_days = 0;
    let present_days = 0;
    let absent_days = 0;
    let half_days = 0;
    let leave_days = 0;
    let weekly_offs = 0;
    let public_holidays = 0;
    let missing_checkout_days = 0;
    let upcoming_days = 0;
    let late_arrival_count = 0;
    let early_departure_count = 0;
    let total_gross_minutes = 0;
    let total_net_minutes = 0;
    let expected_working_minutes = 0;
    let total_break_minutes = 0;
    let total_paid_break_minutes = 0;
    let total_unpaid_break_minutes = 0;
    let total_overtime_minutes = 0;
    let shortfall_minutes = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${input.year}-${String(input.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const rec = recordMap.get(`${emp.user_id}:${dateStr}`) ?? null;
      const isHoliday = holidaySet.has(dateStr);
      const isWeeklyOff = offSet.has(getWeekdayName(dateStr));
      const lv = empLeaves.find((l) => l.from_date <= dateStr && l.to_date >= dateStr) ?? null;
      if (!rec && joinDate && dateStr < joinDate) {
        continue;
      }
      if (rec) {
        const isStaleOpen = Boolean(
          rec.check_in_at && !rec.check_out_at && (dateStr < input.today || dateStr === input.today && nowMs - Date.parse(rec.check_in_at) >= missingHours * 36e5)
        );
        const effectiveStatus = isStaleOpen ? "missing_checkout" : rec.status;
        if (!isHoliday && !isWeeklyOff) scheduled_working_days += 1;
        if (isHoliday) public_holidays += 1;
        else if (isWeeklyOff) weekly_offs += 1;
        if (effectiveStatus === "present") present_days += 1;
        else if (effectiveStatus === "half_day") {
          half_days += 1;
          if (lv?.is_half_day) leave_days += 0.5;
        } else if (effectiveStatus === "leave") leave_days += lv?.is_half_day ? 0.5 : 1;
        else if (effectiveStatus === "missing_checkout") missing_checkout_days += 1;
        else if (effectiveStatus === "absent") absent_days += 1;
        if (rec.is_late) late_arrival_count += 1;
        if (rec.is_early_departure) early_departure_count += 1;
        const recExpected = Math.max(0, (rec.scheduled_duration_minutes ?? 540) - (rec.scheduled_unpaid_break_minutes ?? 60));
        if (!isHoliday && !isWeeklyOff) expected_working_minutes += recExpected;
        total_gross_minutes += rec.gross_minutes ?? 0;
        total_net_minutes += rec.net_minutes ?? 0;
        total_break_minutes += rec.total_break_minutes ?? 0;
        total_paid_break_minutes += rec.paid_break_minutes ?? 0;
        total_unpaid_break_minutes += rec.unpaid_break_minutes ?? 0;
        total_overtime_minutes += rec.overtime_minutes ?? 0;
        shortfall_minutes += rec.shortfall_minutes ?? 0;
        continue;
      }
      if (isHoliday) {
        public_holidays += 1;
        continue;
      }
      if (isWeeklyOff) {
        weekly_offs += 1;
        continue;
      }
      if (dateStr > input.today) {
        upcoming_days += 1;
        continue;
      }
      scheduled_working_days += 1;
      if (lv) {
        if (lv.is_half_day) {
          leave_days += 0.5;
          if (dateStr < input.today) absent_days += 0.5;
        } else {
          leave_days += 1;
        }
        continue;
      }
      expected_working_minutes += defaultExpected;
      if (dateStr < input.today) {
        absent_days += 1;
        shortfall_minutes += defaultExpected;
      }
    }
    const effectiveScheduled = Math.max(0, scheduled_working_days - leave_days);
    const attendance_percentage = scheduled_working_days > 0 ? Math.min(100, Math.round((present_days + half_days * 0.5) / scheduled_working_days * 1e4) / 100) : 0;
    const effective_attendance_percentage = effectiveScheduled > 0 ? Math.min(100, Math.round((present_days + half_days * 0.5) / effectiveScheduled * 1e4) / 100) : leave_days > 0 ? 100 : 0;
    return {
      user_id: emp.user_id,
      name: emp.name,
      email: emp.email ?? "",
      department: emp.department || "General",
      total_calendar_days: daysInMonth,
      scheduled_working_days,
      present_days,
      absent_days,
      half_days,
      leave_days,
      weekly_offs,
      public_holidays,
      missing_checkout_days,
      upcoming_days,
      late_arrival_count,
      early_departure_count,
      total_gross_minutes,
      total_net_minutes,
      expected_working_minutes,
      total_break_minutes,
      total_paid_break_minutes,
      total_unpaid_break_minutes,
      total_overtime_minutes,
      shortfall_minutes,
      attendance_percentage,
      effective_attendance_percentage
    };
  });
  const totals = employee_summaries.reduce(
    (acc, row) => ({
      total_employees: acc.total_employees + 1,
      scheduled_working_days: acc.scheduled_working_days + row.scheduled_working_days,
      present_days: acc.present_days + row.present_days,
      absent_days: acc.absent_days + row.absent_days,
      half_days: acc.half_days + row.half_days,
      leave_days: acc.leave_days + row.leave_days,
      weekly_offs: acc.weekly_offs + row.weekly_offs,
      public_holidays: acc.public_holidays + row.public_holidays,
      missing_checkout_days: acc.missing_checkout_days + row.missing_checkout_days,
      late_arrival_count: acc.late_arrival_count + row.late_arrival_count,
      early_departure_count: acc.early_departure_count + row.early_departure_count,
      total_gross_minutes: acc.total_gross_minutes + row.total_gross_minutes,
      total_net_minutes: acc.total_net_minutes + row.total_net_minutes,
      expected_working_minutes: acc.expected_working_minutes + row.expected_working_minutes,
      total_break_minutes: acc.total_break_minutes + row.total_break_minutes,
      total_overtime_minutes: acc.total_overtime_minutes + row.total_overtime_minutes,
      shortfall_minutes: acc.shortfall_minutes + row.shortfall_minutes
    }),
    {
      total_employees: 0,
      scheduled_working_days: 0,
      present_days: 0,
      absent_days: 0,
      half_days: 0,
      leave_days: 0,
      weekly_offs: 0,
      public_holidays: 0,
      missing_checkout_days: 0,
      late_arrival_count: 0,
      early_departure_count: 0,
      total_gross_minutes: 0,
      total_net_minutes: 0,
      expected_working_minutes: 0,
      total_break_minutes: 0,
      total_overtime_minutes: 0,
      shortfall_minutes: 0
    }
  );
  return {
    total_calendar_days: daysInMonth,
    summary: {
      ...totals,
      total_calendar_days: daysInMonth,
      attendance_percentage: totals.scheduled_working_days > 0 ? Math.min(100, Math.round((totals.present_days + totals.half_days * 0.5) / totals.scheduled_working_days * 1e4) / 100) : 0
    },
    employee_summaries
  };
}
async function resolveEmployeeShift({ db: db2, checked: checked3 }, orgId, userId, date, preloadedTeamCtx) {
  const assignments = checked3(await db2.from("employee_shift_assignments").select("effective_to, shift:work_shifts(*)").eq("organization_id", orgId).eq("user_id", userId).lte("effective_from", date).or(`effective_to.is.null,effective_to.gte.${date}`).order("effective_from", { ascending: false }).order("created_at", { ascending: false })) ?? [];
  const assignment = assignments.find(({ shift }) => shift?.organization_id === orgId && shift.is_active);
  if (assignment?.shift) return assignment.shift;
  try {
    const teamCtx = preloadedTeamCtx ?? await loadTeamHierarchy(db2, checked3, orgId);
    const teamId = teamCtx.memberTeamByUserId.get(userId) ?? null;
    const teamShiftId = resolveTeamDefaultShiftId(teamCtx, teamId);
    if (teamShiftId) {
      const teamShift = checked3(await db2.from("work_shifts").select("*").eq("id", teamShiftId).eq("organization_id", orgId).eq("is_active", true).maybeSingle());
      if (teamShift) return teamShift;
    }
  } catch {
  }
  return checked3(await db2.from("work_shifts").select("*").eq("organization_id", orgId).eq("is_default", true).eq("is_active", true).order("created_at").order("id").limit(1).maybeSingle());
}
function deterministicUuidFromHex(hexStr) {
  const clean = hexStr.replace(/[^a-f0-9]/gi, "").padEnd(32, "0").toLowerCase();
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-4${clean.slice(13, 16)}-8${clean.slice(17, 20)}-${clean.slice(20, 32)}`;
}
function matchDesktopBreakType(reasonText, breakTypes) {
  const lower = String(reasonText ?? "").trim().toLowerCase();
  const sameName = breakTypes.find((bt) => bt.name.trim().toLowerCase() === lower);
  if (sameName) return sameName;
  const byCode = (code) => breakTypes.find((bt) => bt.code.toLowerCase() === code);
  const byName = (term) => breakTypes.find((bt) => bt.name.toLowerCase().includes(term));
  if (lower.includes("lunch")) return byCode("lunch") ?? byName("lunch") ?? breakTypes[0] ?? null;
  if (lower.includes("tea") || lower.includes("coffee")) return byCode("tea") ?? byName("tea") ?? byName("coffee") ?? breakTypes[0] ?? null;
  if (lower.includes("personal")) return byCode("personal") ?? byName("personal") ?? breakTypes[0] ?? null;
  if (lower.includes("meeting")) {
    const meeting = byCode("meeting") ?? byName("meeting");
    if (meeting) return meeting;
  }
  return byCode("other") ?? byName("other") ?? breakTypes[0] ?? null;
}
async function syncDesktopAttendance(h, params) {
  const { db: db2, checked: checked3 } = h;
  const { orgId, userId, localDate, status, historical, monitoredSeconds, explicitCheckout, explicitCheckoutAt, legacyCheckout, pauseReasons, breakTypeIds } = params;
  const existing = checked3(
    await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("attendance_date", localDate).maybeSingle()
  );
  if (existing?.is_manual_override) return;
  const allSegments = checked3(
    await db2.from("time_segments").select("id,type,start_at,end_at,duration_seconds,reason").eq("organization_id", orgId).eq("user_id", userId).eq("local_date", localDate).order("start_at", { ascending: true })
  ) ?? [];
  const workSegments = allSegments.filter((s) => s.type === "monitoring" || s.type === "paused_manual" || s.type === "paused_system" || s.type === "idle");
  const hasDesktopActivity = status !== "idle" || monitoredSeconds > 0 || explicitCheckout || Boolean(legacyCheckout) || workSegments.length > 0;
  if (!hasDesktopActivity) return;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const monitoringSegs = allSegments.filter((s) => s.type === "monitoring");
  const earliestSeg = monitoringSegs[0] ?? workSegments[0] ?? null;
  let checkInAt = earliestSeg?.start_at ?? existing?.check_in_at ?? new Date(Date.now() - Math.max(0, monitoredSeconds) * 1e3).toISOString();
  if (existing?.check_in_at && Date.parse(existing.check_in_at) < Date.parse(checkInAt)) {
    checkInAt = existing.check_in_at;
  }
  const [settingsRes, holidayRes, leaveRes, breakTypesRes] = await Promise.all([
    db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle(),
    db2.from("organization_holidays").select("id").eq("organization_id", orgId).eq("holiday_date", localDate).maybeSingle(),
    db2.from("leave_requests").select("id,is_half_day").eq("organization_id", orgId).eq("user_id", userId).eq("status", "approved").lte("from_date", localDate).gte("to_date", localDate).maybeSingle(),
    db2.from("break_types").select("id,name,code,is_paid,max_duration_minutes,is_active").eq("organization_id", orgId)
  ]);
  const settings = checked3(settingsRes);
  const tz = settings?.timezone || "Asia/Kolkata";
  const isHoliday = Boolean(checked3(holidayRes));
  const approvedLeave = checked3(leaveRes);
  const allBreakTypes = checked3(breakTypesRes) ?? [];
  const activeBreakTypes = allBreakTypes.filter((bt) => bt.is_active);
  const weeklyOffs = settings?.weekly_offs ?? ["sun"];
  const isWeeklyOff = weeklyOffs.map((d) => d.toLowerCase()).includes(getWeekdayName(localDate));
  const isNonWorkingDay = isHoliday || isWeeklyOff;
  let shift = existing?.shift_id ? checked3(await db2.from("work_shifts").select("*").eq("id", existing.shift_id).eq("organization_id", orgId).maybeSingle()) : null;
  if (!existing && !shift) {
    shift = await resolveEmployeeShift(h, orgId, userId, localDate);
  }
  const shiftWindow = !existing && shift ? buildShiftWindow(localDate, shift.start_time, shift.end_time, tz) : null;
  const scheduledStartAt = existing ? existing.scheduled_start_at : isNonWorkingDay ? null : shiftWindow?.scheduledStartAt ?? null;
  const scheduledEndAt = existing ? existing.scheduled_end_at : isNonWorkingDay ? null : shiftWindow?.scheduledEndAt ?? null;
  const scheduledDurationMinutes = existing?.scheduled_duration_minutes ?? (isNonWorkingDay ? 0 : shift?.scheduled_duration_minutes ?? 540);
  const scheduledUnpaidBreakMinutes = existing?.scheduled_unpaid_break_minutes ?? (isNonWorkingDay ? 0 : shift?.unpaid_break_minutes ?? 60);
  const lateGrace = shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15;
  const earlyGrace = shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15;
  const rawLate = scheduledStartAt ? diffMinutes(scheduledStartAt, checkInAt) : 0;
  const isLate = !isNonWorkingDay && rawLate > lateGrace;
  const baseStatus = approvedLeave?.is_half_day ? "half_day" : "present";
  let record = existing;
  if (!record) {
    const insertRes = await db2.from("attendance_records").insert({
      organization_id: orgId,
      user_id: userId,
      attendance_date: localDate,
      shift_id: shift?.id ?? null,
      shift_name_snapshot: shift?.name ?? "Default Shift",
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: scheduledDurationMinutes,
      scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
      check_in_at: checkInAt,
      status: baseStatus,
      is_late: isLate,
      late_minutes: isLate ? rawLate : 0,
      updated_at: nowIso
    }).select().single();
    if (insertRes.error?.code === "23505") {
      record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("attendance_date", localDate).single());
    } else {
      record = checked3(insertRes);
    }
  }
  if (!record || record.is_manual_override) return;
  const manualPauses = allSegments.filter((s) => s.type === "paused_manual");
  if (manualPauses.length > 0) {
    const existingBreaks = checked3(
      await db2.from("break_sessions").select("id,end_at,notes,break_type_id,break_type_name,is_paid,allowed_minutes").eq("organization_id", orgId).eq("attendance_record_id", record.id)
    ) ?? [];
    const existingOpenOther = existingBreaks.find((b) => !b.end_at && !String(b.notes ?? "").startsWith("[desktop]"));
    const breakRowsToUpsert = [];
    for (const seg of manualPauses) {
      const breakUuid = deterministicUuidFromHex(seg.id);
      const pauseReason = pauseReasons?.get(seg.id);
      const chosenId = breakTypeIds?.get(seg.id);
      const chosen = chosenId ? allBreakTypes.find((bt) => bt.id === chosenId) : void 0;
      const pauseLabel = pauseReason ?? chosen?.name ?? seg.reason ?? "Manual pause";
      const recorded = !chosen && !pauseReason ? existingBreaks.find((b) => b.id === breakUuid) : void 0;
      const matched = chosen ?? matchDesktopBreakType(pauseLabel, activeBreakTypes);
      const allowed = Number(recorded?.allowed_minutes ?? matched?.max_duration_minutes ?? 30);
      const dur = seg.end_at ? diffMinutes(seg.start_at, seg.end_at) : 0;
      const excess = seg.end_at ? Math.max(0, dur - allowed) : 0;
      if (!seg.end_at && existingOpenOther && existingOpenOther.id !== breakUuid) continue;
      if (!seg.end_at) {
        const staleDesktopIds = existingBreaks.filter((ob) => !ob.end_at && ob.id !== breakUuid && String(ob.notes ?? "").startsWith("[desktop]")).map((ob) => ob.id);
        if (staleDesktopIds.length > 0) {
          await db2.from("break_sessions").update({ end_at: seg.start_at, updated_at: nowIso }).in("id", staleDesktopIds).eq("organization_id", orgId).is("end_at", null);
        }
      }
      breakRowsToUpsert.push({
        id: breakUuid,
        organization_id: orgId,
        attendance_record_id: record.id,
        user_id: userId,
        break_type_id: recorded ? recorded.break_type_id : matched?.id ?? null,
        break_type_name: recorded?.break_type_name ?? matched?.name ?? "Break",
        is_paid: Boolean((recorded ?? matched)?.is_paid ?? false),
        allowed_minutes: allowed,
        start_at: seg.start_at,
        end_at: seg.end_at,
        duration_minutes: dur,
        excess_minutes: excess,
        notes: recorded ? recorded.notes : `[desktop] ${String(pauseLabel).slice(0, 480)}`,
        updated_at: nowIso
      });
    }
    if (breakRowsToUpsert.length > 0) {
      await db2.from("break_sessions").upsert(breakRowsToUpsert, { onConflict: "id" });
    }
  }
  const isCurrentlyActive = !historical && status !== "idle";
  const closedEnds = workSegments.map((s) => s.end_at).filter((v) => Boolean(v)).sort();
  const latestDesktopEnd = closedEnds[closedEnds.length - 1] ?? null;
  const hasClosedDesktopSessionForRecord = workSegments.length > 0 && workSegments.every((s) => Boolean(s.end_at)) && (!record.check_in_at || !latestDesktopEnd || Date.parse(latestDesktopEnd) >= Date.parse(record.check_in_at));
  const isCompletedCheckout = explicitCheckout || Boolean(legacyCheckout) || !historical && status === "idle" && hasClosedDesktopSessionForRecord || historical && hasClosedDesktopSessionForRecord;
  let checkOutAt = record.check_out_at ?? null;
  if (isCurrentlyActive) {
    checkOutAt = null;
  } else if (isCompletedCheckout) {
    checkOutAt = explicitCheckoutAt ?? latestDesktopEnd ?? nowIso;
    if (Date.parse(checkOutAt) < Date.parse(checkInAt)) checkOutAt = checkInAt;
    const openBreaks = checked3(
      await db2.from("break_sessions").select("id,start_at,allowed_minutes").eq("organization_id", orgId).eq("attendance_record_id", record.id).is("end_at", null)
    ) ?? [];
    for (const ob of openBreaks) {
      const dur = diffMinutes(ob.start_at, checkOutAt);
      const excess = Math.max(0, dur - (ob.allowed_minutes || 0));
      await db2.from("break_sessions").update({
        end_at: checkOutAt,
        duration_minutes: dur,
        excess_minutes: excess,
        updated_at: nowIso
      }).eq("id", ob.id).eq("organization_id", orgId).is("end_at", null);
    }
  }
  const allBreaks = checked3(
    await db2.from("break_sessions").select("start_at,end_at,is_paid").eq("organization_id", orgId).eq("attendance_record_id", record.id)
  ) ?? [];
  const metrics = computeMetrics({
    checkInAt,
    checkOutAt,
    scheduledStartAt,
    scheduledEndAt,
    scheduledDurationMinutes,
    scheduledUnpaidBreakMinutes,
    lateGraceMinutes: lateGrace,
    earlyDepartureGraceMinutes: earlyGrace,
    overtimeEnabled: settings?.overtime_enabled !== false,
    overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
    breaks: allBreaks
  });
  const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240;
  const nextStatus = baseStatus === "half_day" ? "half_day" : checkOutAt && scheduledDurationMinutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold ? "half_day" : "present";
  checked3(
    await db2.from("attendance_records").update({
      check_in_at: checkInAt,
      check_out_at: checkOutAt,
      status: nextStatus,
      ...metrics,
      updated_at: nowIso
    }).eq("id", record.id).eq("organization_id", orgId)
  );
}
function synthesizeDesktopRecord(params) {
  const { userId, dateStr, orgToday, tz, isNonWorkingDay, isHalfDayLeave, shift, settings, segments, activities, devices, breakTypes } = params;
  const dayDevices = devices.filter((d) => d.local_date === dateStr);
  const activeDevice = dayDevices.find((d) => d.status === "monitoring" || d.status === "paused_manual" || d.status === "paused_system");
  const totalMonitored = activities.reduce((s, a) => s + (a.monitored_seconds || 0), 0);
  const totalIdle = activities.reduce((s, a) => s + (a.idle_seconds || 0), 0);
  const totalManualPause = activities.reduce((s, a) => s + (a.manual_pause_seconds || 0), 0);
  const totalSystemPause = activities.reduce((s, a) => s + (a.system_pause_seconds || 0), 0);
  const deviceMonitored = dayDevices.reduce((s, d) => s + (d.monitored_seconds || 0), 0);
  const hasTracking = segments.length > 0 || Boolean(activeDevice) || totalMonitored > 0 || totalIdle > 0 || totalManualPause > 0 || totalSystemPause > 0 || deviceMonitored > 0;
  if (!hasTracking) return null;
  const sortedSegs = [...segments].sort((a, b) => a.start_at.localeCompare(b.start_at));
  const monSegs = sortedSegs.filter((s) => s.type === "monitoring");
  const firstSeg = monSegs[0] ?? sortedSegs[0] ?? null;
  let checkInAt = firstSeg?.start_at ?? null;
  if (!checkInAt && dayDevices.length > 0) {
    const latestSeen = dayDevices.map((d) => d.last_seen).filter((v) => Boolean(v)).sort().pop();
    if (latestSeen) {
      const secs = Math.max(totalMonitored, deviceMonitored);
      checkInAt = new Date(Date.parse(latestSeen) - secs * 1e3).toISOString();
    }
  }
  const isCurrentlyActiveToday = dateStr === orgToday && (Boolean(activeDevice) || sortedSegs.some((s) => !s.end_at));
  const hasUnclosedPastSegment = dateStr < orgToday && sortedSegs.some((s) => !s.end_at);
  let checkOutAt = null;
  if (!isCurrentlyActiveToday && !hasUnclosedPastSegment) {
    const closedEnds = sortedSegs.map((s) => s.end_at).filter((v) => Boolean(v)).sort();
    checkOutAt = closedEnds[closedEnds.length - 1] ?? null;
    if (!checkOutAt && checkInAt && dayDevices.length > 0 && dateStr <= orgToday) {
      const latestSeen = dayDevices.map((d) => d.last_seen).filter((v) => Boolean(v)).sort().pop();
      if (latestSeen && Date.parse(latestSeen) >= Date.parse(checkInAt)) checkOutAt = latestSeen;
    }
  }
  const shiftWindow = shift && !isNonWorkingDay ? buildShiftWindow(dateStr, shift.start_time, shift.end_time, tz) : null;
  const scheduledStartAt = shiftWindow?.scheduledStartAt ?? null;
  const scheduledEndAt = shiftWindow?.scheduledEndAt ?? null;
  const scheduledDurationMinutes = isNonWorkingDay ? 0 : shift?.scheduled_duration_minutes ?? 540;
  const scheduledUnpaidBreakMinutes = isNonWorkingDay ? 0 : shift?.unpaid_break_minutes ?? 60;
  const pauseBreaks = sortedSegs.filter((s) => s.type === "paused_manual").map((s) => {
    const matched = breakTypes?.length ? matchDesktopBreakType(s.reason, breakTypes) : null;
    return { start_at: s.start_at, end_at: s.end_at, is_paid: Boolean(matched?.is_paid ?? false) };
  });
  const metrics = computeMetrics({
    checkInAt,
    checkOutAt,
    scheduledStartAt,
    scheduledEndAt,
    scheduledDurationMinutes,
    scheduledUnpaidBreakMinutes,
    lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
    earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
    overtimeEnabled: settings?.overtime_enabled !== false,
    overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
    breaks: pauseBreaks
  });
  if (!checkInAt && !isCurrentlyActiveToday && totalMonitored > 0) {
    const grossMins = Math.floor((totalMonitored + totalIdle + totalManualPause + totalSystemPause) / 60);
    const breakMins = Math.floor(totalManualPause / 60);
    const netMins = Math.max(0, grossMins - breakMins);
    const expected = Math.max(0, scheduledDurationMinutes - scheduledUnpaidBreakMinutes);
    metrics.gross_minutes = grossMins;
    metrics.total_break_minutes = breakMins;
    metrics.unpaid_break_minutes = breakMins;
    metrics.net_minutes = netMins;
    metrics.shortfall_minutes = Math.max(0, expected - netMins);
    if (settings?.overtime_enabled !== false && netMins - expected >= (settings?.overtime_min_minutes ?? 30)) {
      metrics.overtime_minutes = netMins - expected;
    }
  }
  const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240;
  const status = isHalfDayLeave ? "half_day" : checkOutAt && scheduledDurationMinutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold ? "half_day" : "present";
  return {
    id: null,
    user_id: userId,
    attendance_date: dateStr,
    shift_name_snapshot: shift?.name ?? null,
    scheduled_start_at: scheduledStartAt,
    scheduled_end_at: scheduledEndAt,
    scheduled_duration_minutes: scheduledDurationMinutes,
    scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
    check_in_at: checkInAt,
    check_out_at: checkOutAt,
    status,
    ...metrics,
    _desktop_on_break: dateStr === orgToday && dayDevices.some((d) => d.status === "paused_manual")
  };
}
async function handleAttendanceAction(action, body, req, h) {
  const { db: db2, authenticate, resolveOrgId: resolveOrgId2, adminAudit, fail: fail2, checked: checked3 } = h;
  async function requireEmployees(orgId, userIds, activeOnly) {
    if (!userIds.length) fail2(400, "Employee ID is required");
    let query = db2.from("approved_users").select("user_id").eq("organization_id", orgId).eq("role", "employee").in("user_id", userIds);
    if (activeOnly) query = query.eq("status", "active");
    const employees = checked3(await query) ?? [];
    if (employees.length !== userIds.length) fail2(404, "Employee not found");
  }
  function requireDate(val, label = "date") {
    const str = String(val ?? "").trim();
    if (!isValidDateStr(str)) fail2(400, `Invalid ${label}`);
    return str;
  }
  function requireNonNegInt(val, label, max = 1e5) {
    const n = Number(val);
    if (!Number.isInteger(n) || n < 0 || n > max) fail2(400, `Invalid ${label}`);
    return n;
  }
  function requireYearMonth(rawYear, rawMonth, tz) {
    const today = getLocalDate(/* @__PURE__ */ new Date(), tz);
    const year = rawYear === void 0 || rawYear === null || rawYear === "" ? Number(today.slice(0, 4)) : Number(rawYear);
    const month = rawMonth === void 0 || rawMonth === null || rawMonth === "" ? Number(today.slice(5, 7)) : Number(rawMonth);
    if (!Number.isInteger(year) || year < 2e3 || year > 2100) fail2(400, "Invalid year");
    if (!Number.isInteger(month) || month < 1 || month > 12) fail2(400, "Invalid month");
    return { year, month };
  }
  async function getOrInitLeaveBalance(orgId, userId, leaveType, year) {
    const existing = checked3(
      await db2.from("leave_balances").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("leave_type_id", leaveType.id).eq("year", year).maybeSingle()
    );
    if (existing) return existing;
    const inserted = checked3(
      await db2.from("leave_balances").upsert({
        organization_id: orgId,
        user_id: userId,
        leave_type_id: leaveType.id,
        year,
        allocated_days: Number(leaveType.default_annual_quota ?? 0),
        used_days: 0,
        pending_days: 0,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      }, { onConflict: "organization_id,user_id,leave_type_id,year" }).select().single()
    );
    return inserted;
  }
  if (action === "get_attendance_settings") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const row = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    return {
      settings: row ?? {
        organization_id: orgId,
        timezone: "Asia/Kolkata",
        weekly_offs: ["sun"],
        late_grace_minutes: 15,
        early_departure_grace_minutes: 15,
        overtime_enabled: true,
        overtime_min_minutes: 30,
        half_day_threshold_minutes: 240,
        auto_mark_missing_checkout_hours: 16
      }
    };
  }
  if (action === "save_attendance_settings") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const previous = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim() : previous?.timezone ?? "Asia/Kolkata";
    if (!isValidTimeZone(timezone)) fail2(400, "Invalid IANA timezone");
    let weeklyOffs = previous?.weekly_offs ?? ["sun"];
    if (body.weekly_offs !== void 0) {
      if (!Array.isArray(body.weekly_offs)) fail2(400, "Invalid weekly_offs");
      const cleaned = [...new Set(body.weekly_offs.map((d) => String(d).toLowerCase().trim()))];
      if (cleaned.some((d) => !VALID_WEEKDAYS.includes(d))) fail2(400, "Invalid weekly_offs day");
      weeklyOffs = cleaned;
    }
    const lateGrace = requireNonNegInt(body.late_grace_minutes ?? previous?.late_grace_minutes ?? 15, "late_grace_minutes", 240);
    const earlyGrace = requireNonNegInt(body.early_departure_grace_minutes ?? previous?.early_departure_grace_minutes ?? 15, "early_departure_grace_minutes", 240);
    const overtimeMin = requireNonNegInt(body.overtime_min_minutes ?? previous?.overtime_min_minutes ?? 30, "overtime_min_minutes", 720);
    const halfDayThreshold = requireNonNegInt(body.half_day_threshold_minutes ?? previous?.half_day_threshold_minutes ?? 240, "half_day_threshold_minutes", 720);
    const autoMissingHours = requireNonNegInt(body.auto_mark_missing_checkout_hours ?? previous?.auto_mark_missing_checkout_hours ?? 16, "auto_mark_missing_checkout_hours", 72);
    if (autoMissingHours < 1) fail2(400, "auto_mark_missing_checkout_hours must be at least 1");
    const payload = {
      organization_id: orgId,
      timezone,
      weekly_offs: weeklyOffs,
      late_grace_minutes: lateGrace,
      early_departure_grace_minutes: earlyGrace,
      overtime_enabled: body.overtime_enabled !== void 0 ? Boolean(body.overtime_enabled) : previous?.overtime_enabled !== false,
      overtime_min_minutes: overtimeMin,
      half_day_threshold_minutes: halfDayThreshold,
      auto_mark_missing_checkout_hours: autoMissingHours,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    const saved = checked3(await db2.from("organization_attendance_settings").upsert(payload, { onConflict: "organization_id" }).select().single());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "save_attendance_settings",
      target_id: orgId,
      details: "Updated attendance settings",
      metadata: { previous: previous ?? null, updated: saved }
    });
    return { settings: saved };
  }
  if (action === "list_shifts") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const shifts = checked3(await db2.from("work_shifts").select("*").eq("organization_id", orgId).eq("is_active", true).order("is_default", { ascending: false }).order("name"));
    return { shifts };
  }
  if (action === "save_shift") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : void 0;
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 100) fail2(400, "Shift name is required");
    const startTime = String(body.start_time ?? "10:30:00").trim();
    const endTime = String(body.end_time ?? "19:30:00").trim();
    if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) fail2(400, "Invalid shift start or end time");
    const scheduledDuration = requireNonNegInt(body.scheduled_duration_minutes ?? 540, "scheduled_duration_minutes", 1440);
    if (scheduledDuration < 30) fail2(400, "Scheduled duration must be at least 30 minutes");
    const paidBreak = requireNonNegInt(body.paid_break_minutes ?? 0, "paid_break_minutes", 720);
    const unpaidBreak = requireNonNegInt(body.unpaid_break_minutes ?? 60, "unpaid_break_minutes", 720);
    const breakDuration = body.break_duration_minutes !== void 0 ? requireNonNegInt(body.break_duration_minutes, "break_duration_minutes", 720) : paidBreak + unpaidBreak;
    if (paidBreak + unpaidBreak > scheduledDuration || breakDuration > scheduledDuration) {
      fail2(400, "Break duration cannot exceed scheduled shift duration");
    }
    const lateGrace = requireNonNegInt(body.late_grace_minutes ?? 15, "late_grace_minutes", 240);
    const earlyGrace = requireNonNegInt(body.early_departure_grace_minutes ?? 15, "early_departure_grace_minutes", 240);
    let workingDays = ["mon", "tue", "wed", "thu", "fri", "sat"];
    if (body.working_days !== void 0) {
      if (!Array.isArray(body.working_days) || body.working_days.length === 0) fail2(400, "At least one working day is required");
      const cleaned = [...new Set(body.working_days.map((d) => String(d).toLowerCase().trim()))];
      if (cleaned.some((d) => !VALID_WEEKDAYS.includes(d))) fail2(400, "Invalid working_days");
      workingDays = cleaned;
    }
    let previousShift = null;
    if (id) {
      previousShift = checked3(await db2.from("work_shifts").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle());
      if (!previousShift) fail2(404, "Shift not found");
    }
    const payload = {
      organization_id: orgId,
      name,
      start_time: normalizeTimeStr(startTime),
      end_time: normalizeTimeStr(endTime),
      scheduled_duration_minutes: scheduledDuration,
      break_duration_minutes: breakDuration,
      paid_break_minutes: paidBreak,
      unpaid_break_minutes: unpaidBreak,
      late_grace_minutes: lateGrace,
      early_departure_grace_minutes: earlyGrace,
      working_days: workingDays,
      is_default: Boolean(body.is_default),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (payload.is_default) {
      checked3(await db2.from("work_shifts").update({ is_default: false }).eq("organization_id", orgId).eq("is_default", true));
    }
    const shift = id ? checked3(await db2.from("work_shifts").update(payload).eq("id", id).eq("organization_id", orgId).select().single()) : checked3(await db2.from("work_shifts").insert(payload).select().single());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "save_shift",
      target_id: shift.id,
      details: `Saved shift ${name}`,
      metadata: { previous: previousShift, updated: shift }
    });
    return { shift };
  }
  if (action === "delete_shift") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = String(body.id ?? "").trim();
    if (!id) fail2(400, "Shift ID is required");
    const existing = checked3(await db2.from("work_shifts").select("*").eq("id", id).eq("organization_id", orgId).eq("is_active", true).maybeSingle());
    if (!existing) fail2(404, "Shift not found");
    checked3(await db2.from("work_shifts").update({ is_active: false, is_default: false, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", id).eq("organization_id", orgId));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "delete_shift",
      target_id: id,
      details: `Deactivated shift ${existing.name}`,
      metadata: { previous: existing }
    });
    return { ok: true };
  }
  if (action === "list_shift_assignments") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    let q = db2.from("employee_shift_assignments").select("*, shift:work_shifts(*), user:approved_users!employee_shift_assignments_user_id_fkey(user_id,name,email,department)").eq("organization_id", orgId).order("effective_from", { ascending: false });
    if (actor.role === "employee") q = q.eq("user_id", actor.user_id);
    else if (typeof body.user_id === "string" && body.user_id) q = q.eq("user_id", body.user_id);
    const assignments = checked3(await q);
    return { assignments };
  }
  if (action === "assign_shift") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const userIds = [...new Set(Array.isArray(body.user_ids) ? body.user_ids.map(String).filter(Boolean) : body.user_id ? [String(body.user_id)] : [])];
    const shiftId = String(body.shift_id ?? "").trim();
    const effectiveFrom = String(body.effective_from ?? "").trim();
    const effectiveTo = body.effective_to ? String(body.effective_to).trim() : null;
    const replaceAssignmentId = typeof body.replace_assignment_id === "string" && body.replace_assignment_id.trim() ? body.replace_assignment_id.trim() : null;
    if (!userIds.length || !shiftId || !effectiveFrom) fail2(400, "Employees, shift, and effective start date are required");
    if (userIds.length > 500) fail2(400, "Select at most 500 employees at a time");
    if (replaceAssignmentId && userIds.length !== 1) fail2(400, "Replacing a shift assignment applies to a single employee");
    if (!isValidDateStr(effectiveFrom)) fail2(400, "Invalid effective start date");
    if (effectiveTo && !isValidDateStr(effectiveTo)) fail2(400, "Invalid effective end date");
    if (effectiveTo && effectiveTo < effectiveFrom) fail2(400, "Effective end date must be on or after start date");
    await requireEmployees(orgId, userIds, true);
    const shift = checked3(await db2.from("work_shifts").select("id,name,is_active").eq("id", shiftId).eq("organization_id", orgId).eq("is_active", true).maybeSingle());
    if (!shift) fail2(404, "Shift not found");
    const existingAll = checked3(
      await db2.from("employee_shift_assignments").select("id,user_id,effective_from,effective_to").eq("organization_id", orgId).in("user_id", userIds)
    ) ?? [];
    if (replaceAssignmentId) {
      const targetRow = existingAll.find((ex) => ex.id === replaceAssignmentId && ex.user_id === userIds[0]);
      if (!targetRow) fail2(404, "Shift assignment not found");
    }
    const newEnd = effectiveTo || "9999-12-31";
    for (const ex of existingAll) {
      if (replaceAssignmentId && ex.id === replaceAssignmentId) continue;
      const exEnd = ex.effective_to || "9999-12-31";
      if (ex.effective_from <= newEnd && effectiveFrom <= exEnd) {
        fail2(409, `Overlapping shift assignment exists for employee ${ex.user_id} (${ex.effective_from} to ${ex.effective_to || "ongoing"})`);
      }
    }
    if (replaceAssignmentId) {
      const updated = checked3(
        await db2.from("employee_shift_assignments").update({
          shift_id: shiftId,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          assigned_by: actor.user_id,
          ...body.notes !== void 0 ? { notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : null } : {}
        }).eq("id", replaceAssignmentId).eq("organization_id", orgId).select().single()
      );
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: "assign_shift",
        target_id: shiftId,
        details: `Updated shift assignment to ${shift.name} for ${userIds[0]}`,
        metadata: { shift_id: shiftId, user_ids: userIds, replace_assignment_id: replaceAssignmentId, effective_from: effectiveFrom, effective_to: effectiveTo }
      });
      return { assignments: [updated] };
    }
    const rows = userIds.map((uid) => ({
      organization_id: orgId,
      user_id: uid,
      shift_id: shiftId,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      assigned_by: actor.user_id,
      notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : null
    }));
    const inserted = checked3(await db2.from("employee_shift_assignments").insert(rows).select());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "assign_shift",
      target_id: shiftId,
      details: `Assigned shift ${shift.name} to ${userIds.length} employee(s)`,
      metadata: { shift_id: shiftId, user_ids: userIds, effective_from: effectiveFrom, effective_to: effectiveTo }
    });
    return { assignments: inserted };
  }
  if (action === "delete_shift_assignment") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = String(body.id ?? "").trim();
    if (!id) fail2(400, "Assignment ID is required");
    const existing = checked3(await db2.from("employee_shift_assignments").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle());
    if (!existing) fail2(404, "Shift assignment not found");
    checked3(await db2.from("employee_shift_assignments").delete().eq("id", id).eq("organization_id", orgId));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "delete_shift_assignment",
      target_id: id,
      details: `Removed shift assignment for ${existing.user_id}`,
      metadata: { previous: existing }
    });
    return { ok: true };
  }
  if (action === "list_holidays") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const holidays = checked3(await db2.from("organization_holidays").select("*").eq("organization_id", orgId).order("holiday_date"));
    return { holidays };
  }
  if (action === "save_holiday") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const holidayDate = requireDate(body.holiday_date, "holiday date");
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 120) fail2(400, "Holiday date and name are required");
    const holidayType = String(body.holiday_type ?? "public").trim().toLowerCase();
    if (!VALID_HOLIDAY_TYPES.has(holidayType)) fail2(400, "Invalid holiday type");
    const holiday = checked3(await db2.from("organization_holidays").upsert({
      organization_id: orgId,
      holiday_date: holidayDate,
      name,
      holiday_type: holidayType,
      is_optional: Boolean(body.is_optional)
    }, { onConflict: "organization_id,holiday_date" }).select().single());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "save_holiday",
      target_id: holiday.id,
      details: `Saved holiday ${name} (${holidayDate})`,
      metadata: { updated: holiday }
    });
    return { holiday };
  }
  if (action === "delete_holiday") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = String(body.id ?? "").trim();
    if (!id) fail2(400, "Holiday ID is required");
    const existing = checked3(await db2.from("organization_holidays").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle());
    if (!existing) fail2(404, "Holiday not found");
    checked3(await db2.from("organization_holidays").delete().eq("id", id).eq("organization_id", orgId));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "delete_holiday",
      target_id: id,
      details: `Deleted holiday ${existing.name} (${existing.holiday_date})`,
      metadata: { previous: existing }
    });
    return { ok: true };
  }
  if (action === "list_break_types") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const breakTypes = checked3(await db2.from("break_types").select("*").eq("organization_id", orgId).eq("is_active", true).order("name"));
    return { breakTypes };
  }
  if (action === "save_break_type") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) fail2(400, "Break type name is required");
    const explicitCode = typeof body.code === "string" ? body.code.trim() : "";
    const generatedCode = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    const maxDuration = requireNonNegInt(body.max_duration_minutes ?? 30, "max_duration_minutes", 480);
    const isActive = body.is_active !== false;
    let bt;
    let previous = null;
    if (body.id) {
      const existing = checked3(await db2.from("break_types").select("*").eq("id", String(body.id)).eq("organization_id", orgId).maybeSingle());
      if (!existing) fail2(404, "Break type not found");
      previous = existing;
      const code = (explicitCode || String(existing.code ?? "") || generatedCode).trim();
      if (!code) fail2(400, "Break type code is required");
      const payload = {
        organization_id: orgId,
        name,
        code,
        is_paid: Boolean(body.is_paid),
        max_duration_minutes: maxDuration,
        is_active: isActive
      };
      bt = checked3(await db2.from("break_types").update(payload).eq("id", String(body.id)).eq("organization_id", orgId).select().single());
    } else {
      let matchedByName = null;
      if (!explicitCode) {
        const activeTypes = checked3(
          await db2.from("break_types").select("*").eq("organization_id", orgId).eq("is_active", true)
        ) ?? [];
        const lowerName = name.toLowerCase();
        const sameName = activeTypes.filter((row) => String(row.name ?? "").trim().toLowerCase() === lowerName);
        if (sameName.length > 0) {
          const canonicalCodes = /* @__PURE__ */ new Set(["lunch", "tea", "personal", "other"]);
          matchedByName = sameName.find((row) => canonicalCodes.has(String(row.code ?? "").toLowerCase())) ?? sameName.find((row) => String(row.code ?? "").toLowerCase() === generatedCode) ?? sameName[0];
        }
      }
      if (matchedByName) {
        previous = matchedByName;
        const payload = {
          organization_id: orgId,
          name,
          code: String(matchedByName.code),
          is_paid: Boolean(body.is_paid),
          max_duration_minutes: maxDuration,
          is_active: isActive
        };
        bt = checked3(await db2.from("break_types").update(payload).eq("id", String(matchedByName.id)).eq("organization_id", orgId).select().single());
      } else {
        const code = (explicitCode || generatedCode).trim();
        if (!code) fail2(400, "Break type code is required");
        const payload = {
          organization_id: orgId,
          name,
          code,
          is_paid: Boolean(body.is_paid),
          max_duration_minutes: maxDuration,
          is_active: isActive
        };
        bt = checked3(await db2.from("break_types").upsert(payload, { onConflict: "organization_id,code" }).select().single());
      }
    }
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "save_break_type",
      target_id: bt.id,
      details: isActive ? `Saved break type ${name}` : `Removed break type ${name}`,
      metadata: previous ? { previous, updated: bt } : { updated: bt }
    });
    return { breakType: bt };
  }
  if (action === "employee_attendance_status") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    if (actor.role !== "employee" && body.user_id) {
      await requireEmployees(orgId, [targetUserId], false);
    }
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const today = getLocalDate(/* @__PURE__ */ new Date(), tz);
    let record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).not("check_in_at", "is", null).is("check_out_at", null).order("attendance_date", { ascending: false }).limit(1).maybeSingle());
    if (!record) {
      record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("attendance_date", today).maybeSingle());
    }
    const breaks = record ? checked3(await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("attendance_record_id", record.id).order("start_at")) ?? [] : [];
    const activeBreak = breaks.find((b) => !b.end_at) ?? null;
    const shift = await resolveEmployeeShift(h, orgId, targetUserId, record?.attendance_date ?? today);
    return { today, timezone: tz, record, breaks, activeBreak, shift };
  }
  if (action === "employee_check_in") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    await requireEmployees(orgId, [targetUserId], true);
    const idempotencyKey = typeof body.idempotency_key === "string" && body.idempotency_key.trim() ? body.idempotency_key.trim().slice(0, 128) : null;
    if (idempotencyKey) {
      const dup = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("idempotency_key", idempotencyKey).maybeSingle());
      if (dup) return { record: dup, idempotent: true };
    }
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const now = /* @__PURE__ */ new Date();
    const today = getLocalDate(now, tz);
    const approvedLeave = checked3(
      await db2.from("leave_requests").select("id,is_half_day").eq("organization_id", orgId).eq("user_id", targetUserId).eq("status", "approved").lte("from_date", today).gte("to_date", today).maybeSingle()
    );
    if (approvedLeave && !approvedLeave.is_half_day) {
      fail2(409, "Cannot check in while on approved full-day leave");
    }
    const existing = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("attendance_date", today).maybeSingle());
    if (existing?.check_in_at && !existing?.check_out_at) {
      fail2(409, "Already checked in for today");
    }
    if (existing?.check_in_at && existing?.check_out_at) {
      fail2(409, "Attendance already completed for today");
    }
    const [shift, holiday] = await Promise.all([
      resolveEmployeeShift(h, orgId, targetUserId, today),
      db2.from("organization_holidays").select("id").eq("organization_id", orgId).eq("holiday_date", today).maybeSingle()
    ]);
    const isHoliday = Boolean(checked3(holiday));
    const weeklyOffs = settings?.weekly_offs ?? ["sun"];
    const isWeeklyOff = weeklyOffs.map((d) => d.toLowerCase()).includes(getWeekdayName(today));
    const isNonWorkingDay = isHoliday || isWeeklyOff;
    const shiftWindow = shift ? buildShiftWindow(today, shift.start_time, shift.end_time, tz) : null;
    const scheduledStartAt = isNonWorkingDay ? null : shiftWindow?.scheduledStartAt ?? null;
    const scheduledEndAt = isNonWorkingDay ? null : shiftWindow?.scheduledEndAt ?? null;
    const lateGrace = shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15;
    const checkInIso = now.toISOString();
    const rawLate = scheduledStartAt ? diffMinutes(scheduledStartAt, checkInIso) : 0;
    const isLate = !isNonWorkingDay && rawLate > lateGrace;
    const recordData = {
      organization_id: orgId,
      user_id: targetUserId,
      attendance_date: today,
      shift_id: shift?.id ?? null,
      shift_name_snapshot: shift?.name ?? "Default Shift",
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: isNonWorkingDay ? 0 : shift?.scheduled_duration_minutes ?? 540,
      scheduled_unpaid_break_minutes: isNonWorkingDay ? 0 : shift?.unpaid_break_minutes ?? 60,
      check_in_at: checkInIso,
      status: approvedLeave?.is_half_day ? "half_day" : "present",
      is_late: isLate,
      late_minutes: isLate ? rawLate : 0,
      ...idempotencyKey ? { idempotency_key: idempotencyKey } : {},
      updated_at: checkInIso
    };
    if (!existing) {
      const insertRes = await db2.from("attendance_records").insert(recordData).select().single();
      if (insertRes.error?.code === "23505") {
        if (idempotencyKey) {
          const dup = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("idempotency_key", idempotencyKey).maybeSingle());
          if (dup) return { record: dup, idempotent: true };
        }
        fail2(409, "Already checked in for today");
      }
      return { record: checked3(insertRes) };
    }
    const updated = checked3(
      await db2.from("attendance_records").update(recordData).eq("id", existing.id).eq("organization_id", orgId).is("check_in_at", null).select().maybeSingle()
    );
    if (!updated) fail2(409, "Already checked in for today");
    return { record: updated };
  }
  if (action === "employee_check_out") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    await requireEmployees(orgId, [targetUserId], true);
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const today = getLocalDate(/* @__PURE__ */ new Date(), tz);
    let record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).not("check_in_at", "is", null).is("check_out_at", null).order("attendance_date", { ascending: false }).limit(1).maybeSingle());
    if (!record) {
      record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("attendance_date", today).maybeSingle());
    }
    if (!record || !record.check_in_at) fail2(400, "Cannot check out without an active check-in");
    if (record.check_out_at) fail2(409, "Already checked out for today");
    const breaks = checked3(await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("attendance_record_id", record.id)) ?? [];
    const openBreakIds = [];
    const evaluatedBreaks = breaks.map((b) => {
      if (b.end_at) return b;
      openBreakIds.push(b.id);
      const dur = diffMinutes(b.start_at, nowIso);
      const excess = Math.max(0, dur - (b.allowed_minutes || 0));
      return { ...b, end_at: nowIso, duration_minutes: dur, excess_minutes: excess };
    });
    const shift = record.shift_id ? checked3(await db2.from("work_shifts").select("late_grace_minutes,early_departure_grace_minutes").eq("id", record.shift_id).eq("organization_id", orgId).maybeSingle()) : null;
    const metrics = computeMetrics({
      checkInAt: record.check_in_at,
      checkOutAt: nowIso,
      scheduledStartAt: record.scheduled_start_at,
      scheduledEndAt: record.scheduled_end_at,
      scheduledDurationMinutes: record.scheduled_duration_minutes,
      scheduledUnpaidBreakMinutes: record.scheduled_unpaid_break_minutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks: evaluatedBreaks
    });
    const halfDayThreshold = settings?.half_day_threshold_minutes ?? 240;
    const nextStatus = record.status === "half_day" ? "half_day" : record.scheduled_duration_minutes > 0 && halfDayThreshold > 0 && metrics.net_minutes > 0 && metrics.net_minutes < halfDayThreshold ? "half_day" : "present";
    const updated = checked3(await db2.from("attendance_records").update({
      check_out_at: nowIso,
      status: nextStatus,
      ...metrics,
      updated_at: nowIso
    }).eq("id", record.id).eq("organization_id", orgId).is("check_out_at", null).select().maybeSingle());
    if (!updated) fail2(409, "Already checked out for today");
    for (const b of evaluatedBreaks) {
      if (!openBreakIds.includes(b.id)) continue;
      checked3(await db2.from("break_sessions").update({
        end_at: nowIso,
        duration_minutes: b.duration_minutes,
        excess_minutes: b.excess_minutes,
        updated_at: nowIso
      }).eq("id", b.id).eq("organization_id", orgId).is("end_at", null));
    }
    return { record: updated };
  }
  if (action === "employee_start_break") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    await requireEmployees(orgId, [targetUserId], true);
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const today = getLocalDate(/* @__PURE__ */ new Date(), tz);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).not("check_in_at", "is", null).is("check_out_at", null).order("attendance_date", { ascending: false }).limit(1).maybeSingle());
    if (!record) {
      record = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).eq("attendance_date", today).maybeSingle());
    }
    if (!record || !record.check_in_at) fail2(400, "Please check in before starting a break");
    if (record.check_out_at) fail2(400, "Cannot start a break after check-out");
    const activeBreak = checked3(
      await db2.from("break_sessions").select("id").eq("organization_id", orgId).eq("user_id", targetUserId).is("end_at", null).limit(1).maybeSingle()
    );
    if (activeBreak) fail2(409, "An active break is already in progress");
    const breakTypeId = typeof body.break_type_id === "string" && body.break_type_id.trim() ? body.break_type_id.trim() : null;
    let breakType = null;
    if (breakTypeId) {
      breakType = checked3(await db2.from("break_types").select("*").eq("id", breakTypeId).eq("organization_id", orgId).eq("is_active", true).maybeSingle());
      if (!breakType) fail2(404, "Break type not found");
    } else {
      breakType = checked3(await db2.from("break_types").select("*").eq("organization_id", orgId).eq("is_active", true).order("name").limit(1).maybeSingle());
    }
    const insertRes = await db2.from("break_sessions").insert({
      organization_id: orgId,
      attendance_record_id: record.id,
      user_id: targetUserId,
      break_type_id: breakType?.id ?? null,
      break_type_name: breakType?.name ?? String(body.break_type_name ?? "Break").slice(0, 80),
      is_paid: Boolean(breakType?.is_paid ?? false),
      allowed_minutes: Number(breakType?.max_duration_minutes ?? 30),
      start_at: nowIso,
      notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : null
    }).select().single();
    if (insertRes.error?.code === "23505") fail2(409, "An active break is already in progress");
    return { breakSession: checked3(insertRes) };
  }
  if (action === "employee_end_break") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    await requireEmployees(orgId, [targetUserId], true);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const active = checked3(await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).is("end_at", null).order("start_at", { ascending: false }).limit(1).maybeSingle());
    if (!active) fail2(400, "No active break found");
    const dur = diffMinutes(active.start_at, nowIso);
    const excess = Math.max(0, dur - (active.allowed_minutes || 0));
    const updated = checked3(await db2.from("break_sessions").update({
      end_at: nowIso,
      duration_minutes: dur,
      excess_minutes: excess,
      updated_at: nowIso
    }).eq("id", active.id).eq("organization_id", orgId).is("end_at", null).select().maybeSingle());
    if (!updated) fail2(409, "Break has already ended");
    const allBreaks = checked3(await db2.from("break_sessions").select("start_at,end_at,is_paid").eq("organization_id", orgId).eq("attendance_record_id", active.attendance_record_id)) ?? [];
    const totals = computeBreakTotals(allBreaks);
    checked3(await db2.from("attendance_records").update({
      total_break_minutes: totals.total_break_minutes,
      paid_break_minutes: totals.paid_break_minutes,
      unpaid_break_minutes: totals.unpaid_break_minutes,
      updated_at: nowIso
    }).eq("id", active.attendance_record_id).eq("organization_id", orgId));
    if (h.onBreakEnded) {
      const attRec = checked3(await db2.from("attendance_records").select("attendance_date").eq("id", active.attendance_record_id).eq("organization_id", orgId).maybeSingle());
      if (attRec?.attendance_date) {
        await h.onBreakEnded({
          orgId,
          userId: targetUserId,
          localDate: String(attRec.attendance_date),
          nowIso
        }).catch((err) => {
          console.error("onBreakEnded alert evaluation error:", err instanceof Error ? err.message : "unknown");
        });
      }
    }
    return { breakSession: updated };
  }
  if (action === "override_break") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const breakId = String(body.break_id ?? body.id ?? "").trim();
    const reason = String(body.reason ?? "").trim();
    if (!breakId || !reason) fail2(400, "Break ID and mandatory reason are required");
    const existing = checked3(await db2.from("break_sessions").select("*").eq("id", breakId).eq("organization_id", orgId).maybeSingle());
    if (!existing) fail2(404, "Break session not found");
    const startAt = body.start_at ? String(body.start_at) : existing.start_at;
    const endAt = body.end_at !== void 0 ? body.end_at ? String(body.end_at) : null : existing.end_at;
    if (!Number.isFinite(Date.parse(startAt))) fail2(400, "Invalid break start timestamp");
    if (endAt !== null && (!Number.isFinite(Date.parse(endAt)) || Date.parse(endAt) < Date.parse(startAt))) {
      fail2(400, "Break end time cannot be earlier than start time");
    }
    const parent = checked3(await db2.from("attendance_records").select("*").eq("id", existing.attendance_record_id).eq("organization_id", orgId).single());
    if (parent.check_in_at && Date.parse(startAt) < Date.parse(parent.check_in_at)) {
      fail2(400, "Break cannot start before attendance check-in");
    }
    if (parent.check_out_at && endAt && Date.parse(endAt) > Date.parse(parent.check_out_at)) {
      fail2(400, "Break cannot end after attendance check-out");
    }
    const dur = endAt ? diffMinutes(startAt, endAt) : 0;
    const excess = endAt ? Math.max(0, dur - (existing.allowed_minutes || 0)) : 0;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const updatedBreak = checked3(await db2.from("break_sessions").update({
      start_at: new Date(Date.parse(startAt)).toISOString(),
      end_at: endAt ? new Date(Date.parse(endAt)).toISOString() : null,
      duration_minutes: dur,
      excess_minutes: excess,
      notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : existing.notes,
      updated_at: nowIso
    }).eq("id", breakId).eq("organization_id", orgId).select().single());
    const allBreaks = checked3(await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("attendance_record_id", parent.id)) ?? [];
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const shift = parent.shift_id ? checked3(await db2.from("work_shifts").select("late_grace_minutes,early_departure_grace_minutes").eq("id", parent.shift_id).eq("organization_id", orgId).maybeSingle()) : null;
    const metrics = computeMetrics({
      checkInAt: parent.check_in_at,
      checkOutAt: parent.check_out_at,
      scheduledStartAt: parent.scheduled_start_at,
      scheduledEndAt: parent.scheduled_end_at,
      scheduledDurationMinutes: parent.scheduled_duration_minutes,
      scheduledUnpaidBreakMinutes: parent.scheduled_unpaid_break_minutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks: allBreaks
    });
    const updatedRecord = checked3(await db2.from("attendance_records").update({
      ...metrics,
      updated_by: actor.user_id,
      updated_at: nowIso
    }).eq("id", parent.id).eq("organization_id", orgId).select().single());
    checked3(await db2.from("attendance_audit_logs").insert({
      organization_id: orgId,
      attendance_record_id: parent.id,
      user_id: parent.user_id,
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      reason: `Break correction: ${reason}`,
      previous_data: { break: existing, record: parent },
      new_data: { break: updatedBreak, record: updatedRecord }
    }));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "override_break",
      target_id: breakId,
      details: `Corrected break for ${parent.user_id}: ${reason}`,
      metadata: { previous: existing, updated: updatedBreak, reason }
    });
    return { breakSession: updatedBreak, record: updatedRecord };
  }
  if (action === "employee_attendance_history") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    if (actor.role !== "employee" && body.user_id) {
      await requireEmployees(orgId, [targetUserId], false);
    }
    const limit = Math.min(90, Math.max(1, Number(body.limit ?? 30)));
    const records = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", targetUserId).order("attendance_date", { ascending: false }).limit(limit));
    return { records };
  }
  if (action === "daily_attendance_report") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const orgToday = getLocalDate(/* @__PURE__ */ new Date(), tz);
    const dateStr = body.date ? requireDate(body.date, "date") : orgToday;
    const weeklyOffs = settings?.weekly_offs ?? ["sun"];
    const missingHours = settings?.auto_mark_missing_checkout_hours ?? 16;
    const isWeeklyOff = weeklyOffs.map((d) => d.toLowerCase()).includes(getWeekdayName(dateStr));
    const [allOrgEmployeesRes, recordsRes, leavesRes, holidaysRes, assignmentsRes, defaultShiftRes, desktopDevicesRes] = await Promise.all([
      db2.from("approved_users").select("user_id,name,email,department,role,status,created_at").eq("organization_id", orgId).eq("role", "employee").order("name"),
      db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("attendance_date", dateStr),
      db2.from("leave_requests").select("*").eq("organization_id", orgId).eq("status", "approved").lte("from_date", dateStr).gte("to_date", dateStr),
      db2.from("organization_holidays").select("holiday_date,name").eq("organization_id", orgId).eq("holiday_date", dateStr),
      db2.from("employee_shift_assignments").select("user_id,effective_from,effective_to,shift:work_shifts(id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes,is_active)").eq("organization_id", orgId).lte("effective_from", dateStr).or(`effective_to.is.null,effective_to.gte.${dateStr}`).order("effective_from", { ascending: false }),
      db2.from("work_shifts").select("id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes").eq("organization_id", orgId).eq("is_default", true).eq("is_active", true).limit(1).maybeSingle(),
      dateStr === orgToday ? db2.from("device_status").select("user_id,local_date,status,monitored_seconds,last_seen").eq("organization_id", orgId) : Promise.resolve({ data: [], error: null })
    ]);
    const allOrgEmployeesList = checked3(allOrgEmployeesRes) ?? [];
    const recordList = checked3(recordsRes) ?? [];
    const recordIds = recordList.map((r) => r.id);
    const recMap = new Map(recordList.map((r) => [r.user_id, r]));
    const missingUserIds = allOrgEmployeesList.filter((e) => !recMap.has(e.user_id)).map((e) => e.user_id);
    const [activeBreaksRes, desktopSegmentsRes, desktopActivitiesRes, breakTypesRes] = await Promise.all([
      recordIds.length > 0 ? db2.from("break_sessions").select("user_id,attendance_record_id").eq("organization_id", orgId).in("attendance_record_id", recordIds).is("end_at", null) : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0 ? db2.from("time_segments").select("user_id,local_date,type,start_at,end_at,duration_seconds,reason").eq("organization_id", orgId).eq("local_date", dateStr).in("user_id", missingUserIds) : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0 ? db2.from("daily_activities").select("user_id,local_date,monitored_seconds,idle_seconds,manual_pause_seconds,system_pause_seconds").eq("organization_id", orgId).eq("local_date", dateStr).in("user_id", missingUserIds) : Promise.resolve({ data: [], error: null }),
      missingUserIds.length > 0 ? db2.from("break_types").select("id,name,code,is_paid,max_duration_minutes").eq("organization_id", orgId).eq("is_active", true) : Promise.resolve({ data: [], error: null })
    ]);
    const activeBreaks = checked3(activeBreaksRes) ?? [];
    const desktopBreakTypes = checked3(breakTypesRes) ?? [];
    const leaveMap = new Map((checked3(leavesRes) ?? []).map((l) => [l.user_id, l]));
    const isHoliday = (checked3(holidaysRes) ?? []).length > 0;
    const breakSet = new Set(activeBreaks.map((b) => b.user_id));
    const defaultShiftRow = checked3(defaultShiftRes);
    const shiftMap = /* @__PURE__ */ new Map();
    for (const a of checked3(assignmentsRes) ?? []) {
      const sh = a.shift;
      if (!shiftMap.has(a.user_id) && sh && sh.is_active !== false) shiftMap.set(a.user_id, sh);
    }
    const segsByUser = /* @__PURE__ */ new Map();
    for (const s of checked3(desktopSegmentsRes) ?? []) {
      const list = segsByUser.get(s.user_id) ?? [];
      list.push(s);
      segsByUser.set(s.user_id, list);
    }
    const actsByUser = /* @__PURE__ */ new Map();
    for (const a of checked3(desktopActivitiesRes) ?? []) {
      const list = actsByUser.get(a.user_id) ?? [];
      list.push(a);
      actsByUser.set(a.user_id, list);
    }
    const devsByUser = /* @__PURE__ */ new Map();
    for (const d of checked3(desktopDevicesRes) ?? []) {
      const devDate = d.local_date || (d.last_seen && Number.isFinite(Date.parse(d.last_seen)) ? getLocalDate(new Date(d.last_seen), tz) : null);
      if (devDate !== dateStr) continue;
      const normalizedDev = { ...d, local_date: devDate };
      const list = devsByUser.get(d.user_id) ?? [];
      list.push(normalizedDev);
      devsByUser.set(d.user_id, list);
    }
    const desktopOnBreakUsers = /* @__PURE__ */ new Set();
    for (const [uid, devs] of devsByUser) {
      if (devs.some((d) => d.status === "paused_manual")) desktopOnBreakUsers.add(uid);
    }
    for (const emp of allOrgEmployeesList) {
      if (recMap.has(emp.user_id)) continue;
      const lv = leaveMap.get(emp.user_id) ?? null;
      const sh = shiftMap.get(emp.user_id) ?? defaultShiftRow;
      const synth = synthesizeDesktopRecord({
        userId: emp.user_id,
        dateStr,
        orgToday,
        tz,
        isNonWorkingDay: isHoliday || isWeeklyOff,
        isHalfDayLeave: Boolean(lv?.is_half_day),
        shift: sh,
        settings,
        segments: segsByUser.get(emp.user_id) ?? [],
        activities: actsByUser.get(emp.user_id) ?? [],
        devices: devsByUser.get(emp.user_id) ?? [],
        breakTypes: desktopBreakTypes
      });
      if (synth) {
        recMap.set(emp.user_id, synth);
        if (synth._desktop_on_break) breakSet.add(emp.user_id);
      }
    }
    const employees = allOrgEmployeesList.filter(
      (emp) => emp.status === "active" || recMap.has(emp.user_id) || leaveMap.has(emp.user_id)
    );
    const nowMs = Date.now();
    const rows = employees.map((emp) => {
      const rec = recMap.get(emp.user_id) ?? null;
      const lv = leaveMap.get(emp.user_id) ?? null;
      const sh = shiftMap.get(emp.user_id) ?? null;
      const onBreak = breakSet.has(emp.user_id) || Boolean(rec && rec.check_in_at && !rec.check_out_at && dateStr === orgToday && desktopOnBreakUsers.has(emp.user_id));
      const joinDate = emp.created_at && Number.isFinite(Date.parse(emp.created_at)) ? getLocalDate(new Date(emp.created_at), tz) : null;
      let status;
      if (rec) {
        const staleOpen = Boolean(
          rec.check_in_at && !rec.check_out_at && (dateStr < orgToday || dateStr === orgToday && nowMs - Date.parse(rec.check_in_at) >= missingHours * 36e5)
        );
        status = staleOpen ? "missing_checkout" : rec.status;
      } else if (isHoliday) {
        status = "holiday";
      } else if (isWeeklyOff) {
        status = "weekly_off";
      } else if (lv) {
        status = lv.is_half_day ? "half_day" : "leave";
      } else if (dateStr > orgToday) {
        status = "upcoming";
      } else if (joinDate && dateStr < joinDate) {
        status = "not_joined";
      } else {
        status = "absent";
      }
      return {
        user_id: emp.user_id,
        name: emp.name,
        email: emp.email,
        department: emp.department || "General",
        shift_name: rec?.shift_name_snapshot || sh?.name || defaultShiftRow?.name || "Day Shift",
        scheduled_start_at: rec?.scheduled_start_at || null,
        scheduled_end_at: rec?.scheduled_end_at || null,
        check_in_at: rec?.check_in_at || null,
        check_out_at: rec?.check_out_at || null,
        gross_minutes: rec?.gross_minutes || 0,
        total_break_minutes: rec?.total_break_minutes || 0,
        paid_break_minutes: rec?.paid_break_minutes || 0,
        unpaid_break_minutes: rec?.unpaid_break_minutes || 0,
        net_minutes: rec?.net_minutes || 0,
        late_minutes: rec?.late_minutes || 0,
        early_departure_minutes: rec?.early_departure_minutes || 0,
        overtime_minutes: rec?.overtime_minutes || 0,
        shortfall_minutes: rec?.shortfall_minutes || 0,
        is_late: rec?.is_late || false,
        is_early_departure: rec?.is_early_departure || false,
        on_break: onBreak,
        status,
        record_id: rec?.id || null
      };
    });
    const summary = {
      total_employees: rows.length,
      present: rows.filter((r) => r.status === "present" || r.status === "half_day").length,
      absent: rows.filter((r) => r.status === "absent").length,
      half_days: rows.filter((r) => r.status === "half_day").length,
      late_arrivals: rows.filter((r) => r.is_late).length,
      early_departures: rows.filter((r) => r.is_early_departure).length,
      on_leave: rows.filter((r) => r.status === "leave").length,
      holidays: rows.filter((r) => r.status === "holiday").length,
      weekly_offs: rows.filter((r) => r.status === "weekly_off").length,
      currently_working: rows.filter((r) => r.check_in_at && !r.check_out_at && !r.on_break && r.status !== "missing_checkout").length,
      currently_on_break: rows.filter((r) => r.on_break).length,
      missing_checkouts: rows.filter((r) => r.status === "missing_checkout").length,
      total_gross_minutes: rows.reduce((s, r) => s + r.gross_minutes, 0),
      total_net_minutes: rows.reduce((s, r) => s + r.net_minutes, 0),
      total_break_minutes: rows.reduce((s, r) => s + r.total_break_minutes, 0),
      total_paid_break_minutes: rows.reduce((s, r) => s + r.paid_break_minutes, 0),
      total_unpaid_break_minutes: rows.reduce((s, r) => s + r.unpaid_break_minutes, 0),
      total_overtime_minutes: rows.reduce((s, r) => s + r.overtime_minutes, 0),
      total_shortfall_minutes: rows.reduce((s, r) => s + r.shortfall_minutes, 0)
    };
    return { date: dateStr, timezone: tz, summary, rows };
  }
  if (action === "monthly_attendance_report") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const { year, month } = requireYearMonth(body.year, body.month, tz);
    const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    const orgToday = getLocalDate(/* @__PURE__ */ new Date(), tz);
    async function fetchAllPaged(buildQuery, maxRows = 15e3) {
      const out = [];
      for (let offset = 0; offset < maxRows; ) {
        const page = checked3(await buildQuery(offset, offset + 999)) ?? [];
        out.push(...page);
        if (page.length < 1e3) break;
        offset += page.length;
      }
      return out;
    }
    const [allOrgEmployees, records, holidaysRes, leavesRes, defaultShiftRes, monthAssignmentsRes, monthActivities, monthDevicesRes] = await Promise.all([
      db2.from("approved_users").select("user_id,name,email,department,status,created_at").eq("organization_id", orgId).eq("role", "employee").order("name"),
      fetchAllPaged(
        (from, to) => db2.from("attendance_records").select("id,user_id,attendance_date,status,check_in_at,check_out_at,net_minutes,gross_minutes,overtime_minutes,shortfall_minutes,total_break_minutes,paid_break_minutes,unpaid_break_minutes,is_late,late_minutes,is_early_departure,early_departure_minutes").eq("organization_id", orgId).gte("attendance_date", startDate).lte("attendance_date", endDate).order("attendance_date").order("user_id").range(from, to)
      ),
      db2.from("organization_holidays").select("*").eq("organization_id", orgId).gte("holiday_date", startDate).lte("holiday_date", endDate),
      db2.from("leave_requests").select("*").eq("organization_id", orgId).eq("status", "approved").lte("from_date", endDate).gte("to_date", startDate),
      db2.from("work_shifts").select("id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes").eq("organization_id", orgId).eq("is_default", true).eq("is_active", true).limit(1).maybeSingle(),
      db2.from("employee_shift_assignments").select("user_id,effective_from,effective_to,shift:work_shifts(id,name,start_time,end_time,scheduled_duration_minutes,unpaid_break_minutes,late_grace_minutes,early_departure_grace_minutes,is_active)").eq("organization_id", orgId).lte("effective_from", endDate).or(`effective_to.is.null,effective_to.gte.${startDate}`).order("effective_from", { ascending: false }),
      fetchAllPaged(
        (from, to) => db2.from("daily_activities").select("user_id,local_date,monitored_seconds,idle_seconds,manual_pause_seconds,system_pause_seconds").eq("organization_id", orgId).gte("local_date", startDate).lte("local_date", endDate).order("local_date").order("user_id").range(from, to)
      ),
      orgToday >= startDate && orgToday <= endDate ? db2.from("device_status").select("user_id,local_date,status,monitored_seconds,last_seen").eq("organization_id", orgId) : Promise.resolve({ data: [], error: null })
    ]);
    const holidays = checked3(holidaysRes) ?? [];
    const leaves = checked3(leavesRes) ?? [];
    const defaultShift = checked3(defaultShiftRes);
    const monthAssignments = checked3(monthAssignmentsRes) ?? [];
    const weeklyOffs = settings?.weekly_offs ?? ["sun"];
    const holidaySet = new Set(holidays.map((h2) => h2.holiday_date));
    const offSet = new Set(weeklyOffs.map((d) => d.toLowerCase()));
    const existingKeys = new Set(records.map((r) => `${r.user_id}:${r.attendance_date}`));
    const desktopSegMap = /* @__PURE__ */ new Map();
    const desktopActMap = /* @__PURE__ */ new Map();
    const desktopDevMap = /* @__PURE__ */ new Map();
    const candidateKeys = /* @__PURE__ */ new Set();
    const missingUserIdsForSegs = /* @__PURE__ */ new Set();
    for (const a of monthActivities) {
      const k = `${a.user_id}:${a.local_date}`;
      if (existingKeys.has(k)) continue;
      candidateKeys.add(k);
      missingUserIdsForSegs.add(a.user_id);
      const list = desktopActMap.get(k) ?? [];
      list.push(a);
      desktopActMap.set(k, list);
    }
    for (const d of checked3(monthDevicesRes) ?? []) {
      const devDate = d.local_date || (d.last_seen && Number.isFinite(Date.parse(d.last_seen)) ? getLocalDate(new Date(d.last_seen), tz) : null);
      if (devDate !== orgToday) continue;
      const k = `${d.user_id}:${devDate}`;
      if (existingKeys.has(k)) continue;
      candidateKeys.add(k);
      missingUserIdsForSegs.add(d.user_id);
      const list = desktopDevMap.get(k) ?? [];
      list.push({ ...d, local_date: devDate });
      desktopDevMap.set(k, list);
    }
    let desktopBreakTypes = [];
    if (missingUserIdsForSegs.size > 0) {
      const missingIdsArr = [...missingUserIdsForSegs];
      const [monthSegments, breakTypesRes] = await Promise.all([
        fetchAllPaged(
          (from, to) => db2.from("time_segments").select("user_id,local_date,type,start_at,end_at,duration_seconds,reason").eq("organization_id", orgId).in("user_id", missingIdsArr).gte("local_date", startDate).lte("local_date", endDate).order("start_at").range(from, to)
        ),
        db2.from("break_types").select("id,name,code,is_paid,max_duration_minutes").eq("organization_id", orgId).eq("is_active", true)
      ]);
      desktopBreakTypes = checked3(breakTypesRes) ?? [];
      for (const s of monthSegments) {
        const k = `${s.user_id}:${s.local_date}`;
        if (existingKeys.has(k)) continue;
        candidateKeys.add(k);
        const list = desktopSegMap.get(k) ?? [];
        list.push(s);
        desktopSegMap.set(k, list);
      }
    }
    for (const key of candidateKeys) {
      if (existingKeys.has(key)) continue;
      const sep = key.lastIndexOf(":");
      const uid = key.slice(0, sep);
      const dStr = key.slice(sep + 1);
      const lv = leaves.find((l) => l.user_id === uid && l.from_date <= dStr && l.to_date >= dStr);
      const empAssign = monthAssignments.find(
        (a) => a.user_id === uid && a.effective_from <= dStr && (!a.effective_to || a.effective_to >= dStr) && a.shift && a.shift.is_active !== false
      );
      const synth = synthesizeDesktopRecord({
        userId: uid,
        dateStr: dStr,
        orgToday,
        tz,
        isNonWorkingDay: holidaySet.has(dStr) || offSet.has(getWeekdayName(dStr)),
        isHalfDayLeave: Boolean(lv?.is_half_day),
        shift: empAssign?.shift ?? defaultShift,
        settings,
        segments: desktopSegMap.get(key) ?? [],
        activities: desktopActMap.get(key) ?? [],
        devices: desktopDevMap.get(key) ?? [],
        breakTypes: desktopBreakTypes
      });
      if (synth) {
        records.push(synth);
        existingKeys.add(key);
      }
    }
    const recordUsers = new Set(records.map((r) => r.user_id));
    const leaveUsers = new Set(leaves.map((l) => l.user_id));
    const employees = (checked3(allOrgEmployees) ?? []).filter(
      (emp) => emp.status === "active" || recordUsers.has(emp.user_id) || leaveUsers.has(emp.user_id)
    );
    const defaultExpected = defaultShift ? Math.max(0, (defaultShift.scheduled_duration_minutes ?? 540) - (defaultShift.unpaid_break_minutes ?? 60)) : 480;
    const aggregated = computeMonthlyAttendanceSummary({
      year,
      month,
      today: orgToday,
      timezone: tz,
      weeklyOffs,
      autoMarkMissingCheckoutHours: settings?.auto_mark_missing_checkout_hours ?? 16,
      defaultShiftExpectedMinutes: defaultExpected,
      employees,
      records,
      holidays,
      leaves
    });
    return {
      year,
      month,
      today: orgToday,
      timezone: tz,
      daysInMonth: lastDay,
      weeklyOffs,
      employees,
      records,
      holidays,
      leaves,
      summary: aggregated.summary,
      employee_summaries: aggregated.employee_summaries
    };
  }
  if (action === "override_attendance") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const userId = String(body.user_id ?? "").trim();
    const attendanceDate = requireDate(body.attendance_date, "attendance date");
    const reason = String(body.reason ?? "").trim();
    if (!userId || !reason) fail2(400, "User, date, and mandatory reason are required");
    await requireEmployees(orgId, [userId], false);
    const existing = checked3(await db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("attendance_date", attendanceDate).maybeSingle());
    const checkInAt = body.check_in_at !== void 0 ? body.check_in_at ? String(body.check_in_at) : null : existing?.check_in_at ?? null;
    const checkOutAt = body.check_out_at !== void 0 ? body.check_out_at ? String(body.check_out_at) : null : existing?.check_out_at ?? null;
    if (checkInAt !== null && !Number.isFinite(Date.parse(checkInAt))) fail2(400, "Invalid check-in timestamp");
    if (checkOutAt !== null && !Number.isFinite(Date.parse(checkOutAt))) fail2(400, "Invalid check-out timestamp");
    if (checkOutAt && !checkInAt) fail2(400, "Check-out time requires a check-in time");
    if (checkInAt && checkOutAt && Date.parse(checkOutAt) < Date.parse(checkInAt)) {
      fail2(400, "Check-out time cannot be earlier than check-in time");
    }
    const status = String(body.status ?? existing?.status ?? "present").trim();
    if (!VALID_ATTENDANCE_STATUSES.has(status)) fail2(400, "Invalid attendance status");
    const settings = checked3(await db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    let shift = existing?.shift_id ? checked3(await db2.from("work_shifts").select("*").eq("id", existing.shift_id).eq("organization_id", orgId).maybeSingle()) : null;
    if (!existing && !shift) {
      shift = await resolveEmployeeShift(h, orgId, userId, attendanceDate);
    }
    const shiftWindow = !existing && shift ? buildShiftWindow(attendanceDate, shift.start_time, shift.end_time, tz) : null;
    const scheduledStartAt = existing ? existing.scheduled_start_at : shiftWindow?.scheduledStartAt ?? null;
    const scheduledEndAt = existing ? existing.scheduled_end_at : shiftWindow?.scheduledEndAt ?? null;
    const scheduledDurationMinutes = existing?.scheduled_duration_minutes ?? shift?.scheduled_duration_minutes ?? 540;
    const scheduledUnpaidBreakMinutes = existing?.scheduled_unpaid_break_minutes ?? shift?.unpaid_break_minutes ?? 60;
    const breaks = existing ? checked3(await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("attendance_record_id", existing.id)) ?? [] : [];
    const normCheckIn = checkInAt ? new Date(Date.parse(checkInAt)).toISOString() : null;
    const normCheckOut = checkOutAt ? new Date(Date.parse(checkOutAt)).toISOString() : null;
    const metrics = computeMetrics({
      checkInAt: normCheckIn,
      checkOutAt: normCheckOut,
      scheduledStartAt,
      scheduledEndAt,
      scheduledDurationMinutes,
      scheduledUnpaidBreakMinutes,
      lateGraceMinutes: shift?.late_grace_minutes ?? settings?.late_grace_minutes ?? 15,
      earlyDepartureGraceMinutes: shift?.early_departure_grace_minutes ?? settings?.early_departure_grace_minutes ?? 15,
      overtimeEnabled: settings?.overtime_enabled !== false,
      overtimeMinMinutes: settings?.overtime_min_minutes ?? 30,
      breaks
    });
    const updated = checked3(await db2.from("attendance_records").upsert({
      organization_id: orgId,
      user_id: userId,
      attendance_date: attendanceDate,
      shift_id: existing?.shift_id ?? shift?.id ?? null,
      shift_name_snapshot: existing?.shift_name_snapshot ?? shift?.name ?? "Default Shift",
      scheduled_start_at: scheduledStartAt,
      scheduled_end_at: scheduledEndAt,
      scheduled_duration_minutes: scheduledDurationMinutes,
      scheduled_unpaid_break_minutes: scheduledUnpaidBreakMinutes,
      check_in_at: normCheckIn,
      check_out_at: normCheckOut,
      status,
      ...metrics,
      is_manual_override: true,
      override_reason: reason,
      updated_by: actor.user_id,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }, { onConflict: "organization_id,user_id,attendance_date" }).select().single());
    checked3(await db2.from("attendance_audit_logs").insert({
      organization_id: orgId,
      attendance_record_id: updated.id,
      user_id: userId,
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      reason,
      previous_data: existing ?? {},
      new_data: updated
    }));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "override_attendance",
      target_id: updated.id,
      details: `Manual attendance correction for ${userId} on ${attendanceDate}: ${reason}`,
      metadata: { user_id: userId, attendance_date: attendanceDate, reason, previous: existing ?? null, updated }
    });
    return { record: updated };
  }
  if (action === "daily_break_report") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const settings = checked3(await db2.from("organization_attendance_settings").select("timezone").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const orgToday = getLocalDate(/* @__PURE__ */ new Date(), tz);
    const dateStr = body.date ? requireDate(body.date, "date") : orgToday;
    const { startIso, nextDayStartIso } = localDayRangeIso(dateStr, tz);
    const sessions = [];
    for (let offset = 0; offset < 15e3; ) {
      const page = checked3(
        await db2.from("break_sessions").select("*, user:approved_users!break_sessions_user_id_fkey(name,email,department)").eq("organization_id", orgId).gte("start_at", startIso).lt("start_at", nextDayStartIso).order("start_at", { ascending: false }).range(offset, offset + 999)
      ) ?? [];
      sessions.push(...page);
      if (page.length < 1e3) break;
      offset += page.length;
    }
    const totals = computeBreakTotals(sessions);
    return {
      date: dateStr,
      timezone: tz,
      sessions,
      summary: {
        total_breaks: sessions.length,
        active_breaks: sessions.filter((s) => !s.end_at).length,
        total_break_minutes: totals.total_break_minutes,
        paid_break_minutes: totals.paid_break_minutes,
        unpaid_break_minutes: totals.unpaid_break_minutes,
        excess_break_minutes: sessions.reduce((acc, s) => acc + (s.excess_minutes || 0), 0)
      }
    };
  }
  if (action === "monthly_break_report") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const settings = checked3(await db2.from("organization_attendance_settings").select("timezone").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const { year, month } = requireYearMonth(body.year, body.month, tz);
    const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    const { startIso } = localDayRangeIso(startDate, tz);
    const { nextDayStartIso } = localDayRangeIso(endDate, tz);
    const sessions = [];
    for (let offset = 0; offset < 15e3; ) {
      const page = checked3(
        await db2.from("break_sessions").select("*, user:approved_users!break_sessions_user_id_fkey(name,email,department)").eq("organization_id", orgId).gte("start_at", startIso).lt("start_at", nextDayStartIso).order("start_at", { ascending: false }).range(offset, offset + 999)
      ) ?? [];
      sessions.push(...page);
      if (page.length < 1e3) break;
      offset += page.length;
    }
    const totals = computeBreakTotals(sessions);
    return {
      year,
      month,
      timezone: tz,
      sessions,
      summary: {
        total_breaks: sessions.length,
        active_breaks: sessions.filter((s) => !s.end_at).length,
        total_break_minutes: totals.total_break_minutes,
        paid_break_minutes: totals.paid_break_minutes,
        unpaid_break_minutes: totals.unpaid_break_minutes,
        excess_break_minutes: sessions.reduce((acc, s) => acc + (s.excess_minutes || 0), 0)
      }
    };
  }
  if (action === "list_leave_types") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const leaveTypes = checked3(await db2.from("leave_types").select("*").eq("organization_id", orgId).eq("is_active", true).order("name"));
    return { leaveTypes };
  }
  if (action === "save_leave_type") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) fail2(400, "Leave type name is required");
    const code = String(body.code ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")).trim();
    if (!code) fail2(400, "Leave type code is required");
    const quota = Number(body.default_annual_quota ?? 12);
    if (!Number.isFinite(quota) || quota < 0 || quota > 365) fail2(400, "Invalid default annual quota");
    const lt = checked3(await db2.from("leave_types").upsert({
      organization_id: orgId,
      name,
      code,
      is_paid: body.is_paid !== false,
      default_annual_quota: Math.round(quota * 10) / 10,
      requires_approval: body.requires_approval !== false,
      is_active: body.is_active !== false
    }, { onConflict: "organization_id,code" }).select().single());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "save_leave_type",
      target_id: lt.id,
      details: `Saved leave type ${name}`,
      metadata: { updated: lt }
    });
    return { leaveType: lt };
  }
  if (action === "list_leave_balances") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const year = Number(body.year ?? (/* @__PURE__ */ new Date()).getUTCFullYear());
    if (!Number.isInteger(year) || year < 2e3 || year > 2100) fail2(400, "Invalid year");
    let q = db2.from("leave_balances").select("*, leave_type:leave_types(*), user:approved_users!leave_balances_user_id_fkey(name,email,department)").eq("organization_id", orgId).eq("year", year);
    if (actor.role === "employee") q = q.eq("user_id", actor.user_id);
    else if (typeof body.user_id === "string" && body.user_id) {
      await requireEmployees(orgId, [body.user_id], false);
      q = q.eq("user_id", body.user_id);
    }
    const balances = checked3(await q);
    return { balances, year };
  }
  if (action === "adjust_leave_balance") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const userId = String(body.user_id ?? "").trim();
    const leaveTypeId = String(body.leave_type_id ?? "").trim();
    const year = Number(body.year ?? (/* @__PURE__ */ new Date()).getUTCFullYear());
    const allocatedDays = Number(body.allocated_days);
    const reason = String(body.reason ?? "").trim();
    if (!userId || !leaveTypeId) fail2(400, "Employee and leave type are required");
    if (!Number.isInteger(year) || year < 2e3 || year > 2100) fail2(400, "Invalid year");
    if (!Number.isFinite(allocatedDays) || allocatedDays < 0 || allocatedDays > 365) {
      fail2(400, "Allocated days must be between 0 and 365");
    }
    await requireEmployees(orgId, [userId], false);
    const lt = checked3(await db2.from("leave_types").select("*").eq("id", leaveTypeId).eq("organization_id", orgId).maybeSingle());
    if (!lt) fail2(404, "Leave type not found");
    const existing = await getOrInitLeaveBalance(orgId, userId, lt, year);
    const roundedAlloc = Math.round(allocatedDays * 10) / 10;
    const committed = Number(existing.used_days ?? 0) + Number(existing.pending_days ?? 0);
    if (roundedAlloc < committed) {
      fail2(400, `Allocated balance (${roundedAlloc}) cannot be less than used + pending days (${committed})`);
    }
    const updated = checked3(await db2.from("leave_balances").update({
      allocated_days: roundedAlloc,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", existing.id).eq("organization_id", orgId).select().single());
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "adjust_leave_balance",
      target_id: updated.id,
      details: `Adjusted ${lt.name} balance for ${userId} (${year}) to ${roundedAlloc} days${reason ? `: ${reason}` : ""}`,
      metadata: { previous: existing, updated, reason: reason || null }
    });
    return { balance: updated };
  }
  if (action === "list_leave_requests") {
    const actor = await authenticate(req, ["admin", "super_admin", "employee"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    let q = db2.from("leave_requests").select("*, user:approved_users!leave_requests_user_id_fkey(name,email,department)").eq("organization_id", orgId).order("created_at", { ascending: false });
    if (actor.role === "employee") q = q.eq("user_id", actor.user_id);
    else if (typeof body.user_id === "string" && body.user_id) q = q.eq("user_id", body.user_id);
    if (typeof body.status === "string" && body.status) q = q.eq("status", body.status);
    const requests = checked3(await q);
    return { requests };
  }
  if (action === "apply_leave") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const targetUserId = actor.role === "employee" ? actor.user_id : String(body.user_id ?? actor.user_id);
    const leaveTypeId = String(body.leave_type_id ?? "").trim();
    const fromDate = requireDate(body.from_date, "from_date");
    const toDate = body.to_date ? requireDate(body.to_date, "to_date") : fromDate;
    const isHalfDay = Boolean(body.is_half_day);
    const reason = String(body.reason ?? "").trim();
    if (!leaveTypeId || !reason) fail2(400, "Leave type, date, and reason are required");
    if (toDate < fromDate) fail2(400, "To date cannot be before From date");
    const spanDays = Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 864e5) + 1;
    if (!Number.isFinite(spanDays) || spanDays > 366) {
      fail2(400, "Leave request cannot span more than 366 calendar days");
    }
    const nowYear = (/* @__PURE__ */ new Date()).getUTCFullYear();
    const fromYear = Number(fromDate.slice(0, 4));
    const toYear = Number(toDate.slice(0, 4));
    if (fromYear < nowYear - 1 || toYear > nowYear + 2) {
      fail2(400, `Leave dates must be between ${nowYear - 1} and ${nowYear + 2}`);
    }
    if (isHalfDay && fromDate !== toDate) fail2(400, "Half-day leave must start and end on the same date");
    const halfDayPeriod = isHalfDay ? String(body.half_day_period ?? "first_half").trim() : null;
    if (isHalfDay && (!halfDayPeriod || !VALID_HALF_DAY_PERIODS.has(halfDayPeriod))) {
      fail2(400, "Half-day period must be first_half or second_half");
    }
    await requireEmployees(orgId, [targetUserId], true);
    const overlapping = checked3(
      await db2.from("leave_requests").select("id").eq("organization_id", orgId).eq("user_id", targetUserId).in("status", ["pending", "approved"]).lte("from_date", toDate).gte("to_date", fromDate)
    ) ?? [];
    if (overlapping.length > 0) fail2(409, "Overlapping leave request already exists for these dates");
    const [ltRes, settingsRes, holidaysRes] = await Promise.all([
      db2.from("leave_types").select("*").eq("id", leaveTypeId).eq("organization_id", orgId).eq("is_active", true).maybeSingle(),
      db2.from("organization_attendance_settings").select("weekly_offs").eq("organization_id", orgId).maybeSingle(),
      db2.from("organization_holidays").select("holiday_date").eq("organization_id", orgId).gte("holiday_date", fromDate).lte("holiday_date", toDate)
    ]);
    const lt = checked3(ltRes);
    if (!lt) fail2(404, "Leave type not found");
    const weeklyOffs = checked3(settingsRes)?.weekly_offs ?? ["sun"];
    const holidayDates = (checked3(holidaysRes) ?? []).map((h2) => h2.holiday_date);
    const totalDays = calculateLeaveDays(fromDate, toDate, isHalfDay, weeklyOffs, holidayDates);
    if (totalDays <= 0) {
      fail2(400, "Selected dates fall entirely on weekly offs or public holidays");
    }
    const leaveYear = Number(fromDate.slice(0, 4));
    const balance = await getOrInitLeaveBalance(orgId, targetUserId, lt, leaveYear);
    const allocated = Number(balance.allocated_days ?? 0);
    const used = Number(balance.used_days ?? 0);
    const pending = Number(balance.pending_days ?? 0);
    const available = Math.round((allocated - used - pending) * 10) / 10;
    if ((lt.is_paid || allocated > 0) && available < totalDays) {
      fail2(400, `Insufficient ${lt.name} balance (available: ${available}d, requested: ${totalDays}d)`);
    }
    const autoApproved = actor.role !== "employee" && Boolean(body.auto_approve) || lt.requires_approval === false;
    const status = autoApproved ? "approved" : "pending";
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const nextUsed = autoApproved ? Math.round((used + totalDays) * 10) / 10 : used;
    const nextPending = autoApproved ? pending : Math.round((pending + totalDays) * 10) / 10;
    const balanceUpdate = checked3(
      await db2.from("leave_balances").update({
        used_days: nextUsed,
        pending_days: nextPending,
        updated_at: nowIso
      }).eq("id", balance.id).eq("organization_id", orgId).eq("used_days", balance.used_days).eq("pending_days", balance.pending_days).select().maybeSingle()
    );
    if (!balanceUpdate) fail2(409, "Leave balance changed concurrently. Please retry.");
    let request;
    try {
      request = checked3(await db2.from("leave_requests").insert({
        organization_id: orgId,
        user_id: targetUserId,
        leave_type_id: lt.id,
        leave_type_name: lt.name,
        from_date: fromDate,
        to_date: toDate,
        is_half_day: isHalfDay,
        half_day_period: halfDayPeriod,
        total_days: totalDays,
        reason: reason.slice(0, 500),
        status,
        applied_by: actor.user_id,
        reviewed_by: autoApproved ? actor.user_id : null,
        reviewed_at: autoApproved ? nowIso : null
      }).select().single());
    } catch (err) {
      await db2.from("leave_balances").update({
        used_days: balance.used_days,
        pending_days: balance.pending_days,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      }).eq("id", balance.id).eq("organization_id", orgId).eq("used_days", nextUsed).eq("pending_days", nextPending);
      throw err;
    }
    if (actor.role !== "employee") {
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: "apply_leave",
        target_id: request.id,
        details: `Created ${status} ${lt.name} (${totalDays}d) for ${targetUserId}`,
        metadata: { request, balance: balanceUpdate }
      });
    }
    return { request, balance: balanceUpdate };
  }
  if (action === "review_leave") {
    const actor = await authenticate(req, ["admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = String(body.id ?? "").trim();
    const decision = String(body.status ?? "").trim();
    if (!id || !["approved", "rejected"].includes(decision)) fail2(400, "Valid leave request ID and decision are required");
    const existing = checked3(await db2.from("leave_requests").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle());
    if (!existing) fail2(404, "Leave request not found");
    if (existing.status !== "pending") fail2(409, `Leave request has already been ${existing.status}`);
    const remarks = typeof body.remarks === "string" ? body.remarks.slice(0, 500) : null;
    const leaveYear = Number(String(existing.from_date).slice(0, 4));
    const days = Number(existing.total_days ?? 0);
    let updated = null;
    let updatedBalance = null;
    const rpcRes = typeof db2.rpc === "function" ? await db2.rpc("review_leave_atomic", {
      p_organization_id: orgId,
      p_request_id: id,
      p_decision: decision,
      p_actor_user_id: actor.user_id,
      p_remarks: remarks
    }) : { data: null, error: { code: "42883", message: "RPC unavailable" } };
    if (!rpcRes.error && rpcRes.data) {
      updated = rpcRes.data;
      updatedBalance = checked3(
        await db2.from("leave_balances").select("*").eq("organization_id", orgId).eq("user_id", existing.user_id).eq("leave_type_id", existing.leave_type_id).eq("year", leaveYear).maybeSingle()
      );
    } else {
      const rpcErrMsg = String(rpcRes.error?.message ?? "");
      const rpcErrCode = String(rpcRes.error?.code ?? "");
      if (rpcErrMsg.includes("LEAVE_NOT_FOUND")) fail2(404, "Leave request not found");
      if (rpcErrMsg.includes("LEAVE_ALREADY_PROCESSED")) fail2(409, "Leave request has already been processed");
      if (rpcErrCode !== "42883" && !rpcErrMsg.includes("Unknown RPC") && !rpcErrMsg.includes("Could not find the function")) {
        throw new Error("Database operation failed");
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      updated = checked3(
        await db2.from("leave_requests").update({
          status: decision,
          reviewed_by: actor.user_id,
          reviewed_at: nowIso,
          remarks,
          updated_at: nowIso
        }).eq("id", id).eq("organization_id", orgId).eq("status", "pending").select().maybeSingle()
      );
      if (!updated) fail2(409, "Leave request has already been processed");
      const lt = checked3(await db2.from("leave_types").select("id,default_annual_quota").eq("id", existing.leave_type_id).eq("organization_id", orgId).maybeSingle());
      const balance = await getOrInitLeaveBalance(orgId, existing.user_id, lt ?? { id: existing.leave_type_id, default_annual_quota: 0 }, leaveYear);
      const nextPending = Math.max(0, Math.round((Number(balance.pending_days ?? 0) - days) * 10) / 10);
      const nextUsed = decision === "approved" ? Math.round((Number(balance.used_days ?? 0) + days) * 10) / 10 : Number(balance.used_days ?? 0);
      updatedBalance = checked3(await db2.from("leave_balances").update({
        pending_days: nextPending,
        used_days: nextUsed,
        updated_at: nowIso
      }).eq("id", balance.id).eq("organization_id", orgId).select().single());
    }
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: decision === "approved" ? "approve_leave" : "reject_leave",
      target_id: id,
      details: `${decision === "approved" ? "Approved" : "Rejected"} ${existing.leave_type_name} (${days}d) for ${existing.user_id}`,
      metadata: { previous: existing, updated, balance: updatedBalance }
    });
    return { request: updated, balance: updatedBalance };
  }
  if (action === "cancel_leave") {
    const actor = await authenticate(req, ["employee", "admin", "super_admin"]);
    const orgId = resolveOrgId2(actor, body.organization_id);
    const id = String(body.id ?? "").trim();
    if (!id) fail2(400, "Leave request ID is required");
    const existing = checked3(await db2.from("leave_requests").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle());
    if (!existing) fail2(404, "Leave request not found");
    if (actor.role === "employee" && existing.user_id !== actor.user_id) fail2(403, "Access denied");
    if (!["pending", "approved"].includes(existing.status)) {
      fail2(409, `Cannot cancel a leave request with status "${existing.status}"`);
    }
    if (actor.role === "employee" && existing.status === "approved") {
      const attSettings = checked3(await db2.from("organization_attendance_settings").select("timezone").eq("organization_id", orgId).maybeSingle());
      const orgToday = getLocalDate(/* @__PURE__ */ new Date(), attSettings?.timezone || "Asia/Kolkata");
      if (String(existing.from_date) <= orgToday) {
        fail2(403, "Approved leaves that have already started cannot be cancelled by employees. Contact your administrator.");
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const priorStatus = existing.status;
    const updated = checked3(
      await db2.from("leave_requests").update({
        status: "cancelled",
        remarks: typeof body.reason === "string" && body.reason.trim() ? `Cancelled: ${body.reason.trim().slice(0, 480)}` : existing.remarks ?? "Cancelled",
        updated_at: nowIso
      }).eq("id", id).eq("organization_id", orgId).eq("status", priorStatus).select().maybeSingle()
    );
    if (!updated) fail2(409, "Leave request was already updated");
    const leaveYear = Number(String(existing.from_date).slice(0, 4));
    const days = Number(existing.total_days ?? 0);
    let updatedBalance = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const balance = checked3(await db2.from("leave_balances").select("*").eq("organization_id", orgId).eq("user_id", existing.user_id).eq("leave_type_id", existing.leave_type_id).eq("year", leaveYear).maybeSingle());
      if (!balance) break;
      const patch = priorStatus === "approved" ? { used_days: Math.max(0, Math.round((Number(balance.used_days ?? 0) - days) * 10) / 10), updated_at: nowIso } : { pending_days: Math.max(0, Math.round((Number(balance.pending_days ?? 0) - days) * 10) / 10), updated_at: nowIso };
      const res = checked3(
        await db2.from("leave_balances").update(patch).eq("id", balance.id).eq("organization_id", orgId).eq("used_days", balance.used_days).eq("pending_days", balance.pending_days).select().maybeSingle()
      );
      if (res) {
        updatedBalance = res;
        break;
      }
    }
    if (actor.role !== "employee") {
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: "cancel_leave",
        target_id: id,
        details: `Cancelled ${priorStatus} ${existing.leave_type_name} (${existing.total_days}d) for ${existing.user_id}`,
        metadata: { previous: existing, updated, balance: updatedBalance }
      });
    }
    return { request: updated, balance: updatedBalance };
  }
  return void 0;
}

// supabase/functions/admin-api/alerts.ts
var SUPPORTED_ALERT_TYPES = [
  "overtime_break",
  "inactivity",
  "restricted_website",
  "job_portal"
];
var MATCH_TYPES = [
  "exact_domain",
  "domain_and_subdomains",
  "specific_url_path"
];
var RECIPIENT_TYPES = [
  "org_admin",
  "team_manager",
  "hr_user",
  "custom_email"
];
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function sanitizeVisitedUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || !HOST_RE.test(host)) return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, "") || "/";
    const canonical = cleanPath === "/" ? `https://${host}` : `https://${host}${cleanPath}`;
    return { host, path: cleanPath, canonical };
  } catch {
    return null;
  }
}
function normalizeWebsiteRuleEntry(rawUrl, matchTypeInput, websiteNameInput) {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || !HOST_RE.test(host) || host.length > 253) return null;
    const rawPath = parsed.pathname.replace(/\/+$/, "");
    const hasPath = Boolean(rawPath && rawPath !== "/");
    let matchType = matchTypeInput && MATCH_TYPES.includes(matchTypeInput) ? matchTypeInput : hasPath ? "specific_url_path" : "domain_and_subdomains";
    if (hasPath && matchType === "domain_and_subdomains") {
      matchType = "specific_url_path";
    } else if (matchType === "specific_url_path" && !hasPath) {
      matchType = "domain_and_subdomains";
    }
    const pattern = matchType === "specific_url_path" ? `${host}${rawPath.toLowerCase()}` : host;
    const name = typeof websiteNameInput === "string" && websiteNameInput.trim() ? websiteNameInput.trim().slice(0, 120) : host.replace(/^www\./, "");
    return {
      website_name: name,
      url_pattern: pattern.slice(0, 300),
      match_type: matchType
    };
  } catch {
    return null;
  }
}
function matchWebsitePattern(visited, pattern) {
  const host = visited.host.toLowerCase();
  const visitedPath = visited.path.toLowerCase().replace(/\/+$/, "") || "/";
  const slashIdx = pattern.url_pattern.indexOf("/");
  const patternHost = (slashIdx >= 0 ? pattern.url_pattern.slice(0, slashIdx) : pattern.url_pattern).toLowerCase();
  const patternPath = slashIdx >= 0 ? pattern.url_pattern.slice(slashIdx).toLowerCase().replace(/\/+$/, "") : "";
  if (pattern.match_type === "exact_domain") {
    const barePattern = patternHost.replace(/^www\./, "");
    if (patternHost.startsWith("www.")) {
      return host === patternHost;
    }
    return host === barePattern || host === `www.${barePattern}`;
  }
  const hostMatches = host === patternHost || host.endsWith(`.${patternHost}`) || patternHost.startsWith("www.") && host === patternHost.slice(4);
  if (!hostMatches) return false;
  if (pattern.match_type === "domain_and_subdomains") {
    return true;
  }
  if (!patternPath || patternPath === "/") return true;
  return visitedPath === patternPath || visitedPath.startsWith(`${patternPath}/`);
}
function durationToSeconds(value, unit) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return unit === "hours" ? Math.round(n * 3600) : Math.round(n * 60);
}
function formatDurationHuman(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor(safe % 3600 / 60);
  const s = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}
async function loadHydratedAlertRules(db2, checked3, orgId, activeOnly = false) {
  let rulesQuery = db2.from("alert_rules").select("*").eq("organization_id", orgId);
  if (activeOnly) rulesQuery = rulesQuery.eq("is_active", true);
  const rules = checked3(await rulesQuery.order("updated_at", { ascending: false })) ?? [];
  if (rules.length === 0) return [];
  const ruleIds = rules.map((r) => r.id);
  const scoped = (q) => activeOnly ? q.in("rule_id", ruleIds) : q;
  const [teamsRes, websitesRes, recipientsRes, exceptionsRes] = await Promise.all([
    scoped(db2.from("alert_rule_teams").select("rule_id,team_id").eq("organization_id", orgId)),
    scoped(db2.from("alert_rule_websites").select("*").eq("organization_id", orgId)),
    scoped(db2.from("alert_rule_recipients").select("*").eq("organization_id", orgId)),
    scoped(db2.from("alert_rule_exceptions").select("*").eq("organization_id", orgId))
  ]);
  const ruleTeams = checked3(teamsRes) ?? [];
  const ruleWebsites = checked3(websitesRes) ?? [];
  const ruleRecipients = checked3(recipientsRes) ?? [];
  const ruleExceptions = checked3(exceptionsRes) ?? [];
  const teamsMap = /* @__PURE__ */ new Map();
  for (const rt of ruleTeams) {
    const arr = teamsMap.get(rt.rule_id) ?? [];
    arr.push(rt.team_id);
    teamsMap.set(rt.rule_id, arr);
  }
  const webMap = /* @__PURE__ */ new Map();
  for (const rw of ruleWebsites) {
    const arr = webMap.get(rw.rule_id) ?? [];
    arr.push(rw);
    webMap.set(rw.rule_id, arr);
  }
  const recMap = /* @__PURE__ */ new Map();
  for (const rr of ruleRecipients) {
    const arr = recMap.get(rr.rule_id) ?? [];
    arr.push(rr);
    recMap.set(rr.rule_id, arr);
  }
  const excMap = /* @__PURE__ */ new Map();
  for (const re of ruleExceptions) {
    const arr = excMap.get(re.rule_id) ?? [];
    arr.push(re.user_id);
    excMap.set(re.rule_id, arr);
  }
  return rules.map((r) => ({
    ...r,
    team_ids: teamsMap.get(r.id) ?? [],
    websites: webMap.get(r.id) ?? [],
    recipients: recMap.get(r.id) ?? [],
    exception_user_ids: excMap.get(r.id) ?? []
  }));
}
function resolveRuleSpecificityForTeam(rule, teamId, ctx) {
  if (rule.scope_type === "all_teams") {
    return { specificity: 1e3, source: "organization_wide" };
  }
  if (!teamId) return null;
  const assignedSet = new Set(rule.team_ids);
  const chain = getAncestorChain(ctx, teamId);
  if (chain.length === 0) return null;
  if (assignedSet.has(chain[0].id)) {
    return { specificity: 0, source: "direct_team" };
  }
  if (rule.include_child_teams) {
    for (let depth = 1; depth < chain.length; depth++) {
      if (assignedSet.has(chain[depth].id)) {
        return { specificity: depth, source: "inherited_parent" };
      }
    }
  }
  return null;
}
function resolveApplicableRulesForEmployee(allActiveRules, userId, teamId, ctx, ruleType) {
  const applicable = [];
  const exempted = [];
  for (const rule of allActiveRules) {
    if (!rule.is_active || rule.rule_type !== ruleType) continue;
    const match = resolveRuleSpecificityForTeam(rule, teamId, ctx);
    if (!match) continue;
    const entry = {
      rule,
      specificity: match.specificity,
      source: match.source
    };
    if (rule.exception_user_ids.includes(userId)) {
      exempted.push(entry);
    } else {
      applicable.push(entry);
    }
  }
  const sortRules = (a, b) => a.specificity - b.specificity || (a.rule.priority ?? 100) - (b.rule.priority ?? 100) || String(b.rule.updated_at).localeCompare(String(a.rule.updated_at)) || a.rule.id.localeCompare(b.rule.id);
  applicable.sort(sortRules);
  exempted.sort(sortRules);
  return { applicable, exempted };
}
function selectWinningThresholdRule(allActiveRules, userId, teamId, ctx, ruleType) {
  const { applicable, exempted } = resolveApplicableRulesForEmployee(allActiveRules, userId, teamId, ctx, ruleType);
  if (applicable.length === 0) return null;
  const best = applicable[0];
  const overriddenByException = exempted.some(
    (ex) => ex.specificity < best.specificity || ex.specificity === best.specificity && (ex.rule.priority ?? 100) <= (best.rule.priority ?? 100)
  );
  if (overriddenByException) return null;
  return best;
}
function detectThresholdRuleConflict(candidate, existingRules, ctx) {
  if (!candidate.is_active) return null;
  if (candidate.rule_type !== "overtime_break" && candidate.rule_type !== "inactivity") return null;
  const candidateAsRule = {
    ...candidate,
    id: candidate.id || "__candidate__"
  };
  for (const other of existingRules) {
    if (!other.is_active || other.rule_type !== candidate.rule_type) continue;
    if (candidate.id && other.id === candidate.id) continue;
    if ((other.priority ?? 100) !== candidate.priority) continue;
    if (candidate.scope_type === "all_teams" && other.scope_type === "all_teams") {
      return `Conflicts with active organization-wide rule "${other.name}" at the same priority (${candidate.priority}). Set a distinct rule priority or deactivate one rule.`;
    }
    for (const team of ctx.teams) {
      const m1 = resolveRuleSpecificityForTeam(candidateAsRule, team.id, ctx);
      const m2 = resolveRuleSpecificityForTeam(other, team.id, ctx);
      if (m1 && m2 && m1.specificity === m2.specificity) {
        return `Conflicts with active rule "${other.name}" on team "${team.name}" at the same specificity and priority (${candidate.priority}). Set a distinct rule priority to resolve ambiguity.`;
      }
    }
  }
  return null;
}
async function dispatchAlertNotifications(h, params) {
  const { db: db2, checked: checked3, emailTransport } = h;
  const { orgId, orgName, timeZone, alertLogId, rule, employee, teamId, teamName, ctx, triggeredAtIso, details, durationLabel } = params;
  if (!rule.email_notification) {
    const nextStatus = rule.in_app_notification ? "in_app_only" : "skipped";
    await db2.from("alert_logs").update({ notification_status: nextStatus, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", alertLogId).eq("organization_id", orgId);
    return { status: nextStatus, sentCount: 0 };
  }
  const customEmailCandidates = [
    ...new Set(
      rule.recipients.filter((r) => r.recipient_type === "custom_email" && r.email).map((r) => String(r.email).trim().toLowerCase()).filter((e) => EMAIL_RE.test(e))
    )
  ];
  const [orgUsersRes, crossOrgMatchesRes] = await Promise.all([
    db2.from("approved_users").select("user_id,name,email,role,status,is_hr,organization_id").eq("organization_id", orgId),
    customEmailCandidates.length > 0 ? db2.from("approved_users").select("email").in("email", customEmailCandidates).neq("organization_id", orgId) : Promise.resolve({ data: [], error: null })
  ]);
  const orgUsers = checked3(orgUsersRes) ?? [];
  const crossOrgMatches = checked3(crossOrgMatchesRes) ?? [];
  const orgUserById = new Map(orgUsers.map((u) => [u.user_id, u]));
  const otherOrgEmails = new Set(
    crossOrgMatches.map((u) => String(u.email).trim().toLowerCase())
  );
  const resolvedMap = /* @__PURE__ */ new Map();
  const addRecipient = (email, recipientType) => {
    if (!email) return;
    const norm = email.trim().toLowerCase();
    if (!EMAIL_RE.test(norm)) return;
    if (otherOrgEmails.has(norm)) return;
    if (!resolvedMap.has(norm)) {
      resolvedMap.set(norm, { email: norm, recipientType });
    }
  };
  for (const rec of rule.recipients) {
    if (rec.recipient_type === "org_admin") {
      if (rec.user_id) {
        const u = orgUserById.get(rec.user_id);
        if (u && u.status === "active" && u.role === "admin") addRecipient(u.email, "org_admin");
      } else {
        for (const u of orgUsers) {
          if (u.status === "active" && u.role === "admin") addRecipient(u.email, "org_admin");
        }
      }
    } else if (rec.recipient_type === "team_manager") {
      if (teamId) {
        const chain = getAncestorChain(ctx, teamId);
        for (const node of chain) {
          if (node.manager_user_id) {
            const mgr = orgUserById.get(node.manager_user_id);
            if (mgr && mgr.status === "active") {
              addRecipient(mgr.email, "team_manager");
              break;
            }
          }
        }
      }
    } else if (rec.recipient_type === "hr_user") {
      if (rec.user_id) {
        const u = orgUserById.get(rec.user_id);
        if (u && u.status === "active" && u.is_hr === true) addRecipient(u.email, "hr_user");
      } else {
        for (const u of orgUsers) {
          if (u.status === "active" && u.is_hr === true) addRecipient(u.email, "hr_user");
        }
      }
    } else if (rec.recipient_type === "custom_email") {
      addRecipient(rec.email, "custom_email");
    }
  }
  const recipients = [...resolvedMap.values()];
  if (recipients.length === 0) {
    const nextStatus = rule.in_app_notification ? "in_app_only" : "skipped";
    await db2.from("alert_logs").update({ notification_status: nextStatus, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", alertLogId).eq("organization_id", orgId);
    return { status: nextStatus, sentCount: 0 };
  }
  const cooldownMinutes = Math.max(0, Number(rule.cooldown_minutes ?? 30));
  const cooldownCutoffIso = cooldownMinutes > 0 ? new Date(Date.now() - cooldownMinutes * 6e4).toISOString() : null;
  const recentSentRes = cooldownCutoffIso ? await db2.from("alert_notification_logs").select("recipient_email,sent_at,created_at,status").eq("organization_id", orgId).eq("rule_id", rule.id).eq("user_id", employee.user_id).in("status", ["queued", "sent"]).gte("created_at", cooldownCutoffIso) : { data: [], error: null };
  const recentSentEmails = new Set(
    (checked3(recentSentRes) ?? []).filter((r) => {
      if (!cooldownCutoffIso) return false;
      const refTs = r.status === "sent" ? r.sent_at ?? r.created_at : r.created_at;
      return Boolean(refTs && refTs >= cooldownCutoffIso);
    }).map((r) => String(r.recipient_email).trim().toLowerCase())
  );
  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  const processRecipient = async (target) => {
    const emailPayload = buildAlertEmailContent({
      to: target.email,
      organizationName: orgName,
      employeeName: employee.name,
      employeeId: employee.employee_code || employee.user_id,
      teamName,
      ruleName: rule.name,
      alertType: rule.rule_type,
      triggeredAtIso,
      timeZone,
      details,
      durationLabel
    });
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (recentSentEmails.has(target.email)) {
      const skipRes = await db2.from("alert_notification_logs").insert({
        organization_id: orgId,
        alert_log_id: alertLogId,
        rule_id: rule.id,
        user_id: employee.user_id,
        channel: "email",
        recipient_email: target.email,
        recipient_type: target.recipientType,
        status: "skipped_cooldown",
        attempt_count: 0,
        subject: emailPayload.subject,
        last_error: `Suppressed by ${cooldownMinutes}-minute notification cooldown`,
        updated_at: nowIso
      });
      if (skipRes.error && skipRes.error.code !== "23505") {
        console.error("Failed to insert skipped_cooldown log");
      }
      skippedCount++;
      return;
    }
    const logInsert = await db2.from("alert_notification_logs").insert({
      organization_id: orgId,
      alert_log_id: alertLogId,
      rule_id: rule.id,
      user_id: employee.user_id,
      channel: "email",
      recipient_email: target.email,
      recipient_type: target.recipientType,
      status: "queued",
      attempt_count: 0,
      subject: emailPayload.subject,
      updated_at: nowIso
    }).select("id").maybeSingle();
    if (logInsert.error?.code === "23505") {
      skippedCount++;
      return;
    }
    const notifRow = checked3(logInsert);
    recentSentEmails.add(target.email);
    const sendResult = await sendAlertEmailWithRetry(emailPayload, emailTransport);
    const finishedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (notifRow?.id) {
      await db2.from("alert_notification_logs").update({
        status: sendResult.status,
        attempt_count: sendResult.attempts,
        provider_message_id: sendResult.providerMessageId ?? null,
        last_error: sendResult.error ?? null,
        sent_at: sendResult.status === "sent" ? finishedAt : null,
        updated_at: finishedAt
      }).eq("id", notifRow.id).eq("organization_id", orgId);
    }
    if (sendResult.status === "sent") {
      sentCount++;
    } else if (sendResult.status === "failed") {
      failedCount++;
    } else {
      skippedCount++;
    }
  };
  const BATCH_SIZE = 5;
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(batch.map((target) => processRecipient(target)));
    for (const r of results) {
      if (r.status === "rejected") failedCount++;
    }
  }
  let finalStatus;
  if (sentCount > 0 && failedCount === 0) finalStatus = "sent";
  else if (sentCount > 0 && failedCount > 0) finalStatus = "partial";
  else if (failedCount > 0) finalStatus = "failed";
  else if (skippedCount > 0) finalStatus = "skipped";
  else finalStatus = rule.in_app_notification ? "in_app_only" : "skipped";
  await db2.from("alert_logs").update({
    notification_status: finalStatus,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  }).eq("id", alertLogId).eq("organization_id", orgId);
  return { status: finalStatus, sentCount };
}
async function upsertAlertLogAndNotify(h, params) {
  const { db: db2, checked: checked3, scheduleBackground } = h;
  const existing = checked3(
    await db2.from("alert_logs").select("id,duration_seconds,exceeded_seconds,details").eq("organization_id", params.orgId).eq("session_key", params.sessionKey).maybeSingle()
  );
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (existing) {
    if (params.updateExistingOnResume) {
      await db2.from("alert_logs").update({
        details: params.details,
        duration_seconds: params.durationSeconds ?? existing.duration_seconds,
        allowed_seconds: params.allowedSeconds ?? null,
        exceeded_seconds: params.exceededSeconds ?? existing.exceeded_seconds,
        metadata: params.metadata ?? {},
        updated_at: nowIso
      }).eq("id", existing.id).eq("organization_id", params.orgId);
    }
    return { alertId: existing.id, created: false };
  }
  const eventClassification = params.rule.rule_type === "job_portal" ? "policy_event" : "policy_alert";
  const initialNotifStatus = params.rule.email_notification ? "pending" : params.rule.in_app_notification ? "in_app_only" : "skipped";
  const insertRes = await db2.from("alert_logs").insert({
    organization_id: params.orgId,
    rule_id: params.rule.id,
    rule_name_snapshot: params.rule.name,
    rule_type: params.rule.rule_type,
    event_classification: eventClassification,
    user_id: params.employee.user_id,
    employee_name_snapshot: params.employee.name,
    employee_email_snapshot: params.employee.email,
    employee_code_snapshot: params.employee.employee_code ?? null,
    team_id: params.teamId,
    team_name_snapshot: params.teamName,
    local_date: params.localDate,
    triggered_at: params.triggeredAtIso,
    session_key: params.sessionKey,
    title: params.title,
    details: params.details,
    matched_url: params.matchedUrl ?? null,
    matched_domain: params.matchedDomain ?? null,
    app_name: params.appName ?? null,
    duration_seconds: params.durationSeconds ?? null,
    allowed_seconds: params.allowedSeconds ?? null,
    exceeded_seconds: params.exceededSeconds ?? null,
    notification_status: initialNotifStatus,
    review_status: "open",
    metadata: params.metadata ?? {},
    updated_at: nowIso
  }).select("id").maybeSingle();
  if (insertRes.error?.code === "23505") {
    const raced = checked3(
      await db2.from("alert_logs").select("id").eq("organization_id", params.orgId).eq("session_key", params.sessionKey).maybeSingle()
    );
    return { alertId: raced?.id ?? "", created: false };
  }
  const createdRow = checked3(insertRes);
  const alertId = createdRow?.id;
  const durationLabel = params.durationSeconds != null ? params.allowedSeconds != null && params.exceededSeconds != null ? `Actual ${formatDurationHuman(params.durationSeconds)} (Allowed ${formatDurationHuman(params.allowedSeconds)}, Exceeded ${formatDurationHuman(params.exceededSeconds)})` : formatDurationHuman(params.durationSeconds) : null;
  const dispatchPromise = dispatchAlertNotifications(h, {
    orgId: params.orgId,
    orgName: params.orgName,
    timeZone: params.timeZone,
    alertLogId: alertId,
    rule: params.rule,
    employee: params.employee,
    teamId: params.teamId,
    teamName: params.teamName,
    ctx: params.ctx,
    triggeredAtIso: params.triggeredAtIso,
    details: params.details,
    durationLabel
  }).catch((err) => {
    console.error("Alert email dispatch failed:", err instanceof Error ? err.message : "unknown");
  });
  if (scheduleBackground) {
    scheduleBackground(dispatchPromise);
  } else {
    await dispatchPromise;
  }
  return { alertId, created: true };
}
async function evaluateOvertimeBreakAlerts(h, params) {
  const { db: db2, checked: checked3 } = h;
  const { orgId, userId, localDate } = params;
  const nowIso = params.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
  let ctx;
  let activeRules;
  let employee;
  let orgName;
  let ws;
  let attendanceRecord;
  if (params.preloaded) {
    ({ ctx, activeRules, employee, orgName, ws, attendanceRecord } = params.preloaded);
  } else {
    const [loadedCtx, loadedRules, empRes, orgRes, wsRes, attRes] = await Promise.all([
      loadTeamHierarchy(db2, checked3, orgId),
      loadHydratedAlertRules(db2, checked3, orgId, true),
      db2.from("approved_users").select("user_id,name,email,employee_code,status,role,organization_id").eq("user_id", userId).eq("organization_id", orgId).maybeSingle(),
      db2.from("organizations").select("id,name").eq("id", orgId).maybeSingle(),
      db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle(),
      db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("attendance_date", localDate).maybeSingle()
    ]);
    ctx = loadedCtx;
    activeRules = loadedRules;
    employee = checked3(empRes);
    orgName = checked3(orgRes)?.name || "Organization";
    ws = checked3(wsRes);
    attendanceRecord = checked3(attRes);
  }
  if (!employee || employee.status !== "active") return;
  const timeZone = typeof ws?.timezone === "string" && ws.timezone || "Asia/Kolkata";
  const teamId = ctx.memberTeamByUserId.get(userId) ?? null;
  const teamName = teamId ? ctx.teamById.get(teamId)?.name ?? "Unassigned" : "Unassigned";
  const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, teamId, ws);
  if (!effectiveTracking.alert_monitoring || !effectiveTracking.break_tracking) return;
  const winning = selectWinningThresholdRule(activeRules, userId, teamId, ctx, "overtime_break");
  if (!winning) return;
  const rule = winning.rule;
  if (!attendanceRecord) return;
  const breaks = checked3(
    await db2.from("break_sessions").select("*").eq("organization_id", orgId).eq("attendance_record_id", attendanceRecord.id).order("start_at", { ascending: true })
  ) ?? [];
  if (breaks.length === 0) return;
  let shiftBreakMinutes = null;
  if (rule.use_shift_break_policy) {
    const shift = await resolveEmployeeShift({ db: db2, checked: checked3 }, orgId, userId, localDate, ctx);
    if (shift && Number(shift.break_duration_minutes) > 0) {
      shiftBreakMinutes = Number(shift.break_duration_minutes);
    }
  }
  const ruleBaseSeconds = durationToSeconds(rule.max_duration_value, rule.duration_unit);
  const graceSeconds = Math.max(0, Number(rule.grace_period_minutes ?? 0)) * 60;
  for (const brk of breaks) {
    const baseAllowedSeconds = rule.use_shift_break_policy && shiftBreakMinutes !== null ? shiftBreakMinutes * 60 : ruleBaseSeconds > 0 ? ruleBaseSeconds : Math.max(0, Number(brk.allowed_minutes ?? 30)) * 60;
    if (baseAllowedSeconds <= 0) continue;
    const effectiveThresholdSeconds = baseAllowedSeconds + graceSeconds;
    const endIso = brk.end_at ?? nowIso;
    const actualSeconds = diffSeconds(brk.start_at, endIso);
    if (actualSeconds <= effectiveThresholdSeconds) continue;
    const exceededSeconds = Math.max(1, actualSeconds - baseAllowedSeconds);
    const statusLabel = brk.end_at ? "Resumed work" : "Break ongoing";
    const details = `${brk.break_type_name || "Break"} \u2022 Allowed: ${formatDurationHuman(baseAllowedSeconds)}${graceSeconds > 0 ? ` (+${formatDurationHuman(graceSeconds)} grace)` : ""} \u2022 Actual: ${formatDurationHuman(actualSeconds)} \u2022 Exceeded: ${formatDurationHuman(exceededSeconds)} (${statusLabel})`;
    await upsertAlertLogAndNotify(h, {
      orgId,
      orgName,
      timeZone,
      localDate,
      rule,
      employee,
      teamId,
      teamName,
      ctx,
      sessionKey: `overtime_break:${userId}:${brk.id}`,
      triggeredAtIso: brk.end_at ?? nowIso,
      title: `Overtime Break: ${formatDurationHuman(exceededSeconds)} exceeded`,
      details,
      durationSeconds: actualSeconds,
      allowedSeconds: baseAllowedSeconds,
      exceededSeconds,
      metadata: {
        break_session_id: brk.id,
        break_type_name: brk.break_type_name,
        break_start_at: brk.start_at,
        break_end_at: brk.end_at,
        grace_seconds: graceSeconds,
        used_shift_break_policy: rule.use_shift_break_policy && shiftBreakMinutes !== null
      },
      updateExistingOnResume: true
    });
  }
}
async function evaluateDesktopSyncAlerts(h, params) {
  const { db: db2, checked: checked3 } = h;
  const { orgId, userId, localDate, status, historical, explicitCheckout, legacyCheckout } = params;
  const nowIso = params.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
  const [ctx, activeRules, empRes, orgRes, wsRes, attSettingsRes, attRecordRes, holidayRes, leaveRes] = await Promise.all([
    loadTeamHierarchy(db2, checked3, orgId),
    loadHydratedAlertRules(db2, checked3, orgId, true),
    db2.from("approved_users").select("user_id,name,email,employee_code,status,role,organization_id").eq("user_id", userId).eq("organization_id", orgId).maybeSingle(),
    db2.from("organizations").select("id,name").eq("id", orgId).maybeSingle(),
    db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle(),
    db2.from("organization_attendance_settings").select("*").eq("organization_id", orgId).maybeSingle(),
    db2.from("attendance_records").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("attendance_date", localDate).maybeSingle(),
    db2.from("organization_holidays").select("id").eq("organization_id", orgId).eq("holiday_date", localDate).maybeSingle(),
    db2.from("leave_requests").select("id,is_half_day").eq("organization_id", orgId).eq("user_id", userId).eq("status", "approved").lte("from_date", localDate).gte("to_date", localDate).maybeSingle()
  ]);
  const employee = checked3(empRes);
  if (!employee || employee.status !== "active") return;
  if (activeRules.length === 0) return;
  const orgName = checked3(orgRes)?.name || "Organization";
  const ws = checked3(wsRes);
  const attSettings = checked3(attSettingsRes);
  const timeZone = ws?.timezone || attSettings?.timezone || "Asia/Kolkata";
  const teamId = ctx.memberTeamByUserId.get(userId) ?? null;
  const teamName = teamId ? ctx.teamById.get(teamId)?.name ?? "Unassigned" : "Unassigned";
  const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, teamId, ws);
  if (!effectiveTracking.alert_monitoring) return;
  const attendanceRecord = checked3(attRecordRes);
  const isHoliday = Boolean(checked3(holidayRes));
  const approvedLeave = checked3(leaveRes);
  const isFullDayLeave = Boolean(approvedLeave && !approvedLeave.is_half_day);
  if (effectiveTracking.break_tracking) {
    await evaluateOvertimeBreakAlerts(h, {
      orgId,
      userId,
      localDate,
      nowIso,
      preloaded: { ctx, activeRules, employee, orgName, ws, attendanceRecord }
    });
  }
  const isCheckedIn = Boolean(attendanceRecord?.check_in_at);
  const checkedOutAtMs = attendanceRecord?.check_out_at ? Date.parse(attendanceRecord.check_out_at) : null;
  const isCurrentlyCheckedOut = explicitCheckout || legacyCheckout || !historical && status === "idle";
  if (effectiveTracking.inactivity_tracking && !isFullDayLeave && !isHoliday && isCheckedIn && status !== "paused_manual") {
    const inactivityWin = selectWinningThresholdRule(activeRules, userId, teamId, ctx, "inactivity");
    if (inactivityWin) {
      const rule = inactivityWin.rule;
      const thresholdSeconds = durationToSeconds(rule.max_duration_value, rule.duration_unit);
      if (thresholdSeconds > 0) {
        const shift = await resolveEmployeeShift({ db: db2, checked: checked3 }, orgId, userId, localDate, ctx);
        const workingDays = (shift?.working_days ?? ws?.working_days ?? ["mon", "tue", "wed", "thu", "fri"]).map((d) => d.toLowerCase());
        const weekdayIdx = (/* @__PURE__ */ new Date(`${localDate}T00:00:00Z`)).getUTCDay();
        const weekdayName = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][weekdayIdx];
        const weeklyOffs = (attSettings?.weekly_offs ?? []).map((d) => d.toLowerCase());
        const isWorkingDay = workingDays.includes(weekdayName) && !weeklyOffs.includes(weekdayName);
        const startTime = shift?.start_time ?? ws?.working_hours_start ?? "09:00";
        const endTime = shift?.end_time ?? ws?.working_hours_end ?? "18:00";
        const enforceHours = ws?.enforce_working_hours === true || Boolean(shift);
        const window = buildShiftWindow(localDate, startTime, endTime, timeZone);
        const workStartMs = Date.parse(window.scheduledStartAt);
        const workEndMs = Date.parse(window.scheduledEndAt);
        const breaks = attendanceRecord ? checked3(
          await db2.from("break_sessions").select("start_at,end_at").eq("organization_id", orgId).eq("attendance_record_id", attendanceRecord.id)
        ) ?? [] : [];
        const hasOpenBreak = breaks.some((b) => !b.end_at);
        const checkInMs = Date.parse(attendanceRecord.check_in_at);
        const idleSegments = params.segments.filter((s) => s.type === "idle");
        if (isWorkingDay && !hasOpenBreak) {
          for (const seg of idleSegments) {
            if (!seg.end_at && isCurrentlyCheckedOut) continue;
            const segStartMs = Date.parse(seg.start_at);
            const segEndMs = seg.end_at ? Date.parse(seg.end_at) : Date.parse(nowIso);
            if (!Number.isFinite(segStartMs) || !Number.isFinite(segEndMs) || segEndMs <= segStartMs) continue;
            if (Number.isFinite(checkInMs) && segStartMs < checkInMs - 6e4) continue;
            if (checkedOutAtMs !== null && segStartMs >= checkedOutAtMs) continue;
            if (enforceHours && Number.isFinite(workStartMs) && Number.isFinite(workEndMs)) {
              if (segEndMs <= workStartMs || segStartMs >= workEndMs) continue;
            }
            const overlapsBreak = breaks.some((b) => {
              const bs = Date.parse(b.start_at);
              const be = b.end_at ? Date.parse(b.end_at) : Date.parse(nowIso);
              return segStartMs < be && segEndMs > bs;
            });
            if (overlapsBreak) continue;
            const actualSeconds = Math.max(seg.duration_seconds || 0, Math.floor((segEndMs - segStartMs) / 1e3));
            if (actualSeconds < thresholdSeconds) continue;
            const exceededSeconds = Math.max(0, actualSeconds - thresholdSeconds);
            const stateNote = seg.end_at ? "Activity resumed" : "Currently inactive";
            const details = `No keyboard or mouse activity for ${formatDurationHuman(actualSeconds)} \u2022 Threshold: ${formatDurationHuman(thresholdSeconds)} (${stateNote})`;
            await upsertAlertLogAndNotify(h, {
              orgId,
              orgName,
              timeZone,
              localDate,
              rule,
              employee,
              teamId,
              teamName,
              ctx,
              sessionKey: `inactivity:${userId}:${seg.id}`,
              triggeredAtIso: seg.start_at,
              title: `Inactivity Alert: ${formatDurationHuman(actualSeconds)} idle`,
              details,
              durationSeconds: actualSeconds,
              allowedSeconds: thresholdSeconds,
              exceededSeconds,
              metadata: {
                segment_id: seg.id,
                idle_start_at: seg.start_at,
                idle_end_at: seg.end_at
              },
              updateExistingOnResume: true
            });
          }
        }
      }
    }
  }
  if (effectiveTracking.website_tracking && !isFullDayLeave && params.applicationLogs.length > 0 && (isCheckedIn || status === "monitoring")) {
    const restrictedResolved = resolveApplicableRulesForEmployee(activeRules, userId, teamId, ctx, "restricted_website");
    const jobPortalResolved = resolveApplicableRulesForEmployee(activeRules, userId, teamId, ctx, "job_portal");
    if (restrictedResolved.applicable.length === 0 && jobPortalResolved.applicable.length === 0) {
      return;
    }
    const findWinningWebsiteMatch = (visited, resolved) => {
      for (const candidate of resolved.applicable) {
        for (const pattern of candidate.rule.websites) {
          if (!matchWebsitePattern(visited, pattern)) continue;
          const suppressedByHigherException = resolved.exempted.some(
            (ex) => (ex.specificity < candidate.specificity || ex.specificity === candidate.specificity && (ex.rule.priority ?? 100) <= (candidate.rule.priority ?? 100)) && ex.rule.websites.some((ep) => matchWebsitePattern(visited, ep))
          );
          if (suppressedByHigherException) continue;
          return { match: candidate, pattern };
        }
      }
      return null;
    };
    for (const log of params.applicationLogs) {
      if (!log.url) continue;
      const visited = sanitizeVisitedUrl(log.url);
      if (!visited) continue;
      const restrictedHit = findWinningWebsiteMatch(visited, restrictedResolved);
      const jobPortalHit = findWinningWebsiteMatch(visited, jobPortalResolved);
      let winner = null;
      if (restrictedHit && jobPortalHit) {
        const cmp = restrictedHit.match.specificity - jobPortalHit.match.specificity || (restrictedHit.match.rule.priority ?? 100) - (jobPortalHit.match.rule.priority ?? 100);
        winner = cmp <= 0 ? restrictedHit : jobPortalHit;
      } else {
        winner = restrictedHit ?? jobPortalHit;
      }
      if (!winner) continue;
      const rule = winner.match.rule;
      const isJobPortal = rule.rule_type === "job_portal";
      const siteLabel = winner.pattern.website_name || visited.host;
      const details = isJobPortal ? `Job portal access recorded (policy event): ${visited.canonical} via ${log.app_name} (matched ${winner.pattern.url_pattern})` : `Restricted website accessed: ${visited.canonical} via ${log.app_name} (matched ${winner.pattern.url_pattern})`;
      await upsertAlertLogAndNotify(h, {
        orgId,
        orgName,
        timeZone,
        localDate,
        rule,
        employee,
        teamId,
        teamName,
        ctx,
        sessionKey: `${rule.rule_type}:${userId}:${localDate}:${winner.pattern.url_pattern}:${log.window_start}`,
        triggeredAtIso: log.window_start,
        title: isJobPortal ? `Job Portal Access: ${siteLabel}` : `Restricted Website: ${siteLabel}`,
        details,
        matchedUrl: visited.canonical,
        matchedDomain: visited.host,
        appName: log.app_name,
        durationSeconds: log.duration_seconds > 0 ? log.duration_seconds : null,
        metadata: {
          matched_pattern: winner.pattern.url_pattern,
          match_type: winner.pattern.match_type,
          website_name: siteLabel,
          classification: isJobPortal ? "policy_event" : "policy_alert"
        },
        updateExistingOnResume: true
      });
    }
  }
}
async function handleAlertAction(action, body, actor, orgId, h) {
  const { db: db2, fail: fail2, checked: checked3, adminAudit } = h;
  if (action !== "alerts" && action !== "list_alert_logs" && action !== "get_alert_log_details" && action !== "update_alert_log_status" && action !== "export_alert_logs" && action !== "list_alert_rules" && action !== "get_alert_rule" && action !== "save_alert_rule" && action !== "duplicate_alert_rule" && action !== "toggle_alert_rule" && action !== "delete_alert_rule") {
    return void 0;
  }
  const ctx = await loadTeamHierarchy(db2, checked3, orgId);
  const authorizedTeamIds = getAuthorizedTeamIds(actor, ctx);
  const authorizedUserIds = getAuthorizedUserIdsForManager(actor, ctx);
  const isFullAdmin = authorizedTeamIds === null;
  function ruleVisibleToActor(rule) {
    if (isFullAdmin) return true;
    if (rule.scope_type === "all_teams") return true;
    if (rule.team_ids.some((tid) => authorizedTeamIds.has(tid))) return true;
    if (rule.include_child_teams) {
      for (const tid of authorizedTeamIds) {
        const ancestors = getAncestorChain(ctx, tid);
        if (ancestors.some((a) => rule.team_ids.includes(a.id))) return true;
      }
    }
    return false;
  }
  function assertCanManageRule(scopeType, teamIds) {
    if (isFullAdmin) return;
    if (scopeType === "all_teams") {
      fail2(403, "Only organization administrators can manage organization-wide alert rules");
    }
    if (teamIds.length === 0 || teamIds.some((tid) => !authorizedTeamIds.has(tid))) {
      fail2(403, "Team managers can only manage alert rules scoped to their authorized teams");
    }
  }
  if (action === "list_alert_rules") {
    const [rules, orgUsersRes] = await Promise.all([
      loadHydratedAlertRules(db2, checked3, orgId, false),
      db2.from("approved_users").select("user_id,name,email,role,is_hr").eq("organization_id", orgId).neq("role", "super_admin")
    ]);
    const orgUsers = checked3(orgUsersRes) ?? [];
    const userMap = new Map(orgUsers.map((u) => [u.user_id, u]));
    const search = typeof body.search === "string" ? body.search.trim().toLowerCase() : "";
    const ruleTypeFilter = typeof body.ruleType === "string" ? body.ruleType.trim() : "all";
    const teamFilter = typeof body.teamId === "string" ? body.teamId.trim() : "all";
    const statusFilter = typeof body.status === "string" ? body.status.trim() : "all";
    const sortBy = typeof body.sortBy === "string" ? body.sortBy : "updated_at";
    const sortDir = body.sortDir === "asc" ? 1 : -1;
    let list = rules.filter(ruleVisibleToActor).map((rule) => {
      const canEdit = isFullAdmin || rule.scope_type === "selected_teams" && rule.team_ids.length > 0 && rule.team_ids.every((tid) => authorizedTeamIds.has(tid));
      const visibleTeamIds = isFullAdmin ? rule.team_ids : rule.team_ids.filter((tid) => authorizedTeamIds.has(tid));
      const assignedTeams = visibleTeamIds.map((tid) => ctx.teamById.get(tid)).filter((t) => Boolean(t)).map((t) => ({ id: t.id, name: t.name }));
      const visibleRecipients = isFullAdmin || canEdit ? rule.recipients : rule.recipients.map(
        (rec) => rec.recipient_type === "custom_email" ? { ...rec, email: null } : rec
      );
      const recipientSummary = visibleRecipients.map((rec) => {
        if (rec.recipient_type === "org_admin") return "Organization Admin";
        if (rec.recipient_type === "team_manager") return "Team Manager";
        if (rec.recipient_type === "hr_user") {
          if (rec.user_id && userMap.has(rec.user_id)) return `HR: ${userMap.get(rec.user_id).name}`;
          return "Authorized HR Users";
        }
        return rec.email || "Custom Email";
      });
      const visibleExceptionIds = isFullAdmin ? rule.exception_user_ids : rule.exception_user_ids.filter((uid) => authorizedUserIds?.has(uid));
      const exceptionEmployees = visibleExceptionIds.map((uid) => userMap.get(uid)).filter((u) => Boolean(u)).map((u) => ({ user_id: u.user_id, name: u.name, email: u.email }));
      return {
        ...rule,
        team_ids: visibleTeamIds,
        recipients: visibleRecipients,
        exception_user_ids: visibleExceptionIds,
        assigned_teams: assignedTeams,
        recipient_summary: [...new Set(recipientSummary)],
        exception_employees: exceptionEmployees,
        can_edit: canEdit
      };
    });
    if (ruleTypeFilter !== "all" && SUPPORTED_ALERT_TYPES.includes(ruleTypeFilter)) {
      list = list.filter((r) => r.rule_type === ruleTypeFilter);
    }
    if (statusFilter === "active") list = list.filter((r) => r.is_active);
    else if (statusFilter === "inactive") list = list.filter((r) => !r.is_active);
    if (teamFilter !== "all") {
      if (teamFilter === "all_teams") {
        list = list.filter((r) => r.scope_type === "all_teams");
      } else if (isValidUuid(teamFilter)) {
        const ancestors = getAncestorChain(ctx, teamFilter).slice(1).map((a) => a.id);
        list = list.filter(
          (r) => r.scope_type === "all_teams" || r.team_ids.includes(teamFilter) || r.include_child_teams && ancestors.some((aid) => r.team_ids.includes(aid))
        );
      }
    }
    if (search) {
      list = list.filter((r) => {
        const teamNames = r.assigned_teams.map((t) => t.name.toLowerCase()).join(" ");
        const recText = r.recipient_summary.join(" ").toLowerCase();
        const webText = r.websites.map((w) => `${w.website_name ?? ""} ${w.url_pattern}`).join(" ").toLowerCase();
        return r.name.toLowerCase().includes(search) || (r.description ?? "").toLowerCase().includes(search) || r.rule_type.toLowerCase().includes(search) || teamNames.includes(search) || recText.includes(search) || webText.includes(search);
      });
    }
    list.sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name) * sortDir;
      if (sortBy === "rule_type") return a.rule_type.localeCompare(b.rule_type) * sortDir;
      if (sortBy === "status") return (Number(a.is_active) - Number(b.is_active)) * sortDir;
      if (sortBy === "priority") return ((a.priority ?? 100) - (b.priority ?? 100)) * sortDir;
      return String(a.updated_at).localeCompare(String(b.updated_at)) * sortDir;
    });
    const total = list.length;
    const page = Number.isInteger(body.page) && Number(body.page) >= 1 ? Number(body.page) : 1;
    const pageSize = Number.isInteger(body.pageSize) && Number(body.pageSize) >= 1 ? Math.min(Number(body.pageSize), 200) : 50;
    const start = (page - 1) * pageSize;
    const items = body.paginate === false ? list : list.slice(start, start + pageSize);
    return {
      rules: items,
      total,
      page,
      pageSize,
      canManageOrgWideRules: isFullAdmin
    };
  }
  if (action === "get_alert_rule") {
    const ruleId = String(body.ruleId ?? "").trim();
    if (!isValidUuid(ruleId)) fail2(400, "Invalid alert rule ID");
    const rules = await loadHydratedAlertRules(db2, checked3, orgId, false);
    const rule = rules.find((r) => r.id === ruleId);
    if (!rule || !ruleVisibleToActor(rule)) fail2(404, "Alert rule not found");
    if (!isFullAdmin) {
      const canEdit = rule.scope_type === "selected_teams" && rule.team_ids.length > 0 && rule.team_ids.every((tid) => authorizedTeamIds.has(tid));
      return {
        rule: {
          ...rule,
          team_ids: rule.team_ids.filter((tid) => authorizedTeamIds.has(tid)),
          exception_user_ids: rule.exception_user_ids.filter((uid) => authorizedUserIds?.has(uid)),
          recipients: canEdit ? rule.recipients : rule.recipients.map((rec) => rec.recipient_type === "custom_email" ? { ...rec, email: null } : rec)
        }
      };
    }
    return { rule };
  }
  if (action === "save_alert_rule") {
    const ruleId = body.ruleId ? String(body.ruleId).trim() : null;
    if (ruleId && !isValidUuid(ruleId)) fail2(400, "Invalid alert rule ID");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 140) fail2(400, "Rule name is required (1\u2013140 characters)");
    const description = typeof body.description === "string" && body.description.trim() ? body.description.trim().slice(0, 600) : null;
    const ruleType = String(body.ruleType ?? "").trim();
    if (!SUPPORTED_ALERT_TYPES.includes(ruleType)) {
      fail2(400, "Alert rule type must be Overtime Break, Inactivity, Restricted Website, or Job Portal");
    }
    const scopeType = body.scopeType === "all_teams" ? "all_teams" : "selected_teams";
    const includeChildTeams = scopeType === "selected_teams" && Boolean(body.includeChildTeams);
    const inAppNotification = body.inAppNotification !== false;
    const emailNotification = body.emailNotification !== false;
    const isActive = body.isActive !== false;
    const cooldownMinutes = body.cooldownMinutes === void 0 || body.cooldownMinutes === null || body.cooldownMinutes === "" ? 30 : Number(body.cooldownMinutes);
    if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0 || cooldownMinutes > 1440) {
      fail2(400, "Notification cooldown must be an integer between 0 and 1440 minutes");
    }
    const priority = body.priority === void 0 || body.priority === null || body.priority === "" ? 100 : Number(body.priority);
    if (!Number.isInteger(priority) || priority < 1 || priority > 1e3) {
      fail2(400, "Rule priority must be an integer between 1 and 1000");
    }
    const rawTeamIds = Array.isArray(body.teamIds) ? body.teamIds : [];
    const teamIds = scopeType === "all_teams" ? [] : [...new Set(rawTeamIds.map((v) => String(v ?? "").trim()).filter(Boolean))];
    if (scopeType === "selected_teams") {
      if (teamIds.length === 0) fail2(400, "Select at least one team or choose All Teams");
      if (teamIds.length > 200) fail2(400, "A single rule supports at most 200 teams");
      for (const tid of teamIds) {
        if (!isValidUuid(tid) || !ctx.teamById.has(tid)) {
          fail2(404, "One or more selected teams do not exist in this organization");
        }
      }
    }
    assertCanManageRule(scopeType, teamIds);
    const existingRules = await loadHydratedAlertRules(db2, checked3, orgId, false);
    if (ruleId) {
      const existing = existingRules.find((r) => r.id === ruleId);
      if (!existing) fail2(404, "Alert rule not found");
      assertCanManageRule(existing.scope_type, existing.team_ids);
    }
    let maxDurationValue = null;
    let durationUnit = null;
    let gracePeriodMinutes = 0;
    let useShiftBreakPolicy = false;
    let defaultMatchType = null;
    const websites = [];
    if (ruleType === "overtime_break") {
      useShiftBreakPolicy = Boolean(body.useShiftBreakPolicy);
      const grace = body.gracePeriodMinutes === void 0 || body.gracePeriodMinutes === null || body.gracePeriodMinutes === "" ? 0 : Number(body.gracePeriodMinutes);
      if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
        fail2(400, "Grace period must be between 0 and 240 minutes");
      }
      gracePeriodMinutes = grace;
      if (!useShiftBreakPolicy || body.maxDurationValue !== void 0 && body.maxDurationValue !== null && body.maxDurationValue !== "") {
        const val = Number(body.maxDurationValue);
        const unit = body.durationUnit === "hours" ? "hours" : "minutes";
        if (!Number.isInteger(val) || val < 1 || (unit === "hours" ? val > 12 : val > 720)) {
          fail2(400, "Maximum allowed break duration must be a valid positive number");
        }
        maxDurationValue = val;
        durationUnit = unit;
      }
    } else if (ruleType === "inactivity") {
      const val = Number(body.maxDurationValue);
      const unit = body.durationUnit === "hours" ? "hours" : "minutes";
      if (!Number.isInteger(val) || val < 1 || (unit === "hours" ? val > 12 : val > 720)) {
        fail2(400, "Maximum inactivity duration must be a valid positive number");
      }
      maxDurationValue = val;
      durationUnit = unit;
    } else if (ruleType === "restricted_website" || ruleType === "job_portal") {
      defaultMatchType = MATCH_TYPES.includes(body.defaultMatchType) ? body.defaultMatchType : "domain_and_subdomains";
      const rawWebsites = Array.isArray(body.websites) ? body.websites : [];
      const seenPatterns = /* @__PURE__ */ new Set();
      for (const entry of rawWebsites) {
        if (typeof entry === "string") {
          const norm = normalizeWebsiteRuleEntry(entry, defaultMatchType);
          if (!norm) fail2(400, `Invalid website URL or domain: ${entry}`);
          const key = `${norm.url_pattern}|${norm.match_type}`;
          if (!seenPatterns.has(key)) {
            seenPatterns.add(key);
            websites.push(norm);
          }
        } else if (entry && typeof entry === "object") {
          const obj = entry;
          const rawUrl = String(obj.url_pattern ?? obj.url ?? obj.domain ?? "").trim();
          const mt = typeof obj.match_type === "string" ? obj.match_type : typeof obj.matchType === "string" ? obj.matchType : defaultMatchType;
          const wName = typeof obj.website_name === "string" ? obj.website_name : typeof obj.websiteName === "string" ? obj.websiteName : null;
          const norm = normalizeWebsiteRuleEntry(rawUrl, mt, wName);
          if (!norm) fail2(400, `Invalid website URL or domain: ${rawUrl}`);
          const key = `${norm.url_pattern}|${norm.match_type}`;
          if (!seenPatterns.has(key)) {
            seenPatterns.add(key);
            websites.push(norm);
          }
        }
      }
      if (websites.length === 0) fail2(400, "Add at least one website URL or domain");
      if (websites.length > 500) fail2(400, "A single rule supports at most 500 websites");
    }
    const rawExceptions = Array.isArray(body.exceptionUserIds) ? body.exceptionUserIds : [];
    const exceptionUserIds = [...new Set(rawExceptions.map((v) => String(v ?? "").trim()).filter(Boolean))];
    if (exceptionUserIds.length > 500) fail2(400, "A single rule supports at most 500 employee exceptions");
    if (exceptionUserIds.length > 0) {
      if (!isFullAdmin) {
        for (const uid of exceptionUserIds) {
          if (!authorizedUserIds?.has(uid)) {
            fail2(403, "Team managers can only exempt employees within their authorized teams");
          }
        }
      }
      const excUsers = checked3(
        await db2.from("approved_users").select("user_id").eq("organization_id", orgId).in("user_id", exceptionUserIds)
      ) ?? [];
      if (excUsers.length !== exceptionUserIds.length) {
        fail2(404, "One or more exception employees do not belong to this organization");
      }
    }
    const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
    if (rawRecipients.length > 100) fail2(400, "A single rule supports at most 100 recipients");
    const customEmailsToCheck = [
      ...new Set(
        rawRecipients.filter((item) => Boolean(item && typeof item === "object")).filter((obj) => String(obj.recipient_type ?? obj.recipientType ?? "").trim() === "custom_email").map((obj) => String(obj.email ?? "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e) && e.length <= 254)
      )
    ];
    const [orgUsersRes, crossOrgMatchesRes] = await Promise.all([
      db2.from("approved_users").select("user_id,email,role,status,is_hr").eq("organization_id", orgId),
      customEmailsToCheck.length > 0 ? db2.from("approved_users").select("email").in("email", customEmailsToCheck).neq("organization_id", orgId) : Promise.resolve({ data: [], error: null })
    ]);
    const orgUsers = checked3(orgUsersRes) ?? [];
    const orgUserMap = new Map(orgUsers.map((u) => [u.user_id, u]));
    const otherOrgEmails = new Set(
      (checked3(crossOrgMatchesRes) ?? []).map((u) => String(u.email).trim().toLowerCase())
    );
    const recipientsToSave = [];
    const seenRecKeys = /* @__PURE__ */ new Set();
    for (const item of rawRecipients) {
      if (!item || typeof item !== "object") continue;
      const obj = item;
      const rType = String(obj.recipient_type ?? obj.recipientType ?? "").trim();
      if (!RECIPIENT_TYPES.includes(rType)) fail2(400, `Invalid recipient type: ${rType}`);
      if (rType === "org_admin" || rType === "team_manager") {
        const uid = obj.user_id || obj.userId ? String(obj.user_id ?? obj.userId).trim() : null;
        if (uid) {
          const target = orgUserMap.get(uid);
          if (!target) fail2(404, "Selected recipient user does not belong to this organization");
          if (rType === "org_admin" && target.role !== "admin") {
            fail2(400, "Selected org_admin recipient must have the administrator role");
          }
          if (!isFullAdmin && rType === "team_manager" && uid !== actor.user_id && !authorizedUserIds?.has(uid)) {
            fail2(403, "Selected recipient user is outside your management scope");
          }
        }
        const key = `${rType}:${uid ?? "all"}`;
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key);
          recipientsToSave.push({ recipient_type: rType, user_id: uid, email: uid ? orgUserMap.get(uid).email : null });
        }
      } else if (rType === "hr_user") {
        const uid = obj.user_id || obj.userId ? String(obj.user_id ?? obj.userId).trim() : null;
        if (uid) {
          const target = orgUserMap.get(uid);
          if (!target) fail2(404, "Selected HR user does not belong to this organization");
          if (target.is_hr !== true) {
            fail2(400, "Selected user is not designated as an authorized HR user");
          }
        }
        const key = `hr_user:${uid ?? "all"}`;
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key);
          recipientsToSave.push({ recipient_type: "hr_user", user_id: uid, email: uid ? orgUserMap.get(uid).email : null });
        }
      } else if (rType === "custom_email") {
        const email = String(obj.email ?? "").trim().toLowerCase();
        if (!EMAIL_RE.test(email) || email.length > 254) fail2(400, `Invalid recipient email address: ${email}`);
        if (otherOrgEmails.has(email)) {
          fail2(403, "Recipient email is not permitted for this organization");
        }
        const key = `custom_email:${email}`;
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key);
          recipientsToSave.push({ recipient_type: "custom_email", user_id: null, email });
        }
      }
    }
    const conflictError = detectThresholdRuleConflict(
      {
        id: ruleId,
        rule_type: ruleType,
        scope_type: scopeType,
        include_child_teams: includeChildTeams,
        team_ids: teamIds,
        priority,
        is_active: isActive
      },
      existingRules,
      ctx
    );
    if (conflictError) fail2(409, conflictError);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let savedRuleId = ruleId;
    if (savedRuleId) {
      checked3(
        await db2.from("alert_rules").update({
          name,
          description,
          rule_type: ruleType,
          scope_type: scopeType,
          include_child_teams: includeChildTeams,
          in_app_notification: inAppNotification,
          email_notification: emailNotification,
          cooldown_minutes: cooldownMinutes,
          priority,
          is_active: isActive,
          max_duration_value: maxDurationValue,
          duration_unit: durationUnit,
          grace_period_minutes: gracePeriodMinutes,
          use_shift_break_policy: useShiftBreakPolicy,
          default_match_type: defaultMatchType,
          updated_by: actor.user_id,
          updated_at: nowIso
        }).eq("id", savedRuleId).eq("organization_id", orgId)
      );
      const [delTeams, delWebs, delRecs, delExcs] = await Promise.all([
        db2.from("alert_rule_teams").delete().eq("rule_id", savedRuleId).eq("organization_id", orgId),
        db2.from("alert_rule_websites").delete().eq("rule_id", savedRuleId).eq("organization_id", orgId),
        db2.from("alert_rule_recipients").delete().eq("rule_id", savedRuleId).eq("organization_id", orgId),
        db2.from("alert_rule_exceptions").delete().eq("rule_id", savedRuleId).eq("organization_id", orgId)
      ]);
      checked3(delTeams);
      checked3(delWebs);
      checked3(delRecs);
      checked3(delExcs);
    } else {
      const inserted = checked3(
        await db2.from("alert_rules").insert({
          organization_id: orgId,
          name,
          description,
          rule_type: ruleType,
          scope_type: scopeType,
          include_child_teams: includeChildTeams,
          in_app_notification: inAppNotification,
          email_notification: emailNotification,
          cooldown_minutes: cooldownMinutes,
          priority,
          is_active: isActive,
          max_duration_value: maxDurationValue,
          duration_unit: durationUnit,
          grace_period_minutes: gracePeriodMinutes,
          use_shift_break_policy: useShiftBreakPolicy,
          default_match_type: defaultMatchType,
          created_by: actor.user_id,
          updated_by: actor.user_id,
          updated_at: nowIso
        }).select("id").single()
      );
      savedRuleId = inserted.id;
    }
    const childInsertOps = [];
    if (teamIds.length > 0) {
      childInsertOps.push(
        db2.from("alert_rule_teams").insert(
          teamIds.map((tid) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            team_id: tid
          }))
        )
      );
    }
    if (websites.length > 0) {
      childInsertOps.push(
        db2.from("alert_rule_websites").insert(
          websites.map((w) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            website_name: w.website_name,
            url_pattern: w.url_pattern,
            match_type: w.match_type
          }))
        )
      );
    }
    if (recipientsToSave.length > 0) {
      childInsertOps.push(
        db2.from("alert_rule_recipients").insert(
          recipientsToSave.map((r) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            recipient_type: r.recipient_type,
            user_id: r.user_id,
            email: r.email
          }))
        )
      );
    }
    if (exceptionUserIds.length > 0) {
      childInsertOps.push(
        db2.from("alert_rule_exceptions").insert(
          exceptionUserIds.map((uid) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            user_id: uid
          }))
        )
      );
    }
    if (childInsertOps.length > 0) {
      const insertResults = await Promise.all(childInsertOps);
      for (const r of insertResults) checked3(r);
    }
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: ruleId ? "alert_rule_updated" : "alert_rule_created",
      target_id: savedRuleId,
      details: `${ruleId ? "Updated" : "Created"} ${ruleType} alert rule "${name}"`,
      metadata: {
        rule_type: ruleType,
        scope_type: scopeType,
        team_count: teamIds.length,
        website_count: websites.length,
        recipient_count: recipientsToSave.length,
        exception_count: exceptionUserIds.length,
        is_active: isActive
      }
    });
    const refreshed = (await loadHydratedAlertRules(db2, checked3, orgId, false)).find((r) => r.id === savedRuleId);
    return { ok: true, ruleId: savedRuleId, rule: refreshed };
  }
  if (action === "duplicate_alert_rule") {
    const ruleId = String(body.ruleId ?? "").trim();
    if (!isValidUuid(ruleId)) fail2(400, "Invalid alert rule ID");
    const rules = await loadHydratedAlertRules(db2, checked3, orgId, false);
    const source = rules.find((r) => r.id === ruleId);
    if (!source) fail2(404, "Alert rule not found");
    assertCanManageRule(source.scope_type, source.team_ids);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const copyName = `${source.name.slice(0, 128)} (Copy)`;
    const inserted = checked3(
      await db2.from("alert_rules").insert({
        organization_id: orgId,
        name: copyName,
        description: source.description,
        rule_type: source.rule_type,
        scope_type: source.scope_type,
        include_child_teams: source.include_child_teams,
        in_app_notification: source.in_app_notification,
        email_notification: source.email_notification,
        cooldown_minutes: source.cooldown_minutes,
        priority: Math.min(1e3, (source.priority ?? 100) + 10),
        // Inactive by default so duplicating threshold rules doesn't conflict before review
        is_active: false,
        max_duration_value: source.max_duration_value,
        duration_unit: source.duration_unit,
        grace_period_minutes: source.grace_period_minutes,
        use_shift_break_policy: source.use_shift_break_policy,
        default_match_type: source.default_match_type,
        created_by: actor.user_id,
        updated_by: actor.user_id,
        updated_at: nowIso
      }).select("id").single()
    );
    const newId = inserted.id;
    if (source.team_ids.length) {
      checked3(await db2.from("alert_rule_teams").insert(
        source.team_ids.map((tid) => ({ organization_id: orgId, rule_id: newId, team_id: tid }))
      ));
    }
    if (source.websites.length) {
      checked3(await db2.from("alert_rule_websites").insert(
        source.websites.map((w) => ({
          organization_id: orgId,
          rule_id: newId,
          website_name: w.website_name,
          url_pattern: w.url_pattern,
          match_type: w.match_type
        }))
      ));
    }
    if (source.recipients.length) {
      checked3(await db2.from("alert_rule_recipients").insert(
        source.recipients.map((r) => ({
          organization_id: orgId,
          rule_id: newId,
          recipient_type: r.recipient_type,
          user_id: r.user_id,
          email: r.email
        }))
      ));
    }
    if (source.exception_user_ids.length) {
      checked3(await db2.from("alert_rule_exceptions").insert(
        source.exception_user_ids.map((uid) => ({ organization_id: orgId, rule_id: newId, user_id: uid }))
      ));
    }
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "alert_rule_duplicated",
      target_id: newId,
      details: `Duplicated alert rule "${source.name}" as "${copyName}"`
    });
    const refreshed = (await loadHydratedAlertRules(db2, checked3, orgId, false)).find((r) => r.id === newId);
    return { ok: true, ruleId: newId, rule: refreshed };
  }
  if (action === "toggle_alert_rule") {
    const ruleId = String(body.ruleId ?? "").trim();
    if (!isValidUuid(ruleId)) fail2(400, "Invalid alert rule ID");
    const isActive = Boolean(body.isActive);
    const existingRules = await loadHydratedAlertRules(db2, checked3, orgId, false);
    const rule = existingRules.find((r) => r.id === ruleId);
    if (!rule) fail2(404, "Alert rule not found");
    assertCanManageRule(rule.scope_type, rule.team_ids);
    if (isActive) {
      const conflictError = detectThresholdRuleConflict(
        {
          id: rule.id,
          rule_type: rule.rule_type,
          scope_type: rule.scope_type,
          include_child_teams: rule.include_child_teams,
          team_ids: rule.team_ids,
          priority: rule.priority ?? 100,
          is_active: true
        },
        existingRules,
        ctx
      );
      if (conflictError) fail2(409, conflictError);
    }
    checked3(
      await db2.from("alert_rules").update({ is_active: isActive, updated_by: actor.user_id, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", ruleId).eq("organization_id", orgId)
    );
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: isActive ? "alert_rule_enabled" : "alert_rule_disabled",
      target_id: ruleId,
      details: `${isActive ? "Enabled" : "Disabled"} alert rule "${rule.name}"`
    });
    return { ok: true, ruleId, is_active: isActive };
  }
  if (action === "delete_alert_rule") {
    const ruleId = String(body.ruleId ?? "").trim();
    if (!isValidUuid(ruleId)) fail2(400, "Invalid alert rule ID");
    const existingRules = await loadHydratedAlertRules(db2, checked3, orgId, false);
    const rule = existingRules.find((r) => r.id === ruleId);
    if (!rule) fail2(404, "Alert rule not found");
    assertCanManageRule(rule.scope_type, rule.team_ids);
    checked3(await db2.from("alert_rules").delete().eq("id", ruleId).eq("organization_id", orgId));
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: "alert_rule_deleted",
      target_id: ruleId,
      details: `Deleted alert rule "${rule.name}"`
    });
    return { ok: true, ruleId };
  }
  if (action === "alerts" || action === "list_alert_logs" || action === "export_alert_logs") {
    const settings = checked3(await db2.from("workspace_settings").select("timezone").eq("organization_id", orgId).maybeSingle());
    const tz = settings?.timezone || "Asia/Kolkata";
    const singleDate = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : void 0;
    const startDate = typeof body.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : singleDate;
    const endDate = typeof body.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate) ? body.endDate : singleDate;
    const userIdFilter = typeof body.userId === "string" && body.userId && body.userId !== "all" ? body.userId.trim() : void 0;
    const teamIdFilter = typeof body.teamId === "string" && body.teamId && body.teamId !== "all" ? body.teamId.trim() : void 0;
    const ruleTypeFilter = typeof body.ruleType === "string" && body.ruleType && body.ruleType !== "all" ? body.ruleType.trim() : typeof body.alertType === "string" && body.alertType && body.alertType !== "all" ? body.alertType.trim() : void 0;
    const ruleIdFilter = typeof body.ruleId === "string" && body.ruleId && body.ruleId !== "all" ? body.ruleId.trim() : void 0;
    const reviewStatusFilter = typeof body.reviewStatus === "string" && body.reviewStatus && body.reviewStatus !== "all" ? body.reviewStatus.trim() : void 0;
    const search = typeof body.search === "string" ? body.search.trim().toLowerCase() : "";
    if (userIdFilter) {
      const targetUser = checked3(
        await db2.from("approved_users").select("user_id,organization_id").eq("user_id", userIdFilter).maybeSingle()
      );
      if (!targetUser || targetUser.organization_id !== orgId) {
        fail2(403, "Access denied");
      }
      if (authorizedUserIds !== null && !authorizedUserIds.has(userIdFilter)) {
        fail2(403, "Access denied");
      }
    }
    if (teamIdFilter && teamIdFilter !== "unassigned") {
      if (!isValidUuid(teamIdFilter)) fail2(400, "Invalid team filter");
      if (!ctx.teamById.has(teamIdFilter)) fail2(403, "Access denied");
      if (authorizedTeamIds !== null && !authorizedTeamIds.has(teamIdFilter)) fail2(403, "Access denied");
    }
    const buildBaseAlertQuery = () => {
      let query = db2.from("alert_logs").select("*").eq("organization_id", orgId).order("triggered_at", { ascending: false });
      if (startDate && endDate) {
        const startIso = localDayRangeIso(startDate, tz).startIso;
        const endNextIso = localDayRangeIso(endDate, tz).nextDayStartIso;
        query = query.gte("triggered_at", startIso).lt("triggered_at", endNextIso);
      } else if (startDate) {
        query = query.gte("triggered_at", localDayRangeIso(startDate, tz).startIso);
      } else if (endDate) {
        query = query.lt("triggered_at", localDayRangeIso(endDate, tz).nextDayStartIso);
      }
      if (userIdFilter) query = query.eq("user_id", userIdFilter);
      if (ruleIdFilter && isValidUuid(ruleIdFilter)) query = query.eq("rule_id", ruleIdFilter);
      if (reviewStatusFilter && ["open", "reviewed", "resolved"].includes(reviewStatusFilter)) {
        query = query.eq("review_status", reviewStatusFilter);
      }
      if (teamIdFilter === "unassigned") {
        query = query.is("team_id", null);
      } else if (teamIdFilter) {
        const includeSubtree = body.includeChildTeams !== false;
        const targetTeams = includeSubtree ? [...getDescendantIds(ctx, teamIdFilter, true)] : [teamIdFilter];
        query = query.in("team_id", targetTeams);
      }
      return query;
    };
    const rowLimit = action === "export_alert_logs" ? 2e3 : 1e3;
    let rawRows;
    if (authorizedTeamIds !== null && !userIdFilter && !teamIdFilter) {
      const teamIdsArr = [...authorizedTeamIds];
      const userIdsArr = [...authorizedUserIds ?? []];
      const [byTeamRes, byUserRes] = await Promise.all([
        teamIdsArr.length > 0 ? buildBaseAlertQuery().in("team_id", teamIdsArr).limit(rowLimit) : Promise.resolve({ data: [], error: null }),
        userIdsArr.length > 0 ? buildBaseAlertQuery().in("user_id", userIdsArr).limit(rowLimit) : Promise.resolve({ data: [], error: null })
      ]);
      const merged = /* @__PURE__ */ new Map();
      for (const r of checked3(byTeamRes) ?? []) {
        merged.set(String(r.id), r);
      }
      for (const r of checked3(byUserRes) ?? []) {
        merged.set(String(r.id), r);
      }
      rawRows = [...merged.values()].sort((a, b) => String(b.triggered_at ?? "").localeCompare(String(a.triggered_at ?? ""))).slice(0, rowLimit);
    } else {
      rawRows = checked3(await buildBaseAlertQuery().limit(rowLimit)) ?? [];
    }
    let scoped = rawRows.filter((row) => {
      if (!SUPPORTED_ALERT_TYPES.includes(row.rule_type)) return false;
      if (authorizedTeamIds !== null) {
        const rowTeamId = row.team_id ? String(row.team_id) : null;
        const rowUserId = String(row.user_id);
        const inAuthorizedTeam = rowTeamId ? authorizedTeamIds.has(rowTeamId) : false;
        const inAuthorizedUsers = authorizedUserIds?.has(rowUserId) ?? false;
        if (!inAuthorizedTeam && !inAuthorizedUsers) return false;
      }
      return true;
    });
    if (teamIdFilter) {
      if (teamIdFilter === "unassigned") {
        scoped = scoped.filter((r) => !r.team_id);
      } else {
        const includeSubtree = body.includeChildTeams !== false;
        const targetTeams = includeSubtree ? getDescendantIds(ctx, teamIdFilter, true) : /* @__PURE__ */ new Set([teamIdFilter]);
        scoped = scoped.filter((r) => r.team_id && targetTeams.has(String(r.team_id)));
      }
    }
    if (search) {
      scoped = scoped.filter((r) => {
        const haystack = [
          r.rule_name_snapshot,
          r.employee_name_snapshot,
          r.employee_email_snapshot,
          r.employee_code_snapshot,
          r.team_name_snapshot,
          r.title,
          r.details,
          r.matched_url,
          r.matched_domain,
          r.app_name
        ].filter(Boolean).join(" ").toLowerCase();
        return haystack.includes(search);
      });
    }
    const summary = {
      total: scoped.length,
      overtime_break: 0,
      restricted_website: 0,
      inactivity: 0,
      job_portal: 0
    };
    for (const r of scoped) {
      if (r.rule_type === "overtime_break") summary.overtime_break++;
      else if (r.rule_type === "restricted_website") summary.restricted_website++;
      else if (r.rule_type === "inactivity") summary.inactivity++;
      else if (r.rule_type === "job_portal") summary.job_portal++;
    }
    const filtered = ruleTypeFilter && SUPPORTED_ALERT_TYPES.includes(ruleTypeFilter) ? scoped.filter((r) => r.rule_type === ruleTypeFilter) : scoped;
    return {
      alerts: filtered,
      summary,
      total: filtered.length
    };
  }
  if (action === "get_alert_log_details") {
    const alertId = String(body.alertId ?? "").trim();
    if (!isValidUuid(alertId)) fail2(400, "Invalid alert ID");
    const alert = checked3(
      await db2.from("alert_logs").select("*").eq("id", alertId).eq("organization_id", orgId).maybeSingle()
    );
    if (!alert) fail2(404, "Alert not found");
    if (authorizedTeamIds !== null) {
      const okTeam = alert.team_id && authorizedTeamIds.has(String(alert.team_id));
      const okUser = authorizedUserIds?.has(String(alert.user_id));
      if (!okTeam && !okUser) fail2(403, "Access denied");
    }
    const notifications = checked3(
      await db2.from("alert_notification_logs").select("*").eq("organization_id", orgId).eq("alert_log_id", alertId).order("created_at", { ascending: false })
    ) ?? [];
    return { alert, notifications };
  }
  if (action === "update_alert_log_status") {
    const alertId = String(body.alertId ?? "").trim();
    if (!isValidUuid(alertId)) fail2(400, "Invalid alert ID");
    const nextStatus = String(body.reviewStatus ?? "").trim();
    if (!["open", "reviewed", "resolved"].includes(nextStatus)) {
      fail2(400, "Review status must be open, reviewed, or resolved");
    }
    const resolutionNotes = typeof body.resolutionNotes === "string" && body.resolutionNotes.trim() ? body.resolutionNotes.trim().slice(0, 600) : null;
    const alert = checked3(
      await db2.from("alert_logs").select("*").eq("id", alertId).eq("organization_id", orgId).maybeSingle()
    );
    if (!alert) fail2(404, "Alert not found");
    if (authorizedTeamIds !== null) {
      const okTeam = alert.team_id && authorizedTeamIds.has(String(alert.team_id));
      const okUser = authorizedUserIds?.has(String(alert.user_id));
      if (!okTeam && !okUser) fail2(403, "Access denied");
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const update = {
      review_status: nextStatus,
      updated_at: nowIso
    };
    if (nextStatus === "reviewed") {
      update.reviewed_by = actor.email;
      update.reviewed_at = nowIso;
    } else if (nextStatus === "resolved") {
      update.reviewed_by = alert.reviewed_by || actor.email;
      update.reviewed_at = alert.reviewed_at || nowIso;
      update.resolved_by = actor.email;
      update.resolved_at = nowIso;
      if (resolutionNotes !== null) update.resolution_notes = resolutionNotes;
    } else {
      update.resolved_by = null;
      update.resolved_at = null;
    }
    const updated = checked3(
      await db2.from("alert_logs").update(update).eq("id", alertId).eq("organization_id", orgId).select("*").single()
    );
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: `alert_marked_${nextStatus}`,
      target_id: alertId,
      details: `Marked alert "${alert.title}" (${alert.employee_name_snapshot}) as ${nextStatus}`,
      metadata: { previous_status: alert.review_status, next_status: nextStatus, resolution_notes: resolutionNotes }
    });
    return { ok: true, alert: updated };
  }
  return void 0;
}

// supabase/functions/admin-api/chatCalls.ts
var UUID_RE2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var RING_TIMEOUT_MS = 45e3;
var HEARTBEAT_TIMEOUT_MS = 3e4;
var MAX_MESH_VIDEO_SENDERS = 6;
var MAX_SIGNAL_PAYLOAD_BYTES = 65536;
var MAX_SIGNALS_PER_MINUTE = 120;
var MAX_ICE_CANDIDATES_PER_SIGNAL = 50;
var VALID_SIGNAL_TYPES = /* @__PURE__ */ new Set(["offer", "answer", "ice", "renegotiate"]);
var VALID_SDP_TYPES = /* @__PURE__ */ new Set(["offer", "answer", "pranswer", "rollback"]);
function validateAndSanitizeSignalPayload(signalType, payload, fail2) {
  if (signalType === "offer" || signalType === "answer" || signalType === "renegotiate") {
    const rawSdp = payload.sdp;
    if (!rawSdp || typeof rawSdp !== "object" || Array.isArray(rawSdp)) {
      fail2(400, "Valid SDP description is required");
    }
    const sdpObj = rawSdp;
    const sdpType = typeof sdpObj.type === "string" ? sdpObj.type : "";
    const sdpText = typeof sdpObj.sdp === "string" ? sdpObj.sdp : "";
    if (!VALID_SDP_TYPES.has(sdpType) || !sdpText.startsWith("v=0") || sdpText.length > 6e4) {
      fail2(400, "Invalid SDP description");
    }
    const sanitized = {
      sdp: { type: sdpType, sdp: sdpText }
    };
    if (payload.screenStreamId !== void 0) {
      if (payload.screenStreamId !== null && (typeof payload.screenStreamId !== "string" || payload.screenStreamId.length > 128)) {
        fail2(400, "Invalid screenStreamId");
      }
      sanitized.screenStreamId = payload.screenStreamId;
    }
    return sanitized;
  }
  const sanitizeCandidate = (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      fail2(400, "Invalid ICE candidate entry");
    }
    const obj = raw;
    if (typeof obj.candidate !== "string" || obj.candidate.length > 2048) {
      fail2(400, "Invalid ICE candidate string");
    }
    const out = { candidate: obj.candidate };
    if (obj.sdpMid !== void 0) {
      if (obj.sdpMid !== null && (typeof obj.sdpMid !== "string" || obj.sdpMid.length > 128)) {
        fail2(400, "Invalid ICE sdpMid");
      }
      out.sdpMid = obj.sdpMid;
    }
    if (obj.sdpMLineIndex !== void 0) {
      if (obj.sdpMLineIndex !== null && (!Number.isInteger(obj.sdpMLineIndex) || Number(obj.sdpMLineIndex) < 0 || Number(obj.sdpMLineIndex) > 64)) {
        fail2(400, "Invalid ICE sdpMLineIndex");
      }
      out.sdpMLineIndex = obj.sdpMLineIndex;
    }
    if (obj.usernameFragment !== void 0) {
      if (obj.usernameFragment !== null && (typeof obj.usernameFragment !== "string" || obj.usernameFragment.length > 128)) {
        fail2(400, "Invalid ICE usernameFragment");
      }
      out.usernameFragment = obj.usernameFragment;
    }
    return out;
  };
  if (Array.isArray(payload.candidates)) {
    if (payload.candidates.length === 0 || payload.candidates.length > MAX_ICE_CANDIDATES_PER_SIGNAL) {
      fail2(400, "Invalid ICE candidates batch");
    }
    return { candidates: payload.candidates.map(sanitizeCandidate) };
  }
  if (payload.candidate && typeof payload.candidate === "object" && !Array.isArray(payload.candidate)) {
    return { candidate: sanitizeCandidate(payload.candidate) };
  }
  fail2(400, "ICE signal must include candidate or candidates");
}
function normEmail(email) {
  return email.trim().toLowerCase();
}
function formatDurationWords(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor(safe % 3600 / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}
async function postCallSystemMessage(ctx, orgId, call, status, senderEmail) {
  const callId = String(call.id);
  const conversationId = String(call.conversation_id);
  const isVideo = call.call_type === "video";
  const isGroup = call.mode === "group";
  const label = isGroup ? isVideo ? "Group video call" : "Group voice call" : isVideo ? "Video call" : "Voice call";
  let content = `${label} ended`;
  if (status === "missed") {
    content = isVideo ? "Missed video call" : "Missed voice call";
  } else if (status === "declined") {
    content = isVideo ? "Declined video call" : "Declined voice call";
  } else if (call.connected_at) {
    const startMs = Date.parse(String(call.connected_at));
    const endMs = call.ended_at ? Date.parse(String(call.ended_at)) : Date.now();
    const durSec = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(1, Math.round((endMs - startMs) / 1e3)) : 0;
    content = durSec > 0 ? `${label} \xB7 ${formatDurationWords(durSec)}` : `${label} ended`;
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const dedupKey = `call-log:${callId}`;
  try {
    const inserted = await ctx.db.from("chat_messages").upsert(
      {
        conversation_id: conversationId,
        organization_id: orgId,
        sender_email: normEmail(senderEmail),
        client_message_id: dedupKey,
        content,
        message_type: "system"
      },
      { onConflict: "conversation_id,sender_email,client_message_id", ignoreDuplicates: true }
    ).select("id,created_at").maybeSingle();
    const msgCreatedAt = String(inserted?.data?.created_at ?? nowIso);
    await ctx.db.from("chat_conversations").update({
      last_message_at: msgCreatedAt,
      last_message_preview: content.slice(0, 120),
      updated_at: nowIso
    }).eq("id", conversationId).eq("organization_id", orgId);
  } catch {
  }
}
async function hydrateCall(ctx, orgId, call, nameMap, convNameMap, prefetchedParts) {
  const callId = String(call.id);
  const parts = prefetchedParts ?? (ctx.checked(
    await ctx.db.from("chat_call_participants").select("*").eq("call_id", callId).eq("organization_id", orgId).order("created_at", { ascending: true })
  ) ?? []);
  const initiator = normEmail(String(call.initiated_by));
  const convId = String(call.conversation_id);
  return {
    id: callId,
    organization_id: orgId,
    conversation_id: convId,
    conversation_name: convNameMap?.get(convId) ?? null,
    call_type: String(call.call_type),
    mode: String(call.mode),
    status: String(call.status),
    initiated_by: initiator,
    initiated_by_name: nameMap?.get(initiator) ?? initiator,
    started_at: String(call.started_at ?? call.created_at),
    connected_at: call.connected_at ? String(call.connected_at) : null,
    ended_at: call.ended_at ? String(call.ended_at) : null,
    end_reason: call.end_reason ? String(call.end_reason) : null,
    peak_participants: Number(call.peak_participants ?? 1),
    participants: parts.map((p) => {
      const em = normEmail(String(p.employee_email));
      return {
        id: String(p.id),
        call_id: callId,
        organization_id: orgId,
        employee_email: em,
        name: nameMap?.get(em) ?? em,
        status: String(p.status),
        audio_muted: Boolean(p.audio_muted),
        video_enabled: Boolean(p.video_enabled),
        screen_sharing: Boolean(p.screen_sharing),
        joined_at: p.joined_at ? String(p.joined_at) : null,
        left_at: p.left_at ? String(p.left_at) : null,
        last_heartbeat_at: String(p.last_heartbeat_at ?? p.created_at)
      };
    })
  };
}
async function finalizeCall(ctx, orgId, call, nextStatus, endReason, actorEmail) {
  const callId = String(call.id);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const updated = ctx.checked(
    await ctx.db.from("chat_calls").update({
      status: nextStatus,
      ended_at: nowIso,
      end_reason: endReason,
      updated_at: nowIso
    }).eq("id", callId).eq("organization_id", orgId).in("status", ["ringing", "active"]).select("*").maybeSingle()
  );
  if (!updated) {
    const current = ctx.checked(
      await ctx.db.from("chat_calls").select("*").eq("id", callId).eq("organization_id", orgId).maybeSingle()
    );
    return current ?? { ...call, status: nextStatus, ended_at: nowIso, end_reason: endReason };
  }
  await ctx.db.from("chat_call_participants").update({
    status: nextStatus === "missed" ? "missed" : "left",
    video_enabled: false,
    screen_sharing: false,
    left_at: nowIso
  }).eq("call_id", callId).eq("organization_id", orgId).in("status", ["ringing", "joined"]);
  await ctx.db.from("chat_call_signals").delete().eq("call_id", callId).eq("organization_id", orgId);
  await postCallSystemMessage(ctx, orgId, updated, nextStatus, String(updated.initiated_by ?? actorEmail));
  return updated;
}
async function reconcileCall(ctx, orgId, call, nowMs = Date.now(), prefetchedParts) {
  if (call.status !== "ringing" && call.status !== "active") return call;
  const callId = String(call.id);
  const parts = prefetchedParts ?? (ctx.checked(
    await ctx.db.from("chat_call_participants").select("*").eq("call_id", callId).eq("organization_id", orgId).order("created_at", { ascending: true })
  ) ?? []);
  const nowIso = new Date(nowMs).toISOString();
  const staleParticipantIds = [];
  for (const p of parts) {
    if (p.status === "joined") {
      const hbMs = Date.parse(String(p.last_heartbeat_at ?? p.joined_at ?? p.created_at));
      if (Number.isFinite(hbMs) && nowMs - hbMs > HEARTBEAT_TIMEOUT_MS) {
        staleParticipantIds.push(String(p.id));
        p.status = "left";
        p.video_enabled = false;
        p.screen_sharing = false;
        p.left_at = nowIso;
      }
    }
  }
  const mutatedParts = staleParticipantIds.length > 0;
  if (mutatedParts) {
    await ctx.db.from("chat_call_participants").update({
      status: "left",
      video_enabled: false,
      screen_sharing: false,
      left_at: nowIso
    }).in("id", staleParticipantIds).eq("organization_id", orgId);
  }
  const joined = parts.filter((p) => p.status === "joined");
  const ringing = parts.filter((p) => p.status === "ringing");
  const startedMs = Date.parse(String(call.started_at ?? call.created_at));
  if (call.status === "ringing" && Number.isFinite(startedMs) && nowMs - startedMs > RING_TIMEOUT_MS) {
    if (call.mode === "direct" || joined.length <= 1) {
      return await finalizeCall(ctx, orgId, call, "missed", "no_answer", String(call.initiated_by));
    }
  }
  if (joined.length === 0) {
    const nextStatus = call.connected_at ? "ended" : "missed";
    return await finalizeCall(ctx, orgId, call, nextStatus, "all_left", String(call.initiated_by));
  }
  if (call.mode === "direct" && call.status === "active" && joined.length <= 1 && ringing.length === 0) {
    return await finalizeCall(ctx, orgId, call, "ended", "peer_disconnected", String(call.initiated_by));
  }
  if (mutatedParts && call.mode === "direct" && call.status === "ringing" && joined.length === 0) {
    return await finalizeCall(ctx, orgId, call, "missed", "caller_disconnected", String(call.initiated_by));
  }
  return call;
}
async function cleanupUserCalls(ctx, orgId, userEmail, conversationId) {
  const normalized = normEmail(userEmail);
  if (!normalized) return;
  try {
    const activeParts = ctx.checked(
      await ctx.db.from("chat_call_participants").select("id,call_id,status").eq("organization_id", orgId).eq("employee_email", normalized).in("status", ["ringing", "joined"])
    ) ?? [];
    if (activeParts.length === 0) return;
    const candidateCallIds = [...new Set(activeParts.map((p) => String(p.call_id)))];
    let callQuery = ctx.db.from("chat_calls").select("*").eq("organization_id", orgId).in("id", candidateCallIds).in("status", ["ringing", "active"]);
    if (conversationId) callQuery = callQuery.eq("conversation_id", conversationId);
    const liveCalls = ctx.checked(await callQuery) ?? [];
    const targetCallIds = conversationId ? new Set(liveCalls.map((c) => String(c.id))) : new Set(candidateCallIds);
    if (targetCallIds.size === 0) return;
    const targetIdsArr = [...targetCallIds];
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await ctx.db.from("chat_call_participants").update({
      status: "left",
      video_enabled: false,
      screen_sharing: false,
      left_at: nowIso
    }).eq("organization_id", orgId).eq("employee_email", normalized).in("call_id", targetIdsArr).in("status", ["ringing", "joined"]);
    await ctx.db.from("chat_call_signals").delete().eq("organization_id", orgId).in("call_id", targetIdsArr).eq("from_email", normalized);
    await ctx.db.from("chat_call_signals").delete().eq("organization_id", orgId).in("call_id", targetIdsArr).eq("to_email", normalized);
    if (liveCalls.length === 0) return;
    const allCallParts = ctx.checked(
      await ctx.db.from("chat_call_participants").select("*").eq("organization_id", orgId).in("call_id", liveCalls.map((c) => String(c.id)))
    ) ?? [];
    const partsByCall = /* @__PURE__ */ new Map();
    for (const p of allCallParts) {
      const cid = String(p.call_id);
      const list = partsByCall.get(cid);
      if (list) list.push(p);
      else partsByCall.set(cid, [p]);
    }
    const fullCtx = {
      db: ctx.db,
      checked: ctx.checked,
      fail: (_s, m) => {
        throw new Error(m);
      }
    };
    for (const call of liveCalls) {
      const parts = partsByCall.get(String(call.id)) ?? [];
      const remainingJoined = parts.filter((p) => p.status === "joined");
      const remainingRinging = parts.filter((p) => p.status === "ringing");
      if (remainingJoined.length === 0) {
        const nextStatus = call.connected_at ? "ended" : "missed";
        await finalizeCall(fullCtx, orgId, call, nextStatus, "participant_removed", normalized);
      } else if (call.mode === "direct" && remainingJoined.length <= 1 && remainingRinging.length === 0) {
        const nextStatus = call.connected_at ? "ended" : "missed";
        await finalizeCall(fullCtx, orgId, call, nextStatus, "participant_removed", normalized);
      }
    }
  } catch {
  }
}
async function cleanupOrgCalls(ctx, orgId) {
  try {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const ended = ctx.checked(
      await ctx.db.from("chat_calls").update({ status: "ended", ended_at: nowIso, end_reason: "org_deactivated", updated_at: nowIso }).eq("organization_id", orgId).in("status", ["ringing", "active"]).select("id")
    ) ?? [];
    if (ended.length === 0) return;
    const callIds = ended.map((c) => String(c.id));
    await ctx.db.from("chat_call_participants").update({ status: "left", video_enabled: false, screen_sharing: false, left_at: nowIso }).eq("organization_id", orgId).in("call_id", callIds).in("status", ["ringing", "joined"]);
    await ctx.db.from("chat_call_signals").delete().eq("organization_id", orgId).in("call_id", callIds);
  } catch {
  }
}
async function loadActiveCallsForUser(ctx, orgId, actorEmail, convIds, nameMap, convNameMap) {
  if (convIds.length === 0) {
    return {
      activeCallsByConv: {},
      incomingCalls: []
    };
  }
  const rows = ctx.checked(
    await ctx.db.from("chat_calls").select("*").eq("organization_id", orgId).in("conversation_id", convIds).in("status", ["ringing", "active"]).order("created_at", { ascending: false })
  ) ?? [];
  const activeCallsByConv = {};
  const incomingCalls = [];
  if (rows.length === 0) return { activeCallsByConv, incomingCalls };
  const callIds = rows.map((r) => String(r.id));
  const allParts = ctx.checked(
    await ctx.db.from("chat_call_participants").select("*").eq("organization_id", orgId).in("call_id", callIds).order("created_at", { ascending: true })
  ) ?? [];
  const partsByCallId = /* @__PURE__ */ new Map();
  for (const p of allParts) {
    const cid = String(p.call_id);
    const list = partsByCallId.get(cid);
    if (list) list.push(p);
    else partsByCallId.set(cid, [p]);
  }
  const nowMs = Date.now();
  for (const rawCall of rows) {
    const cid = String(rawCall.id);
    const callParts = partsByCallId.get(cid) ?? [];
    const reconciled = await reconcileCall(ctx, orgId, rawCall, nowMs, callParts);
    if (reconciled.status !== "ringing" && reconciled.status !== "active") continue;
    const hydrated = await hydrateCall(ctx, orgId, reconciled, nameMap, convNameMap, callParts);
    activeCallsByConv[hydrated.conversation_id] = hydrated;
    const myPart = hydrated.participants.find((p) => p.employee_email === actorEmail);
    if (myPart && myPart.status === "ringing" && hydrated.initiated_by !== actorEmail) {
      incomingCalls.push(hydrated);
    }
  }
  return { activeCallsByConv, incomingCalls };
}
async function handleDesktopChatCall(callCtx, operation, body) {
  const { ctx, actor, orgId, orgSettings, myPerms, requireActiveMembership: requireActiveMembership2, loadUserNames, getIceServers } = callCtx;
  const actorEmail = normEmail(actor.email);
  function assertCallsAllowed(requireVideo = false) {
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
      ctx.fail(403, "Chat is disabled by your organisation administrator");
    }
    if (orgSettings.allow_calls === false) {
      ctx.fail(403, "Calls are disabled by your organisation policy");
    }
    if (myPerms.can_make_calls === false) {
      ctx.fail(403, "You do not have permission to place or join calls");
    }
    if (requireVideo && orgSettings.allow_video_calls === false) {
      ctx.fail(403, "Video calls are disabled by your organisation policy");
    }
  }
  async function loadCallAndVerifyMember(callIdRaw) {
    const callId = String(callIdRaw ?? "").trim();
    if (!UUID_RE2.test(callId)) ctx.fail(400, "Invalid call ID");
    const call = ctx.checked(
      await ctx.db.from("chat_calls").select("*").eq("id", callId).eq("organization_id", orgId).maybeSingle()
    );
    if (!call) ctx.fail(404, "Call not found in your organisation");
    const { conv, member } = await requireActiveMembership2(ctx, orgId, actorEmail, String(call.conversation_id));
    return { call, conv, member };
  }
  if (operation === "call_start") {
    const callType = body.callType === "video" ? "video" : "audio";
    assertCallsAllowed(callType === "video");
    const conversationId = String(body.conversationId ?? "").trim();
    const { conv } = await requireActiveMembership2(ctx, orgId, actorEmail, conversationId);
    if (conv.archived_at) ctx.fail(403, "Cannot start a call in an archived conversation");
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([[conversationId, conv.name ? String(conv.name) : null]]);
    async function autoJoinExistingCall(reconciled, wantVideo, audioMuted, convNameMap2, nameMap2) {
      const nowIso2 = (/* @__PURE__ */ new Date()).toISOString();
      const parts = ctx.checked(
        await ctx.db.from("chat_call_participants").select("*").eq("call_id", reconciled.id).eq("organization_id", orgId).order("created_at", { ascending: true })
      ) ?? [];
      const currentVideoCount = parts.filter(
        (p) => p.status === "joined" && p.video_enabled && normEmail(String(p.employee_email)) !== actorEmail
      ).length;
      const allowVideoSlot = wantVideo && orgSettings.allow_video_calls !== false && currentVideoCount < MAX_MESH_VIDEO_SENDERS;
      const videoCapReached = wantVideo && !allowVideoSlot;
      const upsertedPart = ctx.checked(
        await ctx.db.from("chat_call_participants").upsert(
          {
            call_id: reconciled.id,
            organization_id: orgId,
            employee_email: actorEmail,
            status: "joined",
            audio_muted: audioMuted,
            video_enabled: allowVideoSlot,
            screen_sharing: false,
            joined_at: nowIso2,
            left_at: null,
            last_heartbeat_at: nowIso2
          },
          { onConflict: "call_id,employee_email" }
        ).select("*").maybeSingle()
      );
      const nextParts = parts.filter((p) => normEmail(String(p.employee_email)) !== actorEmail);
      if (upsertedPart) nextParts.push(upsertedPart);
      const joinedCount = nextParts.filter((p) => p.status === "joined").length;
      const nextCallStatus = joinedCount >= 2 || reconciled.status === "active" ? "active" : String(reconciled.status);
      const updatedCall = ctx.checked(
        await ctx.db.from("chat_calls").update({
          status: nextCallStatus,
          connected_at: reconciled.connected_at ?? (nextCallStatus === "active" ? nowIso2 : null),
          peak_participants: Math.max(Number(reconciled.peak_participants ?? 1), joinedCount),
          updated_at: nowIso2
        }).eq("id", reconciled.id).eq("organization_id", orgId).in("status", ["ringing", "active"]).select("*").maybeSingle()
      );
      if (!updatedCall) {
        await ctx.db.from("chat_call_participants").update({ status: "left", video_enabled: false, screen_sharing: false, left_at: nowIso2 }).eq("call_id", reconciled.id).eq("organization_id", orgId).eq("employee_email", actorEmail);
        ctx.fail(409, "This call has already ended");
      }
      return {
        call: await hydrateCall(ctx, orgId, updatedCall, nameMap2, convNameMap2, upsertedPart ? nextParts : void 0),
        iceServers: getIceServers(),
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
        videoCapReached
      };
    }
    const existingRows = ctx.checked(
      await ctx.db.from("chat_calls").select("*").eq("organization_id", orgId).eq("conversation_id", conversationId).in("status", ["ringing", "active"]).limit(5)
    ) ?? [];
    for (const existing of existingRows) {
      const reconciled = await reconcileCall(ctx, orgId, existing);
      if (reconciled.status === "ringing" || reconciled.status === "active") {
        return await autoJoinExistingCall(reconciled, callType === "video", false, convNameMap, nameMap);
      }
    }
    const members = ctx.checked(
      await ctx.db.from("chat_conversation_members").select("employee_email").eq("conversation_id", conversationId).eq("organization_id", orgId).is("removed_at", null)
    ) ?? [];
    const uniqueEmails = [...new Set(members.map((m) => normEmail(m.employee_email)))];
    const others = uniqueEmails.filter((em) => em !== actorEmail && nameMap.has(em));
    if (conv.type === "direct" && others.length === 0) {
      ctx.fail(400, "No active recipient available to call in this conversation");
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const insertRes = await ctx.db.from("chat_calls").insert({
      organization_id: orgId,
      conversation_id: conversationId,
      call_type: callType,
      mode: conv.type === "group" ? "group" : "direct",
      status: "ringing",
      initiated_by: actorEmail,
      started_at: nowIso,
      connected_at: null,
      ended_at: null,
      end_reason: null,
      peak_participants: 1
    }).select("*").single();
    if (insertRes.error?.code === "23505") {
      const winner = ctx.checked(
        await ctx.db.from("chat_calls").select("*").eq("organization_id", orgId).eq("conversation_id", conversationId).in("status", ["ringing", "active"]).limit(1).maybeSingle()
      );
      if (winner) {
        return await autoJoinExistingCall(winner, callType === "video", false, convNameMap, nameMap);
      }
      ctx.fail(409, "A call is already active in this conversation. Try joining it.");
    }
    const call = ctx.checked(insertRes);
    const participantRows = [
      {
        call_id: call.id,
        organization_id: orgId,
        employee_email: actorEmail,
        status: "joined",
        audio_muted: false,
        video_enabled: callType === "video",
        screen_sharing: false,
        joined_at: nowIso,
        left_at: null,
        last_heartbeat_at: nowIso
      },
      ...others.map((em) => ({
        call_id: call.id,
        organization_id: orgId,
        employee_email: em,
        status: "ringing",
        audio_muted: false,
        video_enabled: false,
        screen_sharing: false,
        joined_at: null,
        left_at: null,
        last_heartbeat_at: nowIso
      }))
    ];
    ctx.checked(await ctx.db.from("chat_call_participants").insert(participantRows));
    await ctx.db.from("chat_audit_events").insert({
      organization_id: orgId,
      actor_email: actorEmail,
      action: "call_started",
      target_type: "chat_call",
      target_id: String(call.id),
      metadata: { conversation_id: conversationId, call_type: callType, mode: conv.type }
    });
    return {
      call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap),
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      videoCapReached: false
    };
  }
  if (operation === "call_join") {
    const wantVideo = body.videoEnabled === true;
    assertCallsAllowed(wantVideo);
    const { call, conv } = await loadCallAndVerifyMember(body.callId);
    if (conv.archived_at) ctx.fail(403, "Cannot join a call in an archived conversation");
    const reconciled = await reconcileCall(ctx, orgId, call);
    if (reconciled.status !== "ringing" && reconciled.status !== "active") {
      ctx.fail(409, "This call has already ended");
    }
    const parts = ctx.checked(
      await ctx.db.from("chat_call_participants").select("*").eq("call_id", reconciled.id).eq("organization_id", orgId)
    ) ?? [];
    const activeVideoOthers = parts.filter(
      (p) => p.status === "joined" && p.video_enabled && normEmail(String(p.employee_email)) !== actorEmail
    ).length;
    const allowVideoSlot = wantVideo && activeVideoOthers < MAX_MESH_VIDEO_SENDERS;
    const videoCapReached = wantVideo && !allowVideoSlot;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    ctx.checked(
      await ctx.db.from("chat_call_participants").upsert(
        {
          call_id: reconciled.id,
          organization_id: orgId,
          employee_email: actorEmail,
          status: "joined",
          audio_muted: Boolean(body.audioMuted),
          video_enabled: allowVideoSlot,
          screen_sharing: false,
          joined_at: nowIso,
          left_at: null,
          last_heartbeat_at: nowIso
        },
        { onConflict: "call_id,employee_email" }
      )
    );
    const joinedCount = parts.filter((p) => p.status === "joined" && normEmail(String(p.employee_email)) !== actorEmail).length + 1;
    const nextStatus = joinedCount >= 2 || reconciled.status === "active" ? "active" : "ringing";
    const updatedCall = ctx.checked(
      await ctx.db.from("chat_calls").update({
        status: nextStatus,
        connected_at: reconciled.connected_at ?? (nextStatus === "active" ? nowIso : null),
        peak_participants: Math.max(Number(reconciled.peak_participants ?? 1), joinedCount),
        updated_at: nowIso
      }).eq("id", reconciled.id).eq("organization_id", orgId).in("status", ["ringing", "active"]).select("*").maybeSingle()
    );
    if (!updatedCall) {
      await ctx.db.from("chat_call_participants").update({ status: "left", video_enabled: false, screen_sharing: false, left_at: nowIso }).eq("call_id", reconciled.id).eq("organization_id", orgId).eq("employee_email", actorEmail);
      ctx.fail(409, "This call has already ended");
    }
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([
      [String(reconciled.conversation_id), conv.name ? String(conv.name) : null]
    ]);
    return {
      call: await hydrateCall(ctx, orgId, updatedCall, nameMap, convNameMap),
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      videoCapReached
    };
  }
  if (operation === "call_decline") {
    const { call, conv } = await loadCallAndVerifyMember(body.callId);
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([
      [String(call.conversation_id), conv.name ? String(conv.name) : null]
    ]);
    if (call.status !== "ringing" && call.status !== "active") {
      return { ok: true, call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap) };
    }
    if (normEmail(String(call.initiated_by)) === actorEmail) {
      ctx.fail(400, "Call initiator cannot decline their own call");
    }
    const myPart = ctx.checked(
      await ctx.db.from("chat_call_participants").select("id,status").eq("call_id", call.id).eq("organization_id", orgId).eq("employee_email", actorEmail).maybeSingle()
    );
    if (myPart?.status === "joined") {
      ctx.fail(409, "Cannot decline a call you have already joined");
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await ctx.db.from("chat_call_participants").update({
      status: "declined",
      video_enabled: false,
      screen_sharing: false,
      left_at: nowIso
    }).eq("call_id", call.id).eq("organization_id", orgId).eq("employee_email", actorEmail).eq("status", "ringing");
    let latestCall = call;
    if (call.mode === "direct" && call.status === "ringing") {
      latestCall = await finalizeCall(ctx, orgId, call, "declined", "declined", actorEmail);
    }
    return { ok: true, call: await hydrateCall(ctx, orgId, latestCall, nameMap, convNameMap) };
  }
  if (operation === "call_leave") {
    const { call, conv } = await loadCallAndVerifyMember(body.callId);
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([
      [String(call.conversation_id), conv.name ? String(conv.name) : null]
    ]);
    if (call.status !== "ringing" && call.status !== "active") {
      return { ok: true, call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap) };
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await ctx.db.from("chat_call_participants").update({
      status: "left",
      video_enabled: false,
      screen_sharing: false,
      left_at: nowIso
    }).eq("call_id", call.id).eq("organization_id", orgId).eq("employee_email", actorEmail).in("status", ["ringing", "joined"]);
    const parts = ctx.checked(
      await ctx.db.from("chat_call_participants").select("*").eq("call_id", call.id).eq("organization_id", orgId).order("created_at", { ascending: true })
    ) ?? [];
    const remainingJoined = parts.filter((p) => p.status === "joined");
    let latestCall = call;
    if (remainingJoined.length === 0) {
      const endStatus = call.connected_at ? "ended" : "missed";
      latestCall = await finalizeCall(ctx, orgId, call, endStatus, "completed", actorEmail);
    } else if (call.mode === "direct" && remainingJoined.length <= 1 && call.status === "active") {
      latestCall = await finalizeCall(ctx, orgId, call, "ended", "completed", actorEmail);
    }
    return { ok: true, call: await hydrateCall(ctx, orgId, latestCall, nameMap, convNameMap) };
  }
  if (operation === "call_end") {
    const { call, conv, member } = await loadCallAndVerifyMember(body.callId);
    const isHost = normEmail(String(call.initiated_by)) === actorEmail;
    const isGroupMod = conv.type === "group" && (member.role === "owner" || member.role === "admin");
    if (conv.type === "group" && !isHost && !isGroupMod) {
      ctx.fail(403, "Only the call host or a group admin can end a group call for everyone");
    }
    const endStatus = call.connected_at ? "ended" : "missed";
    const endedCall = await finalizeCall(ctx, orgId, call, endStatus, "ended_by_user", actorEmail);
    await ctx.db.from("chat_audit_events").insert({
      organization_id: orgId,
      actor_email: actorEmail,
      action: "call_ended",
      target_type: "chat_call",
      target_id: String(call.id),
      metadata: { conversation_id: call.conversation_id, status: endStatus }
    });
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([
      [String(call.conversation_id), conv.name ? String(conv.name) : null]
    ]);
    return { ok: true, call: await hydrateCall(ctx, orgId, endedCall, nameMap, convNameMap) };
  }
  if (operation === "call_signal_send") {
    assertCallsAllowed(false);
    const { call } = await loadCallAndVerifyMember(body.callId);
    if (call.status !== "ringing" && call.status !== "active") {
      ctx.fail(409, "Call is no longer active");
    }
    const oneMinuteAgo = new Date(Date.now() - 6e4).toISOString();
    const recentSignalsRes = await ctx.db.from("chat_call_signals").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("from_email", actorEmail).gte("created_at", oneMinuteAgo);
    if ((recentSignalsRes.count ?? 0) >= MAX_SIGNALS_PER_MINUTE) {
      ctx.fail(429, "Too many call signals sent. Please wait a moment.");
    }
    const toEmail = normEmail(String(body.toEmail ?? ""));
    const signalType = String(body.signalType ?? "").trim();
    if (!toEmail || toEmail === actorEmail) ctx.fail(400, "Invalid signal recipient");
    if (!VALID_SIGNAL_TYPES.has(signalType)) ctx.fail(400, "Invalid signal type");
    const rawPayload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : null;
    if (!rawPayload) ctx.fail(400, "Signal payload is required");
    const serialized = JSON.stringify(rawPayload);
    if (serialized.length > MAX_SIGNAL_PAYLOAD_BYTES) {
      ctx.fail(413, "Signal payload too large");
    }
    const payload = validateAndSanitizeSignalPayload(signalType, rawPayload, ctx.fail);
    const [partsRes, targetMemRes, activeUsers] = await Promise.all([
      ctx.db.from("chat_call_participants").select("employee_email,status").eq("call_id", call.id).eq("organization_id", orgId).in("employee_email", [actorEmail, toEmail]),
      ctx.db.from("chat_conversation_members").select("id").eq("conversation_id", String(call.conversation_id)).eq("organization_id", orgId).eq("employee_email", toEmail).is("removed_at", null).maybeSingle(),
      loadUserNames(ctx, orgId)
    ]);
    const parts = ctx.checked(partsRes) ?? [];
    const senderPart = parts.find((p) => normEmail(p.employee_email) === actorEmail);
    const targetPart = parts.find((p) => normEmail(p.employee_email) === toEmail);
    if (!senderPart || senderPart.status !== "joined") {
      ctx.fail(403, "You must be joined in the call to send signals");
    }
    if (!targetPart || targetPart.status !== "joined" || !ctx.checked(targetMemRes) || !activeUsers.has(toEmail)) {
      return { ok: false, skipped: "recipient_not_joined" };
    }
    const inserted = ctx.checked(
      await ctx.db.from("chat_call_signals").insert({
        call_id: call.id,
        organization_id: orgId,
        from_email: actorEmail,
        to_email: toEmail,
        signal_type: signalType,
        payload,
        consumed_at: null
      }).select("id").single()
    );
    return { ok: true, id: inserted.id };
  }
  if (operation === "call_media_state") {
    assertCallsAllowed(body.videoEnabled === true);
    const { call, conv } = await loadCallAndVerifyMember(body.callId);
    if (call.status !== "ringing" && call.status !== "active") {
      ctx.fail(409, "Call is no longer active");
    }
    const parts = ctx.checked(
      await ctx.db.from("chat_call_participants").select("employee_email,status,video_enabled").eq("call_id", call.id).eq("organization_id", orgId)
    ) ?? [];
    const myPart = parts.find((p) => normEmail(p.employee_email) === actorEmail);
    if (!myPart || myPart.status !== "joined") {
      ctx.fail(403, "You must be joined in the call to update media state");
    }
    const patch = { last_heartbeat_at: (/* @__PURE__ */ new Date()).toISOString() };
    if (typeof body.audioMuted === "boolean") patch.audio_muted = body.audioMuted;
    if (typeof body.screenSharing === "boolean") patch.screen_sharing = body.screenSharing;
    let videoCapReached = false;
    if (typeof body.videoEnabled === "boolean") {
      if (body.videoEnabled) {
        if (orgSettings.allow_video_calls === false) {
          ctx.fail(403, "Video calls are disabled by your organisation policy");
        }
        const otherVideoCount = parts.filter(
          (p) => p.status === "joined" && p.video_enabled && normEmail(p.employee_email) !== actorEmail
        ).length;
        if (otherVideoCount >= MAX_MESH_VIDEO_SENDERS) {
          videoCapReached = true;
          patch.video_enabled = false;
        } else {
          patch.video_enabled = true;
        }
      } else {
        patch.video_enabled = false;
      }
    }
    const updatedPart = ctx.checked(
      await ctx.db.from("chat_call_participants").update(patch).eq("call_id", call.id).eq("organization_id", orgId).eq("employee_email", actorEmail).eq("status", "joined").select("id").maybeSingle()
    );
    if (!updatedPart) {
      ctx.fail(403, "You must be joined in the call to update media state");
    }
    if (patch.video_enabled === true && call.call_type === "audio") {
      await ctx.db.from("chat_calls").update({ call_type: "video", updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", call.id).eq("organization_id", orgId);
      call.call_type = "video";
    }
    const nameMap = await loadUserNames(ctx, orgId);
    const convNameMap = /* @__PURE__ */ new Map([
      [String(call.conversation_id), conv.name ? String(conv.name) : null]
    ]);
    return {
      call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap),
      videoCapReached,
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS
    };
  }
  if (operation === "call_poll") {
    const callId = typeof body.callId === "string" ? body.callId.trim() : "";
    const nameMap = await loadUserNames(ctx, orgId);
    if (callId) {
      assertCallsAllowed(false);
      const { call, conv } = await loadCallAndVerifyMember(callId);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      await ctx.db.from("chat_call_participants").update({ last_heartbeat_at: nowIso }).eq("call_id", call.id).eq("organization_id", orgId).eq("employee_email", actorEmail).eq("status", "joined");
      const callParts = ctx.checked(
        await ctx.db.from("chat_call_participants").select("*").eq("call_id", call.id).eq("organization_id", orgId).order("created_at", { ascending: true })
      ) ?? [];
      const reconciled = await reconcileCall(ctx, orgId, call, Date.now(), callParts);
      const convNameMap2 = /* @__PURE__ */ new Map([
        [String(reconciled.conversation_id), conv.name ? String(conv.name) : null]
      ]);
      const hydrated = await hydrateCall(
        ctx,
        orgId,
        reconciled,
        nameMap,
        convNameMap2,
        reconciled.status === "ringing" || reconciled.status === "active" ? callParts : void 0
      );
      let signals = [];
      if (reconciled.status === "ringing" || reconciled.status === "active") {
        const pendingIds = ctx.checked(
          await ctx.db.from("chat_call_signals").select("id").eq("call_id", call.id).eq("organization_id", orgId).eq("to_email", actorEmail).is("consumed_at", null).order("created_at", { ascending: true }).limit(100)
        ) ?? [];
        if (pendingIds.length > 0) {
          const ids = pendingIds.map((s) => String(s.id));
          signals = (ctx.checked(
            await ctx.db.from("chat_call_signals").update({ consumed_at: nowIso }).in("id", ids).eq("organization_id", orgId).eq("to_email", actorEmail).is("consumed_at", null).select("id,call_id,from_email,to_email,signal_type,payload,created_at")
          ) ?? []).sort(
            (a, b) => Date.parse(String(a.created_at)) - Date.parse(String(b.created_at))
          );
        }
      }
      return {
        call: hydrated,
        signals,
        iceServers: getIceServers(),
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS
      };
    }
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled || orgSettings.allow_calls === false || myPerms.can_make_calls === false) {
      return {
        activeCallsByConv: {},
        incomingCalls: [],
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS
      };
    }
    const myMemberships = ctx.checked(
      await ctx.db.from("chat_conversation_members").select("conversation_id").eq("employee_email", actorEmail).eq("organization_id", orgId).is("removed_at", null)
    ) ?? [];
    const convIds = myMemberships.map((m) => String(m.conversation_id));
    const convNameMap = /* @__PURE__ */ new Map();
    if (convIds.length > 0) {
      const convs = ctx.checked(
        await ctx.db.from("chat_conversations").select("id,name").in("id", convIds).eq("organization_id", orgId)
      ) ?? [];
      for (const c of convs) convNameMap.set(c.id, c.name);
    }
    const { activeCallsByConv, incomingCalls } = await loadActiveCallsForUser(
      ctx,
      orgId,
      actorEmail,
      convIds,
      nameMap,
      convNameMap
    );
    return {
      activeCallsByConv,
      incomingCalls,
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS
    };
  }
  ctx.fail(400, `Unknown chat call operation: ${operation}`);
}

// supabase/functions/admin-api/chatFileValidation.ts
var DEFAULT_ALLOWED_EXTS = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "pdf",
  "doc",
  "docx",
  "txt",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "zip",
  "mp3",
  "wav",
  "mp4"
];
var BLOCKED_EXTS = /* @__PURE__ */ new Set([
  "exe",
  "bat",
  "cmd",
  "sh",
  "ps1",
  "vbs",
  "js",
  "mjs",
  "cjs",
  "msi",
  "dll",
  "scr",
  "com",
  "pif",
  "jar",
  "app",
  "dmg",
  "svg",
  "html",
  "htm",
  "xhtml",
  "xml",
  "php",
  "phtml",
  "shtml",
  "hta"
]);
var ALLOWED_MIME_BY_EXT = {
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  webp: ["image/webp"],
  pdf: ["application/pdf"],
  doc: ["application/msword"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  txt: ["text/plain"],
  xls: ["application/vnd.ms-excel"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  csv: ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"],
  ppt: ["application/vnd.ms-powerpoint"],
  pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  zip: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
  mp3: ["audio/mpeg"],
  wav: ["audio/wav", "audio/x-wav"],
  mp4: ["video/mp4"]
};
var AVATAR_EXTS = /* @__PURE__ */ new Set(["jpg", "jpeg", "png", "webp"]);
var BLOCKED_ZIP_ENTRY_EXTS = /* @__PURE__ */ new Set([
  "exe",
  "bat",
  "cmd",
  "com",
  "scr",
  "pif",
  "msi",
  "msix",
  "dll",
  "sys",
  "cpl",
  "lnk",
  "reg",
  "vbs",
  "vbe",
  "jse",
  "wsf",
  "wsh",
  "ps1",
  "psm1",
  "hta",
  "jar",
  "dmg",
  "pkg",
  "apk",
  "iso"
]);
var OOXML_FOLDER = { docx: "word/", xlsx: "xl/", pptx: "ppt/" };
var MAX_ZIP_DIRECTORY_BYTES = 4 * 1024 * 1024;
var ZIP_TAIL_BYTES = 22 + 65535;
function extractExt(fileName) {
  const idx = fileName.lastIndexOf(".");
  if (idx <= 0 || idx === fileName.length - 1) return "";
  return fileName.slice(idx + 1).toLowerCase().trim();
}
function sanitizeFileName(fileName) {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".").slice(-120) || "attachment";
}
function cleanDisplayFileName(fileName) {
  const cleaned = fileName.normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[<>:"/\\|?*]/g, "_").replace(/\.{2,}/g, ".").trim();
  if (cleaned.length <= 160) return cleaned || "attachment";
  const ext = extractExt(cleaned);
  return ext ? `${cleaned.slice(0, 159 - ext.length)}.${ext}` : cleaned.slice(0, 160);
}
var ascii = (bytes, start, text) => bytes.length >= start + text.length && [...text].every((ch, i) => bytes[start + i] === ch.charCodeAt(0));
var starts = (bytes, sig) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
function validateMagicBytes(ext, head) {
  if (head.length === 0) return "File is empty";
  const isText = ext === "txt" || ext === "csv";
  if (!isText || head.includes(0)) {
    if (ascii(head, 0, "MZ") || starts(head, [127, 69, 76, 70])) return "Executable binary content is not allowed";
  }
  const mismatch = (label) => `File content does not match ${label} signature`;
  switch (ext) {
    case "png":
      return starts(head, [137, 80, 78, 71, 13, 10, 26, 10]) ? null : mismatch("PNG");
    case "jpg":
    case "jpeg":
      return starts(head, [255, 216, 255]) ? null : mismatch("JPEG");
    case "webp":
      return ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP") ? null : mismatch("WEBP");
    case "pdf":
      return ascii(head, 0, "%PDF") ? null : mismatch("PDF");
    case "doc":
    case "xls":
    case "ppt":
      return starts(head, [208, 207, 17, 224, 161, 177, 26, 225]) ? null : mismatch(ext.toUpperCase());
    case "zip":
    case "docx":
    case "xlsx":
    case "pptx":
      return starts(head, [80, 75]) ? null : `File content does not match ${ext.toUpperCase()} archive signature`;
    case "mp3":
      return ascii(head, 0, "ID3") || head.length > 1 && head[0] === 255 && (head[1] & 224) === 224 ? null : mismatch("MP3");
    case "wav":
      return ascii(head, 0, "RIFF") && ascii(head, 8, "WAVE") ? null : mismatch("WAV");
    case "mp4":
      return ascii(head, 4, "ftyp") ? null : mismatch("MP4");
    case "txt":
    case "csv": {
      const utf16 = starts(head, [255, 254]) || starts(head, [254, 255]);
      return !utf16 && head.includes(0) ? "File content is not plain text" : null;
    }
    default:
      return "Unsupported file type";
  }
}
function isZipBased(ext) {
  return ext === "zip" || Object.hasOwn(OOXML_FOLDER, ext);
}
function locateZipDirectory(tail) {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 101010256 && i + 22 + view.getUint16(i + 20, true) === tail.length) {
      return { entries: view.getUint16(i + 10, true), size: view.getUint32(i + 12, true), offset: view.getUint32(i + 16, true) };
    }
  }
  return null;
}
function readZipEntryNames(directory) {
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const decoder = new TextDecoder();
  const names = [];
  let pos = 0;
  while (pos < directory.length) {
    if (pos + 46 > directory.length || view.getUint32(pos, true) !== 33639248) return null;
    const nameLength = view.getUint16(pos + 28, true);
    const next = pos + 46 + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
    if (next > directory.length) return null;
    names.push(decoder.decode(directory.subarray(pos + 46, pos + 46 + nameLength)));
    pos = next;
  }
  return names;
}
function validateZipEntries(ext, names) {
  const folder = OOXML_FOLDER[ext];
  if (folder) {
    if (!names.includes("[Content_Types].xml") || !names.some((n) => n.startsWith(folder))) {
      return `File content is not a valid ${ext.toUpperCase()} document`;
    }
    if (names.some((n) => /vbaProject\.bin$/i.test(n))) return "Office files with macros are not allowed";
    return null;
  }
  const bad = names.find((n) => BLOCKED_ZIP_ENTRY_EXTS.has(extractExt(n.replace(/[. ]+$/, "").split(/[\\/]/).pop() ?? "")));
  return bad ? "ZIP archives containing programs or scripts are not allowed" : null;
}
async function validateFileContent(ext, size, read) {
  const magic = validateMagicBytes(ext, await read(0, Math.min(size, 4096)));
  if (magic) return magic;
  if (!isZipBased(ext)) return null;
  const tailStart = Math.max(0, size - ZIP_TAIL_BYTES);
  const tail = await read(tailStart, size);
  const dir = locateZipDirectory(tail);
  const invalid = "Archive is damaged or not a valid ZIP file";
  if (!dir || dir.offset + dir.size > size) return invalid;
  if (dir.size > MAX_ZIP_DIRECTORY_BYTES) return "Archive contains too many files";
  const directory = dir.offset >= tailStart ? tail.subarray(dir.offset - tailStart, dir.offset - tailStart + dir.size) : await read(dir.offset, dir.offset + dir.size);
  const names = readZipEntryNames(directory);
  if (!names || names.length !== dir.entries) return invalid;
  return validateZipEntries(ext, names);
}
function checkDeclaredFile(input, policy) {
  const displayName = cleanDisplayFileName(input.fileName);
  const ext = extractExt(displayName);
  const reject = (status, error) => ({ ok: false, status, error });
  if (!ext || BLOCKED_EXTS.has(ext) || !Object.hasOwn(ALLOWED_MIME_BY_EXT, ext)) {
    return reject(400, `File type ".${ext.slice(0, 16) || "unknown"}" is blocked for security`);
  }
  const allowed = Array.isArray(policy.allowedTypes) ? policy.allowedTypes.map((e) => String(e).toLowerCase().trim()) : DEFAULT_ALLOWED_EXTS;
  if (!allowed.includes(ext)) return reject(400, `File extension ".${ext}" is not allowed by organisation policy`);
  if (!ALLOWED_MIME_BY_EXT[ext].includes(input.mimeType)) {
    return reject(400, `MIME type "${input.mimeType.slice(0, 80)}" does not match ".${ext}"`);
  }
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return reject(400, "File is empty");
  if (input.size > policy.maxBytes) {
    return reject(413, `File exceeds organisation size limit (${Math.round(policy.maxBytes / (1024 * 1024))} MB)`);
  }
  return { ok: true, ext, displayName };
}

// supabase/functions/admin-api/chatFiles.ts
var CHAT_BUCKET = "chat-attachments";
var MAX_AVATAR_BYTES = 5 * 1024 * 1024;
var UPLOADS_PER_MINUTE = 30;
var MAX_OPEN_UPLOADS = 40;
var UUID_RE3 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertFileSharingAllowed(ctx, orgSettings, myPerms) {
  if (!orgSettings.allow_file_sharing || !myPerms.can_share_files) {
    ctx.fail(403, "File sharing is disabled by your organisation policy");
  }
}
async function removeStoredFiles(ctx, paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 100) {
    try {
      await ctx.db.storage.from(CHAT_BUCKET).remove(unique.slice(i, i + 100));
    } catch {
    }
  }
}
async function removeMessageAttachments(ctx, orgId, messageId) {
  const rows = ctx.checked(
    await ctx.db.from("chat_message_attachments").select("id,storage_path").eq("message_id", messageId).eq("organization_id", orgId)
  ) ?? [];
  if (!rows.length) return;
  await removeStoredFiles(ctx, rows.map((r) => r.storage_path));
  ctx.checked(await ctx.db.from("chat_message_attachments").delete().eq("message_id", messageId).eq("organization_id", orgId));
}
var StorageReadError = class extends Error {
};
async function openStoredObject(ctx, path4) {
  const signed = await ctx.db.storage.from(CHAT_BUCKET).createSignedUrl(path4, 60);
  const url = signed?.data?.signedUrl;
  if (!url) return null;
  const doFetch = ctx.fetchImpl ?? fetch;
  const readRange = async (start, end) => {
    if (end <= start) return { bytes: new Uint8Array(0), total: null, contentType: "" };
    const res = await doFetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
    if (res.status === 404 || res.status === 400) return null;
    if (res.status !== 206) {
      await res.body?.cancel();
      throw new StorageReadError("Storage did not honour a range request");
    }
    const total = Number(/\/(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1] ?? NaN);
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      total: Number.isFinite(total) ? total : null,
      contentType: (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
    };
  };
  const first = await readRange(0, 1);
  if (!first || first.total === null) return null;
  return {
    size: first.total,
    contentType: first.contentType,
    read: async (start, end) => {
      const part = await readRange(start, end);
      if (!part) throw new StorageReadError("Stored file disappeared while it was being checked");
      return part.bytes;
    }
  };
}
async function handleChatFileOperation(fc, operation, body) {
  const { ctx, orgId, actorEmail, orgSettings, myPerms } = fc;
  async function messageForClientId(conversationId2, clientMessageId2) {
    return ctx.checked(
      await ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId2).eq("organization_id", orgId).eq("sender_email", actorEmail).eq("client_message_id", clientMessageId2).maybeSingle()
    );
  }
  async function withAttachments(message2) {
    const rows = ctx.checked(
      await ctx.db.from("chat_message_attachments").select("*").eq("message_id", message2.id).eq("organization_id", orgId)
    ) ?? [];
    const attachments = await Promise.all(rows.map(async (a) => ({
      ...a,
      uploader_id: a.uploader_email,
      signed_url: await fc.signUrl(ctx, String(a.storage_path))
    })));
    return { ...message2, sender_id: actorEmail, attachments, reactions: [], receipts: [] };
  }
  async function requirePurposeAccess(conversationId2, purpose2) {
    const { conv: conv2, member } = await fc.requireActiveMembership(ctx, orgId, actorEmail, conversationId2);
    if (conv2.archived_at) ctx.fail(403, "This conversation is archived");
    if (purpose2 === "group_avatar") {
      if (conv2.type !== "group") ctx.fail(400, "Not a group conversation");
      if (member.role !== "owner" && member.role !== "admin") ctx.fail(403, "Only group admins can update group info");
    } else {
      assertFileSharingAllowed(ctx, orgSettings, myPerms);
    }
    return conv2;
  }
  if (operation === "create_upload") {
    const conversationId2 = String(body.conversationId ?? "");
    const purpose2 = body.purpose === "group_avatar" ? "group_avatar" : "attachment";
    await requirePurposeAccess(conversationId2, purpose2);
    const clientMessageId2 = typeof body.clientMessageId === "string" ? body.clientMessageId.trim().slice(0, 128) : "";
    if (!clientMessageId2) ctx.fail(400, "Client message ID is required");
    if (purpose2 === "attachment") {
      const existing = await messageForClientId(conversationId2, clientMessageId2);
      if (existing) return { idempotent: true, message: await withAttachments(existing) };
    }
    const mimeType = String(body.mimeType ?? "").trim().toLowerCase();
    const policyMax = Number(orgSettings.max_file_size_bytes ?? 26214400);
    const check = checkDeclaredFile(
      { fileName: String(body.fileName ?? ""), mimeType, size: Number(body.fileSize) },
      purpose2 === "group_avatar" ? { allowedTypes: [...AVATAR_EXTS], maxBytes: MAX_AVATAR_BYTES } : { allowedTypes: orgSettings.allowed_file_types, maxBytes: policyMax }
    );
    if (!check.ok) return ctx.fail(check.status, check.error);
    const countUploads = (since) => ctx.db.from("chat_pending_uploads").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("uploader_email", actorEmail).gte("created_at", since);
    const minuteAgo = new Date(Date.now() - 6e4).toISOString();
    const [recent, open, finished] = await Promise.all([
      countUploads(minuteAgo),
      countUploads(new Date(Date.now() - 2 * 36e5).toISOString()),
      ctx.db.from("chat_message_attachments").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("uploader_email", actorEmail).gte("created_at", minuteAgo)
    ]);
    if ((recent.count ?? 0) + (finished.count ?? 0) >= UPLOADS_PER_MINUTE || (open.count ?? 0) >= MAX_OPEN_UPLOADS) {
      ctx.fail(429, "Too many files uploaded. Please wait a moment.");
    }
    const folder = purpose2 === "group_avatar" ? "avatars" : "conversations";
    const storagePath2 = `organizations/${encodeURIComponent(orgId)}/${folder}/${conversationId2}/${crypto.randomUUID()}_${sanitizeFileName(check.displayName)}`;
    const signed = await ctx.db.storage.from(CHAT_BUCKET).createSignedUploadUrl(storagePath2);
    if (signed.error || !signed.data?.signedUrl) ctx.fail(502, "Could not start the upload. Please try again.");
    const pending2 = ctx.checked(
      await ctx.db.from("chat_pending_uploads").insert({
        organization_id: orgId,
        conversation_id: conversationId2,
        uploader_email: actorEmail,
        purpose: purpose2,
        client_message_id: clientMessageId2,
        file_name: check.displayName,
        file_size: Number(body.fileSize),
        mime_type: mimeType,
        file_ext: check.ext,
        storage_path: storagePath2,
        caption: fc.sanitizeContent(String(body.caption ?? "")).slice(0, 1e3),
        expires_at: new Date(Date.now() + 2 * 36e5).toISOString()
      }).select("id").single()
    );
    return { uploadId: pending2.id, uploadUrl: signed.data.signedUrl, contentType: mimeType };
  }
  const uploadId = String(body.uploadId ?? "");
  if (!UUID_RE3.test(uploadId)) ctx.fail(400, "Invalid upload ID");
  const pending = ctx.checked(
    await ctx.db.from("chat_pending_uploads").select("*").eq("id", uploadId).eq("organization_id", orgId).eq("uploader_email", actorEmail).maybeSingle()
  );
  const discard = async () => {
    await removeStoredFiles(ctx, [String(pending.storage_path)]);
    ctx.checked(await ctx.db.from("chat_pending_uploads").delete().eq("id", uploadId).eq("organization_id", orgId));
  };
  if (operation === "cancel_upload") {
    if (pending) await discard();
    return { ok: true };
  }
  if (!pending) {
    const conversationId2 = String(body.conversationId ?? "");
    const clientMessageId2 = typeof body.clientMessageId === "string" ? body.clientMessageId.trim().slice(0, 128) : "";
    if (UUID_RE3.test(conversationId2) && clientMessageId2) {
      await fc.requireActiveMembership(ctx, orgId, actorEmail, conversationId2);
      const existing = await messageForClientId(conversationId2, clientMessageId2);
      if (existing) return { idempotent: true, message: await withAttachments(existing) };
    }
    return ctx.fail(410, "This upload has expired. Please send the file again.");
  }
  const conversationId = String(pending.conversation_id);
  const purpose = String(pending.purpose);
  const conv = await requirePurposeAccess(conversationId, purpose);
  if (Date.parse(String(pending.expires_at)) <= Date.now()) {
    await discard();
    ctx.fail(410, "This upload has expired. Please send the file again.");
  }
  const storagePath = String(pending.storage_path);
  const ext = String(pending.file_ext);
  let rejection = null;
  let size = 0;
  try {
    const object = await openStoredObject(ctx, storagePath);
    if (!object) return ctx.fail(409, "The file has not finished uploading");
    size = object.size;
    if (size !== Number(pending.file_size)) rejection = "Uploaded file size does not match";
    else if (!ALLOWED_MIME_BY_EXT[ext]?.includes(object.contentType)) rejection = "Uploaded file type does not match";
    else rejection = await validateFileContent(ext, size, object.read);
  } catch (err) {
    if (err instanceof StorageReadError || err instanceof TypeError) ctx.fail(502, "Could not check the uploaded file. Please try again.");
    throw err;
  }
  if (rejection) {
    await discard();
    ctx.fail(400, rejection);
  }
  if (purpose === "group_avatar") {
    const previous = String(conv.avatar_url ?? "");
    const updated = ctx.checked(
      await ctx.db.from("chat_conversations").update({ avatar_url: `storage:${storagePath}`, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", conversationId).eq("organization_id", orgId).select("id").single()
    );
    if (updated && previous.startsWith("storage:")) await removeStoredFiles(ctx, [previous.slice(8)]);
    ctx.checked(await ctx.db.from("chat_pending_uploads").delete().eq("id", uploadId).eq("organization_id", orgId));
    return { ok: true };
  }
  const clientMessageId = String(pending.client_message_id);
  const fileName = String(pending.file_name);
  const insertRes = await ctx.db.from("chat_messages").insert({
    conversation_id: conversationId,
    organization_id: orgId,
    sender_email: actorEmail,
    client_message_id: clientMessageId,
    content: String(pending.caption || "") || fileName,
    message_type: "file"
  }).select("*").single();
  let message;
  if (insertRes.error?.code === "23505") {
    message = await messageForClientId(conversationId, clientMessageId);
    const enriched = await withAttachments(message);
    if (enriched.attachments.length > 0) {
      if (enriched.attachments.every((a) => a.storage_path !== storagePath)) await removeStoredFiles(ctx, [storagePath]);
      ctx.checked(await ctx.db.from("chat_pending_uploads").delete().eq("id", uploadId).eq("organization_id", orgId));
      return { idempotent: true, message: enriched };
    }
  } else {
    message = ctx.checked(insertRes);
  }
  const attachmentRes = await ctx.db.from("chat_message_attachments").insert({
    message_id: message.id,
    conversation_id: conversationId,
    organization_id: orgId,
    uploader_email: actorEmail,
    file_name: fileName,
    file_size: size,
    mime_type: pending.mime_type,
    file_ext: ext,
    storage_path: storagePath
  });
  if (attachmentRes.error) {
    await ctx.db.from("chat_messages").delete().eq("id", message.id).eq("organization_id", orgId);
    ctx.checked(attachmentRes);
  }
  ctx.checked(await ctx.db.from("chat_pending_uploads").delete().eq("id", uploadId).eq("organization_id", orgId));
  await fc.touchConversation(conversationId, String(message.created_at ?? (/* @__PURE__ */ new Date()).toISOString()), `Shared file: ${fileName}`);
  return { message: await withAttachments(message) };
}

// supabase/functions/admin-api/chat.ts
var UUID_RE4 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function sanitizeChatContent(input) {
  return input.replace(/\u0000/g, "").replace(/[<>]/g, (ch) => ch === "<" ? "&lt;" : "&gt;").trim();
}
function normEmail2(email) {
  return email.trim().toLowerCase();
}
function extractSubMsMicros(iso) {
  const match = /\.(\d+)/.exec(iso);
  if (!match) return 0;
  const padded = match[1].padEnd(6, "0").slice(0, 6);
  return Number.parseInt(padded.slice(3, 6), 10) || 0;
}
function compareIsoTimestamps(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const msA = Date.parse(a);
  const msB = Date.parse(b);
  if (Number.isFinite(msA) && Number.isFinite(msB)) {
    if (msA !== msB) return msA < msB ? -1 : 1;
    const subA = extractSubMsMicros(a);
    const subB = extractSubMsMicros(b);
    if (subA !== subB) return subA < subB ? -1 : 1;
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
function formatMessagePreview(content, messageType) {
  const clean = typeof content === "string" ? content.trim() : "";
  if (messageType === "file") {
    return (clean ? `Shared file: ${clean}` : "Shared a file").slice(0, 120);
  }
  return clean.slice(0, 120);
}
function extractMentionsFromContent(content, members, actorEmail, isGroup, explicitMentions) {
  const found = new Set(explicitMentions.map(normEmail2).filter(Boolean));
  if (!content.includes("@")) return [...found].slice(0, 50);
  const others = members.filter((m) => normEmail2(m.email) !== actorEmail);
  if (isGroup && /(^|[\s(])@(all|everyone)\b/i.test(content)) {
    for (const m of others) found.add(normEmail2(m.email));
  }
  const lowerContent = content.toLowerCase();
  const tokenRegex = /(^|[\s(])@([a-zA-Z0-9._+-]+(?:@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})?)/g;
  const tokens = /* @__PURE__ */ new Set();
  let match;
  while ((match = tokenRegex.exec(content)) !== null) {
    tokens.add(match[2].toLowerCase());
  }
  for (const m of others) {
    const email = normEmail2(m.email);
    const localPart = email.split("@")[0] ?? "";
    const fullName = (m.name || "").trim().toLowerCase();
    const firstName = fullName.split(/\s+/)[0] ?? "";
    const compactName = fullName.replace(/\s+/g, "");
    if (tokens.has(email) || localPart && tokens.has(localPart) || firstName && tokens.has(firstName) || compactName && tokens.has(compactName) || fullName.includes(" ") && lowerContent.includes(`@${fullName}`)) {
      found.add(email);
    }
  }
  return [...found].slice(0, 50);
}
function directPairKey(emailA, emailB) {
  const a = normEmail2(emailA);
  const b = normEmail2(emailB);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
function decodeBase64(base64) {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function derivePresenceStatus(row) {
  if (!row || !row.last_seen_at) return "offline";
  const ageMs = Date.now() - Date.parse(row.last_seen_at);
  if (!Number.isFinite(ageMs) || ageMs > 9e4) return "offline";
  if (row.status === "online") return "online";
  if (row.status === "away") return "away";
  return "offline";
}
async function getOrgChatSettings(ctx, orgId) {
  const existing = ctx.checked(
    await ctx.db.from("chat_org_settings").select("*").eq("organization_id", orgId).maybeSingle()
  );
  if (existing) {
    return {
      ...existing,
      allow_calls: existing.allow_calls !== false,
      allow_video_calls: existing.allow_video_calls !== false
    };
  }
  const defaults = {
    organization_id: orgId,
    chat_enabled: true,
    allow_group_creation: true,
    allow_file_sharing: true,
    allow_calls: true,
    allow_video_calls: true,
    max_file_size_bytes: 26214400,
    allowed_file_types: DEFAULT_ALLOWED_EXTS,
    message_retention_days: 365,
    allow_after_hours: true,
    notification_policy: "all",
    moderation_enabled: false
  };
  const inserted = await ctx.db.from("chat_org_settings").upsert(defaults).select("*").maybeSingle();
  return {
    ...inserted.data ?? defaults,
    allow_calls: (inserted.data ?? defaults).allow_calls !== false,
    allow_video_calls: (inserted.data ?? defaults).allow_video_calls !== false
  };
}
async function getEmployeeChatPerms(ctx, orgId, email) {
  const existing = ctx.checked(
    await ctx.db.from("chat_employee_permissions").select("*").eq("employee_email", email).eq("organization_id", orgId).maybeSingle()
  );
  if (existing) {
    return {
      ...existing,
      can_make_calls: existing.can_make_calls !== false
    };
  }
  return {
    employee_email: email,
    organization_id: orgId,
    chat_enabled: true,
    can_create_groups: true,
    can_share_files: true,
    can_make_calls: true,
    dnd_enabled: false,
    show_previews: true,
    sound_enabled: true
  };
}
async function loadOrgUsersMap(ctx, orgId) {
  const [usersRes, presencesRes] = await Promise.all([
    ctx.db.from("approved_users").select("user_id,name,email,role,organization_id,status").eq("organization_id", orgId).neq("role", "super_admin").order("name", { ascending: true }),
    ctx.db.from("chat_user_presence").select("employee_email,status,last_seen_at,typing_conversation_id,typing_at").eq("organization_id", orgId)
  ]);
  const users = ctx.checked(usersRes) ?? [];
  const presences = ctx.checked(presencesRes) ?? [];
  const presenceByEmail = new Map(presences.map((p) => [normEmail2(p.employee_email), p]));
  const byEmail = /* @__PURE__ */ new Map();
  for (const u of users) {
    const email = normEmail2(u.email);
    const p = presenceByEmail.get(email);
    byEmail.set(email, {
      id: email,
      user_id: u.user_id,
      name: u.name,
      email,
      role: u.role,
      organization_id: u.organization_id,
      status: u.status,
      presence: derivePresenceStatus(p),
      last_seen_at: p?.last_seen_at ?? null
    });
  }
  return { byEmail, presenceByEmail, presences };
}
function canReceiveChat(user, disabled) {
  return Boolean(user && user.role === "employee" && user.status === "active" && !disabled.has(user.email));
}
async function requireActiveMembership(ctx, orgId, actorEmail, conversationId) {
  if (!UUID_RE4.test(conversationId)) ctx.fail(400, "Invalid conversation ID");
  const conv = ctx.checked(
    await ctx.db.from("chat_conversations").select("*").eq("id", conversationId).eq("organization_id", orgId).maybeSingle()
  );
  if (!conv) ctx.fail(403, "Conversation not found in your organisation");
  const member = ctx.checked(
    await ctx.db.from("chat_conversation_members").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail).is("removed_at", null).maybeSingle()
  );
  if (!member) ctx.fail(403, "You are not a member of this conversation");
  if (conv.type === "direct" && String(conv.direct_pair_key ?? "").startsWith(`deleted:${actorEmail}:`)) {
    ctx.fail(403, "You are not a member of this conversation");
  }
  return { conv, member };
}
function historyCutoff(conv, member) {
  return conv.type === "group" && member?.role !== "owner" && member?.joined_at ? String(member.joined_at) : null;
}
async function requireVisibleMessage(ctx, orgId, actorEmail, messageId) {
  const id = String(messageId ?? "");
  if (!UUID_RE4.test(id)) ctx.fail(400, "Invalid message ID");
  const msg = ctx.checked(
    await ctx.db.from("chat_messages").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle()
  );
  if (!msg) return ctx.fail(404, "Message not found");
  const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, String(msg.conversation_id));
  const cutoff = historyCutoff(conv, member);
  if (cutoff && compareIsoTimestamps(String(msg.created_at), cutoff) < 0) ctx.fail(404, "Message not found");
  return { msg, conv, member };
}
var OPS_PER_MINUTE = {
  create_direct_conversation: 30,
  create_group_conversation: 10,
  update_group: 30,
  manage_group_member: 120,
  edit_message: 40,
  delete_message: 60,
  toggle_reaction: 90,
  toggle_pin_message: 40,
  forward_message: 30,
  report_message: 10,
  search_messages: 60,
  list_shared_files: 60,
  get_attachment_url: 120,
  create_upload: 60
};
async function enforceOperationLimit(ctx, operation, actorEmail) {
  const max = OPS_PER_MINUTE[operation];
  if (!max || typeof ctx.db.rpc !== "function") return;
  const allowed = ctx.checked(await ctx.db.rpc("consume_rate_limit", {
    p_key: `chat:${operation}:${actorEmail}`,
    p_max_attempts: max,
    p_window_minutes: 1
  }));
  if (!allowed) ctx.fail(429, "Too many requests. Please wait a moment.");
}
async function recordChatAudit(ctx, orgId, actorEmail, action, targetType, targetId, metadata = {}) {
  await ctx.db.from("chat_audit_events").insert({
    organization_id: orgId,
    actor_email: actorEmail,
    action,
    target_type: targetType,
    target_id: targetId,
    metadata
  });
}
async function loadChatDisabledEmails(ctx, orgId) {
  const rows = ctx.checked(
    await ctx.db.from("chat_employee_permissions").select("employee_email").eq("organization_id", orgId).eq("chat_enabled", false)
  ) ?? [];
  return new Set(rows.map((r) => normEmail2(r.employee_email)));
}
async function refreshConversationPreview(ctx, orgId, conversationId) {
  const rows = ctx.checked(
    await ctx.db.from("chat_messages").select("content,message_type,created_at").eq("conversation_id", conversationId).eq("organization_id", orgId).is("deleted_at", null).order("created_at", { ascending: false }).limit(1)
  ) ?? [];
  const latest = rows[0];
  ctx.checked(
    await ctx.db.from("chat_conversations").update({
      last_message_at: latest?.created_at ?? null,
      last_message_preview: latest ? formatMessagePreview(latest.content, latest.message_type) : null
    }).eq("id", conversationId).eq("organization_id", orgId)
  );
}
function publicConversation(conv) {
  const avatar = String(conv.avatar_url ?? "");
  if (!avatar.startsWith("storage:")) return { ...conv, avatar_key: null };
  return { ...conv, avatar_url: null, avatar_key: avatar.split("/").pop().slice(0, 36) };
}
function escapeLike(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, "_");
}
function sanitizeHttpsUrl(value, maxLen = 500) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString().slice(0, maxLen);
  } catch {
    return null;
  }
}
async function signAttachmentUrl(ctx, storagePath) {
  try {
    const res = await ctx.db.storage.from("chat-attachments").createSignedUrl(storagePath, 3600);
    return res?.data?.signedUrl ?? null;
  } catch {
    return null;
  }
}
async function signAttachmentUrlsBatch(ctx, storagePaths) {
  const uniquePaths = [...new Set(storagePaths.filter(Boolean))];
  const result = /* @__PURE__ */ new Map();
  if (uniquePaths.length === 0) return result;
  const bucket = ctx.db.storage.from("chat-attachments");
  if (typeof bucket.createSignedUrls === "function") {
    try {
      const batchRes = await bucket.createSignedUrls(uniquePaths, 3600);
      if (Array.isArray(batchRes?.data)) {
        for (const item of batchRes.data) {
          if (item?.path) result.set(String(item.path), item.signedUrl ?? null);
        }
        return result;
      }
    } catch {
    }
  }
  await Promise.all(
    uniquePaths.map(async (p) => {
      result.set(p, await signAttachmentUrl(ctx, p));
    })
  );
  return result;
}
async function deleteConversationStorageFiles(ctx, orgId, conversationId) {
  try {
    for (let offset = 0; ; ) {
      const atts = ctx.checked(
        await ctx.db.from("chat_message_attachments").select("storage_path").eq("conversation_id", conversationId).eq("organization_id", orgId).order("id").range(offset, offset + 99)
      ) ?? [];
      if (!atts.length) break;
      const paths = atts.map((a) => a.storage_path).filter(Boolean);
      if (paths.length) {
        await ctx.db.storage.from(CHAT_BUCKET).remove(paths);
      }
      if (atts.length < 100) break;
      offset += 100;
    }
    const [conv, pending] = await Promise.all([
      ctx.db.from("chat_conversations").select("avatar_url").eq("id", conversationId).eq("organization_id", orgId).maybeSingle(),
      ctx.db.from("chat_pending_uploads").select("storage_path").eq("conversation_id", conversationId).eq("organization_id", orgId)
    ]);
    const avatar = String(conv.data?.avatar_url ?? "");
    await removeStoredFiles(ctx, [
      ...avatar.startsWith("storage:") ? [avatar.slice(8)] : [],
      ...(pending.data ?? []).map((u) => u.storage_path)
    ]);
  } catch {
  }
}
async function resolveVerifiedTypingConversationId(ctx, orgId, actorEmail, rawConversationId, knownMemberConvIds) {
  if (typeof rawConversationId !== "string" || !UUID_RE4.test(rawConversationId)) return null;
  if (knownMemberConvIds) {
    return knownMemberConvIds.has(rawConversationId) ? rawConversationId : null;
  }
  const membership = ctx.checked(
    await ctx.db.from("chat_conversation_members").select("conversation_id").eq("conversation_id", rawConversationId).eq("organization_id", orgId).eq("employee_email", actorEmail).is("removed_at", null).maybeSingle()
  );
  return membership ? rawConversationId : null;
}
async function enrichMessages(ctx, orgId, rows, cutoff) {
  const msgIds = rows.map((m) => String(m.id));
  const activeMsgIds = rows.filter((m) => !m.deleted_at).map((m) => String(m.id));
  const inPage = new Map(rows.map((m) => [String(m.id), m]));
  const missingReplyIds = [...new Set(
    rows.filter((m) => m.reply_to_id && !m.deleted_at && !inPage.has(String(m.reply_to_id))).map((m) => String(m.reply_to_id))
  )];
  const none = Promise.resolve({ data: [], error: null });
  const related = (table, ids) => ids.length > 0 ? ctx.db.from(table).select("*").in("message_id", ids).eq("organization_id", orgId) : none;
  const [{ byEmail }, attRes, reactRes, recRes, replyRes] = await Promise.all([
    loadOrgUsersMap(ctx, orgId),
    related("chat_message_attachments", activeMsgIds),
    related("chat_message_reactions", activeMsgIds),
    related("chat_message_receipts", msgIds),
    missingReplyIds.length > 0 ? ctx.db.from("chat_messages").select("id,conversation_id,sender_email,content,message_type,created_at,deleted_at").in("id", missingReplyIds).eq("organization_id", orgId) : none
  ]);
  const attachments = ctx.checked(attRes) ?? [];
  const signedByPath = await signAttachmentUrlsBatch(ctx, attachments.map((att) => String(att.storage_path)));
  const group = (items, map) => {
    const grouped = /* @__PURE__ */ new Map();
    for (const r of items) {
      const mid = String(r.message_id);
      const list = grouped.get(mid);
      if (list) list.push(map(r));
      else grouped.set(mid, [map(r)]);
    }
    return grouped;
  };
  const attachmentsByMsg = group(attachments, (a) => ({
    ...a,
    uploader_id: normEmail2(String(a.uploader_email)),
    signed_url: signedByPath.get(String(a.storage_path)) ?? null
  }));
  const byEmployee = (r) => ({ ...r, employee_id: normEmail2(String(r.employee_email)) });
  const reactionsByMsg = group(ctx.checked(reactRes) ?? [], byEmployee);
  const receiptsByMsg = group(ctx.checked(recRes) ?? [], byEmployee);
  for (const r of ctx.checked(replyRes) ?? []) inPage.set(String(r.id), r);
  return rows.map((m) => {
    const mid = String(m.id);
    const senderEm = normEmail2(String(m.sender_email));
    const quoted = m.reply_to_id ? inPage.get(String(m.reply_to_id)) : void 0;
    const quotedVisible = quoted && quoted.conversation_id === m.conversation_id && !quoted.deleted_at && (!cutoff || compareIsoTimestamps(String(quoted.created_at), cutoff) >= 0);
    const quotedSender = quoted ? normEmail2(String(quoted.sender_email)) : "";
    return {
      ...m,
      sender_id: senderEm,
      sender: byEmail.get(senderEm) ?? {
        id: senderEm,
        name: senderEm,
        email: senderEm,
        role: "employee",
        organization_id: orgId,
        status: "active"
      },
      reply_to: !m.reply_to_id ? null : quotedVisible ? {
        id: String(quoted.id),
        sender_name: byEmail.get(quotedSender)?.name ?? quotedSender,
        preview: formatMessagePreview(String(quoted.content ?? ""), String(quoted.message_type))
      } : { id: String(m.reply_to_id), sender_name: null, preview: null },
      attachments: attachmentsByMsg.get(mid) ?? [],
      reactions: reactionsByMsg.get(mid) ?? [],
      receipts: receiptsByMsg.get(mid) ?? []
    };
  });
}
var AFTER_HOURS_BLOCKED = /* @__PURE__ */ new Set([
  "create_direct_conversation",
  "create_group_conversation",
  "send_message",
  "forward_message",
  "edit_message",
  "toggle_reaction",
  "create_upload",
  "upload_attachment",
  "call_start"
]);
async function handleDesktopChat(ctx, actor, orgId, body) {
  const actorEmail = normEmail2(actor.email);
  const operation = typeof body.operation === "string" ? body.operation.trim() : "";
  const orgSettings = await getOrgChatSettings(ctx, orgId);
  const myPerms = await getEmployeeChatPerms(ctx, orgId, actorEmail);
  const availability = { canSend: true, reason: null };
  if (orgSettings.allow_after_hours === false && ctx.isWithinWorkingHours) {
    const needsCheck = operation === "bootstrap" || operation === "sync" || AFTER_HOURS_BLOCKED.has(operation);
    if (needsCheck && !await ctx.isWithinWorkingHours(actor, orgId)) {
      availability.canSend = false;
      availability.reason = "Your organisation allows chat only during working hours. You can still read messages.";
      if (AFTER_HOURS_BLOCKED.has(operation)) ctx.fail(403, availability.reason);
    }
  }
  if (operation.startsWith("call_")) {
    return handleDesktopChatCall(
      {
        ctx,
        actor,
        orgId,
        orgSettings,
        myPerms,
        requireActiveMembership,
        loadUserNames: async (c, o) => {
          const { byEmail } = await loadOrgUsersMap(c, o);
          const map = /* @__PURE__ */ new Map();
          for (const [email, user] of byEmail.entries()) {
            if (user.status === "active") map.set(email, user.name);
          }
          return map;
        },
        getIceServers: () => ctx.getIceServers?.() ?? [{ urls: "stun:stun.cloudflare.com:3478" }]
      },
      operation,
      body
    );
  }
  if (operation === "bootstrap" || operation === "sync") {
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
      return {
        me: {
          id: actorEmail,
          user_id: actor.user_id,
          name: actor.name ?? actorEmail,
          email: actorEmail,
          role: actor.role,
          organization_id: orgId,
          status: actor.status,
          presence: "offline"
        },
        orgSettings,
        myPermissions: myPerms,
        employees: [],
        conversations: [],
        totalUnread: 0,
        typingByConv: {},
        activeCallsByConv: {},
        incomingCalls: [],
        availability
      };
    }
    const myMemberships = ctx.checked(
      await ctx.db.from("chat_conversation_members").select("*").eq("employee_email", actorEmail).eq("organization_id", orgId).is("removed_at", null)
    ) ?? [];
    const convIds = myMemberships.map((m) => String(m.conversation_id));
    const myConvIdSet = new Set(convIds);
    const presencePromise = body.skipPresence !== true ? (async () => {
      const verifiedTypingConv = await resolveVerifiedTypingConversationId(
        ctx,
        orgId,
        actorEmail,
        body.typingConversationId,
        myConvIdSet
      );
      await ctx.db.from("chat_user_presence").upsert({
        employee_email: actorEmail,
        organization_id: orgId,
        status: "online",
        last_seen_at: (/* @__PURE__ */ new Date()).toISOString(),
        typing_conversation_id: verifiedTypingConv,
        typing_at: verifiedTypingConv ? (/* @__PURE__ */ new Date()).toISOString() : null
      });
    })() : Promise.resolve();
    const [, { byEmail, presences }, disabledEmails, convData] = await Promise.all([
      presencePromise,
      loadOrgUsersMap(ctx, orgId),
      loadChatDisabledEmails(ctx, orgId),
      convIds.length > 0 ? Promise.all([
        ctx.db.from("chat_conversations").select("*").in("id", convIds).eq("organization_id", orgId),
        ctx.db.from("chat_conversation_members").select("*").in("conversation_id", convIds).eq("organization_id", orgId).is("removed_at", null),
        ctx.db.from("chat_messages").select("id,conversation_id,sender_email,content,message_type,mentions,created_at,deleted_at").in("conversation_id", convIds).eq("organization_id", orgId).is("deleted_at", null).order("created_at", { ascending: false }).limit(1e3)
      ]) : Promise.resolve(null)
    ]);
    const employees = [...byEmail.values()].filter((u) => canReceiveChat(u, disabledEmails) && u.email !== actorEmail);
    let conversations = [];
    let totalUnread = 0;
    const convMemberEmails = /* @__PURE__ */ new Map();
    if (convData) {
      const rawConvRows = ctx.checked(convData[0]) ?? [];
      const convRows = rawConvRows.filter(
        (c) => !(c.type === "direct" && String(c.direct_pair_key ?? "").startsWith(`deleted:${actorEmail}:`))
      );
      const visibleConvIds = new Set(convRows.map((c) => String(c.id)));
      const allMembers = (ctx.checked(convData[1]) ?? []).filter(
        (m) => visibleConvIds.has(String(m.conversation_id))
      );
      const recentMsgs = (ctx.checked(convData[2]) ?? []).filter((m) => visibleConvIds.has(m.conversation_id));
      const myMemMap = new Map(myMemberships.map((m) => [String(m.conversation_id), m]));
      const membersByConv = /* @__PURE__ */ new Map();
      for (const m of allMembers) {
        const cid = String(m.conversation_id);
        const list = membersByConv.get(cid);
        if (list) list.push(m);
        else membersByConv.set(cid, [m]);
        let emailSet = convMemberEmails.get(cid);
        if (!emailSet) {
          emailSet = /* @__PURE__ */ new Set();
          convMemberEmails.set(cid, emailSet);
        }
        emailSet.add(normEmail2(String(m.employee_email)));
      }
      const msgsByConv = /* @__PURE__ */ new Map();
      for (const msg of recentMsgs) {
        const list = msgsByConv.get(msg.conversation_id);
        if (list) list.push(msg);
        else msgsByConv.set(msg.conversation_id, [msg]);
      }
      const nowMs2 = Date.now();
      conversations = convRows.map((c) => {
        const cid = String(c.id);
        const myMem = myMemMap.get(cid);
        const lastReadAt = myMem?.last_read_at ? String(myMem.last_read_at) : null;
        const joinedAt = historyCutoff(c, myMem);
        const allConvMsgs = msgsByConv.get(cid) ?? [];
        const convMsgs = joinedAt ? allConvMsgs.filter((m) => compareIsoTimestamps(m.created_at, joinedAt) >= 0) : allConvMsgs;
        const latestMsg = convMsgs[0] ?? null;
        let unreadFromMsgs = 0;
        let latestUnreadMsg = null;
        let latestMentionMsg = null;
        for (const msg of convMsgs) {
          if (normEmail2(msg.sender_email) === actorEmail) continue;
          if (!lastReadAt || compareIsoTimestamps(msg.created_at, lastReadAt) > 0) {
            unreadFromMsgs += 1;
            if (!latestUnreadMsg) latestUnreadMsg = msg;
            const msgMentions = Array.isArray(msg.mentions) ? msg.mentions.map((x) => normEmail2(String(x))) : [];
            if (!latestMentionMsg && msgMentions.includes(actorEmail)) {
              latestMentionMsg = msg;
            }
          }
        }
        if (convMsgs.length === 0 && c.last_message_at && (!lastReadAt || compareIsoTimestamps(String(c.last_message_at), lastReadAt) > 0) && (!joinedAt || compareIsoTimestamps(String(c.last_message_at), joinedAt) >= 0)) {
          unreadFromMsgs = 1;
        }
        const unreadCount = myMem?.mark_unread ? Math.max(1, unreadFromMsgs) : unreadFromMsgs;
        totalUnread += unreadCount;
        const members = (membersByConv.get(cid) ?? []).map((m) => {
          const em = normEmail2(String(m.employee_email));
          return {
            id: String(m.id),
            conversation_id: cid,
            organization_id: orgId,
            employee_id: em,
            role: String(m.role),
            joined_at: String(m.joined_at),
            removed_at: m.removed_at ? String(m.removed_at) : null,
            muted_until: m.muted_until ? String(m.muted_until) : null,
            pinned_at: m.pinned_at ? String(m.pinned_at) : null,
            last_read_at: m.last_read_at ? String(m.last_read_at) : null,
            mark_unread: Boolean(m.mark_unread),
            notification_pref: String(m.notification_pref ?? "all"),
            employee: byEmail.get(em) ?? {
              id: em,
              name: em,
              email: em,
              role: "employee",
              organization_id: orgId,
              status: "active",
              presence: "offline"
            }
          };
        });
        const isMuted = Boolean(myMem?.muted_until && Date.parse(String(myMem.muted_until)) > nowMs2);
        const latestSenderEmail = latestMsg ? normEmail2(latestMsg.sender_email) : null;
        const latestUnreadSenderEmail = latestUnreadMsg ? normEmail2(latestUnreadMsg.sender_email) : null;
        const latestMentionSenderEmail = latestMentionMsg ? normEmail2(latestMentionMsg.sender_email) : null;
        const latestUnreadMentions = Array.isArray(latestUnreadMsg?.mentions) ? latestUnreadMsg.mentions.map((x) => normEmail2(String(x))) : [];
        const beforeJoin = Boolean(joinedAt && c.last_message_at && compareIsoTimestamps(String(c.last_message_at), joinedAt) < 0);
        return {
          ...publicConversation(c),
          created_at: c.created_at,
          ...beforeJoin ? { last_message_at: joinedAt, last_message_preview: null } : {},
          unread_count: unreadCount,
          is_muted: isMuted,
          is_pinned: Boolean(myMem?.pinned_at),
          mark_unread: Boolean(myMem?.mark_unread),
          my_role: String(myMem?.role ?? "member"),
          my_notification_pref: String(myMem?.notification_pref ?? "all"),
          last_message_id: latestMsg?.id ?? null,
          last_message_sender_email: latestSenderEmail,
          last_message_sender_name: latestSenderEmail ? byEmail.get(latestSenderEmail)?.name ?? latestSenderEmail : null,
          latest_unread_message_id: latestUnreadMsg?.id ?? null,
          latest_unread_at: latestUnreadMsg?.created_at ?? null,
          latest_unread_sender_email: latestUnreadSenderEmail,
          latest_unread_sender_name: latestUnreadSenderEmail ? byEmail.get(latestUnreadSenderEmail)?.name ?? latestUnreadSenderEmail : null,
          latest_unread_preview: latestUnreadMsg ? formatMessagePreview(latestUnreadMsg.content, latestUnreadMsg.message_type) : null,
          latest_unread_mentioned_me: latestUnreadMentions.includes(actorEmail),
          latest_mention_message_id: latestMentionMsg?.id ?? null,
          latest_mention_at: latestMentionMsg?.created_at ?? null,
          latest_mention_sender_name: latestMentionSenderEmail ? byEmail.get(latestMentionSenderEmail)?.name ?? latestMentionSenderEmail : null,
          latest_mention_preview: latestMentionMsg ? formatMessagePreview(latestMentionMsg.content, latestMentionMsg.message_type) : null,
          members
        };
      }).sort((a, b) => {
        if (Boolean(a.is_pinned) !== Boolean(b.is_pinned)) return a.is_pinned ? -1 : 1;
        const ta = a.last_message_at ? Date.parse(String(a.last_message_at)) : Date.parse(String(a.created_at));
        const tb = b.last_message_at ? Date.parse(String(b.last_message_at)) : Date.parse(String(b.created_at));
        return tb - ta;
      });
    }
    const typingByConv = {};
    const nowMs = Date.now();
    for (const p of presences) {
      const em = normEmail2(p.employee_email);
      if (em === actorEmail || !p.typing_conversation_id || !p.typing_at) continue;
      if (!myConvIdSet.has(p.typing_conversation_id)) continue;
      if (!convMemberEmails.get(p.typing_conversation_id)?.has(em)) continue;
      if (nowMs - Date.parse(p.typing_at) <= 6e3) {
        const displayName = byEmail.get(em)?.name ?? em;
        typingByConv[p.typing_conversation_id] ??= [];
        typingByConv[p.typing_conversation_id].push(displayName);
      }
    }
    let activeCallsByConv = {};
    let incomingCalls = [];
    try {
      const nameMap = /* @__PURE__ */ new Map();
      for (const [email, user] of byEmail.entries()) nameMap.set(email, user.name);
      const convNameMap = new Map(
        conversations.map((c) => [String(c.id), c.name ? String(c.name) : null])
      );
      const callState = await loadActiveCallsForUser(ctx, orgId, actorEmail, convIds, nameMap, convNameMap);
      activeCallsByConv = callState.activeCallsByConv;
      incomingCalls = callState.incomingCalls;
    } catch {
    }
    return {
      me: byEmail.get(actorEmail) ?? {
        id: actorEmail,
        user_id: actor.user_id,
        name: actor.name ?? actorEmail,
        email: actorEmail,
        role: actor.role,
        organization_id: orgId,
        status: actor.status,
        presence: "online"
      },
      orgSettings,
      myPermissions: myPerms,
      employees,
      conversations,
      totalUnread,
      typingByConv,
      activeCallsByConv,
      incomingCalls,
      availability
    };
  }
  if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
    if (operation !== "update_notification_prefs") {
      ctx.fail(403, "Chat access is disabled by your organisation administrator");
    }
  }
  await enforceOperationLimit(ctx, operation, actorEmail);
  if (operation === "list_org_employees") {
    const query = typeof body.query === "string" ? body.query.trim().toLowerCase() : "";
    const [{ byEmail }, disabled] = await Promise.all([loadOrgUsersMap(ctx, orgId), loadChatDisabledEmails(ctx, orgId)]);
    const employees = [...byEmail.values()].filter((u) => {
      if (!canReceiveChat(u, disabled) || u.email === actorEmail) return false;
      if (!query) return true;
      return u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query);
    });
    return { employees };
  }
  if (operation === "create_direct_conversation") {
    const rawTarget = String(body.targetEmail ?? body.targetEmployeeId ?? "").trim();
    if (!rawTarget) ctx.fail(400, "Target employee is required");
    const { byEmail } = await loadOrgUsersMap(ctx, orgId);
    const target = byEmail.get(normEmail2(rawTarget)) ?? [...byEmail.values()].find((u) => u.user_id === rawTarget);
    if (!target || target.status !== "active") {
      ctx.fail(403, "Employee not found in your organisation");
    }
    if (target.email === actorEmail) {
      ctx.fail(400, "Cannot create a direct conversation with yourself");
    }
    const pairKey = directPairKey(actorEmail, target.email);
    const existing = ctx.checked(
      await ctx.db.from("chat_conversations").select("*").eq("organization_id", orgId).eq("type", "direct").eq("direct_pair_key", pairKey).maybeSingle()
    );
    if (existing) {
      return { conversation: existing };
    }
    if (!canReceiveChat(target, await loadChatDisabledEmails(ctx, orgId))) {
      ctx.fail(403, "This employee does not have chat access");
    }
    const insertRes = await ctx.db.from("chat_conversations").insert({
      organization_id: orgId,
      type: "direct",
      direct_pair_key: pairKey,
      created_by: actorEmail
    }).select("*").single();
    if (insertRes.error?.code === "23505") {
      const raced = ctx.checked(
        await ctx.db.from("chat_conversations").select("*").eq("organization_id", orgId).eq("type", "direct").eq("direct_pair_key", pairKey).maybeSingle()
      );
      if (raced) return { conversation: raced };
    }
    const created = ctx.checked(insertRes);
    ctx.checked(
      await ctx.db.from("chat_conversation_members").upsert(
        [
          { conversation_id: created.id, organization_id: orgId, employee_email: actorEmail, role: "member" },
          { conversation_id: created.id, organization_id: orgId, employee_email: target.email, role: "member" }
        ],
        { onConflict: "conversation_id,employee_email", ignoreDuplicates: true }
      )
    );
    return { conversation: created };
  }
  if (operation === "create_group_conversation") {
    if (!orgSettings.allow_group_creation || !myPerms.can_create_groups) {
      ctx.fail(403, "Group creation is disabled by your organisation policy");
    }
    const name = sanitizeChatContent(String(body.name ?? "")).slice(0, 100);
    const description = sanitizeChatContent(String(body.description ?? "")).slice(0, 400);
    const rawMembers = Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];
    if (!name) ctx.fail(400, "Group name is required");
    if (rawMembers.length > 200) ctx.fail(400, "A group can include at most 200 members at creation");
    const [{ byEmail }, disabled] = await Promise.all([loadOrgUsersMap(ctx, orgId), loadChatDisabledEmails(ctx, orgId)]);
    const validEmails = /* @__PURE__ */ new Set();
    for (const ref of rawMembers) {
      const found = byEmail.get(normEmail2(ref)) ?? [...byEmail.values()].find((u) => u.user_id === ref);
      if (!found || found.status !== "active") {
        ctx.fail(403, "All group members must be active employees in your organisation");
      }
      if (!canReceiveChat(found, disabled)) ctx.fail(403, `${found.name} does not have chat access`);
      if (found.email !== actorEmail) validEmails.add(found.email);
    }
    const safeAvatar = body.avatarUrl !== void 0 && body.avatarUrl !== null && String(body.avatarUrl).trim() !== "" ? sanitizeHttpsUrl(body.avatarUrl, 500) : null;
    if (body.avatarUrl !== void 0 && body.avatarUrl !== null && String(body.avatarUrl).trim() !== "" && !safeAvatar) {
      ctx.fail(400, "Group avatar URL must be a valid HTTPS URL");
    }
    const created = ctx.checked(
      await ctx.db.from("chat_conversations").insert({
        organization_id: orgId,
        type: "group",
        name,
        description: description || null,
        avatar_url: safeAvatar,
        created_by: actorEmail
      }).select("*").single()
    );
    const memberRows = [
      { conversation_id: created.id, organization_id: orgId, employee_email: actorEmail, role: "owner" },
      ...[...validEmails].map((em) => ({
        conversation_id: created.id,
        organization_id: orgId,
        employee_email: em,
        role: "member"
      }))
    ];
    ctx.checked(await ctx.db.from("chat_conversation_members").insert(memberRows));
    await recordChatAudit(ctx, orgId, actorEmail, "group_created", "chat_conversation", created.id, { members: memberRows.length });
    return { conversation: created };
  }
  if (operation === "update_group") {
    const conversationId = String(body.conversationId ?? "");
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    if (conv.type !== "group") ctx.fail(400, "Not a group conversation");
    if (member.role !== "owner" && member.role !== "admin") ctx.fail(403, "Only group admins can update group info");
    if (body.deleteGroup === true) {
      if (member.role !== "owner") ctx.fail(403, "Only the group owner can delete the group");
      await deleteConversationStorageFiles(ctx, orgId, conversationId);
      ctx.checked(await ctx.db.from("chat_conversations").delete().eq("id", conversationId).eq("organization_id", orgId));
      await recordChatAudit(ctx, orgId, actorEmail, "group_deleted", "chat_conversation", conversationId, { name: conv.name });
      return { ok: true, deleted: true };
    }
    const patch = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
    if (typeof body.name === "string") {
      const clean = sanitizeChatContent(body.name).slice(0, 100);
      if (!clean) ctx.fail(400, "Group name cannot be empty");
      patch.name = clean;
    }
    if (typeof body.description === "string") {
      patch.description = sanitizeChatContent(body.description).slice(0, 400) || null;
    }
    if (typeof body.archived === "boolean") {
      patch.archived_at = body.archived ? (/* @__PURE__ */ new Date()).toISOString() : null;
    }
    const oldAvatar = String(conv.avatar_url ?? "");
    if (body.removeAvatar === true) patch.avatar_url = null;
    const updated = ctx.checked(
      await ctx.db.from("chat_conversations").update(patch).eq("id", conversationId).eq("organization_id", orgId).select("*").single()
    );
    if (body.removeAvatar === true && oldAvatar.startsWith("storage:")) await removeStoredFiles(ctx, [oldAvatar.slice(8)]);
    if (typeof body.archived === "boolean") {
      await recordChatAudit(ctx, orgId, actorEmail, body.archived ? "group_archived" : "group_unarchived", "chat_conversation", conversationId);
    }
    return { conversation: publicConversation(updated) };
  }
  if (operation === "get_group_avatars") {
    const ids = [...new Set((Array.isArray(body.conversationIds) ? body.conversationIds : []).map(String))].filter((id) => UUID_RE4.test(id)).slice(0, 50);
    if (!ids.length) return { avatars: {} };
    const mine = ctx.checked(
      await ctx.db.from("chat_conversation_members").select("conversation_id").in("conversation_id", ids).eq("organization_id", orgId).eq("employee_email", actorEmail).is("removed_at", null)
    ) ?? [];
    if (!mine.length) return { avatars: {} };
    const convs = ctx.checked(
      await ctx.db.from("chat_conversations").select("id,avatar_url").in("id", mine.map((m) => m.conversation_id)).eq("organization_id", orgId)
    ) ?? [];
    const stored = convs.filter((c) => c.avatar_url?.startsWith("storage:"));
    const signed = await signAttachmentUrlsBatch(ctx, stored.map((c) => c.avatar_url.slice(8)));
    return { avatars: Object.fromEntries(stored.map((c) => [c.id, signed.get(c.avatar_url.slice(8)) ?? null])) };
  }
  if (operation === "manage_group_member") {
    const conversationId = String(body.conversationId ?? "");
    const actionType = String(body.memberAction ?? "");
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    if (conv.type !== "group") ctx.fail(400, "Not a group conversation");
    if (actionType === "leave") {
      if (member.role === "owner") {
        const others = ctx.checked(
          await ctx.db.from("chat_conversation_members").select("employee_email").eq("conversation_id", conversationId).eq("organization_id", orgId).neq("employee_email", actorEmail).is("removed_at", null).limit(1)
        ) ?? [];
        if (others.length > 0) {
          ctx.fail(400, "Transfer group ownership before leaving");
        }
      }
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ removed_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail)
      );
      await cleanupUserCalls(ctx, orgId, actorEmail, conversationId);
      return { ok: true };
    }
    if (member.role !== "owner" && member.role !== "admin") {
      ctx.fail(403, "Only group admins can manage members");
    }
    const rawTarget = String(body.targetEmail ?? body.targetEmployeeId ?? "").trim();
    const { byEmail } = await loadOrgUsersMap(ctx, orgId);
    const target = byEmail.get(normEmail2(rawTarget)) ?? [...byEmail.values()].find((u) => u.user_id === rawTarget);
    if (!target || target.status !== "active") {
      ctx.fail(403, "Target employee not found in your organisation");
    }
    const auditMember = (action, metadata = {}) => recordChatAudit(ctx, orgId, actorEmail, action, "chat_conversation", conversationId, { employee: target.email, ...metadata });
    if (actionType === "add") {
      if (conv.archived_at) ctx.fail(403, "This conversation is archived");
      if (!canReceiveChat(target, await loadChatDisabledEmails(ctx, orgId))) {
        ctx.fail(403, "This employee does not have chat access");
      }
      const current = ctx.checked(
        await ctx.db.from("chat_conversation_members").select("id").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email).is("removed_at", null).maybeSingle()
      );
      if (current) return { ok: true };
      ctx.checked(
        await ctx.db.from("chat_conversation_members").upsert(
          {
            conversation_id: conversationId,
            organization_id: orgId,
            employee_email: target.email,
            role: "member",
            joined_at: (/* @__PURE__ */ new Date()).toISOString(),
            removed_at: null,
            last_read_at: null,
            mark_unread: false
          },
          { onConflict: "conversation_id,employee_email" }
        )
      );
      await auditMember("group_member_added");
      return { ok: true };
    }
    if (actionType === "remove") {
      const targetMem = ctx.checked(
        await ctx.db.from("chat_conversation_members").select("role").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email).maybeSingle()
      );
      if (targetMem?.role === "owner") ctx.fail(403, "Cannot remove the group owner");
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ removed_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email)
      );
      await cleanupUserCalls(ctx, orgId, target.email, conversationId);
      await auditMember("group_member_removed");
      return { ok: true };
    }
    if (actionType === "set_role") {
      const nextRole = body.role === "admin" ? "admin" : "member";
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ role: nextRole }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email).is("removed_at", null).neq("role", "owner")
      );
      await auditMember("group_role_changed", { role: nextRole });
      return { ok: true };
    }
    if (actionType === "transfer_owner") {
      if (member.role !== "owner") ctx.fail(403, "Only the group owner can transfer ownership");
      const targetMem = ctx.checked(
        await ctx.db.from("chat_conversation_members").select("id").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email).is("removed_at", null).maybeSingle()
      );
      if (!targetMem) ctx.fail(400, "Target employee must be an active member of the group");
      if (target.email === actorEmail) ctx.fail(400, "You already own this group");
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ role: "owner" }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", target.email).is("removed_at", null)
      );
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ role: "admin" }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail)
      );
      await auditMember("group_ownership_transferred");
      return { ok: true };
    }
    ctx.fail(400, "Invalid member action");
  }
  if (operation === "list_messages") {
    const conversationId = String(body.conversationId ?? "");
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 100);
    const before = typeof body.before === "string" && body.before ? body.before : null;
    let q = ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(limit);
    if (conv.type === "group" && member.role !== "owner" && member.joined_at) {
      q = q.gte("created_at", String(member.joined_at));
    }
    if (before) q = q.lt("created_at", before);
    const rawMessages = (ctx.checked(await q) ?? []).reverse();
    return {
      messages: await enrichMessages(ctx, orgId, rawMessages, historyCutoff(conv, member)),
      hasMore: rawMessages.length === limit
    };
  }
  if (operation === "list_pinned_messages") {
    const conversationId = String(body.conversationId ?? "");
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    const cutoff = historyCutoff(conv, member);
    let q = ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("is_pinned", true).is("deleted_at", null).order("created_at", { ascending: false }).limit(50);
    if (cutoff) q = q.gte("created_at", cutoff);
    const rows = ctx.checked(await q) ?? [];
    return { messages: await enrichMessages(ctx, orgId, rows, cutoff) };
  }
  if (operation === "search_messages" || operation === "list_shared_files") {
    const query = String(body.query ?? "").trim().slice(0, 100);
    if (operation === "search_messages" && query.length < 2) ctx.fail(400, "Type at least 2 characters to search");
    const limit = Math.min(Math.max(Math.floor(Number(body.limit ?? 40)) || 40, 1), 100);
    let memberQuery = ctx.db.from("chat_conversation_members").select("*").eq("employee_email", actorEmail).eq("organization_id", orgId).is("removed_at", null);
    if (body.conversationId !== void 0) {
      await requireActiveMembership(ctx, orgId, actorEmail, String(body.conversationId));
      memberQuery = memberQuery.eq("conversation_id", String(body.conversationId));
    }
    const memberships = ctx.checked(await memberQuery) ?? [];
    if (!memberships.length) return { results: [], hasMore: false };
    const convs = (ctx.checked(
      await ctx.db.from("chat_conversations").select("id,type,name,direct_pair_key").in("id", memberships.map((m) => String(m.conversation_id))).eq("organization_id", orgId)
    ) ?? []).filter((c) => !(c.type === "direct" && String(c.direct_pair_key ?? "").startsWith(`deleted:${actorEmail}:`)));
    if (!convs.length) return { results: [], hasMore: false };
    const memberByConv = new Map(memberships.map((m) => [String(m.conversation_id), m]));
    const convById = new Map(convs.map((c) => [String(c.id), c]));
    const visible = (conversationId, createdAt) => {
      const conv = convById.get(conversationId);
      if (!conv) return false;
      const cutoff = historyCutoff(conv, memberByConv.get(conversationId));
      return !cutoff || compareIsoTimestamps(createdAt, cutoff) >= 0;
    };
    const files = operation === "list_shared_files";
    const table = files ? "chat_message_attachments" : "chat_messages";
    const found = [];
    let before = typeof body.before === "string" && Number.isFinite(Date.parse(body.before)) ? body.before : null;
    let exhausted = false;
    for (let page = 0; page < 6 && found.length < limit && !exhausted; page++) {
      let q = ctx.db.from(table).select("*").in("conversation_id", [...convById.keys()]).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(100);
      if (!files) q = q.is("deleted_at", null).ilike("content", `%${escapeLike(sanitizeChatContent(query))}%`);
      else if (query) q = q.ilike("file_name", `%${escapeLike(query)}%`);
      if (before) q = q.lt("created_at", before);
      const rows = ctx.checked(await q) ?? [];
      exhausted = rows.length < 100;
      if (rows.length) before = String(rows[rows.length - 1].created_at);
      found.push(...rows.filter((r) => visible(String(r.conversation_id), String(r.created_at))));
    }
    const hasMore = found.length > limit || !exhausted;
    let results = found.slice(0, limit);
    const { byEmail } = await loadOrgUsersMap(ctx, orgId);
    const nameOf = (email) => byEmail.get(normEmail2(String(email)))?.name ?? String(email);
    if (!files) {
      return {
        hasMore,
        results: results.map((m) => ({
          id: m.id,
          conversation_id: m.conversation_id,
          content: m.content,
          message_type: m.message_type,
          created_at: m.created_at,
          sender_id: normEmail2(String(m.sender_email)),
          sender_name: nameOf(m.sender_email)
        }))
      };
    }
    const parentIds = [...new Set(results.map((a) => String(a.message_id)))];
    const live = new Set(parentIds.length === 0 ? [] : (ctx.checked(
      await ctx.db.from("chat_messages").select("id").in("id", parentIds).eq("organization_id", orgId).is("deleted_at", null)
    ) ?? []).map((m) => m.id));
    results = results.filter((a) => live.has(String(a.message_id)));
    const signed = await signAttachmentUrlsBatch(
      ctx,
      results.filter((a) => String(a.mime_type).startsWith("image/")).map((a) => String(a.storage_path))
    );
    return {
      hasMore,
      results: results.map((a) => ({
        ...a,
        uploader_id: normEmail2(String(a.uploader_email)),
        uploader_name: nameOf(a.uploader_email),
        signed_url: signed.get(String(a.storage_path)) ?? null
      }))
    };
  }
  async function touchConversation(conversationId, createdAt, preview) {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    ctx.checked(
      await ctx.db.from("chat_conversations").update({ last_message_at: createdAt, last_message_preview: preview.slice(0, 120), updated_at: nowIso }).eq("id", conversationId).eq("organization_id", orgId)
    );
    await Promise.all([
      ctx.db.from("chat_conversation_members").update({ last_read_at: createdAt, mark_unread: false }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail),
      ctx.db.from("chat_user_presence").upsert({
        employee_email: actorEmail,
        organization_id: orgId,
        status: "online",
        last_seen_at: nowIso,
        typing_conversation_id: null,
        typing_at: null
      })
    ]);
  }
  async function assertMessageRate() {
    const recent = await ctx.db.from("chat_messages").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("sender_email", actorEmail).gte("created_at", new Date(Date.now() - 6e4).toISOString());
    if ((recent.count ?? 0) >= 40) ctx.fail(429, "Too many messages sent. Please wait a moment.");
  }
  if (operation === "forward_message") {
    const { msg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId);
    if (msg.deleted_at) ctx.fail(404, "Message not found");
    const targetId = String(body.conversationId ?? "");
    const { conv: target } = await requireActiveMembership(ctx, orgId, actorEmail, targetId);
    if (target.archived_at) ctx.fail(403, "This conversation is archived");
    const clientMessageId = String(body.clientMessageId ?? "").trim().slice(0, 128) || crypto.randomUUID();
    const findExisting = async () => ctx.checked(
      await ctx.db.from("chat_messages").select("*").eq("conversation_id", targetId).eq("organization_id", orgId).eq("sender_email", actorEmail).eq("client_message_id", clientMessageId).maybeSingle()
    );
    const already = await findExisting();
    if (already) return { idempotent: true, message: (await enrichMessages(ctx, orgId, [already], null))[0] };
    await assertMessageRate();
    const sources = ctx.checked(
      await ctx.db.from("chat_message_attachments").select("*").eq("message_id", msg.id).eq("organization_id", orgId)
    ) ?? [];
    const copies = [];
    if (sources.length) {
      assertFileSharingAllowed(ctx, orgSettings, myPerms);
      for (const a of sources) {
        const path4 = `organizations/${encodeURIComponent(orgId)}/conversations/${targetId}/${crypto.randomUUID()}_${sanitizeFileName(String(a.file_name))}`;
        const copied = await ctx.db.storage.from(CHAT_BUCKET).copy(String(a.storage_path), path4);
        if (copied.error) {
          await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)));
          ctx.fail(502, "Could not copy the attached file. Please try again.");
        }
        copies.push({
          conversation_id: targetId,
          organization_id: orgId,
          uploader_email: actorEmail,
          file_name: a.file_name,
          file_size: a.file_size,
          mime_type: a.mime_type,
          file_ext: a.file_ext,
          storage_path: path4
        });
      }
    }
    const res = await ctx.db.from("chat_messages").insert({
      conversation_id: targetId,
      organization_id: orgId,
      sender_email: actorEmail,
      client_message_id: clientMessageId,
      content: msg.content,
      message_type: copies.length ? "file" : "text",
      forwarded_from_id: msg.id
    }).select("*").single();
    if (res.error) {
      await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)));
      const raced = res.error.code === "23505" ? await findExisting() : null;
      if (raced) return { idempotent: true, message: (await enrichMessages(ctx, orgId, [raced], null))[0] };
    }
    const created = ctx.checked(res);
    if (copies.length) {
      const attached = await ctx.db.from("chat_message_attachments").insert(copies.map((c) => ({ ...c, message_id: created.id })));
      if (attached.error) {
        await removeStoredFiles(ctx, copies.map((c) => String(c.storage_path)));
        await ctx.db.from("chat_messages").delete().eq("id", created.id).eq("organization_id", orgId);
        ctx.checked(attached);
      }
    }
    await touchConversation(targetId, String(created.created_at), formatMessagePreview(String(msg.content), String(created.message_type)));
    return { message: (await enrichMessages(ctx, orgId, [created], null))[0] };
  }
  if (operation === "send_message") {
    const conversationId = String(body.conversationId ?? "");
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    const clientMessageId = typeof body.clientMessageId === "string" && body.clientMessageId.trim() ? body.clientMessageId.trim().slice(0, 128) : crypto.randomUUID();
    const content = sanitizeChatContent(String(body.content ?? "")).slice(0, 4e3);
    if (!content) ctx.fail(400, "Message cannot be empty");
    const messageType = body.messageType === "announcement" && conv.type === "group" ? "announcement" : "text";
    if (messageType === "announcement" && member.role !== "owner" && member.role !== "admin") {
      ctx.fail(403, "Only group admins can post announcements");
    }
    const existingByClientId = ctx.checked(
      await ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("sender_email", actorEmail).eq("client_message_id", clientMessageId).maybeSingle()
    );
    if (existingByClientId) {
      return {
        idempotent: true,
        message: { ...existingByClientId, sender_id: actorEmail, attachments: [], reactions: [], receipts: [] }
      };
    }
    await assertMessageRate();
    let replyToId = null;
    if (typeof body.replyToId === "string" && UUID_RE4.test(body.replyToId)) {
      const replyTarget = ctx.checked(
        await ctx.db.from("chat_messages").select("id,created_at").eq("id", body.replyToId).eq("conversation_id", conversationId).eq("organization_id", orgId).maybeSingle()
      );
      const cutoff = historyCutoff(conv, member);
      if (replyTarget && (!cutoff || compareIsoTimestamps(String(replyTarget.created_at), cutoff) >= 0)) replyToId = replyTarget.id;
    }
    let forwardedFromId = null;
    if (typeof body.forwardedFromId === "string" && UUID_RE4.test(body.forwardedFromId)) {
      const { msg: srcMsg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.forwardedFromId);
      forwardedFromId = String(srcMsg.id);
    }
    const explicitMentions = Array.isArray(body.mentions) ? body.mentions.map((x) => normEmail2(String(x))).slice(0, 50) : [];
    let mentions = explicitMentions;
    if (content.includes("@") || explicitMentions.length > 0) {
      const [convMembersRows, { byEmail }] = await Promise.all([
        ctx.db.from("chat_conversation_members").select("employee_email").eq("conversation_id", conversationId).eq("organization_id", orgId).is("removed_at", null),
        loadOrgUsersMap(ctx, orgId)
      ]);
      const convMembers = (ctx.checked(convMembersRows) ?? []).map((m) => {
        const em = normEmail2(m.employee_email);
        return { email: em, name: byEmail.get(em)?.name ?? em };
      });
      const memberEmails = new Set(convMembers.map((m) => m.email));
      mentions = extractMentionsFromContent(
        content,
        convMembers,
        actorEmail,
        conv.type === "group",
        explicitMentions.filter((em) => memberEmails.has(em))
      );
    }
    const insertRes = await ctx.db.from("chat_messages").insert({
      conversation_id: conversationId,
      organization_id: orgId,
      sender_email: actorEmail,
      client_message_id: clientMessageId,
      content,
      message_type: messageType,
      reply_to_id: replyToId,
      forwarded_from_id: forwardedFromId,
      mentions,
      is_announcement: messageType === "announcement"
    }).select("*").single();
    if (insertRes.error?.code === "23505") {
      const existing = ctx.checked(
        await ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("sender_email", actorEmail).eq("client_message_id", clientMessageId).maybeSingle()
      );
      if (existing) {
        return {
          idempotent: true,
          message: { ...existing, sender_id: actorEmail, attachments: [], reactions: [], receipts: [] }
        };
      }
    }
    const inserted = ctx.checked(insertRes);
    await touchConversation(conversationId, String(inserted.created_at ?? (/* @__PURE__ */ new Date()).toISOString()), content);
    return {
      message: {
        ...inserted,
        sender_id: actorEmail,
        attachments: [],
        reactions: [],
        receipts: []
      }
    };
  }
  if (operation === "edit_message") {
    const messageId = String(body.messageId ?? "");
    if (!UUID_RE4.test(messageId)) ctx.fail(400, "Invalid message ID");
    const content = sanitizeChatContent(String(body.content ?? "")).slice(0, 4e3);
    if (!content) ctx.fail(400, "Message cannot be empty");
    const existing = ctx.checked(
      await ctx.db.from("chat_messages").select("id,conversation_id,sender_email,deleted_at").eq("id", messageId).eq("organization_id", orgId).maybeSingle()
    );
    if (!existing || normEmail2(String(existing.sender_email)) !== actorEmail) {
      ctx.fail(403, "You can only edit your own messages");
    }
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, String(existing.conversation_id));
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    if (existing.deleted_at) ctx.fail(400, "Cannot edit a deleted message");
    const updated = ctx.checked(
      await ctx.db.from("chat_messages").update({ content, edited_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", messageId).eq("organization_id", orgId).select("*").single()
    );
    await refreshConversationPreview(ctx, orgId, String(existing.conversation_id));
    return { message: { ...updated, sender_id: actorEmail } };
  }
  if (operation === "delete_message") {
    const { msg, conv, member } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId);
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    const isOwn = normEmail2(String(msg.sender_email)) === actorEmail;
    if (!isOwn && member.role !== "owner" && member.role !== "admin") {
      ctx.fail(403, "You do not have permission to delete this message");
    }
    if (msg.deleted_at) return { message: msg };
    const updated = ctx.checked(
      await ctx.db.from("chat_messages").update({ deleted_at: (/* @__PURE__ */ new Date()).toISOString(), content: "", is_pinned: false }).eq("id", msg.id).eq("organization_id", orgId).select("*").single()
    );
    await removeMessageAttachments(ctx, orgId, String(msg.id));
    await refreshConversationPreview(ctx, orgId, String(msg.conversation_id));
    if (!isOwn) {
      await recordChatAudit(ctx, orgId, actorEmail, "group_message_deleted_by_admin", "chat_message", String(msg.id), {
        conversation_id: msg.conversation_id,
        sender: msg.sender_email
      });
    }
    return { message: updated };
  }
  if (operation === "toggle_reaction") {
    const messageId = String(body.messageId ?? "");
    const emoji = String(body.emoji ?? "").trim();
    if (!emoji || emoji.length > 16 || !/^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f]+$/u.test(emoji) || /^[0-9#*]+$/.test(emoji)) {
      ctx.fail(400, "Invalid reaction");
    }
    const { msg, conv } = await requireVisibleMessage(ctx, orgId, actorEmail, messageId);
    if (msg.deleted_at) ctx.fail(404, "Message not found");
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    const existing = ctx.checked(
      await ctx.db.from("chat_message_reactions").select("id").eq("message_id", messageId).eq("organization_id", orgId).eq("employee_email", actorEmail).eq("emoji", emoji).maybeSingle()
    );
    if (existing) {
      ctx.checked(
        await ctx.db.from("chat_message_reactions").delete().eq("id", existing.id).eq("organization_id", orgId)
      );
      return { added: false };
    }
    const inserted = await ctx.db.from("chat_message_reactions").insert({
      message_id: messageId,
      organization_id: orgId,
      employee_email: actorEmail,
      emoji
    });
    if (inserted.error?.code !== "23505") ctx.checked(inserted);
    return { added: true };
  }
  if (operation === "toggle_pin_message") {
    const { msg, conv } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId);
    if (msg.deleted_at) ctx.fail(404, "Message not found");
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    const updated = ctx.checked(
      await ctx.db.from("chat_messages").update({ is_pinned: typeof body.pinned === "boolean" ? body.pinned : !msg.is_pinned }).eq("id", msg.id).eq("organization_id", orgId).select("*").single()
    );
    return { message: updated };
  }
  async function writeReceipts(messages, read) {
    if (!messages.length) return;
    const existing = ctx.checked(
      await ctx.db.from("chat_message_receipts").select("message_id,delivered_at,read_at").in("message_id", messages.map((m) => m.id)).eq("organization_id", orgId).eq("employee_email", actorEmail)
    ) ?? [];
    const known = new Map(existing.map((r) => [r.message_id, r]));
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const rows = messages.filter((m) => read ? !known.get(m.id)?.read_at : !known.has(m.id)).map((m) => ({
      message_id: m.id,
      organization_id: orgId,
      employee_email: actorEmail,
      delivered_at: known.get(m.id)?.delivered_at ?? nowIso,
      ...read ? { read_at: nowIso } : {}
    }));
    if (rows.length) {
      ctx.checked(await ctx.db.from("chat_message_receipts").upsert(rows, { onConflict: "message_id,employee_email", ignoreDuplicates: !read }));
    }
  }
  if (operation === "mark_read") {
    const conversationId = String(body.conversationId ?? "");
    const { member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const recentMsgs = ctx.checked(
      await ctx.db.from("chat_messages").select("id,sender_email,created_at").eq("conversation_id", conversationId).eq("organization_id", orgId).is("deleted_at", null).order("created_at", { ascending: false }).limit(100)
    ) ?? [];
    const latestDbAt = recentMsgs[0]?.created_at ?? null;
    const requestedUpTo = typeof body.upToCreatedAt === "string" && Number.isFinite(Date.parse(body.upToCreatedAt)) ? body.upToCreatedAt : null;
    let candidateReadAt;
    if (requestedUpTo) {
      candidateReadAt = latestDbAt && compareIsoTimestamps(requestedUpTo, latestDbAt) > 0 ? latestDbAt : requestedUpTo;
    } else {
      candidateReadAt = latestDbAt ?? nowIso;
    }
    const existingReadAt = member.last_read_at ? String(member.last_read_at) : null;
    const finalReadAt = existingReadAt && compareIsoTimestamps(existingReadAt, candidateReadAt) > 0 ? existingReadAt : candidateReadAt;
    if (finalReadAt !== existingReadAt || member.mark_unread) {
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update({ last_read_at: finalReadAt, mark_unread: false }).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail)
      );
    }
    await writeReceipts(
      recentMsgs.filter((m) => normEmail2(m.sender_email) !== actorEmail && compareIsoTimestamps(m.created_at, finalReadAt) <= 0),
      true
    );
    return { ok: true, last_read_at: finalReadAt };
  }
  if (operation === "mark_delivered") {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 30);
    for (const item of items) {
      const conversationId = String(item?.conversationId ?? "");
      const upTo = String(item?.upToCreatedAt ?? "");
      if (!UUID_RE4.test(conversationId) || !Number.isFinite(Date.parse(upTo))) continue;
      const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
      const cutoff = historyCutoff(conv, member);
      const rows = ctx.checked(
        await ctx.db.from("chat_messages").select("id,sender_email,created_at").eq("conversation_id", conversationId).eq("organization_id", orgId).is("deleted_at", null).order("created_at", { ascending: false }).limit(100)
      ) ?? [];
      await writeReceipts(rows.filter((m) => normEmail2(m.sender_email) !== actorEmail && compareIsoTimestamps(m.created_at, upTo) <= 0 && (!cutoff || compareIsoTimestamps(m.created_at, cutoff) >= 0)), false);
    }
    return { ok: true };
  }
  if (operation === "update_conversation_prefs") {
    const conversationId = String(body.conversationId ?? "");
    await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    const patch = {};
    if (typeof body.muted === "boolean") {
      patch.muted_until = body.muted ? new Date(Date.now() + 365 * 864e5).toISOString() : null;
    }
    if (typeof body.pinned === "boolean") {
      patch.pinned_at = body.pinned ? (/* @__PURE__ */ new Date()).toISOString() : null;
    }
    if (typeof body.markUnread === "boolean") {
      patch.mark_unread = body.markUnread;
    }
    if (body.notificationPref === "all" || body.notificationPref === "mentions" || body.notificationPref === "none") {
      patch.notification_pref = body.notificationPref;
    }
    if (Object.keys(patch).length > 0) {
      ctx.checked(
        await ctx.db.from("chat_conversation_members").update(patch).eq("conversation_id", conversationId).eq("organization_id", orgId).eq("employee_email", actorEmail)
      );
    }
    return { ok: true };
  }
  if (operation === "update_presence") {
    const status = body.status === "online" || body.status === "away" ? body.status : "offline";
    const typingConv = await resolveVerifiedTypingConversationId(
      ctx,
      orgId,
      actorEmail,
      body.typingConversationId
    );
    await ctx.db.from("chat_user_presence").upsert({
      employee_email: actorEmail,
      organization_id: orgId,
      status,
      last_seen_at: (/* @__PURE__ */ new Date()).toISOString(),
      typing_conversation_id: typingConv,
      typing_at: typingConv ? (/* @__PURE__ */ new Date()).toISOString() : null
    });
    return { ok: true };
  }
  if (operation === "update_notification_prefs") {
    const next = {
      employee_email: actorEmail,
      organization_id: orgId,
      chat_enabled: myPerms.chat_enabled,
      can_create_groups: myPerms.can_create_groups,
      can_share_files: myPerms.can_share_files,
      can_make_calls: myPerms.can_make_calls !== false,
      dnd_enabled: typeof body.dnd_enabled === "boolean" ? body.dnd_enabled : myPerms.dnd_enabled,
      show_previews: typeof body.show_previews === "boolean" ? body.show_previews : myPerms.show_previews,
      sound_enabled: typeof body.sound_enabled === "boolean" ? body.sound_enabled : myPerms.sound_enabled,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    ctx.checked(await ctx.db.from("chat_employee_permissions").upsert(next));
    return { permissions: next };
  }
  if (operation === "create_upload" || operation === "complete_upload" || operation === "cancel_upload") {
    return handleChatFileOperation(
      {
        ctx,
        orgId,
        actorEmail,
        orgSettings,
        myPerms,
        requireActiveMembership,
        touchConversation,
        sanitizeContent: sanitizeChatContent,
        signUrl: signAttachmentUrl
      },
      operation,
      body
    );
  }
  if (operation === "upload_attachment") {
    assertFileSharingAllowed(ctx, orgSettings, myPerms);
    const conversationId = String(body.conversationId ?? "");
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId);
    if (conv.archived_at) ctx.fail(403, "This conversation is archived");
    const oneMinuteAgo = new Date(Date.now() - 6e4).toISOString();
    const recentUploadRes = await ctx.db.from("chat_message_attachments").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("uploader_email", actorEmail).gte("created_at", oneMinuteAgo);
    if ((recentUploadRes.count ?? 0) >= 15) {
      ctx.fail(429, "Too many files uploaded. Please wait a moment.");
    }
    const rawFileName = String(body.fileName ?? "").trim();
    const mimeType = String(body.mimeType ?? "application/octet-stream").trim().toLowerCase();
    const base64 = typeof body.fileBase64 === "string" ? body.fileBase64 : "";
    if (!rawFileName || !base64) ctx.fail(400, "File name and content are required");
    let bytes;
    try {
      bytes = decodeBase64(base64);
    } catch {
      return ctx.fail(400, "Invalid file encoding");
    }
    const declared = checkDeclaredFile(
      { fileName: rawFileName, mimeType, size: bytes.length },
      { allowedTypes: orgSettings.allowed_file_types, maxBytes: Number(orgSettings.max_file_size_bytes ?? 26214400) }
    );
    if (!declared.ok) return ctx.fail(declared.status, declared.error);
    const { ext, displayName: safeName } = declared;
    const contentErr = await validateFileContent(ext, bytes.length, async (start, end) => bytes.subarray(start, end));
    if (contentErr) ctx.fail(400, contentErr);
    const clientMessageId = typeof body.clientMessageId === "string" && body.clientMessageId.trim() ? body.clientMessageId.trim().slice(0, 128) : crypto.randomUUID();
    const caption = sanitizeChatContent(String(body.caption ?? "")).slice(0, 1e3);
    const returnExistingIdempotent = async (existingMsg) => {
      const existingAtts = ctx.checked(
        await ctx.db.from("chat_message_attachments").select("*").eq("message_id", existingMsg.id).eq("organization_id", orgId)
      ) ?? [];
      const signedMap = await signAttachmentUrlsBatch(
        ctx,
        existingAtts.map((a) => String(a.storage_path))
      );
      return {
        idempotent: true,
        message: {
          ...existingMsg,
          sender_id: actorEmail,
          attachments: existingAtts.map((a) => ({
            ...a,
            uploader_id: normEmail2(String(a.uploader_email)),
            signed_url: signedMap.get(String(a.storage_path)) ?? null
          })),
          reactions: [],
          receipts: []
        }
      };
    };
    const msgInsertRes = await ctx.db.from("chat_messages").insert({
      conversation_id: conversationId,
      organization_id: orgId,
      sender_email: actorEmail,
      client_message_id: clientMessageId,
      content: caption || safeName,
      message_type: "file"
    }).select("*").single();
    if (msgInsertRes.error?.code === "23505") {
      const existingUploadMsg = ctx.checked(
        await ctx.db.from("chat_messages").select("*").eq("conversation_id", conversationId).eq("organization_id", orgId).eq("sender_email", actorEmail).eq("client_message_id", clientMessageId).maybeSingle()
      );
      if (existingUploadMsg) return returnExistingIdempotent(existingUploadMsg);
    }
    const msg = ctx.checked(msgInsertRes);
    const storagePath = `organizations/${encodeURIComponent(orgId)}/conversations/${conversationId}/${crypto.randomUUID()}_${sanitizeFileName(safeName)}`;
    const upload = await ctx.db.storage.from("chat-attachments").upload(storagePath, bytes, {
      contentType: mimeType,
      upsert: false
    });
    if (upload.error) {
      await ctx.db.from("chat_messages").delete().eq("id", msg.id).eq("organization_id", orgId);
      ctx.fail(500, "Attachment storage upload failed");
    }
    let attachment;
    try {
      attachment = ctx.checked(
        await ctx.db.from("chat_message_attachments").insert({
          message_id: msg.id,
          conversation_id: conversationId,
          organization_id: orgId,
          uploader_email: actorEmail,
          file_name: safeName,
          file_size: bytes.length,
          mime_type: mimeType,
          file_ext: ext,
          storage_path: storagePath
        }).select("*").single()
      );
    } catch (err) {
      await ctx.db.storage.from("chat-attachments").remove([storagePath]).catch(() => void 0);
      await ctx.db.from("chat_messages").delete().eq("id", msg.id).eq("organization_id", orgId);
      throw err;
    }
    await touchConversation(conversationId, String(msg.created_at ?? (/* @__PURE__ */ new Date()).toISOString()), `Shared file: ${safeName}`);
    const signedUrl = await signAttachmentUrl(ctx, storagePath);
    return {
      message: {
        ...msg,
        sender_id: actorEmail,
        attachments: [{ ...attachment, uploader_id: actorEmail, signed_url: signedUrl }],
        reactions: [],
        receipts: []
      }
    };
  }
  if (operation === "get_attachment_url") {
    const attachmentId = String(body.attachmentId ?? "");
    if (!UUID_RE4.test(attachmentId)) ctx.fail(400, "Invalid attachment ID");
    const att = ctx.checked(
      await ctx.db.from("chat_message_attachments").select("*").eq("id", attachmentId).eq("organization_id", orgId).maybeSingle()
    );
    if (!att) ctx.fail(403, "Attachment not found in your organisation");
    const { msg: parentMsg } = await requireVisibleMessage(ctx, orgId, actorEmail, att.message_id);
    if (parentMsg.deleted_at) ctx.fail(404, "Attachment is no longer available");
    const signedUrl = await signAttachmentUrl(ctx, String(att.storage_path));
    if (!signedUrl) ctx.fail(500, "Could not generate download link");
    return { signedUrl, fileName: att.file_name, mimeType: att.mime_type, fileSize: Number(att.file_size) };
  }
  if (operation === "report_message") {
    const reason = sanitizeChatContent(String(body.reason ?? "")).slice(0, 500);
    if (!reason) ctx.fail(400, "Message ID and reason are required");
    const { msg } = await requireVisibleMessage(ctx, orgId, actorEmail, body.messageId);
    if (msg.deleted_at) ctx.fail(404, "Message not found");
    if (normEmail2(String(msg.sender_email)) === actorEmail) ctx.fail(400, "You cannot report your own message");
    const open = ctx.checked(
      await ctx.db.from("chat_reported_messages").select("id").eq("message_id", msg.id).eq("organization_id", orgId).eq("reported_by", actorEmail).eq("status", "open").maybeSingle()
    );
    if (open) return { ok: true };
    const report = ctx.checked(
      await ctx.db.from("chat_reported_messages").insert({
        message_id: msg.id,
        conversation_id: msg.conversation_id,
        organization_id: orgId,
        reported_by: actorEmail,
        status: "open",
        reason,
        message_sender_email: msg.sender_email,
        // The text is shared with administrators only while the organisation has message review switched on
        message_snapshot: orgSettings.moderation_enabled ? msg.content : null
      }).select("id").single()
    );
    await recordChatAudit(ctx, orgId, actorEmail, "message_reported", "chat_reported_message", report.id);
    return { ok: true, contentShared: Boolean(orgSettings.moderation_enabled) };
  }
  ctx.fail(400, `Unknown chat operation: ${operation}`);
}
async function handleAdminChat(ctx, admin, orgId, body) {
  const adminEmail = normEmail2(admin.email);
  const operation = typeof body.operation === "string" ? body.operation.trim() : "overview";
  async function recordAudit(action, targetType, targetId, metadata = {}, required = false) {
    const written = await ctx.db.from("chat_audit_events").insert({
      organization_id: orgId,
      actor_email: adminEmail,
      action,
      target_type: targetType,
      target_id: targetId,
      metadata
    });
    if (required) ctx.checked(written);
    await ctx.adminAudit?.({
      actor_user_id: admin.user_id,
      actor_email: adminEmail,
      actor_role: admin.role,
      organization_id: orgId,
      action: `chat_${action}`,
      target_id: targetId,
      details: `${action} on ${targetType}:${targetId}`,
      metadata
    });
  }
  if (operation === "overview") {
    const [settings, { byEmail }, permsRows, groupRows, msgCountRes, attRows, reportsRows, auditRows] = await Promise.all([
      getOrgChatSettings(ctx, orgId),
      loadOrgUsersMap(ctx, orgId),
      ctx.db.from("chat_employee_permissions").select("*").eq("organization_id", orgId),
      ctx.db.from("chat_conversations").select("id,name,description,created_by,archived_at,last_message_at,created_at").eq("organization_id", orgId).eq("type", "group").order("created_at", { ascending: false }),
      ctx.db.from("chat_messages").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
      ctx.db.from("chat_message_attachments").select("id,file_name,file_size,file_ext,mime_type,uploader_email,conversation_id,created_at", { count: "exact" }).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(200),
      ctx.db.from("chat_reported_messages").select("*").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(100),
      ctx.db.from("chat_audit_events").select("*").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(50)
    ]);
    const permsMap = new Map(
      (ctx.checked(permsRows) ?? []).map((p) => [
        normEmail2(String(p.employee_email)),
        p
      ])
    );
    const groups = ctx.checked(groupRows) ?? [];
    const attachments = ctx.checked(attRows) ?? [];
    const reports = ctx.checked(reportsRows) ?? [];
    const auditEvents = ctx.checked(auditRows) ?? [];
    let memberCounts = {};
    if (groups.length > 0) {
      const groupIds = groups.map((g) => String(g.id));
      const mems = ctx.checked(
        await ctx.db.from("chat_conversation_members").select("conversation_id").in("conversation_id", groupIds).eq("organization_id", orgId).is("removed_at", null)
      ) ?? [];
      for (const m of mems) {
        memberCounts[m.conversation_id] = (memberCounts[m.conversation_id] ?? 0) + 1;
      }
    }
    const employees = [...byEmail.values()].map((u) => {
      const p = permsMap.get(u.email);
      return {
        ...u,
        chat_enabled: p ? Boolean(p.chat_enabled) : true,
        can_create_groups: p ? Boolean(p.can_create_groups) : true,
        can_share_files: p ? Boolean(p.can_share_files) : true,
        can_make_calls: p ? p.can_make_calls !== false : true
      };
    });
    let totalCalls = 0;
    let activeCalls = 0;
    try {
      const [allCallsRes, liveCallsRes] = await Promise.all([
        ctx.db.from("chat_calls").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
        ctx.db.from("chat_calls").select("id", { count: "exact", head: true }).eq("organization_id", orgId).in("status", ["ringing", "active"])
      ]);
      totalCalls = allCallsRes?.count ?? 0;
      activeCalls = liveCallsRes?.count ?? 0;
    } catch {
    }
    let totalStorageBytes = attachments.reduce((sum, a) => sum + Number(a.file_size ?? 0), 0);
    if (typeof ctx.db.rpc === "function") {
      const usage = await ctx.db.rpc("chat_storage_usage", { p_organization_id: orgId });
      const row = Array.isArray(usage.data) ? usage.data[0] : usage.data;
      if (!usage.error && row) totalStorageBytes = Number(row.total_bytes ?? 0);
    }
    return {
      settings,
      stats: {
        totalEmployees: employees.length,
        chatEnabledEmployees: employees.filter((e) => e.chat_enabled && e.status === "active").length,
        onlineEmployees: employees.filter((e) => e.presence === "online").length,
        totalGroups: groups.length,
        activeGroups: groups.filter((g) => !g.archived_at).length,
        totalMessages: msgCountRes.count ?? 0,
        totalAttachments: attRows.count ?? attachments.length,
        totalStorageBytes,
        openReports: reports.filter((r) => r.status === "open").length,
        totalCalls,
        activeCalls
      },
      employees,
      groups: groups.map((g) => ({
        ...g,
        created_by_name: byEmail.get(normEmail2(String(g.created_by ?? "")))?.name ?? g.created_by,
        member_count: memberCounts[String(g.id)] ?? 0
      })),
      sharedFiles: attachments.map((a) => ({
        ...a,
        uploader_name: byEmail.get(normEmail2(String(a.uploader_email)))?.name ?? String(a.uploader_email)
      })),
      // Message text never travels with the list; opening one report is a separate, audited action
      reports: reports.map(({ message_snapshot, ...r }) => ({
        ...r,
        reporter_name: byEmail.get(normEmail2(String(r.reported_by)))?.name ?? r.reported_by,
        has_content: Boolean(settings.moderation_enabled && message_snapshot)
      })),
      auditEvents
    };
  }
  if (operation === "update_settings") {
    const patch = body.settings && typeof body.settings === "object" ? body.settings : {};
    const current = await getOrgChatSettings(ctx, orgId);
    const allowedExts = Array.isArray(patch.allowed_file_types) ? patch.allowed_file_types.map((e) => String(e).toLowerCase().replace(/^\./, "").trim()).filter((e) => e && !BLOCKED_EXTS.has(e) && Object.hasOwn(ALLOWED_MIME_BY_EXT, e)) : current.allowed_file_types;
    const maxBytes = typeof patch.max_file_size_bytes === "number" && patch.max_file_size_bytes >= 1024 * 1024 && patch.max_file_size_bytes <= 100 * 1024 * 1024 ? Math.floor(patch.max_file_size_bytes) : current.max_file_size_bytes;
    const retentionDays = typeof patch.message_retention_days === "number" && patch.message_retention_days >= 1 && patch.message_retention_days <= 3650 ? Math.floor(patch.message_retention_days) : current.message_retention_days;
    const notificationPolicy = patch.notification_policy === "all" || patch.notification_policy === "mentions_only" || patch.notification_policy === "disabled" ? patch.notification_policy : current.notification_policy;
    const next = {
      organization_id: orgId,
      chat_enabled: typeof patch.chat_enabled === "boolean" ? patch.chat_enabled : current.chat_enabled,
      allow_group_creation: typeof patch.allow_group_creation === "boolean" ? patch.allow_group_creation : current.allow_group_creation,
      allow_file_sharing: typeof patch.allow_file_sharing === "boolean" ? patch.allow_file_sharing : current.allow_file_sharing,
      allow_calls: typeof patch.allow_calls === "boolean" ? patch.allow_calls : current.allow_calls !== false,
      allow_video_calls: typeof patch.allow_video_calls === "boolean" ? patch.allow_video_calls : current.allow_video_calls !== false,
      max_file_size_bytes: maxBytes,
      allowed_file_types: allowedExts,
      message_retention_days: retentionDays,
      allow_after_hours: typeof patch.allow_after_hours === "boolean" ? patch.allow_after_hours : current.allow_after_hours,
      notification_policy: notificationPolicy,
      moderation_enabled: typeof patch.moderation_enabled === "boolean" ? patch.moderation_enabled : current.moderation_enabled,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    const updated = ctx.checked(
      await ctx.db.from("chat_org_settings").upsert(next).select("*").single()
    );
    await recordAudit("update_settings", "chat_org_settings", orgId, next);
    return { settings: updated };
  }
  if (operation === "update_employee_permissions") {
    const email = normEmail2(String(body.employeeEmail ?? ""));
    if (!email) ctx.fail(400, "Employee email is required");
    const { byEmail } = await loadOrgUsersMap(ctx, orgId);
    if (!byEmail.has(email)) ctx.fail(403, "Employee does not belong to this organisation");
    const current = await getEmployeeChatPerms(ctx, orgId, email);
    const next = {
      employee_email: email,
      organization_id: orgId,
      chat_enabled: typeof body.chat_enabled === "boolean" ? body.chat_enabled : current.chat_enabled,
      can_create_groups: typeof body.can_create_groups === "boolean" ? body.can_create_groups : current.can_create_groups,
      can_share_files: typeof body.can_share_files === "boolean" ? body.can_share_files : current.can_share_files,
      can_make_calls: typeof body.can_make_calls === "boolean" ? body.can_make_calls : current.can_make_calls !== false,
      dnd_enabled: current.dnd_enabled,
      show_previews: current.show_previews,
      sound_enabled: current.sound_enabled,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    ctx.checked(await ctx.db.from("chat_employee_permissions").upsert(next));
    await recordAudit("update_employee_permissions", "employee", email, {
      chat_enabled: next.chat_enabled,
      can_create_groups: next.can_create_groups,
      can_share_files: next.can_share_files,
      can_make_calls: next.can_make_calls
    });
    return { permissions: next };
  }
  if (operation === "manage_group") {
    const groupId = String(body.groupId ?? "");
    const groupAction = String(body.groupAction ?? "");
    if (!UUID_RE4.test(groupId)) ctx.fail(400, "Invalid group ID");
    const existing = ctx.checked(
      await ctx.db.from("chat_conversations").select("id,name,type").eq("id", groupId).eq("organization_id", orgId).eq("type", "group").maybeSingle()
    );
    if (!existing) ctx.fail(404, "Group not found in this organisation");
    if (groupAction === "archive") {
      ctx.checked(
        await ctx.db.from("chat_conversations").update({ archived_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", groupId).eq("organization_id", orgId)
      );
      await recordAudit("archive_group", "chat_conversation", groupId, { name: existing.name });
      return { ok: true };
    }
    if (groupAction === "unarchive") {
      ctx.checked(
        await ctx.db.from("chat_conversations").update({ archived_at: null }).eq("id", groupId).eq("organization_id", orgId)
      );
      await recordAudit("unarchive_group", "chat_conversation", groupId, { name: existing.name });
      return { ok: true };
    }
    if (groupAction === "delete") {
      await deleteConversationStorageFiles(ctx, orgId, groupId);
      ctx.checked(
        await ctx.db.from("chat_conversations").delete().eq("id", groupId).eq("organization_id", orgId)
      );
      await recordAudit("delete_group", "chat_conversation", groupId, { name: existing.name });
      return { ok: true };
    }
    ctx.fail(400, "Invalid group action");
  }
  if (operation === "view_reported_message") {
    const settings = await getOrgChatSettings(ctx, orgId);
    if (!settings.moderation_enabled) ctx.fail(403, "Reported message review is switched off in Chat Settings");
    const reportId = String(body.reportId ?? "");
    if (!UUID_RE4.test(reportId)) ctx.fail(400, "Invalid report ID");
    const report = ctx.checked(
      await ctx.db.from("chat_reported_messages").select("*").eq("id", reportId).eq("organization_id", orgId).maybeSingle()
    );
    if (!report) ctx.fail(404, "Report not found");
    if (!report.message_snapshot) ctx.fail(404, "The text of this message was not shared, because review was off when it was reported");
    await recordAudit("view_reported_message", "chat_reported_message", reportId, { message_id: report.message_id }, true);
    const { byEmail } = await loadOrgUsersMap(ctx, orgId);
    const sender = normEmail2(String(report.message_sender_email ?? ""));
    return { content: report.message_snapshot, senderName: byEmail.get(sender)?.name ?? sender, reportedAt: report.created_at };
  }
  if (operation === "review_report") {
    const reportId = String(body.reportId ?? "");
    const nextStatus = body.status === "reviewed" || body.status === "dismissed" || body.status === "action_taken" ? body.status : null;
    if (!UUID_RE4.test(reportId) || !nextStatus) ctx.fail(400, "Invalid report review request");
    const report = ctx.checked(
      await ctx.db.from("chat_reported_messages").select("*").eq("id", reportId).eq("organization_id", orgId).maybeSingle()
    );
    if (!report) ctx.fail(404, "Report not found");
    ctx.checked(
      await ctx.db.from("chat_reported_messages").update({
        status: nextStatus,
        reviewed_by: adminEmail,
        reviewed_at: (/* @__PURE__ */ new Date()).toISOString()
      }).eq("id", reportId).eq("organization_id", orgId)
    );
    if (nextStatus === "action_taken" && body.deleteMessage === true) {
      ctx.checked(
        await ctx.db.from("chat_messages").update({ deleted_at: (/* @__PURE__ */ new Date()).toISOString(), content: "", is_pinned: false }).eq("id", report.message_id).eq("organization_id", orgId)
      );
      await removeMessageAttachments(ctx, orgId, String(report.message_id));
      await refreshConversationPreview(ctx, orgId, String(report.conversation_id));
    }
    await recordAudit("review_reported_message", "chat_reported_message", reportId, {
      status: nextStatus,
      deleteMessage: Boolean(body.deleteMessage)
    });
    return { ok: true };
  }
  ctx.fail(400, `Unknown admin chat operation: ${operation}`);
}

// supabase/functions/admin-api/index.ts
var encoder = new TextEncoder();
var hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
var digest = async (value) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
var random = (size) => hex(crypto.getRandomValues(new Uint8Array(size)));
function fail(status, message) {
  throw new Response(JSON.stringify({ error: message }), { status, headers: { "Content-Type": "application/json" } });
}
function checked(result) {
  if (result.error) throw new Error("Database operation failed");
  return result.data;
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function resolveOrgId(actor, requestedOrgId) {
  if (actor.role === "super_admin") {
    if (typeof requestedOrgId === "string" && requestedOrgId.trim()) return requestedOrgId.trim();
    return actor.organization_id || "org_001";
  }
  if (!actor.organization_id) fail(403, "No organization assigned");
  if (typeof requestedOrgId === "string" && requestedOrgId.trim() && requestedOrgId.trim() !== actor.organization_id) {
    fail(403, "Access denied");
  }
  return actor.organization_id;
}
function sanitizeHttpsUrl2(value, label, max = 500) {
  if (value === void 0 || value === null) return null;
  if (typeof value !== "string") fail(400, "Invalid " + label);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) fail(400, "Invalid " + label);
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") fail(400, label + " must use https://");
    return parsed.toString();
  } catch (err) {
    if (err instanceof Response) throw err;
    fail(400, "Invalid " + label);
  }
}
var userFields = "user_id,name,email,employee_code,department,role,status,is_hr,organization_id,last_login_at,created_at,updated_at";
function stringField(value, label, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max) fail(400, "Invalid " + label);
  return value.trim();
}
function passwordField(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 128) fail(400, "Password must contain 12\u2013128 characters");
  return value;
}
function dateField(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    fail(400, "Invalid date");
  }
  return value;
}
function timestampField(value, label) {
  const timestamp = Date.parse(stringField(value, label, 40));
  if (!Number.isFinite(timestamp)) fail(400, "Invalid " + label);
  return new Date(timestamp).toISOString();
}
function assertTimestampNearLocalDate(iso, localDate, label) {
  const tsMs = Date.parse(iso);
  const minMs = Date.parse(`${shiftDateStr(localDate, -1)}T00:00:00.000Z`);
  const maxMs = Date.parse(`${shiftDateStr(localDate, 2)}T23:59:59.999Z`);
  if (!Number.isFinite(tsMs) || tsMs < minMs || tsMs > maxMs) {
    fail(400, `${label} is outside valid bounds for ${localDate}`);
  }
}
function assertLocalDateNotFuture(localDate, timeZone) {
  const maxAllowedDate = shiftDateStr(getLocalDate(/* @__PURE__ */ new Date(), timeZone), 1);
  if (localDate > maxAllowedDate) {
    fail(400, "Activity date cannot be in the future");
  }
}
function sanitizeStorageConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const cfg = { ...raw };
  if (cfg.root_folder_id !== void 0 && cfg.root_folder_id !== null && String(cfg.root_folder_id).trim() !== "") {
    const folderId = String(cfg.root_folder_id).trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(folderId)) {
      fail(400, "Invalid Google Drive root folder ID");
    }
    cfg.root_folder_id = folderId;
  }
  return cfg;
}
function resolveClientIp(req) {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return "";
}
function mapSegmentAudit(segment, pauseReason) {
  if (segment.reason === "day_rollover") return null;
  if (segment.type === "idle") return { action: "idle_started", details: "No mouse/keyboard activity" };
  if (segment.type === "paused_manual") return { action: "manual_pause", details: pauseReason || segment.reason || "Manual pause" };
  if (segment.type === "paused_system") return { action: "system_pause", details: segment.reason || "Screen lock or sleep" };
  if (segment.reason === "activity_resumed") return { action: "activity_resumed", details: "Mouse/keyboard activity resumed" };
  if (segment.reason === "user_resumed") return { action: "check_in", details: "Resumed work" };
  return { action: "check_in", details: "Checked in" };
}
function createAdminApiHandler(deps) {
  const { db: db2 } = deps;
  const getEnv = deps.env ?? ((k) => typeof Deno !== "undefined" ? Deno.env.get(k) : void 0);
  const iterations = deps.pbkdf2Iterations ?? 6e5;
  const emailTransport = deps.emailTransport !== void 0 ? deps.emailTransport : createDefaultEmailTransport(getEnv);
  const scheduleBackground = deps.syncEmailDelivery ? void 0 : (promise) => {
    const rt = globalThis.EdgeRuntime;
    if (rt?.waitUntil) {
      rt.waitUntil(promise);
    }
    void promise.catch(() => void 0);
  };
  const driveApi = {
    isConfigured: deps.drive?.isConfigured ?? isGoogleDriveConfigured,
    ensureFolderPath: deps.drive?.ensureFolderPath ?? ensureDriveFolderPath,
    uploadJpeg: deps.drive?.uploadJpeg ?? uploadDriveJpeg,
    fetchDataUrl: deps.drive?.fetchDataUrl ?? fetchDriveDataUrl,
    deleteFile: deps.drive?.deleteFile ?? deleteDriveFile
  };
  async function passwordHash(password, salt) {
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations },
      key,
      256
    );
    return hex(new Uint8Array(bits));
  }
  async function authenticate(req, allowedRoles = ["admin", "super_admin"]) {
    const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) fail(401, "Please sign in");
    const sessionKey = await digest(token);
    const session = checked(await db2.from("user_sessions").select("client_type,device_id,expires_at,revoked_at,user:approved_users!user_sessions_user_id_fkey(user_id,email,role,status,organization_id,org:organizations(status))").eq("token_hash", sessionKey).maybeSingle().overrideTypes());
    if (!session || session.revoked_at) fail(401, "Session expired");
    if (session.client_type === "web" && (session.expires_at === null || !(Date.parse(session.expires_at) > Date.now()))) {
      fail(401, "Session expired");
    }
    if (session.expires_at !== null && !(Date.parse(session.expires_at) > Date.now())) {
      fail(401, "Session expired");
    }
    const user = session.user;
    if (!user || user.status !== "active" || !allowedRoles.includes(user.role)) fail(403, "Access denied");
    const expectedClient = user.role === "employee" ? "desktop" : "web";
    if (session.client_type !== expectedClient) fail(403, "Access denied");
    if (user.role !== "super_admin") {
      if (!user.organization_id) fail(403, "No organization assigned");
      const org = user.org;
      if (!org || org.status !== "active") fail(403, "Organization is inactive");
    }
    const { user_id, email, role, status, organization_id } = user;
    return { user_id, email, role, status, organization_id, sessionKey, deviceId: session.device_id };
  }
  async function isWithinWorkingHours(orgId, userId, now = /* @__PURE__ */ new Date()) {
    const settings = checked(await db2.from("workspace_settings").select("timezone,working_hours_start,working_hours_end,working_days").eq("organization_id", orgId).maybeSingle());
    if (!settings) return true;
    const timeZone = String(settings.timezone);
    const today = getLocalDate(now, timeZone);
    const teamCtx = await loadTeamHierarchy(db2, checked, orgId);
    for (const date of [today, shiftDateStr(today, -1)]) {
      const shift = await resolveEmployeeShift({ db: db2, checked }, orgId, userId, date, teamCtx);
      const start = String(shift?.start_time ?? settings.working_hours_start);
      const end = String(shift?.end_time ?? settings.working_hours_end);
      const days = shift?.working_days ?? settings.working_days ?? [];
      const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][(/* @__PURE__ */ new Date(`${date}T00:00:00Z`)).getUTCDay()];
      if (!days.includes(weekday)) continue;
      const window = buildShiftWindow(date, start, end, timeZone);
      if (now.getTime() >= Date.parse(window.scheduledStartAt) && now.getTime() <= Date.parse(window.scheduledEndAt)) return true;
    }
    return false;
  }
  async function adminAudit(entry) {
    await db2.from("admin_audit_logs").insert({
      actor_user_id: entry.actor_user_id,
      actor_email: entry.actor_email,
      actor_role: entry.actor_role,
      organization_id: entry.organization_id ?? null,
      action: entry.action,
      target_id: entry.target_id ?? null,
      details: entry.details ?? null,
      metadata: entry.metadata ?? {}
    });
  }
  async function employeeAudit(entry) {
    checked(await db2.from("employee_audit_logs").upsert({
      id: entry.id ?? crypto.randomUUID(),
      timestamp: entry.timestamp ?? (/* @__PURE__ */ new Date()).toISOString(),
      user_id: entry.user_id,
      organization_id: entry.organization_id,
      device_id: entry.device_id ?? null,
      device_name: entry.device_name ?? null,
      action: entry.action,
      details: entry.details ?? null
    }, { onConflict: "id", ignoreDuplicates: true }));
  }
  function parseIceServersEnv(key) {
    const configured = getEnv(key);
    if (!configured) return null;
    try {
      const parsed = JSON.parse(configured);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
    }
    return null;
  }
  function liveScreenIceServers() {
    return parseIceServersEnv("LIVE_SCREEN_ICE_SERVERS") ?? [{ urls: "stun:stun.cloudflare.com:3478" }];
  }
  function chatCallIceServers() {
    return parseIceServersEnv("CHAT_CALL_ICE_SERVERS") ?? liveScreenIceServers();
  }
  function liveScreenId(value) {
    if (typeof value !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
      fail(400, "Invalid live screen request");
    }
    return value;
  }
  function liveScreenSdp(value) {
    if (typeof value !== "string" || !value.startsWith("v=0\r\n") || value.length > 12e3) {
      fail(400, "Invalid screen connection description");
    }
    return value;
  }
  async function adminLiveScreen(admin, orgId, body) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const viewerUntil = new Date(Date.now() + 2e4).toISOString();
    if (body.operation === "request") {
      const employeeId = stringField(body.employeeId, "employee ID", 64);
      const deviceId = stringField(body.deviceId, "device ID", 64);
      const offer = liveScreenSdp(body.offer);
      const [employee, device] = await Promise.all([
        db2.from("approved_users").select("user_id").eq("organization_id", orgId).eq("user_id", employeeId).eq("role", "employee").eq("status", "active").maybeSingle(),
        db2.from("device_status").select("device_id").eq("organization_id", orgId).eq("user_id", employeeId).eq("device_id", deviceId).maybeSingle()
      ]);
      if (!checked(employee) || !checked(device)) fail(404, "Employee device unavailable");
      const expired = await db2.from("live_screen_sessions").delete().eq("organization_id", orgId).eq("employee_id", employeeId).eq("device_id", deviceId).or(`expires_at.lte.${now},viewer_until.lte.${now}`);
      checked(expired);
      const result = await db2.from("live_screen_sessions").insert({
        organization_id: orgId,
        employee_id: employeeId,
        device_id: deviceId,
        admin_session: admin.sessionKey,
        requester_email: admin.email,
        offer,
        viewer_until: viewerUntil
      }).select("id").single();
      if (result.error?.code === "23505") fail(409, "This device already has a live screen request");
      const row = checked(result);
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId,
        action: "live_screen_requested",
        target_id: employeeId,
        metadata: { device_id: deviceId, request_id: row.id }
      });
      return { id: row.id };
    }
    if (body.operation === "ice") return { iceServers: liveScreenIceServers() };
    const id = liveScreenId(body.id);
    const owned = () => db2.from("live_screen_sessions").update(body.operation === "end" ? { status: "ended", offer: null, answer: null } : { viewer_until: viewerUntil }).eq("organization_id", orgId).eq("admin_session", admin.sessionKey).eq("id", id);
    if (body.operation === "end") {
      checked(await owned().in("status", ["pending", "approved"]));
      return { status: "ended" };
    }
    if (body.operation !== "poll") fail(400, "Unknown live screen operation");
    const active = checked(await owned().in("status", ["pending", "approved"]).gt("expires_at", now).gt("viewer_until", now).select("status,answer").maybeSingle());
    if (active) return active;
    const declined = checked(await db2.from("live_screen_sessions").select("id").eq("organization_id", orgId).eq("admin_session", admin.sessionKey).eq("id", id).eq("status", "declined").maybeSingle());
    return { status: declined ? "declined" : "ended" };
  }
  async function desktopLiveScreen(user, orgId, body) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const deviceId = stringField(body.deviceId, "device ID", 64);
    if (!user.deviceId) {
      const binding = checked(await db2.from("user_sessions").update({ device_id: deviceId }).eq("token_hash", user.sessionKey).is("device_id", null).select("device_id").maybeSingle());
      if (!binding) return { request: null };
    } else if (user.deviceId !== deviceId) {
      fail(409, "Live screen session belongs to a different device");
    }
    const scope = { organization_id: orgId, employee_id: user.user_id, device_id: deviceId };
    if (body.operation === "poll") {
      const row2 = checked(await db2.from("live_screen_sessions").select("id,status,requester_email,offer,admin:user_sessions!live_screen_sessions_admin_session_fkey(user_id,revoked_at)").match(scope).gt("expires_at", now).gt("viewer_until", now).or(`status.eq.pending,and(status.eq.approved,employee_session.eq.${user.sessionKey})`).maybeSingle().overrideTypes());
      if (!row2?.admin || row2.admin.revoked_at) return { request: null };
      const request = { id: row2.id, status: row2.status, requester_email: row2.requester_email, requester_id: row2.admin.user_id, offer: row2.offer };
      return { request, ...row2.status === "pending" ? { iceServers: liveScreenIceServers() } : {} };
    }
    const id = liveScreenId(body.id);
    if (body.operation === "end") {
      checked(await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).match(scope).eq("id", id).eq("employee_session", user.sessionKey).eq("status", "approved"));
      return { status: "ended" };
    }
    const approvalDetails = {
      approve: "Approved this live screen request",
      approve_shift: "Approved live screen requests for this shift",
      approve_with_shift: "Used existing shift approval for live screen viewing",
      approve_lifetime: "Granted lifetime approval for live screen viewing",
      approve_with_lifetime: "Used existing lifetime approval for live screen viewing",
      decline: "Declined this live screen request"
    };
    if (typeof body.operation !== "string" || !Object.hasOwn(approvalDetails, body.operation)) fail(400, "Unknown live screen operation");
    const status = body.operation === "decline" ? "declined" : "approved";
    const row = checked(await db2.from("live_screen_sessions").update({
      status,
      offer: null,
      answer: status === "approved" ? liveScreenSdp(body.answer) : null,
      employee_session: user.sessionKey,
      expires_at: new Date(Date.now() + (status === "approved" ? 15 * 6e4 : 2e4)).toISOString()
    }).match(scope).eq("id", id).eq("status", "pending").gt("expires_at", now).gt("viewer_until", now).select("id").maybeSingle());
    if (!row) fail(409, "The live screen request has ended");
    await employeeAudit({
      user_id: user.user_id,
      organization_id: orgId,
      device_id: deviceId,
      action: status === "approved" ? "live_screen_approved" : "live_screen_declined",
      details: approvalDetails[body.operation]
    });
    return { status };
  }
  async function provisionOrganization(params) {
    const tz = params.timezone && isValidTimeZone(params.timezone) ? params.timezone : "Asia/Kolkata";
    const orgId = "org_" + random(6);
    const orgInsert = await db2.from("organizations").insert({
      id: orgId,
      name: params.name,
      slug: params.slug,
      logo_url: params.logoUrl ?? null,
      status: params.status ?? "active",
      storage_provider: params.storageProvider ?? "supabase",
      storage_config: params.storageConfig ?? {}
    });
    if (orgInsert.error?.code === "23505") fail(409, "Organization code already exists");
    checked(orgInsert);
    checked(await db2.from("workspace_settings").insert({
      organization_id: orgId,
      timezone: tz,
      screenshot_interval_seconds: params.screenshotIntervalSeconds ?? 300
    }));
    await Promise.all([
      db2.from("chat_org_settings").upsert({ organization_id: orgId }),
      db2.from("organization_attendance_settings").upsert({ organization_id: orgId, timezone: tz }, { onConflict: "organization_id" }),
      db2.from("work_shifts").insert([
        {
          organization_id: orgId,
          name: "Day Shift",
          start_time: "10:30:00",
          end_time: "19:30:00",
          scheduled_duration_minutes: 540,
          break_duration_minutes: 60,
          paid_break_minutes: 0,
          unpaid_break_minutes: 60,
          late_grace_minutes: 15,
          early_departure_grace_minutes: 15,
          working_days: ["mon", "tue", "wed", "thu", "fri", "sat"],
          is_default: true,
          is_active: true
        },
        {
          organization_id: orgId,
          name: "Afternoon Shift",
          start_time: "12:00:00",
          end_time: "21:00:00",
          scheduled_duration_minutes: 540,
          break_duration_minutes: 60,
          paid_break_minutes: 0,
          unpaid_break_minutes: 60,
          late_grace_minutes: 15,
          early_departure_grace_minutes: 15,
          working_days: ["mon", "tue", "wed", "thu", "fri", "sat"],
          is_default: false,
          is_active: true
        }
      ]),
      db2.from("break_types").upsert([
        { organization_id: orgId, name: "Lunch Break", code: "lunch", is_paid: false, max_duration_minutes: 45, is_active: true },
        { organization_id: orgId, name: "Tea Break", code: "tea", is_paid: true, max_duration_minutes: 15, is_active: true },
        { organization_id: orgId, name: "Personal Break", code: "personal", is_paid: false, max_duration_minutes: 15, is_active: true },
        { organization_id: orgId, name: "Meeting", code: "meeting", is_paid: true, max_duration_minutes: 60, is_active: true },
        { organization_id: orgId, name: "Other Break", code: "other", is_paid: false, max_duration_minutes: 15, is_active: true }
      ], { onConflict: "organization_id,code" }),
      db2.from("leave_types").upsert([
        { organization_id: orgId, name: "Casual Leave", code: "casual", is_paid: true, default_annual_quota: 12, requires_approval: true, is_active: true },
        { organization_id: orgId, name: "Sick Leave", code: "sick", is_paid: true, default_annual_quota: 10, requires_approval: true, is_active: true },
        { organization_id: orgId, name: "Paid Leave", code: "paid", is_paid: true, default_annual_quota: 15, requires_approval: true, is_active: true },
        { organization_id: orgId, name: "Unpaid Leave", code: "unpaid", is_paid: false, default_annual_quota: 30, requires_approval: true, is_active: true },
        { organization_id: orgId, name: "Emergency Leave", code: "emergency", is_paid: true, default_annual_quota: 5, requires_approval: true, is_active: true },
        { organization_id: orgId, name: "Other Leave", code: "other", is_paid: false, default_annual_quota: 5, requires_approval: true, is_active: true }
      ], { onConflict: "organization_id,code" })
    ]);
    const salt = random(16);
    const adminUserId = random(16);
    const userInsert = await db2.from("approved_users").insert({
      user_id: adminUserId,
      name: params.adminName,
      email: params.adminEmail,
      role: "admin",
      status: "active",
      organization_id: orgId,
      password_salt: salt,
      password_hash: await passwordHash(params.adminPassword, salt)
    });
    if (userInsert.error?.code === "23505") {
      await db2.from("organizations").delete().eq("id", orgId);
      fail(409, "Administrator email already exists");
    }
    checked(userInsert);
    return { orgId, adminUserId };
  }
  async function handle(req) {
    if (req.method !== "POST") fail(405, "Use POST");
    if (Number(req.headers.get("content-length") || 0) > 14 * 1024 * 1024) fail(413, "Request too large");
    let raw;
    let body;
    try {
      raw = await req.text();
      if (raw.length > 14 * 1024 * 1024) fail(413, "Request too large");
      body = JSON.parse(raw);
      if (!body || Array.isArray(body) || typeof body !== "object") fail(400, "Invalid request");
    } catch (err) {
      if (err instanceof Response) throw err;
      fail(400, "Invalid request");
    }
    const action = body.action;
    const largeAdminActions = /* @__PURE__ */ new Set([
      "desktop_upload",
      "desktop_sync",
      "save_alert_rule",
      "add_team_members",
      "move_team_members",
      "bulk_update_users_team"
    ]);
    if (raw.length > 131072 && action !== "desktop_upload" && largeAdminActions.has(String(action))) {
      fail(413, "Request too large");
    }
    if (action === "desktop_chat") {
      const chatOp = typeof body.operation === "string" ? body.operation.trim() : "";
      if (chatOp !== "upload_attachment") {
        const chatLimit = chatOp === "call_signal_send" ? 98304 : 32768;
        if (raw.length > chatLimit) fail(413, "Request too large");
      }
    } else if (raw.length > 16384 && !largeAdminActions.has(String(action))) {
      fail(413, "Request too large");
    }
    if (action === "login" || action === "desktop_login") {
      const email = stringField(body.email, "email", 254).toLowerCase();
      const password = typeof body.password === "string" ? body.password : "";
      if (!password || password.length > 128) fail(401, "Invalid email or password");
      const clientIp = resolveClientIp(req);
      if (clientIp) {
        const ipAllowed = checked(await db2.rpc("consume_rate_limit", {
          p_key: await digest("login-ip:" + clientIp),
          p_max_attempts: 30,
          p_window_minutes: 15
        }));
        if (!ipAllowed) {
          fail(429, "Too many attempts. Try again in 15 minutes.");
        }
      }
      const allowed = checked(await db2.rpc("consume_admin_login_attempt", { p_key: await digest(email) }));
      if (!allowed) fail(429, "Too many attempts. Try again in 15 minutes.");
      const user = checked(await db2.from("approved_users").select("*").eq("email", email).maybeSingle());
      const hash = await passwordHash(password, user?.password_salt ?? "00000000000000000000000000000000");
      if (!user || !equal(hash, user.password_hash) || user.status !== "active" || action === "login" && user.role !== "admin" && user.role !== "super_admin" && user.role !== "manager")
        fail(401, "Invalid email or password");
      if (action === "desktop_login" && user.role !== "employee") fail(403, "Use the admin website for admin access");
      let orgName = null;
      if (user.role !== "super_admin") {
        if (!user.organization_id) fail(403, "No organization assigned to this account");
        const org = checked(await db2.from("organizations").select("id,name,status").eq("id", user.organization_id).maybeSingle());
        if (!org || org.status !== "active") fail(403, "Your organization is currently inactive. Contact your administrator.");
        orgName = org.name;
      }
      const token = random(32);
      checked(await db2.from("admin_login_limits").delete().eq("key_hash", await digest(email)));
      const webTtlMs = body.rememberMe === true ? 7 * 24 * 36e5 : 12 * 36e5;
      const expires = action === "desktop_login" ? null : new Date(Date.now() + webTtlMs).toISOString();
      checked(await db2.from("user_sessions").insert({
        user_id: user.user_id,
        organization_id: user.organization_id,
        token_hash: await digest(token),
        client_type: action === "login" ? "web" : "desktop",
        expires_at: expires,
        device_id: action === "desktop_login" && typeof body.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : null
      }));
      checked(await db2.from("approved_users").update({ last_login_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("user_id", user.user_id));
      if (action !== "login" && user.role === "employee" && user.organization_id) {
        const devId = typeof body.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : null;
        const devName = typeof body.deviceName === "string" ? body.deviceName.trim().slice(0, 100) : null;
        await employeeAudit({
          user_id: user.user_id,
          organization_id: user.organization_id,
          device_id: devId,
          device_name: devName,
          action: "sign_in",
          details: "Signed in on desktop app"
        });
      }
      return {
        token,
        expires,
        user: {
          user_id: user.user_id,
          name: user.name,
          email: user.email,
          role: user.role,
          organization_id: user.organization_id,
          organization_name: orgName
        }
      };
    }
    if (action === "signup_organization") {
      const name = stringField(body.name, "organization name", 120);
      const slug = stringField(body.slug, "organization code", 64).toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) {
        fail(400, "Organization code must be 2\u201363 lowercase letters, numbers, hyphens, or underscores");
      }
      const adminName = stringField(body.adminName, "your name", 100);
      const adminEmail = stringField(body.adminEmail, "email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) fail(400, "Invalid email address");
      const adminPass = passwordField(body.adminPassword);
      const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim().slice(0, 100) : "Asia/Kolkata";
      if (!isValidTimeZone(timezone)) fail(400, "Invalid timezone");
      const clientIp = resolveClientIp(req);
      if (clientIp) {
        const ipAllowed = checked(await db2.rpc("consume_admin_login_attempt", { p_key: await digest("signup-ip:" + clientIp) }));
        if (!ipAllowed) fail(429, "Too many signup attempts. Try again in 15 minutes.");
      }
      const emailAllowed = checked(await db2.rpc("consume_admin_login_attempt", { p_key: await digest("signup-email:" + adminEmail) }));
      if (!emailAllowed) fail(429, "Too many signup attempts. Try again in 15 minutes.");
      const { orgId: orgId2, adminUserId } = await provisionOrganization({
        name,
        slug,
        adminName,
        adminEmail,
        adminPassword: adminPass,
        timezone
      });
      await adminAudit({
        actor_user_id: adminUserId,
        actor_email: adminEmail,
        actor_role: "admin",
        organization_id: orgId2,
        action: "org_created",
        target_id: orgId2,
        details: `Self-service signup for organization "${name}" (${slug}) by ${adminEmail}`
      });
      const token = random(32);
      const expires = new Date(Date.now() + 12 * 36e5).toISOString();
      checked(await db2.from("user_sessions").insert({
        user_id: adminUserId,
        organization_id: orgId2,
        token_hash: await digest(token),
        client_type: "web",
        expires_at: expires
      }));
      return {
        token,
        expires,
        user: {
          user_id: adminUserId,
          name: adminName,
          email: adminEmail,
          role: "admin",
          organization_id: orgId2,
          organization_name: name
        }
      };
    }
    if (typeof action === "string" && action.startsWith("desktop_")) {
      const user = await authenticate(req, ["employee"]);
      const orgId2 = user.organization_id;
      if (action === "desktop_chat") {
        return handleDesktopChat({
          db: db2,
          fail,
          checked,
          getIceServers: chatCallIceServers,
          fetchImpl: deps.fetchImpl,
          isWithinWorkingHours: () => isWithinWorkingHours(orgId2, user.user_id)
        }, user, orgId2, body);
      }
      if (action === "desktop_live_screen") return desktopLiveScreen(user, orgId2, body);
      if (action === "desktop_logout") {
        const token = req.headers.get("authorization").slice(7);
        const tokenHash = await digest(token);
        checked(await db2.from("user_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("token_hash", tokenHash));
        await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("organization_id", orgId2).eq("employee_session", tokenHash).in("status", ["pending", "approved"]);
        await cleanupUserCalls({ db: db2, checked }, orgId2, user.email);
        const devId = typeof body.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : null;
        const devName = typeof body.deviceName === "string" ? body.deviceName.trim().slice(0, 100) : null;
        await employeeAudit({
          user_id: user.user_id,
          organization_id: orgId2,
          device_id: devId,
          device_name: devName,
          action: "sign_out",
          details: "Signed out from desktop app"
        });
        return { ok: true };
      }
      if (action === "desktop_settings") {
        const [settingsRes, teamCtx, breakTypesRes] = await Promise.all([
          db2.from("workspace_settings").select("*").eq("organization_id", orgId2).single(),
          loadTeamHierarchy(db2, checked, orgId2),
          db2.from("break_types").select("id,name,is_paid,max_duration_minutes").eq("organization_id", orgId2).eq("is_active", true).order("name")
        ]);
        const settings = checked(settingsRes);
        settings.break_types = (checked(breakTypesRes) ?? []).map(({ id, name, is_paid, max_duration_minutes }) => ({ id, name, is_paid, max_duration_minutes }));
        const today = getLocalDate(/* @__PURE__ */ new Date(), settings.timezone);
        const shift = await resolveEmployeeShift({ db: db2, checked }, orgId2, user.user_id, today, teamCtx);
        if (shift) {
          settings.working_hours_start = shift.start_time.slice(0, 5);
          settings.working_hours_end = shift.end_time.slice(0, 5);
          settings.working_days = shift.working_days;
        }
        const teamId = teamCtx.memberTeamByUserId.get(user.user_id) ?? null;
        const team = teamId ? teamCtx.teamById.get(teamId) ?? null : null;
        const teamTrackingSettings = resolveEffectiveTeamTrackingSettings(teamCtx, teamId, settings);
        settings.screenshot_interval_seconds = teamTrackingSettings.screenshot_interval_seconds;
        settings.team_id = team?.id ?? null;
        settings.team_name = team?.name ?? null;
        settings.team_tracking_settings = teamTrackingSettings;
        return {
          settings,
          team: team ? { id: team.id, name: team.name, code: team.code } : null,
          teamTrackingSettings
        };
      }
      const deviceId = stringField(body.deviceId, "device ID", 64);
      if (!/^[A-Za-z0-9_-]+$/.test(deviceId)) fail(400, "Invalid device ID");
      const deviceName = stringField(body.deviceName, "device name", 100);
      const os = stringField(body.os, "OS", 100);
      if (action === "desktop_upload") {
        const id = stringField(body.id, "screenshot ID", 36);
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) fail(400, "Invalid screenshot ID");
        const date = dateField(body.localDate);
        assertLocalDateNotFuture(date, "UTC");
        const captured = timestampField(body.capturedAt, "capture time");
        assertTimestampNearLocalDate(captured, date, "capture time");
        if (Date.parse(captured) > Date.now() + 24 * 36e5) fail(400, "Capture time cannot be in the future");
        const image = typeof body.image === "string" ? body.image : "";
        if (!image || image.length > 13 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) fail(400, "Invalid image");
        const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
        if (bytes.length > 10 * 1024 * 1024 || bytes[0] !== 255 || bytes[1] !== 216) fail(400, "Invalid JPEG");
        const numberField = (value, max) => {
          if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > max) fail(400, "Invalid image dimensions");
          return Number(value);
        };
        const width = numberField(body.width, 1e4), height = numberField(body.height, 1e4), monitor = numberField(body.monitor, 32);
        const ownedHash = await digest(orgId2 + ":" + user.user_id + ":" + id);
        const ownedId = ownedHash.slice(0, 8) + "-" + ownedHash.slice(8, 12) + "-4" + ownedHash.slice(13, 16) + "-8" + ownedHash.slice(17, 20) + "-" + ownedHash.slice(20, 32);
        const orgStorage = checked(await db2.from("organizations").select("storage_provider,storage_config").eq("id", orgId2).single());
        if (!orgStorage) throw new Error("Database operation failed");
        let storageBucket = "screenshots";
        let storagePath = `organizations/${encodeURIComponent(orgId2)}/employees/${encodeURIComponent(user.user_id)}/${date}/${ownedId}.jpg`;
        if (orgStorage.storage_provider === "google_drive") {
          const rootFolderId = typeof orgStorage.storage_config?.root_folder_id === "string" ? String(orgStorage.storage_config.root_folder_id).trim() : "";
          if (!rootFolderId || !driveApi.isConfigured()) throw new Error("Google Drive storage is not configured for this organization");
          const folderId = await driveApi.ensureFolderPath(rootFolderId, ["organizations", orgId2, "employees", user.user_id, date]);
          storagePath = await driveApi.uploadJpeg(folderId, ownedId + ".jpg", bytes);
          storageBucket = "google_drive";
        } else {
          const upload = await db2.storage.from("screenshots").upload(storagePath, bytes, { contentType: "image/jpeg", upsert: true });
          if (upload.error) throw new Error("Storage upload failed");
        }
        checked(await db2.from("screenshots").upsert({
          id: ownedId,
          user_id: user.user_id,
          organization_id: orgId2,
          device_id: deviceId,
          device_name: deviceName,
          local_date: date,
          storage_bucket: storageBucket,
          storage_path: storagePath,
          file_name: ownedId + ".jpg",
          captured_at: captured,
          monitor,
          width,
          height,
          size_bytes: bytes.length,
          status: "uploaded"
        }));
        return { ok: true };
      }
      if (action === "desktop_sync") {
        const date = dateField(body.localDate);
        const status = body.status;
        if (!["idle", "monitoring", "paused_manual", "paused_system"].includes(String(status))) fail(400, "Invalid activity");
        const count = (value, max = 2147483647) => {
          if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > max) fail(400, "Invalid count");
          return Number(value);
        };
        const tz = stringField(body.timezone, "timezone", 100);
        if (!isValidTimeZone(tz)) fail(400, "Invalid timezone");
        assertLocalDateNotFuture(date, tz);
        const lastInputAt = typeof body.lastInputAt === "string" && Number.isFinite(Date.parse(body.lastInputAt)) ? new Date(Date.parse(body.lastInputAt)).toISOString() : null;
        const activity = {
          user_id: user.user_id,
          organization_id: orgId2,
          device_id: deviceId,
          device_name: deviceName,
          os,
          local_date: date,
          timezone: tz,
          monitored_seconds: count(body.monitoredSeconds, 9e4),
          idle_seconds: body.idleSeconds === void 0 ? 0 : count(body.idleSeconds, 9e4),
          active_input_seconds: body.activeInputSeconds === void 0 ? 0 : count(body.activeInputSeconds, 9e4),
          manual_pause_seconds: count(body.manualPauseSeconds, 9e4),
          system_pause_seconds: count(body.systemPauseSeconds, 9e4),
          screenshots_count: count(body.screenshotsCount, 1e5),
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        };
        const historical = body.historical === true;
        const auditRows = [];
        const transitionMinutes = /* @__PURE__ */ new Set();
        let explicitCheckout = false;
        let explicitCheckoutAt = null;
        const pauseReasons = /* @__PURE__ */ new Map();
        const breakTypeIds = /* @__PURE__ */ new Map();
        const segments = [];
        if (Array.isArray(body.segments) && body.segments.length <= 100) {
          for (const segment of body.segments) {
            if (!segment || typeof segment !== "object" || !["monitoring", "paused_manual", "paused_system", "idle"].includes(segment.type) || !Number.isFinite(Date.parse(segment.start_at)) || segment.end_at && !Number.isFinite(Date.parse(segment.end_at))) fail(400, "Invalid segment");
            if (segment.end_at && Date.parse(segment.end_at) < Date.parse(segment.start_at)) fail(400, "Invalid segment interval");
            assertTimestampNearLocalDate(new Date(Date.parse(segment.start_at)).toISOString(), date, "segment start_at");
            if (segment.end_at) assertTimestampNearLocalDate(new Date(Date.parse(segment.end_at)).toISOString(), date, "segment end_at");
            const segmentId = await digest(orgId2 + ":" + user.user_id + ":" + deviceId + ":" + stringField(segment.id, "segment ID", 128));
            const normalized = {
              id: segmentId,
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              local_date: date,
              type: segment.type,
              start_at: segment.start_at,
              end_at: segment.end_at || null,
              duration_seconds: count(segment.duration_seconds, 86400),
              reason: typeof segment.reason === "string" ? segment.reason.slice(0, 100) : null
            };
            const pauseReason = segment.pause_reason === void 0 ? null : stringField(segment.pause_reason, "pause reason", 500);
            if (pauseReason && (normalized.type !== "paused_manual" || normalized.reason !== "user_paused")) fail(400, "Invalid manual pause");
            if (pauseReason) pauseReasons.set(segmentId, pauseReason);
            if (segment.break_type_id !== void 0) {
              if (normalized.type !== "paused_manual" || !isValidUuid(segment.break_type_id)) fail(400, "Invalid break type");
              breakTypeIds.set(segmentId, segment.break_type_id);
            }
            if (normalized.reason === "user_checked_out") {
              if (normalized.type !== "idle" || normalized.start_at !== normalized.end_at || normalized.duration_seconds !== 0) {
                fail(400, "Invalid checkout event");
              }
              const reason = segment.checkout_reason === void 0 ? null : stringField(segment.checkout_reason, "checkout reason", 500);
              if (!reason && activity.monitored_seconds < 8 * 3600) fail(400, "An early checkout reason is required");
              explicitCheckout = true;
              explicitCheckoutAt = normalized.end_at;
              auditRows.push({
                id: segmentId + ":checkout",
                timestamp: normalized.end_at,
                user_id: user.user_id,
                organization_id: orgId2,
                device_id: deviceId,
                device_name: deviceName,
                action: "check_out",
                details: reason ? `Checkout reason: ${reason}` : "Checked out"
              });
              continue;
            }
            segments.push(normalized);
            const mapped = mapSegmentAudit(normalized, pauseReason);
            if (mapped) {
              if (mapped.action === "check_in" || mapped.action === "activity_resumed") {
                transitionMinutes.add(new Date(normalized.start_at).toISOString().slice(0, 16));
              }
              auditRows.push({
                id: segmentId + ":start",
                timestamp: normalized.start_at,
                user_id: user.user_id,
                organization_id: orgId2,
                device_id: deviceId,
                device_name: deviceName,
                action: mapped.action,
                details: mapped.details
              });
            }
          }
        }
        const activeEvents = Array.isArray(body.activeEvents) ? body.activeEvents : null;
        const needsPreviousDevice = !historical && (status === "idle" && !explicitCheckout || status === "monitoring" && body.isIdle !== true && !activeEvents);
        const prevDevice = needsPreviousDevice ? checked(await db2.from("device_status").select("status,is_idle,active_input_seconds,last_input_at").eq("organization_id", orgId2).eq("user_id", user.user_id).eq("device_id", deviceId).maybeSingle()) : null;
        if (activeEvents) {
          if (activeEvents.length > 120) fail(400, "Too many active events");
          for (const ev of activeEvents) {
            if (!ev || typeof ev !== "object" || typeof ev.minute !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ev.minute) || typeof ev.timestamp !== "string" || ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp))) {
              fail(400, "Invalid active event");
            }
            if (transitionMinutes.has(ev.minute)) continue;
            auditRows.push({
              id: await digest(orgId2 + ":" + user.user_id + ":" + deviceId + ":active:" + ev.minute),
              timestamp: new Date(ev.timestamp).toISOString(),
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              device_name: deviceName,
              action: "employee_active",
              details: "Mouse/keyboard activity detected"
            });
          }
        } else if (status === "monitoring" && body.isIdle !== true && prevDevice?.status === "monitoring" && prevDevice?.is_idle !== true) {
          const nowMs = Date.now();
          const minuteKey = new Date(nowMs).toISOString().slice(0, 16);
          const lastInputMs = lastInputAt ? Date.parse(lastInputAt) : NaN;
          const prevInputMs = prevDevice.last_input_at ? Date.parse(prevDevice.last_input_at) : NaN;
          const inputDetected = activity.active_input_seconds > (prevDevice.active_input_seconds ?? 0) || Number.isFinite(lastInputMs) && (Number.isFinite(prevInputMs) ? lastInputMs > prevInputMs : nowMs - lastInputMs < 6e4);
          if (inputDetected && !transitionMinutes.has(minuteKey)) {
            auditRows.push({
              id: await digest(orgId2 + ":" + user.user_id + ":" + deviceId + ":active:" + minuteKey),
              timestamp: new Date(nowMs).toISOString(),
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              device_name: deviceName,
              action: "employee_active",
              details: "Mouse/keyboard activity detected"
            });
          }
        }
        if (Array.isArray(body.injectedMouseEvents)) {
          if (body.injectedMouseEvents.length > 120) fail(400, "Too many mouse events");
          for (const ev of body.injectedMouseEvents) {
            if (!ev || typeof ev !== "object" || typeof ev.timestamp !== "string" || ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp)) || typeof ev.minute !== "string" || new Date(ev.timestamp).toISOString().slice(0, 16) !== ev.minute) {
              fail(400, "Invalid mouse event");
            }
            auditRows.push({
              id: await digest(orgId2 + ":" + user.user_id + ":" + deviceId + ":injected_mouse:" + ev.minute),
              timestamp: new Date(ev.timestamp).toISOString(),
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              device_name: deviceName,
              action: "injected_mouse_detected",
              details: "Windows flagged software injected mouse movement. Input source is unverified."
            });
          }
        }
        const usbRows = [];
        if (Array.isArray(body.usbEvents)) {
          if (body.usbEvents.length > 120) fail(400, "Too many USB events");
          for (const ev of body.usbEvents) {
            if (!ev || typeof ev !== "object" || ev.eventType !== "connected" && ev.eventType !== "disconnected" || typeof ev.timestamp !== "string" || ev.timestamp.length > 40 || !Number.isFinite(Date.parse(ev.timestamp))) {
              fail(400, "Invalid USB event");
            }
            const iso = new Date(ev.timestamp).toISOString();
            const driveLetter = typeof ev.driveLetter === "string" ? ev.driveLetter.slice(0, 16) : "";
            const volumeLabel = typeof ev.volumeLabel === "string" ? ev.volumeLabel.slice(0, 128) : "USB Drive";
            const serialNumber = typeof ev.serialNumber === "string" ? ev.serialNumber.slice(0, 128) : "";
            const sizeBytes = typeof ev.sizeBytes === "number" && Number.isFinite(ev.sizeBytes) ? Math.max(0, Math.floor(ev.sizeBytes)) : 0;
            const eventId = await digest(orgId2 + ":" + user.user_id + ":" + deviceId + ":usb:" + ev.eventType + ":" + driveLetter + ":" + serialNumber + ":" + iso);
            usbRows.push({
              id: eventId,
              timestamp: iso,
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              device_name: deviceName,
              event_type: ev.eventType,
              drive_letter: driveLetter || null,
              volume_label: volumeLabel || null,
              serial_number: serialNumber || null,
              size_bytes: sizeBytes
            });
            const sizeGb = sizeBytes > 0 ? ` (${(sizeBytes / 1024 ** 3).toFixed(1)} GB)` : "";
            const serialText = serialNumber ? ` [SN: ${serialNumber}]` : "";
            auditRows.push({
              id: eventId,
              timestamp: iso,
              user_id: user.user_id,
              organization_id: orgId2,
              device_id: deviceId,
              device_name: deviceName,
              action: ev.eventType === "connected" ? "usb_storage_connected" : "usb_storage_disconnected",
              details: `${driveLetter ? driveLetter + " " : ""}${volumeLabel}${sizeGb}${serialText}`.trim()
            });
          }
        }
        const appLogRows = [];
        if (Array.isArray(body.applicationLogs)) {
          for (const log of body.applicationLogs.slice(0, 200)) {
            if (!log || typeof log !== "object") fail(400, "Invalid application log");
            const winStart = timestampField(log.windowStart, "windowStart");
            const winEnd = timestampField(log.windowEnd, "windowEnd");
            if (Date.parse(winEnd) < Date.parse(winStart)) fail(400, "Invalid application log interval");
            assertTimestampNearLocalDate(winStart, date, "windowStart");
            assertTimestampNearLocalDate(winEnd, date, "windowEnd");
            const rawLogKey = String(log.id || `${winStart}:${log.appName || ""}:${log.url || ""}`).slice(0, 240);
            const ownedLogId = await digest(`${orgId2}:${user.user_id}:${deviceId}:app:${rawLogKey}`);
            const rawUrl = log.url ? String(log.url).slice(0, 500) : null;
            const sanitizedUrl = rawUrl ? sanitizeVisitedUrl(rawUrl)?.canonical ?? null : null;
            appLogRows.push({
              id: ownedLogId,
              organization_id: orgId2,
              user_id: user.user_id,
              device_id: deviceId,
              local_date: date,
              window_start: winStart,
              window_end: winEnd,
              app_name: String(log.appName || "Unknown").slice(0, 160),
              window_title: log.windowTitle ? String(log.windowTitle).slice(0, 300) : null,
              url: sanitizedUrl,
              duration_seconds: count(log.durationSeconds, 86400),
              updated_at: (/* @__PURE__ */ new Date()).toISOString()
            });
          }
        }
        checked(await db2.from("daily_activities").upsert(activity));
        if (segments.length) checked(await db2.from("time_segments").upsert(segments));
        if (usbRows.length) checked(await db2.from("usb_events").upsert(usbRows, { onConflict: "id", ignoreDuplicates: true }));
        if (auditRows.length) checked(await db2.from("employee_audit_logs").upsert(auditRows, { onConflict: "id", ignoreDuplicates: true }));
        if (appLogRows.length) {
          const appLogRes = await db2.from("application_logs").upsert(appLogRows, { onConflict: "id" });
          if (appLogRes.error) console.error("application_logs upsert failed", appLogRes.error.code ?? "db_error");
        }
        const legacyCheckout = !historical && !explicitCheckout && Boolean(prevDevice && prevDevice.status !== "idle" && status === "idle");
        if (legacyCheckout) {
          await employeeAudit({
            user_id: user.user_id,
            organization_id: orgId2,
            device_id: deviceId,
            device_name: deviceName,
            action: "check_out",
            details: "Checked out"
          });
        }
        if (!historical) {
          checked(await db2.from("device_status").upsert({
            user_id: user.user_id,
            organization_id: orgId2,
            device_id: deviceId,
            device_name: deviceName,
            os,
            status,
            is_idle: status === "monitoring" && body.isIdle === true,
            local_date: date,
            last_seen: (/* @__PURE__ */ new Date()).toISOString(),
            monitored_seconds: activity.monitored_seconds,
            idle_seconds: activity.idle_seconds,
            active_input_seconds: activity.active_input_seconds,
            ...lastInputAt ? { last_input_at: lastInputAt } : {},
            screenshots_today: activity.screenshots_count
          }));
        }
        try {
          await syncDesktopAttendance({ db: db2, checked }, {
            orgId: orgId2,
            userId: user.user_id,
            localDate: date,
            status: String(status),
            historical,
            monitoredSeconds: activity.monitored_seconds,
            explicitCheckout,
            explicitCheckoutAt,
            legacyCheckout,
            pauseReasons,
            breakTypeIds
          });
        } catch (err) {
          console.error("syncDesktopAttendance error:", err instanceof Error ? err.message : "unknown");
        }
        try {
          await evaluateDesktopSyncAlerts(
            { db: db2, checked, emailTransport, scheduleBackground },
            {
              orgId: orgId2,
              userId: user.user_id,
              localDate: date,
              status: String(status),
              historical,
              explicitCheckout,
              legacyCheckout,
              segments,
              applicationLogs: appLogRows
            }
          );
        } catch (err) {
          console.error("evaluateDesktopSyncAlerts error:", err instanceof Error ? err.message : "unknown");
        }
        return { ok: true };
      }
      fail(400, "Unknown desktop action");
    }
    const attendanceResult = await handleAttendanceAction(String(action ?? ""), body, req, {
      db: db2,
      authenticate,
      resolveOrgId,
      adminAudit,
      fail,
      checked,
      onBreakEnded: async (params) => {
        await evaluateOvertimeBreakAlerts({ db: db2, checked, emailTransport, scheduleBackground }, params);
      }
    });
    if (attendanceResult !== void 0) return attendanceResult;
    const managerAllowedActions = /* @__PURE__ */ new Set([
      "logout",
      "dashboard",
      "users",
      "report",
      "gallery",
      "logs",
      "list_teams",
      "get_team_details",
      "save_team",
      "delete_team",
      "add_team_members",
      "remove_team_members",
      "move_team_members",
      "save_team_tracking_settings",
      "assign_user_team",
      "bulk_update_users_team",
      "alerts",
      "list_alert_logs",
      "get_alert_log_details",
      "update_alert_log_status",
      "export_alert_logs",
      "list_alert_rules",
      "get_alert_rule",
      "save_alert_rule",
      "duplicate_alert_rule",
      "toggle_alert_rule",
      "delete_alert_rule"
    ]);
    const allowedWebRoles = managerAllowedActions.has(String(action ?? "")) ? ["admin", "super_admin", "manager"] : ["admin", "super_admin"];
    const admin = await authenticate(req, allowedWebRoles);
    if (action === "logout") {
      const token = req.headers.get("authorization").slice(7);
      const tokenHash = await digest(token);
      checked(await db2.from("user_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("token_hash", tokenHash));
      await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("admin_session", tokenHash).in("status", ["pending", "approved"]);
      return { ok: true };
    }
    if (action === "super_dashboard") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      return checked(await db2.rpc("super_dashboard_snapshot"));
    }
    if (action === "create_organization") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      const name = stringField(body.name, "organization name", 120);
      const slug = stringField(body.slug, "organization code", 64).toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) fail(400, "Organization code must be 2\u201363 lowercase letters, numbers, hyphens, or underscores");
      const adminName = stringField(body.adminName, "administrator name", 100);
      const adminEmail = stringField(body.adminEmail, "administrator email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) fail(400, "Invalid administrator email");
      const adminPass = passwordField(body.adminPassword);
      const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim().slice(0, 100) : "Asia/Kolkata";
      if (!isValidTimeZone(timezone)) fail(400, "Invalid timezone");
      const interval = Number.isInteger(body.screenshotIntervalSeconds) && Number(body.screenshotIntervalSeconds) >= 30 && Number(body.screenshotIntervalSeconds) <= 3600 ? Number(body.screenshotIntervalSeconds) : 300;
      const status = body.status === "inactive" ? "inactive" : "active";
      const storageProvider = body.storageProvider === "google_drive" ? "google_drive" : "supabase";
      const logoUrl = sanitizeHttpsUrl2(body.logoUrl, "logo URL", 500);
      const storageConfig = sanitizeStorageConfig(body.storageConfig);
      const { orgId: orgId2 } = await provisionOrganization({
        name,
        slug,
        adminName,
        adminEmail,
        adminPassword: adminPass,
        timezone,
        screenshotIntervalSeconds: interval,
        status,
        storageProvider,
        logoUrl,
        storageConfig
      });
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId2,
        action: "org_created",
        target_id: orgId2,
        details: `Created organization "${name}" (${slug}) with admin ${adminEmail}`
      });
      return { ok: true, organizationId: orgId2 };
    }
    if (action === "update_organization") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      const orgId2 = stringField(body.organizationId, "organization ID", 64);
      const existing = checked(await db2.from("organizations").select("*").eq("id", orgId2).maybeSingle());
      if (!existing) fail(404, "Organization not found");
      const update = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
      if (body.name !== void 0) update.name = stringField(body.name, "organization name", 120);
      if (body.slug !== void 0) {
        const slug = stringField(body.slug, "organization code", 64).toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(slug)) fail(400, "Invalid organization code");
        update.slug = slug;
      }
      if (body.logoUrl !== void 0) update.logo_url = sanitizeHttpsUrl2(body.logoUrl, "logo URL", 500);
      if (body.storageProvider === "supabase" || body.storageProvider === "google_drive") update.storage_provider = body.storageProvider;
      if (body.storageConfig && typeof body.storageConfig === "object" && !Array.isArray(body.storageConfig)) update.storage_config = sanitizeStorageConfig(body.storageConfig);
      const res = await db2.from("organizations").update(update).eq("id", orgId2);
      if (res.error?.code === "23505") fail(409, "Organization code already exists");
      checked(res);
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId2,
        action: "org_updated",
        target_id: orgId2,
        details: `Updated organization "${update.name ?? existing.name}"`,
        metadata: { previous: { name: existing.name, slug: existing.slug, storage_provider: existing.storage_provider }, updated: update }
      });
      return { ok: true };
    }
    if (action === "toggle_organization_status") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      const orgId2 = stringField(body.organizationId, "organization ID", 64);
      const status = body.status === "inactive" ? "inactive" : "active";
      const existing = checked(await db2.from("organizations").select("id,name,status").eq("id", orgId2).maybeSingle());
      if (!existing) fail(404, "Organization not found");
      checked(await db2.from("organizations").update({ status, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", orgId2));
      if (status === "inactive") {
        checked(await db2.from("user_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("organization_id", orgId2).is("revoked_at", null));
        await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("organization_id", orgId2).in("status", ["pending", "approved"]);
        await cleanupOrgCalls({ db: db2, checked }, orgId2);
      }
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId2,
        action: status === "active" ? "org_activated" : "org_deactivated",
        target_id: orgId2,
        details: `${status === "active" ? "Activated" : "Deactivated"} organization "${existing.name}"`,
        metadata: { previous_status: existing.status, new_status: status }
      });
      return { ok: true };
    }
    if (action === "assign_org_admin") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      const orgId2 = stringField(body.organizationId, "organization ID", 64);
      const org = checked(await db2.from("organizations").select("id,name").eq("id", orgId2).maybeSingle());
      if (!org) fail(404, "Organization not found");
      const name = stringField(body.name, "name", 100);
      const email = stringField(body.email, "email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Invalid email");
      const pass = passwordField(body.password);
      const salt = random(16);
      const userId = random(16);
      const res = await db2.from("approved_users").insert({
        user_id: userId,
        name,
        email,
        role: "admin",
        status: "active",
        organization_id: orgId2,
        password_salt: salt,
        password_hash: await passwordHash(pass, salt)
      });
      if (res.error?.code === "23505") fail(409, "Email already exists");
      checked(res);
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId2,
        action: "org_admin_assigned",
        target_id: userId,
        details: `Assigned administrator ${email} to "${org.name}"`
      });
      return { ok: true, userId };
    }
    if (action === "delete_organization") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      const orgId2 = stringField(body.organizationId, "organization ID", 64);
      if (orgId2 === "org_001") fail(400, "Cannot delete the default organization");
      const org = checked(await db2.from("organizations").select("id,name,slug").eq("id", orgId2).maybeSingle());
      if (!org) fail(404, "Organization not found");
      let deletedImages = 0;
      for (let offset = 0; ; ) {
        const shots = checked(await db2.from("screenshots").select("id,storage_bucket,storage_path").eq("organization_id", orgId2).order("id").range(offset, offset + 99));
        if (!shots || !shots.length) break;
        const paths = shots.filter((s) => s.storage_bucket === "screenshots" && s.storage_path).map((s) => s.storage_path);
        if (paths.length) {
          const removed = await db2.storage.from("screenshots").remove(paths);
          if (removed.error) throw new Error("Failed to delete organization screenshot images");
          deletedImages += paths.length;
        }
        const driveIds = shots.filter((s) => s.storage_bucket === "google_drive" && s.storage_path).map((s) => s.storage_path);
        for (let i = 0; i < driveIds.length; i += 10) {
          const chunk = driveIds.slice(i, i + 10);
          await Promise.all(chunk.map((fileId) => driveApi.deleteFile(fileId)));
          deletedImages += chunk.length;
        }
        if (shots.length < 100) break;
        offset += 100;
      }
      for (let offset = 0; ; ) {
        const atts = checked(await db2.from("chat_message_attachments").select("id,storage_path").eq("organization_id", orgId2).order("id").range(offset, offset + 99)) ?? [];
        if (!atts.length) break;
        const attPaths = atts.map((a) => a.storage_path).filter(Boolean);
        if (attPaths.length) {
          const removedAtt = await db2.storage.from("chat-attachments").remove(attPaths);
          if (removedAtt.error) throw new Error("Failed to delete organization chat attachments");
        }
        if (atts.length < 100) break;
        offset += 100;
      }
      checked(await db2.from("employee_shift_assignments").delete().eq("organization_id", orgId2));
      checked(await db2.from("leave_requests").delete().eq("organization_id", orgId2));
      checked(await db2.from("organizations").delete().eq("id", orgId2));
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: null,
        action: "org_deleted",
        target_id: orgId2,
        details: `Deleted organization "${org.name}" (${org.slug}) and ${deletedImages} screenshot image(s)`
      });
      return { ok: true, deletedImages };
    }
    if (action === "super_audit_logs") {
      if (admin.role !== "super_admin") fail(403, "Super Admin access required");
      let query = db2.from("admin_audit_logs").select("*");
      if (typeof body.organizationId === "string" && body.organizationId.trim()) {
        query = query.eq("organization_id", body.organizationId.trim());
      }
      return { logs: checked(await query.order("timestamp", { ascending: false }).limit(200)) };
    }
    const orgId = resolveOrgId(admin, body.organizationId);
    const teamResult = await handleTeamAction(String(action ?? ""), body, admin, orgId, { db: db2, fail, checked, adminAudit });
    if (teamResult !== void 0) return teamResult;
    const alertResult = await handleAlertAction(String(action ?? ""), body, admin, orgId, {
      db: db2,
      fail,
      checked,
      adminAudit,
      emailTransport,
      scheduleBackground
    });
    if (alertResult !== void 0) return alertResult;
    if (action === "live_screen") return adminLiveScreen(admin, orgId, body);
    if (action === "admin_chat") return handleAdminChat({ db: db2, fail, checked, adminAudit }, admin, orgId, body);
    async function enrichUsersWithTeamAndShift(rawUsers, targetDate, preloadedTeamCtx) {
      const [teamCtx, shiftsRes, assignRes] = await Promise.all([
        preloadedTeamCtx ? Promise.resolve(preloadedTeamCtx) : loadTeamHierarchy(db2, checked, orgId),
        db2.from("work_shifts").select("id,name,is_default,is_active").eq("organization_id", orgId).eq("is_active", true),
        db2.from("employee_shift_assignments").select("user_id,shift_id,effective_from,effective_to").eq("organization_id", orgId).order("effective_from", { ascending: false })
      ]);
      const shifts = checked(shiftsRes) ?? [];
      const assigns = checked(assignRes) ?? [];
      const shiftById = new Map(shifts.map((s) => [s.id, s]));
      const defaultOrgShift = shifts.find((s) => s.is_default) ?? shifts[0] ?? null;
      const directShiftByUser = /* @__PURE__ */ new Map();
      for (const a of assigns) {
        if (directShiftByUser.has(a.user_id)) continue;
        if (a.effective_from <= targetDate && (!a.effective_to || a.effective_to >= targetDate) && shiftById.has(a.shift_id)) {
          directShiftByUser.set(a.user_id, a.shift_id);
        }
      }
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx);
      const scopedUsers = allowedUsers === null ? rawUsers : rawUsers.filter((u) => allowedUsers.has(String(u.user_id)) || String(u.user_id) === admin.user_id);
      const enriched = scopedUsers.map((u) => {
        const uid = String(u.user_id);
        const teamId = teamCtx.memberTeamByUserId.get(uid) ?? null;
        const team = teamId ? teamCtx.teamById.get(teamId) ?? null : null;
        const parentTeam = team?.parent_team_id ? teamCtx.teamById.get(team.parent_team_id) ?? null : null;
        const explicitShiftId = directShiftByUser.get(uid) ?? null;
        const teamShiftId = resolveTeamDefaultShiftId(teamCtx, teamId);
        const resolvedShift = (explicitShiftId ? shiftById.get(explicitShiftId) : null) ?? (teamShiftId ? shiftById.get(teamShiftId) : null) ?? defaultOrgShift;
        return {
          ...u,
          team_id: team?.id ?? null,
          team_name: team?.name ?? null,
          parent_team_name: parentTeam?.name ?? null,
          shift_id: resolvedShift?.id ?? null,
          shift_name: resolvedShift?.name ?? null
        };
      });
      return { enriched, allowedUsers };
    }
    if (action === "dashboard") {
      const [settingsRes, teamCtx] = await Promise.all([
        db2.from("workspace_settings").select("*").eq("organization_id", orgId).single(),
        loadTeamHierarchy(db2, checked, orgId)
      ]);
      const settings = checked(settingsRes);
      const today = body.date == null ? getLocalDate(/* @__PURE__ */ new Date(), settings.timezone) : dateField(body.date);
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx);
      const allowedUserList = allowedUsers === null ? null : [...allowedUsers];
      const visibleUserList = allowedUsers === null ? null : [.../* @__PURE__ */ new Set([...allowedUsers, admin.user_id])];
      let usersQuery = db2.from("approved_users").select(userFields).eq("organization_id", orgId);
      if (admin.role !== "super_admin") usersQuery = usersQuery.neq("role", "super_admin");
      if (visibleUserList !== null) usersQuery = usersQuery.in("user_id", visibleUserList);
      const hasScopedUsers = allowedUserList === null || allowedUserList.length > 0;
      let devicesQuery = db2.from("device_status").select("*").eq("organization_id", orgId);
      let activitiesQuery = db2.from("daily_activities").select("*").eq("organization_id", orgId).eq("local_date", today);
      let segmentsQuery = db2.from("time_segments").select("*").eq("organization_id", orgId).eq("local_date", today);
      if (allowedUserList !== null && allowedUserList.length > 0) {
        devicesQuery = devicesQuery.in("user_id", allowedUserList);
        activitiesQuery = activitiesQuery.in("user_id", allowedUserList);
        segmentsQuery = segmentsQuery.in("user_id", allowedUserList);
      }
      const shouldIncludeUsage = body.includeUsage === true && admin.role !== "manager";
      const [users, devices, activities, segments, usage] = await Promise.all([
        usersQuery.order("name").limit(1e3),
        hasScopedUsers ? devicesQuery.order("last_seen", { ascending: false }).limit(2e3) : Promise.resolve({ data: [], error: null }),
        hasScopedUsers ? activitiesQuery.limit(2e3) : Promise.resolve({ data: [], error: null }),
        hasScopedUsers ? segmentsQuery.order("start_at", { ascending: false }).limit(500) : Promise.resolve({ data: [], error: null }),
        shouldIncludeUsage ? db2.rpc("admin_daily_usage", { p_organization_id: orgId, p_date: today }) : null
      ]);
      if (admin.role === "super_admin" && body.auditAccess === true) {
        await adminAudit({
          actor_user_id: admin.user_id,
          actor_email: admin.email,
          actor_role: admin.role,
          organization_id: orgId,
          action: "org_dashboard_accessed",
          target_id: orgId,
          details: `Accessed organization dashboard (${orgId})`
        });
      }
      const { enriched: enrichedUsers } = await enrichUsersWithTeamAndShift(
        checked(users) ?? [],
        today,
        teamCtx
      );
      const rawDevices = checked(devices) ?? [];
      const deviceRows = allowedUsers === null ? rawDevices : rawDevices.filter((d) => allowedUsers.has(d.user_id));
      const pausedDeviceKeys = new Set(
        deviceRows.filter((d) => d.status === "paused_manual").map((d) => `${d.user_id}:${d.device_id}`)
      );
      const pausedUserIds = [...new Set(
        deviceRows.filter((d) => d.status === "paused_manual").map((d) => d.user_id)
      )];
      const pauseReasonMap = /* @__PURE__ */ new Map();
      if (pausedDeviceKeys.size > 0 && pausedUserIds.length > 0) {
        const pauseLogs = checked(
          await db2.from("employee_audit_logs").select("user_id,device_id,details").eq("organization_id", orgId).eq("action", "manual_pause").in("user_id", pausedUserIds).order("timestamp", { ascending: false }).limit(200)
        ) ?? [];
        for (const log of pauseLogs) {
          const key = `${log.user_id}:${log.device_id}`;
          if (pausedDeviceKeys.has(key) && !pauseReasonMap.has(key) && log.details && log.details !== "Manual pause" && log.details !== "user_paused") {
            pauseReasonMap.set(key, log.details);
          }
        }
      }
      const enrichedDevices = deviceRows.map((d) => {
        const reason = pauseReasonMap.get(`${d.user_id}:${d.device_id}`);
        return reason ? { ...d, pause_reason: reason } : d;
      });
      const rawActivities = checked(activities) ?? [];
      const rawSegments = checked(segments) ?? [];
      const scopedActivities = allowedUsers === null ? rawActivities : rawActivities.filter((a) => allowedUsers.has(a.user_id));
      const scopedSegments = allowedUsers === null ? rawSegments : rawSegments.filter((s) => allowedUsers.has(s.user_id));
      if (usage?.error) console.error("Daily usage summary:", usage.error.message);
      return {
        settings,
        users: enrichedUsers,
        devices: enrichedDevices,
        activities: scopedActivities,
        segments: scopedSegments,
        date: today,
        usage: usage?.data ?? null
      };
    }
    if (action === "report") {
      const start = dateField(body.startDate), end = dateField(body.endDate);
      if (end < start || Date.parse(end) - Date.parse(start) > 89 * 864e5) fail(400, "Choose a range of up to 90 days");
      const userId = body.userId === void 0 ? void 0 : stringField(body.userId, "user", 128);
      const teamCtx = admin.role === "manager" ? await loadTeamHierarchy(db2, checked, orgId) : null;
      const allowedUsers = teamCtx ? getAuthorizedUserIdsForManager(admin, teamCtx) : null;
      if (userId) {
        const target = checked(await db2.from("approved_users").select("user_id,organization_id").eq("user_id", userId).maybeSingle());
        if (!target || target.organization_id !== orgId) fail(403, "Access denied");
        if (allowedUsers !== null && !allowedUsers.has(userId)) fail(403, "Access denied");
      }
      if (allowedUsers !== null && allowedUsers.size === 0) {
        return { rows: [], startDate: start, endDate: end };
      }
      const allowedUserList = allowedUsers === null ? null : [...allowedUsers];
      const rows = [];
      let total = 0;
      for (let offset = 0; ; ) {
        let query = db2.from("daily_activities").select(
          "*, employee:approved_users!daily_activities_user_id_fkey(name,email)",
          offset === 0 ? { count: "exact" } : void 0
        ).eq("organization_id", orgId).gte("local_date", start).lte("local_date", end);
        if (userId) query = query.eq("user_id", userId);
        else if (allowedUserList !== null) query = query.in("user_id", allowedUserList);
        const result = await query.order("local_date").order("user_id").order("device_id").range(offset, offset + 999);
        const page = checked(result) ?? [];
        if (offset === 0) {
          total = result.count ?? 0;
          if (total > 1e4) fail(400, "Report exceeds 10,000 rows. Choose a shorter range.");
        }
        const scopedPage = allowedUsers === null ? page : page.filter((r) => allowedUsers.has(r.user_id));
        rows.push(...scopedPage.map(({ employee, ...row }) => ({ ...row, employee_name: employee?.name, employee_email: employee?.email })));
        offset += page.length;
        if (!page.length || offset >= total) break;
      }
      return { rows, startDate: start, endDate: end };
    }
    if (action === "gallery") {
      const userId = stringField(body.userId, "user", 128);
      const targetUser = checked(await db2.from("approved_users").select("user_id,organization_id").eq("user_id", userId).maybeSingle());
      if (!targetUser || targetUser.organization_id !== orgId) fail(403, "Access denied");
      if (admin.role === "manager") {
        const teamCtx = await loadTeamHierarchy(db2, checked, orgId);
        const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx);
        if (allowedUsers !== null && !allowedUsers.has(userId)) fail(403, "Access denied");
      }
      const date = dateField(body.date);
      const page = Number.isInteger(body.page) && Number(body.page) >= 0 ? Math.min(Number(body.page), 1e4) : 0;
      const [result, activities, segments, appLogs] = await Promise.all([
        db2.from("screenshots").select("*", { count: "exact" }).eq("organization_id", orgId).eq("user_id", userId).eq("local_date", date).eq("status", "uploaded").order("captured_at", { ascending: false }).range(page * 24, page * 24 + 23),
        db2.from("daily_activities").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("local_date", date),
        db2.from("time_segments").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("local_date", date).order("start_at"),
        db2.from("application_logs").select("*").eq("organization_id", orgId).eq("user_id", userId).eq("local_date", date).order("duration_seconds", { ascending: false })
      ]);
      const rows = checked(result) ?? [];
      const paths = [...new Set(rows.filter((row) => row.storage_bucket === "screenshots").map((row) => row.storage_path))];
      const [signed, driveUrls] = await Promise.all([
        paths.length ? db2.storage.from("screenshots").createSignedUrls(paths, 120) : null,
        Promise.all(rows.map((row) => row.storage_bucket === "google_drive" ? driveApi.fetchDataUrl(row.storage_path).catch(() => null) : null))
      ]);
      const signedUrls = new Map(signed?.data?.map(({ path: path4, signedUrl }) => [path4, signedUrl]));
      const items = rows.map((row, index) => ({
        ...row,
        url: row.storage_bucket === "screenshots" ? signedUrls.get(row.storage_path) ?? null : driveUrls[index]
      }));
      return { items, count: result.count ?? 0, page, currentAdminId: admin.user_id || admin.email || null, activities: checked(activities), segments: checked(segments), applicationLogs: appLogs.error ? [] : appLogs.data ?? [] };
    }
    if (action === "flag_screenshot") {
      const screenshotId = stringField(body.screenshotId, "screenshot ID", 128);
      const flagged = Boolean(body.flagged);
      const shot = checked(await db2.from("screenshots").select("id,organization_id,is_flagged").eq("id", screenshotId).maybeSingle());
      if (!shot || shot.organization_id !== orgId) fail(404, "Screenshot not found");
      const actor = admin.user_id || admin.email || null;
      const nextFlaggedBy = flagged ? actor : null;
      checked(await db2.from("screenshots").update({ is_flagged: flagged, flagged_by: nextFlaggedBy }).eq("id", screenshotId).eq("organization_id", orgId));
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId,
        action: flagged ? "screenshot_flagged" : "screenshot_unflagged",
        target_id: screenshotId,
        details: `${flagged ? "Flagged" : "Unflagged"} screenshot ${screenshotId}`
      });
      return { ok: true, id: screenshotId, is_flagged: flagged, flagged_by: nextFlaggedBy };
    }
    if (action === "users") {
      const [settingsRes, teamCtx] = await Promise.all([
        db2.from("workspace_settings").select("timezone").eq("organization_id", orgId).maybeSingle(),
        loadTeamHierarchy(db2, checked, orgId)
      ]);
      const settings = checked(settingsRes);
      const today = getLocalDate(/* @__PURE__ */ new Date(), settings?.timezone || "Asia/Kolkata");
      const allowedUsers = getAuthorizedUserIdsForManager(admin, teamCtx);
      let query = db2.from("approved_users").select(userFields).eq("organization_id", orgId);
      if (admin.role !== "super_admin") query = query.neq("role", "super_admin");
      if (allowedUsers !== null) query = query.in("user_id", [.../* @__PURE__ */ new Set([...allowedUsers, admin.user_id])]);
      const rawUsers = checked(await query.order("name").limit(1e3)) ?? [];
      const { enriched } = await enrichUsersWithTeamAndShift(rawUsers, today, teamCtx);
      return { users: enriched };
    }
    if (action === "save_user") {
      const name = stringField(body.name, "name", 100);
      const email = stringField(body.email, "email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Invalid email");
      if (body.role !== "admin" && body.role !== "manager" && body.role !== "employee") fail(400, "Invalid role");
      if (body.status !== "active" && body.status !== "suspended") fail(400, "Invalid status");
      const department = body.department === void 0 ? void 0 : typeof body.department === "string" && body.department.trim() ? body.department.trim().slice(0, 100) : null;
      const employeeCode = body.employeeCode === void 0 ? void 0 : typeof body.employeeCode === "string" && body.employeeCode.trim() ? body.employeeCode.trim().slice(0, 40) : null;
      const isHr = body.isHr === void 0 ? void 0 : Boolean(body.isHr);
      const hasTeamIdField = Object.prototype.hasOwnProperty.call(body, "teamId");
      const teamId = !hasTeamIdField ? void 0 : body.teamId === null || body.teamId === "" || body.teamId === "unassigned" ? null : String(body.teamId).trim();
      if (teamId) {
        if (!isValidUuid(teamId)) fail(400, "Invalid team ID");
        const targetTeam = checked(await db2.from("teams").select("id").eq("id", teamId).eq("organization_id", orgId).maybeSingle());
        if (!targetTeam) fail(404, "Selected team not found in this organization");
      }
      const shiftId = body.shiftId === void 0 || body.shiftId === null || body.shiftId === "" ? null : String(body.shiftId).trim();
      let newUserShift = null;
      if (shiftId) {
        if (body.userId) fail(400, "Change an existing employee's shift in Work Schedule");
        if (body.role !== "employee") fail(400, "Only employees can have a shift");
        if (!isValidUuid(shiftId)) fail(400, "Invalid shift");
        const [shiftRes, settingsRes] = await Promise.all([
          db2.from("work_shifts").select("id,name").eq("id", shiftId).eq("organization_id", orgId).eq("is_active", true).maybeSingle(),
          db2.from("workspace_settings").select("timezone").eq("organization_id", orgId).maybeSingle()
        ]);
        const shift = checked(shiftRes);
        if (!shift) fail(404, "Shift not found");
        newUserShift = {
          id: shift.id,
          name: shift.name,
          effectiveFrom: getLocalDate(/* @__PURE__ */ new Date(), checked(settingsRes)?.timezone || "Asia/Kolkata")
        };
      }
      const id = typeof body.userId === "string" && body.userId ? body.userId : random(16);
      if (id === admin.user_id && (body.role !== "admin" || body.status !== "active")) fail(400, "You cannot disable your own admin access");
      const values = {
        user_id: id,
        name,
        email,
        role: body.role,
        status: body.status,
        organization_id: orgId,
        updated_at: (/* @__PURE__ */ new Date()).toISOString(),
        ...department !== void 0 ? { department } : {},
        ...employeeCode !== void 0 ? { employee_code: employeeCode } : {},
        ...isHr !== void 0 ? { is_hr: isHr } : {}
      };
      if (body.password) {
        const salt = random(16);
        values.password_salt = salt;
        values.password_hash = await passwordHash(passwordField(body.password), salt);
      }
      if (body.userId) {
        const existing = checked(await db2.from("approved_users").select("user_id,name,email,department,role,status,organization_id").eq("user_id", id).maybeSingle());
        if (!existing || existing.organization_id !== orgId) fail(404, "User not found");
        if (existing.role === "super_admin") {
          if (admin.role !== "super_admin") fail(403, "Access denied");
          fail(400, "Super admin accounts cannot be modified through organization user management");
        }
        const res = await db2.from("approved_users").update(values).eq("user_id", id).eq("organization_id", orgId);
        if (res.error?.code === "23505") fail(409, "Email already exists");
        checked(res);
        const oldEmail = String(existing.email).trim().toLowerCase();
        if (oldEmail !== email) {
          const migrationResults = await Promise.all([
            db2.from("chat_conversation_members").update({ employee_email: email }).eq("organization_id", orgId).eq("employee_email", oldEmail),
            db2.from("chat_messages").update({ sender_email: email }).eq("organization_id", orgId).eq("sender_email", oldEmail),
            db2.from("chat_message_reactions").update({ employee_email: email }).eq("organization_id", orgId).eq("employee_email", oldEmail),
            db2.from("chat_message_receipts").update({ employee_email: email }).eq("organization_id", orgId).eq("employee_email", oldEmail),
            db2.from("chat_message_attachments").update({ uploader_email: email }).eq("organization_id", orgId).eq("uploader_email", oldEmail),
            db2.from("chat_user_presence").update({ employee_email: email }).eq("organization_id", orgId).eq("employee_email", oldEmail),
            db2.from("chat_employee_permissions").update({ employee_email: email }).eq("organization_id", orgId).eq("employee_email", oldEmail),
            db2.from("chat_pending_uploads").update({ uploader_email: email }).eq("organization_id", orgId).eq("uploader_email", oldEmail),
            db2.from("chat_reported_messages").update({ reported_by: email }).eq("organization_id", orgId).eq("reported_by", oldEmail),
            db2.from("chat_reported_messages").update({ message_sender_email: email }).eq("organization_id", orgId).eq("message_sender_email", oldEmail)
          ]);
          for (const mr of migrationResults) checked(mr);
          const dmConvs = checked(
            await db2.from("chat_conversations").select("id,direct_pair_key").eq("organization_id", orgId).eq("type", "direct")
          ) ?? [];
          const dmUpdates = [];
          for (const c of dmConvs) {
            if (!c.direct_pair_key) continue;
            const parts = c.direct_pair_key.split("|");
            if (parts.length === 2 && parts.includes(oldEmail)) {
              const other = parts[0] === oldEmail ? parts[1] : parts[0];
              const nextKey = email < other ? `${email}|${other}` : `${other}|${email}`;
              dmUpdates.push(
                db2.from("chat_conversations").update({ direct_pair_key: nextKey }).eq("id", c.id).eq("organization_id", orgId)
              );
            }
          }
          if (dmUpdates.length > 0) {
            const dmRes = await Promise.all(dmUpdates);
            for (const r of dmRes) checked(r);
          }
          await cleanupUserCalls({ db: db2, checked }, orgId, oldEmail);
        }
        if (body.password || body.status === "suspended" || existing.role !== body.role) {
          checked(await db2.from("user_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("user_id", id).is("revoked_at", null));
          await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("organization_id", orgId).eq("employee_id", id).in("status", ["pending", "approved"]);
          if (body.status === "suspended") {
            await cleanupUserCalls({ db: db2, checked }, orgId, email);
            await db2.from("chat_user_presence").update({ status: "offline", typing_conversation_id: null, typing_at: null }).eq("organization_id", orgId).eq("employee_email", email);
          }
        }
        await adminAudit({
          actor_user_id: admin.user_id,
          actor_email: admin.email,
          actor_role: admin.role,
          organization_id: orgId,
          action: "user_updated",
          target_id: id,
          details: `Updated user ${email} (${body.role}, ${body.status})`,
          metadata: {
            previous: { name: existing.name, email: existing.email, department: existing.department, role: existing.role, status: existing.status },
            updated: { name, email, department: department ?? existing.department, role: body.role, status: body.status, password_reset: Boolean(body.password) }
          }
        });
      } else {
        if (!values.password_hash) fail(400, "A password is required for a new user");
        const result = await db2.from("approved_users").insert(values);
        if (result.error?.code === "23505") fail(409, "Email already exists");
        checked(result);
        if (newUserShift) {
          const assigned = await db2.from("employee_shift_assignments").insert({
            organization_id: orgId,
            user_id: id,
            shift_id: newUserShift.id,
            effective_from: newUserShift.effectiveFrom,
            effective_to: null,
            assigned_by: admin.user_id
          });
          if (assigned.error) {
            await db2.from("approved_users").delete().eq("user_id", id).eq("organization_id", orgId);
            checked(assigned);
          }
        }
        await adminAudit({
          actor_user_id: admin.user_id,
          actor_email: admin.email,
          actor_role: admin.role,
          organization_id: orgId,
          action: "user_created",
          target_id: id,
          details: `Created ${body.role} user ${email}`,
          metadata: {
            name,
            email,
            department: department ?? null,
            role: body.role,
            status: body.status,
            ...newUserShift ? { shift_id: newUserShift.id, shift_name: newUserShift.name, shift_effective_from: newUserShift.effectiveFrom } : {}
          }
        });
      }
      if (hasTeamIdField) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (teamId) {
          checked(await db2.from("team_members").upsert({
            organization_id: orgId,
            team_id: teamId,
            user_id: id,
            assigned_by: admin.user_id,
            assigned_at: nowIso,
            updated_at: nowIso
          }, { onConflict: "organization_id,user_id" }));
        } else {
          checked(await db2.from("team_members").delete().eq("organization_id", orgId).eq("user_id", id));
        }
      }
      return { ok: true, userId: id };
    }
    if (action === "revoke_user_sessions") {
      const targetUserId = stringField(body.userId, "user", 128);
      const existing = checked(await db2.from("approved_users").select("user_id,email,role,organization_id").eq("user_id", targetUserId).maybeSingle());
      if (!existing || existing.organization_id !== orgId) fail(404, "User not found");
      if (existing.role === "super_admin" && admin.role !== "super_admin") fail(403, "Access denied");
      checked(await db2.from("user_sessions").update({ revoked_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("user_id", targetUserId).is("revoked_at", null));
      await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("organization_id", orgId).eq("employee_id", targetUserId).in("status", ["pending", "approved"]);
      await cleanupUserCalls({ db: db2, checked }, orgId, String(existing.email));
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId,
        action: "user_sessions_revoked",
        target_id: targetUserId,
        details: `Revoked all active sessions for ${existing.email}`
      });
      return { ok: true };
    }
    if (action === "delete_user") {
      const targetUserId = stringField(body.userId, "user", 128);
      const existing = checked(await db2.from("approved_users").select("user_id,name,email,department,role,status,organization_id").eq("user_id", targetUserId).maybeSingle());
      if (!existing || existing.organization_id !== orgId) fail(404, "User not found");
      if (existing.role === "super_admin" && admin.role !== "super_admin") fail(403, "Access denied");
      if (existing.user_id === admin.user_id) fail(400, "You cannot delete your own account");
      if (existing.role !== "employee") fail(400, "Only employee accounts can be deleted");
      const now = (/* @__PURE__ */ new Date()).toISOString();
      checked(await db2.from("approved_users").update({ status: "suspended", updated_at: now }).eq("user_id", targetUserId).eq("organization_id", orgId));
      checked(await db2.from("user_sessions").update({ revoked_at: now }).eq("user_id", targetUserId).is("revoked_at", null));
      checked(await db2.from("live_screen_sessions").update({ status: "ended", offer: null, answer: null }).eq("organization_id", orgId).eq("employee_id", targetUserId).in("status", ["pending", "approved"]));
      let deletedImages = 0;
      for (; ; ) {
        const shots = checked(await db2.from("screenshots").select("id,storage_bucket,storage_path").eq("organization_id", orgId).eq("user_id", targetUserId).order("id").limit(100)) ?? [];
        if (!shots.length) break;
        const paths = shots.filter((s) => s.storage_bucket === "screenshots" && s.storage_path).map((s) => s.storage_path);
        if (paths.length) {
          const removed = await db2.storage.from("screenshots").remove(paths);
          if (removed.error) throw new Error("Failed to delete employee screenshot images");
          deletedImages += paths.length;
        }
        const driveIds = shots.filter((s) => s.storage_bucket === "google_drive" && s.storage_path).map((s) => s.storage_path);
        for (let i = 0; i < driveIds.length; i += 10) {
          const chunk = driveIds.slice(i, i + 10);
          await Promise.all(chunk.map((fileId) => driveApi.deleteFile(fileId)));
          deletedImages += chunk.length;
        }
        checked(await db2.from("screenshots").delete().eq("organization_id", orgId).eq("user_id", targetUserId).in("id", shots.map((s) => s.id)));
      }
      const normalizedEmail = String(existing.email).trim().toLowerCase();
      await cleanupUserCalls({ db: db2, checked }, orgId, normalizedEmail);
      const activeMemberships = checked(await db2.from("chat_conversation_members").select("id,conversation_id").eq("organization_id", orgId).eq("employee_email", normalizedEmail).is("removed_at", null)) ?? [];
      if (activeMemberships.length) {
        const convIds = [...new Set(activeMemberships.map((m) => m.conversation_id))];
        const convs = checked(await db2.from("chat_conversations").select("id,type,direct_pair_key").eq("organization_id", orgId).in("id", convIds)) ?? [];
        const groupIds = convs.filter((c) => c.type === "group").map((c) => c.id);
        if (groupIds.length) {
          checked(await db2.from("chat_conversation_members").update({ removed_at: now }).eq("organization_id", orgId).eq("employee_email", normalizedEmail).in("conversation_id", groupIds).is("removed_at", null));
        }
        const directConvs = convs.filter((c) => c.type === "direct");
        if (directConvs.length > 0) {
          const tombstoneRes = await Promise.all(
            directConvs.map(
              (dc) => db2.from("chat_conversations").update({
                direct_pair_key: `deleted:${normalizedEmail}:${dc.id}`,
                archived_at: now,
                updated_at: now
              }).eq("id", dc.id).eq("organization_id", orgId)
            )
          );
          for (const r of tombstoneRes) checked(r);
        }
      }
      checked(await db2.from("chat_user_presence").delete().eq("organization_id", orgId).eq("employee_email", normalizedEmail));
      checked(await db2.from("chat_employee_permissions").delete().eq("organization_id", orgId).eq("employee_email", normalizedEmail));
      await db2.from("admin_login_limits").delete().eq("key_hash", await digest(normalizedEmail));
      checked(await db2.from("approved_users").delete().eq("user_id", targetUserId).eq("organization_id", orgId));
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId,
        action: "user_deleted",
        target_id: targetUserId,
        details: `Deleted employee ${existing.name} (${existing.email}) and ${deletedImages} screenshot image(s)`,
        metadata: {
          user_id: existing.user_id,
          name: existing.name,
          email: existing.email,
          department: existing.department ?? null,
          role: existing.role,
          previous_status: existing.status,
          deleted_images: deletedImages
        }
      });
      return { ok: true, userId: targetUserId, deletedImages };
    }
    if (action === "settings") return { settings: checked(await db2.from("workspace_settings").select("*").eq("organization_id", orgId).single()) };
    if (action === "save_settings") {
      const patch = body.settings;
      if (!patch || typeof patch !== "object") fail(400, "Invalid settings");
      const previous = checked(await db2.from("workspace_settings").select("*").eq("organization_id", orgId).maybeSingle());
      const ranges = {
        screenshot_interval_seconds: [30, 3600],
        screenshot_quality: [30, 100],
        screenshot_max_width: [800, 3840],
        sync_interval_seconds: [15, 1800],
        retention_days: [1, 3650],
        idle_timeout_seconds: [60, 3600]
      };
      const update = {};
      for (const [key, [min, max]] of Object.entries(ranges)) {
        if (patch[key] === void 0) continue;
        if (!Number.isInteger(patch[key]) || Number(patch[key]) < min || Number(patch[key]) > max) fail(400, "Invalid " + key);
        update[key] = patch[key];
      }
      for (const key of ["working_hours_start", "working_hours_end"]) {
        if (patch[key] === void 0) continue;
        if (typeof patch[key] !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch[key])) fail(400, "Invalid working hours");
        update[key] = patch[key];
      }
      if (patch.timezone !== void 0) {
        if (typeof patch.timezone !== "string" || !isValidTimeZone(patch.timezone.trim())) fail(400, "Invalid timezone");
        update.timezone = patch.timezone.trim();
      }
      if (patch.enforce_working_hours !== void 0) {
        if (typeof patch.enforce_working_hours !== "boolean") fail(400, "Invalid schedule setting");
        update.enforce_working_hours = patch.enforce_working_hours;
      }
      if (patch.working_days !== void 0) {
        const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
        if (!Array.isArray(patch.working_days) || !patch.working_days.length || patch.working_days.some((d) => !days.includes(d))) fail(400, "Invalid working days");
        update.working_days = [...new Set(patch.working_days)];
      }
      if (patch.blocked_urls !== void 0) {
        try {
          update.blocked_urls = normalizeBlockedUrls(patch.blocked_urls);
        } catch (error) {
          fail(400, error instanceof Error ? error.message : "Invalid blocked sites");
        }
      }
      if (Object.keys(update).length === 0) fail(400, "No settings provided");
      update.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      checked(await db2.from("workspace_settings").update(update).eq("organization_id", orgId));
      await adminAudit({
        actor_user_id: admin.user_id,
        actor_email: admin.email,
        actor_role: admin.role,
        organization_id: orgId,
        action: "settings_updated",
        target_id: orgId,
        details: "Updated workspace settings",
        metadata: { previous: previous ?? null, updated: update }
      });
      return { ok: true };
    }
    if (action === "logs") {
      const teamCtx = admin.role === "manager" ? await loadTeamHierarchy(db2, checked, orgId) : null;
      const allowedUsers = teamCtx ? getAuthorizedUserIdsForManager(admin, teamCtx) : null;
      if (allowedUsers !== null && allowedUsers.size === 0) {
        return { logs: [] };
      }
      let query = db2.from("employee_audit_logs").select("*").eq("organization_id", orgId);
      if (allowedUsers !== null) query = query.in("user_id", [...allowedUsers]);
      if (body.eventAction != null && body.eventAction !== "all") {
        query = query.eq("action", stringField(body.eventAction, "event action", 64));
      }
      const rows = checked(await query.order("timestamp", { ascending: false }).limit(500)) ?? [];
      const scopedLogs = allowedUsers === null ? rows : rows.filter((l) => allowedUsers.has(l.user_id));
      return { logs: scopedLogs };
    }
    fail(400, "Unknown action");
  }
  return async function serveRequest(req) {
    const origin = req.headers.get("origin");
    const allowedOrigin = getEnv("ADMIN_WEB_ORIGIN");
    const cors = {
      "Access-Control-Allow-Origin": allowedOrigin || "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    };
    if (allowedOrigin && origin && origin !== allowedOrigin) return new Response("Forbidden", { status: 403 });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    try {
      return Response.json(await handle(req), { headers: cors });
    } catch (err) {
      if (err instanceof Response) {
        const headers = new Headers(err.headers);
        for (const [key, value] of Object.entries(cors)) headers.set(key, value);
        return new Response(err.body, { status: err.status, headers });
      }
      console.error("admin-api request failed", err instanceof Error ? err.message : "unknown error");
      return Response.json({ error: "Request failed. Check the function logs." }, { status: 500, headers: cors });
    }
  };
}
if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const db2 = createClient(
    Deno.env.get("SUPABASE_URL"),
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  Deno.serve(createAdminApiHandler({ db: db2 }));
}

// supabase/functions/retention-cleanup/index.ts
function checked2(result) {
  if (result.error) throw new Error("Cleanup operation failed");
  return result.data;
}
async function equalSecret(a, b) {
  const encoder2 = new TextEncoder();
  const hash = async (value) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder2.encode(value)));
  const [left, right] = await Promise.all([hash(a), hash(b)]);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
var CHAT_BUCKET2 = "chat-attachments";
var CHAT_BATCH = 200;
async function removeChatFiles(db2, paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 100) {
    const removed = await db2.storage.from(CHAT_BUCKET2).remove(unique.slice(i, i + 100));
    if (removed.error) throw new Error("Chat file deletion failed");
  }
  return unique.length;
}
async function cleanupChatMessages(db2, orgId, cutoff) {
  let files = 0;
  let messages = 0;
  const reported = new Set((checked2(await db2.from("chat_reported_messages").select("message_id").eq("organization_id", orgId).eq("status", "open").limit(1e3)) ?? []).map((r) => r.message_id));
  const touched = /* @__PURE__ */ new Set();
  let after = "";
  for (let batch = 0; batch < 20; batch++) {
    let query = db2.from("chat_messages").select("id,conversation_id,created_at").eq("organization_id", orgId).lt("created_at", cutoff).order("created_at").limit(CHAT_BATCH);
    if (after) query = query.gte("created_at", after);
    const rows = checked2(await query) ?? [];
    const expired = rows.filter((r) => !reported.has(r.id));
    if (expired.length) {
      const ids = expired.map((r) => r.id);
      const attachments = checked2(await db2.from("chat_message_attachments").select("storage_path").eq("organization_id", orgId).in("message_id", ids)) ?? [];
      files += await removeChatFiles(db2, attachments.map((a) => a.storage_path));
      checked2(await db2.from("chat_message_attachments").delete().eq("organization_id", orgId).in("message_id", ids));
      checked2(await db2.from("chat_messages").delete().eq("organization_id", orgId).in("id", ids));
      messages += ids.length;
      for (const r of expired) touched.add(r.conversation_id);
    }
    if (rows.length < CHAT_BATCH) break;
    const last = rows[rows.length - 1].created_at;
    if (!expired.length && last === after) break;
    after = last;
  }
  for (const conversationId of touched) {
    checked2(await db2.from("chat_conversations").update({ last_message_preview: null }).eq("id", conversationId).eq("organization_id", orgId).lt("last_message_at", cutoff));
  }
  return { files, messages };
}
async function cleanupAbandonedUploads(db2, nowIso) {
  const rows = checked2(await db2.from("chat_pending_uploads").select("id,storage_path").lt("expires_at", nowIso).order("expires_at").limit(500)) ?? [];
  if (!rows.length) return 0;
  await removeChatFiles(db2, rows.map((r) => r.storage_path));
  checked2(await db2.from("chat_pending_uploads").delete().in("id", rows.map((r) => r.id)));
  return rows.length;
}
function createRetentionCleanupHandler(deps) {
  const { db: db2 } = deps;
  const removeDriveFile = deps.deleteDriveFileFn ?? deleteDriveFile;
  const nowFn = deps.now ?? (() => Date.now());
  return async function handleRetentionCleanup(req) {
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
    try {
      const config = checked2(await db2.from("internal_cron_config").select("secret_value").eq("key", "retention_cleanup").single());
      if (!config?.secret_value || !await equalSecret(req.headers.get("x-cron-secret") ?? "", config.secret_value)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const allSettings = [];
      for (let offset = 0; ; ) {
        const page = checked2(
          await db2.from("workspace_settings").select("organization_id,retention_days").order("organization_id").range(offset, offset + 499)
        ) ?? [];
        if (!page.length) break;
        allSettings.push(...page);
        if (page.length < 500) break;
        offset += page.length;
      }
      let totalStorageCount = 0;
      let totalDbCount = 0;
      let errorMessage = null;
      const perOrgResults = [];
      const chatRetention = /* @__PURE__ */ new Map();
      for (let offset = 0; ; offset += 500) {
        const page = checked2(await db2.from("chat_org_settings").select("organization_id,message_retention_days").order("organization_id").range(offset, offset + 499)) ?? [];
        for (const row of page) chatRetention.set(row.organization_id, row.message_retention_days);
        if (page.length < 500) break;
      }
      for (const settings of allSettings) {
        const orgId = settings.organization_id;
        const days = settings.retention_days;
        if (!orgId || !Number.isInteger(days) || days < 1 || days > 3650) continue;
        const cutoff = new Date(nowFn() - days * 864e5).toISOString();
        let storageCount = 0;
        let dbCount = 0;
        let orgError = null;
        try {
          for (let batch = 0; batch < 10; batch++) {
            const rows = checked2(await db2.from("screenshots").select("id,storage_bucket,storage_path").eq("organization_id", orgId).eq("is_flagged", false).lt("captured_at", cutoff).order("captured_at").limit(100)) ?? [];
            if (!rows.length) break;
            const deletedIds = [];
            const supaRows = rows.filter((r) => r.storage_bucket === "screenshots");
            const supaPaths = supaRows.map((r) => r.storage_path).filter(Boolean);
            if (supaPaths.length) {
              const removed = await db2.storage.from("screenshots").remove(supaPaths);
              if (removed.error) throw new Error("Screenshot storage deletion failed");
            }
            for (const r of supaRows) deletedIds.push(r.id);
            const driveRows = rows.filter((r) => r.storage_bucket === "google_drive");
            let driveFailure = null;
            const DRIVE_CONCURRENCY = 10;
            for (let i = 0; i < driveRows.length; i += DRIVE_CONCURRENCY) {
              const chunk = driveRows.slice(i, i + DRIVE_CONCURRENCY);
              const settled = await Promise.allSettled(
                chunk.map(async (r) => {
                  if (r.storage_path) await removeDriveFile(r.storage_path);
                  return r.id;
                })
              );
              for (const res of settled) {
                if (res.status === "fulfilled") deletedIds.push(res.value);
                else if (!driveFailure) driveFailure = res.reason instanceof Error ? res.reason : new Error("Google Drive delete failed");
              }
            }
            if (deletedIds.length > 0) {
              storageCount += deletedIds.length;
              checked2(await db2.from("screenshots").delete().eq("organization_id", orgId).in("id", deletedIds));
              dbCount += deletedIds.length;
            }
            if (driveFailure) throw driveFailure;
          }
        } catch (err) {
          orgError = err instanceof Error ? err.message : "Screenshot cleanup failed";
        }
        try {
          const historyDeleted = checked2(await db2.rpc("cleanup_organization_history", {
            p_organization_id: orgId,
            p_cutoff: cutoff
          }));
          dbCount += Number(historyDeleted ?? 0);
        } catch {
          orgError = orgError ? `${orgError}; Activity cleanup failed` : "Activity cleanup failed";
        }
        const chatDays = chatRetention.get(orgId);
        if (chatDays !== void 0 && Number.isInteger(chatDays) && chatDays >= 1 && chatDays <= 3650) {
          try {
            const chat = await cleanupChatMessages(db2, orgId, new Date(nowFn() - chatDays * 864e5).toISOString());
            storageCount += chat.files;
            dbCount += chat.messages;
          } catch {
            orgError = orgError ? `${orgError}; Chat cleanup failed` : "Chat cleanup failed";
          }
        }
        try {
          checked2(await db2.from("retention_cleanup_logs").insert({
            organization_id: orgId,
            triggered_by: "cron",
            retention_days: days,
            cutoff_at: cutoff,
            deleted_storage_count: storageCount,
            deleted_db_count: dbCount,
            error_message: orgError
          }));
        } catch {
          orgError = orgError ? `${orgError}; Failed to write cleanup log` : "Failed to write cleanup log";
        }
        totalStorageCount += storageCount;
        totalDbCount += dbCount;
        perOrgResults.push({ organization_id: orgId, deleted_storage_count: storageCount, deleted_db_count: dbCount, error: orgError });
        if (orgError) errorMessage = errorMessage ? `${errorMessage}; ${orgId}: ${orgError}` : `${orgId}: ${orgError}`;
      }
      try {
        totalStorageCount += await cleanupAbandonedUploads(db2, new Date(nowFn()).toISOString());
      } catch {
        errorMessage = errorMessage ? `${errorMessage}; Unfinished upload cleanup failed` : "Unfinished upload cleanup failed";
      }
      return Response.json(
        { deleted_storage_count: totalStorageCount, deleted_db_count: totalDbCount, organizations: perOrgResults, error: errorMessage },
        { status: errorMessage ? 500 : 200 }
      );
    } catch {
      console.error("Retention cleanup failed");
      return new Response("Cleanup failed", { status: 500 });
    }
  };
}
if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const db2 = createClient(
    Deno.env.get("SUPABASE_URL"),
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  Deno.serve(createRetentionCleanupHandler({ db: db2 }));
}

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

// server/mariadbClient.ts
var import_node_crypto = __toESM(require("crypto"));
var import_promise = __toESM(require("mysql2/promise"));

// server/schemaMeta.ts
var SCHEMA_META = {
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

// server/mariadbClient.ts
function getTableMeta(table) {
  const meta = SCHEMA_META[table];
  if (!meta) throw new Error(`Unknown table: ${table}`);
  return meta;
}
function assertCol(meta, col) {
  const trimmed = col.trim();
  if (!meta.cols.includes(trimmed) && !meta.virtuals.includes(trimmed)) {
    throw new Error(`Invalid column "${trimmed}"`);
  }
  return `\`${trimmed}\``;
}
function toMariaDatetime(value) {
  if (value === null || value === void 0 || value === "") return null;
  if (value instanceof Date) {
    return value.toISOString().replace("T", " ").replace("Z", "000").slice(0, 26);
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    return str.slice(0, 26);
  }
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return str;
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}000`;
}
function fromMariaDatetime(value) {
  if (value === null || value === void 0) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value).trim();
  if (!str) return null;
  if (str.includes("T") && (str.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(str))) {
    const ms2 = Date.parse(str);
    return Number.isFinite(ms2) ? new Date(ms2).toISOString() : str;
  }
  const normalized = str.replace(" ", "T") + "Z";
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
}
function serializeValue(meta, col, value) {
  if (value === void 0) return void 0;
  if (value === null) return null;
  if (meta.booleans.includes(col)) {
    return value ? 1 : 0;
  }
  if (meta.jsons.includes(col)) {
    return typeof value === "string" ? value : JSON.stringify(value);
  }
  if (meta.datetimes.includes(col)) {
    return toMariaDatetime(value);
  }
  if (meta.dates.includes(col)) {
    const str = value instanceof Date ? value.toISOString() : String(value);
    return str.slice(0, 10);
  }
  if (value instanceof Date) {
    return toMariaDatetime(value);
  }
  return value;
}
function deserializeRow(meta, raw) {
  const row = {};
  for (const [col, val] of Object.entries(raw)) {
    if (val === null || val === void 0) {
      row[col] = null;
    } else if (meta.booleans.includes(col)) {
      row[col] = val === 1 || val === true || val === "1";
    } else if (meta.jsons.includes(col)) {
      if (typeof val === "string") {
        try {
          row[col] = JSON.parse(val);
        } catch {
          row[col] = val;
        }
      } else {
        row[col] = val;
      }
    } else if (meta.datetimes.includes(col)) {
      row[col] = fromMariaDatetime(val);
    } else if (meta.dates.includes(col)) {
      row[col] = val instanceof Date ? val.toISOString().slice(0, 10) : String(val).slice(0, 10);
    } else if (meta.numbers.includes(col)) {
      row[col] = typeof val === "string" ? Number(val) : val;
    } else {
      row[col] = val;
    }
  }
  return row;
}
function mapMysqlError(err) {
  const e = err;
  if (e?.errno === 1062 || e?.code === "ER_DUP_ENTRY") {
    return { code: "23505", message: e.message || "Duplicate key violation" };
  }
  if (e?.errno === 1452 || e?.code === "ER_NO_REFERENCED_ROW_2") {
    return { code: "23503", message: e.message || "Foreign key violation" };
  }
  if (e?.errno === 4025 || e?.code === "ER_CHECK_CONSTRAINT_VIOLATED") {
    return { code: "23514", message: e.message || "Check constraint violation" };
  }
  return { code: e?.code, message: e?.message || "Database error" };
}
function splitTopLevel(input, sep = ",") {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of input) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseSelectString(raw) {
  if (!raw || raw.trim() === "*") {
    return { columns: "*", embeds: [] };
  }
  const parts = splitTopLevel(raw, ",");
  const columns = [];
  const embeds = [];
  let hasStar = false;
  for (const part of parts) {
    const embedMatch = /^(?:(\w+):)?(\w+)(?:!(\w+))?\(([\s\S]+)\)$/.exec(part);
    if (embedMatch) {
      const [, alias, targetTable, fkHint, innerSelect] = embedMatch;
      embeds.push({
        alias: alias || targetTable,
        targetTable,
        fkHint: fkHint || null,
        innerSelect: innerSelect.trim()
      });
    } else if (part === "*") {
      hasStar = true;
    } else {
      columns.push(part.trim());
    }
  }
  return { columns: hasStar ? "*" : columns, embeds };
}
function parseFilterExpr(meta, expr) {
  const trimmed = expr.trim();
  const groupMatch = /^(and|or)\(([\s\S]+)\)$/i.exec(trimmed);
  if (groupMatch) {
    const op2 = groupMatch[1].toUpperCase();
    const parts = splitTopLevel(groupMatch[2], ",").map((p) => parseFilterExpr(meta, p));
    return {
      sql: `(${parts.map((p) => p.sql).join(` ${op2} `)})`,
      params: parts.flatMap((p) => p.params)
    };
  }
  const dot1 = trimmed.indexOf(".");
  if (dot1 <= 0) throw new Error(`Invalid filter expression: ${trimmed}`);
  const col = trimmed.slice(0, dot1);
  const rest = trimmed.slice(dot1 + 1);
  const dot2 = rest.indexOf(".");
  if (dot2 <= 0) throw new Error(`Invalid filter expression: ${trimmed}`);
  const op = rest.slice(0, dot2).toLowerCase();
  const rawVal = rest.slice(dot2 + 1);
  const colSql = assertCol(meta, col);
  switch (op) {
    case "is":
      if (rawVal === "null") return { sql: `${colSql} IS NULL`, params: [] };
      if (rawVal === "true") return { sql: `${colSql} = 1`, params: [] };
      if (rawVal === "false") return { sql: `${colSql} = 0`, params: [] };
      throw new Error(`Unsupported IS value: ${rawVal}`);
    case "eq":
      return { sql: `${colSql} = ?`, params: [serializeValue(meta, col, rawVal)] };
    case "neq":
      return { sql: `${colSql} <> ?`, params: [serializeValue(meta, col, rawVal)] };
    case "gt":
      return { sql: `${colSql} > ?`, params: [serializeValue(meta, col, rawVal)] };
    case "gte":
      return { sql: `${colSql} >= ?`, params: [serializeValue(meta, col, rawVal)] };
    case "lt":
      return { sql: `${colSql} < ?`, params: [serializeValue(meta, col, rawVal)] };
    case "lte":
      return { sql: `${colSql} <= ?`, params: [serializeValue(meta, col, rawVal)] };
    case "like":
    case "ilike":
      return { sql: `${colSql} LIKE ?`, params: [rawVal] };
    default:
      throw new Error(`Unsupported filter operator in expression: ${op}`);
  }
}
function findFkForEmbed(meta, embed) {
  const candidates = meta.fks.filter((f) => f.refTable === embed.targetTable);
  if (candidates.length === 1) return candidates[0];
  if (embed.fkHint) {
    const byName = candidates.find((f) => f.name === embed.fkHint);
    if (byName) return byName;
    const byCol = candidates.find((f) => embed.fkHint.includes(`_${f.col}_`) || embed.fkHint.endsWith(`_${f.col}_fkey`));
    if (byCol) return byCol;
  }
  if (candidates.length > 0) return candidates[0];
  throw new Error(`No foreign key from table to "${embed.targetTable}"`);
}
function nowUtcDatetime() {
  return toMariaDatetime(/* @__PURE__ */ new Date());
}
var MariaQueryBuilder = class {
  constructor(pool, table) {
    this.pool = pool;
    this.table = table;
    getTableMeta(table);
  }
  pool;
  table;
  op = "select";
  selectRaw = "*";
  selectOpts = {};
  wantsReturn = false;
  payload = null;
  upsertOptions = {};
  filters = [];
  orders = [];
  limitCount = null;
  offsetCount = null;
  mode = "many";
  select(columns = "*", options) {
    if (this.op === "select") {
      this.selectRaw = columns;
      if (options) this.selectOpts = options;
    } else {
      this.wantsReturn = true;
      this.selectRaw = columns;
    }
    return this;
  }
  insert(values) {
    this.op = "insert";
    this.payload = values;
    return this;
  }
  update(values) {
    this.op = "update";
    this.payload = values;
    return this;
  }
  upsert(values, options) {
    this.op = "upsert";
    this.payload = values;
    if (options) this.upsertOptions = options;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} = ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  neq(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} <> ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  gt(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} > ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  gte(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} >= ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  lt(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} < ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  lte(col, val) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} <= ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }
  in(col, vals) {
    const meta = getTableMeta(this.table);
    if (!Array.isArray(vals) || vals.length === 0) {
      this.filters.push({ sql: "1 = 0", params: [] });
      return this;
    }
    const placeholders = vals.map(() => "?").join(", ");
    this.filters.push({
      sql: `${assertCol(meta, col)} IN (${placeholders})`,
      params: vals.map((v) => serializeValue(meta, col, v))
    });
    return this;
  }
  is(col, val) {
    const meta = getTableMeta(this.table);
    const colSql = assertCol(meta, col);
    if (val === null) this.filters.push({ sql: `${colSql} IS NULL`, params: [] });
    else this.filters.push({ sql: `${colSql} = ?`, params: [val ? 1 : 0] });
    return this;
  }
  not(col, operator, val) {
    const meta = getTableMeta(this.table);
    const colSql = assertCol(meta, col);
    const op = operator.toLowerCase();
    if (op === "is" && val === null) {
      this.filters.push({ sql: `${colSql} IS NOT NULL`, params: [] });
    } else if (op === "eq") {
      this.filters.push({ sql: `${colSql} <> ?`, params: [serializeValue(meta, col, val)] });
    } else if (op === "in" && Array.isArray(val) && val.length > 0) {
      this.filters.push({
        sql: `${colSql} NOT IN (${val.map(() => "?").join(", ")})`,
        params: val.map((v) => serializeValue(meta, col, v))
      });
    } else {
      throw new Error(`Unsupported NOT operator: ${operator}`);
    }
    return this;
  }
  or(expr) {
    const meta = getTableMeta(this.table);
    const branches = splitTopLevel(expr, ",").map((p) => parseFilterExpr(meta, p));
    if (branches.length > 0) {
      this.filters.push({
        sql: `(${branches.map((b) => b.sql).join(" OR ")})`,
        params: branches.flatMap((b) => b.params)
      });
    }
    return this;
  }
  like(col, pattern) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} LIKE ?`, params: [pattern] });
    return this;
  }
  ilike(col, pattern) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `LOWER(${assertCol(meta, col)}) LIKE LOWER(?)`, params: [pattern] });
    return this;
  }
  order(col, opts) {
    getTableMeta(this.table);
    this.orders.push({
      col,
      asc: opts?.ascending !== false,
      nullsFirst: opts?.nullsFirst
    });
    return this;
  }
  limit(n) {
    this.limitCount = Math.max(0, Math.floor(n));
    return this;
  }
  range(from, to) {
    const start = Math.max(0, Math.floor(from));
    const end = Math.max(start, Math.floor(to));
    this.offsetCount = start;
    this.limitCount = end - start + 1;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybeSingle";
    return this;
  }
  overrideTypes() {
    return this;
  }
  buildWhere() {
    if (!this.filters.length) return { sql: "", params: [] };
    return {
      sql: " WHERE " + this.filters.map((f) => f.sql).join(" AND "),
      params: this.filters.flatMap((f) => f.params)
    };
  }
  buildOrderBy(meta) {
    if (!this.orders.length) return "";
    const clauses = this.orders.map((o) => {
      const colSql = assertCol(meta, o.col);
      const dir = o.asc ? "ASC" : "DESC";
      if (o.nullsFirst === false) {
        return `(${colSql} IS NULL) ASC, ${colSql} ${dir}`;
      }
      if (o.nullsFirst === true) {
        return `(${colSql} IS NULL) DESC, ${colSql} ${dir}`;
      }
      return `${colSql} ${dir}`;
    });
    return " ORDER BY " + clauses.join(", ");
  }
  async resolveEmbeds(table, rows, parsed) {
    if (!rows.length || !parsed.embeds.length) return rows;
    const meta = getTableMeta(table);
    for (const embed of parsed.embeds) {
      const fk = findFkForEmbed(meta, embed);
      const targetMeta = getTableMeta(embed.targetTable);
      const innerParsed = parseSelectString(embed.innerSelect);
      const refIds = [...new Set(rows.map((r) => r[fk.col]).filter((v) => v !== null && v !== void 0))];
      if (!refIds.length) {
        for (const row of rows) row[embed.alias] = null;
        continue;
      }
      const needCols = innerParsed.columns === "*" ? "*" : [.../* @__PURE__ */ new Set([fk.refCol, ...innerParsed.columns, ...innerParsed.embeds.map((e) => findFkForEmbed(targetMeta, e).col)])].map((c) => assertCol(targetMeta, c)).join(", ");
      const placeholders = refIds.map(() => "?").join(", ");
      const [rawTargets] = await this.pool.query(
        `SELECT ${needCols} FROM \`${embed.targetTable}\` WHERE \`${fk.refCol}\` IN (${placeholders})`,
        refIds
      );
      const deserialized = rawTargets.map((r) => deserializeRow(targetMeta, r));
      const enriched = await this.resolveEmbeds(embed.targetTable, deserialized, innerParsed);
      const byId = /* @__PURE__ */ new Map();
      for (const item of enriched) byId.set(item[fk.refCol], item);
      for (const row of rows) {
        const keyVal = row[fk.col];
        const found = keyVal !== null && keyVal !== void 0 ? byId.get(keyVal) ?? null : null;
        if (!found) {
          row[embed.alias] = null;
        } else if (innerParsed.columns === "*") {
          row[embed.alias] = found;
        } else {
          const picked = {};
          for (const c of innerParsed.columns) picked[c] = found[c] ?? null;
          for (const sub of innerParsed.embeds) picked[sub.alias] = found[sub.alias] ?? null;
          row[embed.alias] = picked;
        }
      }
    }
    return rows;
  }
  finalizeRows(rows) {
    if (this.mode === "single") {
      if (rows.length !== 1) {
        return { data: null, error: { code: "PGRST116", message: rows.length === 0 ? "Row not found" : "Multiple rows returned" } };
      }
      return { data: rows[0], error: null };
    }
    if (this.mode === "maybeSingle") {
      if (rows.length > 1) {
        return { data: null, error: { code: "PGRST116", message: "Multiple rows returned" } };
      }
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }
  async runSelect() {
    const meta = getTableMeta(this.table);
    const parsed = parseSelectString(this.selectRaw);
    const where = this.buildWhere();
    let count = null;
    if (this.selectOpts.count === "exact") {
      const [countRows] = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM \`${this.table}\`${where.sql}`,
        where.params
      );
      count = Number(countRows[0]?.cnt ?? 0);
      if (this.selectOpts.head) {
        return { data: null, error: null, count };
      }
    }
    const selectCols = parsed.columns === "*" ? "*" : [.../* @__PURE__ */ new Set([
      ...parsed.columns,
      ...parsed.embeds.map((e) => findFkForEmbed(meta, e).col)
    ])].map((c) => assertCol(meta, c)).join(", ");
    let sql = `SELECT ${selectCols} FROM \`${this.table}\`${where.sql}${this.buildOrderBy(meta)}`;
    const params = [...where.params];
    if (this.limitCount !== null) {
      sql += " LIMIT ?";
      params.push(this.limitCount);
      if (this.offsetCount !== null) {
        sql += " OFFSET ?";
        params.push(this.offsetCount);
      }
    } else if (this.offsetCount !== null) {
      sql += " LIMIT 18446744073709551615 OFFSET ?";
      params.push(this.offsetCount);
    }
    const [rawRows] = await this.pool.query(sql, params);
    const rows = rawRows.map((r) => deserializeRow(meta, r));
    await this.resolveEmbeds(this.table, rows, parsed);
    if (parsed.columns !== "*" && parsed.embeds.length > 0) {
      const keep = /* @__PURE__ */ new Set([...parsed.columns, ...parsed.embeds.map((e) => e.alias)]);
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          if (!keep.has(key)) delete row[key];
        }
      }
    }
    const result = this.finalizeRows(rows);
    if (this.selectOpts.count === "exact") result.count = count;
    return result;
  }
  async fetchByRowsKeys(meta, rows) {
    if (!rows.length) return [];
    const parsed = parseSelectString(this.selectRaw);
    const cols = parsed.columns === "*" ? "*" : parsed.columns.map((c) => assertCol(meta, c)).join(", ");
    if (meta.pk.length === 1) {
      const pkCol = meta.pk[0];
      const ids = rows.map((r) => r[pkCol]).filter((v) => v !== void 0 && v !== null);
      if (!ids.length) return [];
      const [fetched2] = await this.pool.query(
        `SELECT ${cols} FROM \`${this.table}\` WHERE \`${pkCol}\` IN (${ids.map(() => "?").join(", ")})`,
        ids
      );
      const out2 = fetched2.map((r) => deserializeRow(meta, r));
      await this.resolveEmbeds(this.table, out2, parsed);
      return out2;
    }
    const orClauses = [];
    const params = [];
    for (const r of rows) {
      orClauses.push("(" + meta.pk.map((k) => `\`${k}\` = ?`).join(" AND ") + ")");
      for (const k of meta.pk) params.push(serializeValue(meta, k, r[k]));
    }
    const [fetched] = await this.pool.query(
      `SELECT ${cols} FROM \`${this.table}\` WHERE ${orClauses.join(" OR ")}`,
      params
    );
    const out = fetched.map((r) => deserializeRow(meta, r));
    await this.resolveEmbeds(this.table, out, parsed);
    return out;
  }
  prepareInsertRows(meta, input) {
    const arr = Array.isArray(input) ? input : [input];
    return arr.map((orig) => {
      const copy = { ...orig };
      if (meta.autoUuid && (copy.id === void 0 || copy.id === null || copy.id === "")) {
        copy.id = import_node_crypto.default.randomUUID();
      }
      if (this.table === "live_screen_sessions") {
        if (!copy.expires_at) copy.expires_at = new Date(Date.now() + 2 * 60 * 1e3).toISOString();
        if (!copy.viewer_until) copy.viewer_until = new Date(Date.now() + 20 * 1e3).toISOString();
      }
      if (this.table === "chat_pending_uploads" && !copy.expires_at) {
        copy.expires_at = new Date(Date.now() + 2 * 60 * 60 * 1e3).toISOString();
      }
      return copy;
    });
  }
  async runInsert(isUpsert) {
    const meta = getTableMeta(this.table);
    const prepared = this.prepareInsertRows(meta, this.payload ?? []);
    if (!prepared.length) return this.finalizeRows([]);
    const allCols = [...new Set(prepared.flatMap((r) => Object.keys(r)).filter((c) => meta.cols.includes(c)))];
    if (!allCols.length) return { data: null, error: { message: "No valid columns provided" } };
    const colSql = allCols.map((c) => `\`${c}\``).join(", ");
    const rowPlaceholders = prepared.map(() => `(${allCols.map(() => "?").join(", ")})`).join(", ");
    const params = [];
    for (const row of prepared) {
      for (const col of allCols) {
        params.push(row[col] === void 0 ? null : serializeValue(meta, col, row[col]));
      }
    }
    let sql = "";
    if (isUpsert) {
      if (this.upsertOptions.ignoreDuplicates) {
        sql = `INSERT IGNORE INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
      } else {
        const conflictCols = new Set(
          (this.upsertOptions.onConflict ? this.upsertOptions.onConflict.split(",") : meta.pk).map((c) => c.trim()).filter(Boolean)
        );
        const updatable = allCols.filter((c) => !conflictCols.has(c) && !meta.pk.includes(c));
        if (updatable.length > 0) {
          const assignments = updatable.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(", ");
          sql = `INSERT INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders} ON DUPLICATE KEY UPDATE ${assignments}`;
        } else {
          sql = `INSERT IGNORE INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
        }
      }
    } else {
      sql = `INSERT INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
    }
    await this.pool.query(sql, params);
    if (!this.wantsReturn) return { data: null, error: null };
    if (isUpsert && this.upsertOptions.onConflict) {
      const conflictCols = this.upsertOptions.onConflict.split(",").map((c) => c.trim()).filter((c) => meta.cols.includes(c));
      if (conflictCols.length > 0) {
        const orClauses = [];
        const fetchParams = [];
        for (const row of prepared) {
          if (conflictCols.every((c) => row[c] !== void 0 && row[c] !== null)) {
            orClauses.push("(" + conflictCols.map((c) => `\`${c}\` = ?`).join(" AND ") + ")");
            for (const c of conflictCols) fetchParams.push(serializeValue(meta, c, row[c]));
          }
        }
        if (orClauses.length > 0) {
          const parsed = parseSelectString(this.selectRaw);
          const cols = parsed.columns === "*" ? "*" : parsed.columns.map((c) => assertCol(meta, c)).join(", ");
          const [fetched] = await this.pool.query(
            `SELECT ${cols} FROM \`${this.table}\` WHERE ${orClauses.join(" OR ")}`,
            fetchParams
          );
          const out = fetched.map((r) => deserializeRow(meta, r));
          await this.resolveEmbeds(this.table, out, parsed);
          return this.finalizeRows(out);
        }
      }
    }
    const returned = await this.fetchByRowsKeys(meta, prepared);
    return this.finalizeRows(returned);
  }
  async runUpdate() {
    const meta = getTableMeta(this.table);
    const patch = this.payload ?? {};
    const cols = Object.keys(patch).filter((c) => meta.cols.includes(c) && patch[c] !== void 0);
    if (!cols.length) return this.wantsReturn ? this.finalizeRows([]) : { data: null, error: null };
    const where = this.buildWhere();
    let targetKeys = [];
    if (this.wantsReturn) {
      const pkCols = meta.pk.map((k) => `\`${k}\``).join(", ");
      const [found] = await this.pool.query(
        `SELECT ${pkCols} FROM \`${this.table}\`${where.sql}`,
        where.params
      );
      targetKeys = found;
      if (!targetKeys.length) return this.finalizeRows([]);
    }
    const setSql = cols.map((c) => `\`${c}\` = ?`).join(", ");
    const setParams = cols.map((c) => serializeValue(meta, c, patch[c]));
    await this.pool.query(
      `UPDATE \`${this.table}\` SET ${setSql}${where.sql}`,
      [...setParams, ...where.params]
    );
    if (!this.wantsReturn) return { data: null, error: null };
    const returned = await this.fetchByRowsKeys(meta, targetKeys);
    return this.finalizeRows(returned);
  }
  async runDelete() {
    const meta = getTableMeta(this.table);
    const where = this.buildWhere();
    let preFetched = [];
    if (this.wantsReturn) {
      const parsed = parseSelectString(this.selectRaw);
      const cols = parsed.columns === "*" ? "*" : parsed.columns.map((c) => assertCol(meta, c)).join(", ");
      const [found] = await this.pool.query(
        `SELECT ${cols} FROM \`${this.table}\`${where.sql}`,
        where.params
      );
      preFetched = found.map((r) => deserializeRow(meta, r));
      await this.resolveEmbeds(this.table, preFetched, parsed);
    }
    await this.pool.query(`DELETE FROM \`${this.table}\`${where.sql}`, where.params);
    return this.wantsReturn ? this.finalizeRows(preFetched) : { data: null, error: null };
  }
  async execute() {
    try {
      switch (this.op) {
        case "select":
          return await this.runSelect();
        case "insert":
          return await this.runInsert(false);
        case "upsert":
          return await this.runInsert(true);
        case "update":
          return await this.runUpdate();
        case "delete":
          return await this.runDelete();
      }
    } catch (err) {
      return { data: null, error: mapMysqlError(err) };
    }
  }
  then(onfulfilled, onrejected) {
    return this.execute().then(onfulfilled, onrejected);
  }
};
function createMariaDbClient(config, storage2) {
  const pool = import_promise.default.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? {} : void 0,
    waitForConnections: true,
    connectionLimit: config.connectionLimit ?? 10,
    timezone: "Z",
    dateStrings: true,
    charset: "utf8mb4"
  });
  async function runRpc(fn, args = {}) {
    try {
      if (fn === "consume_rate_limit" || fn === "consume_admin_login_attempt") {
        const key = String(args.p_key ?? "");
        const maxAttempts = fn === "consume_admin_login_attempt" ? 10 : Math.max(1, Number(args.p_max_attempts ?? 10));
        const windowMinutes = fn === "consume_admin_login_attempt" ? 15 : Math.max(1, Number(args.p_window_minutes ?? 15));
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          await conn.query(
            `INSERT INTO \`admin_login_limits\` (\`key_hash\`, \`window_started_at\`, \`attempts\`)
             VALUES (?, UTC_TIMESTAMP(6), 1)
             ON DUPLICATE KEY UPDATE
               \`attempts\` = IF(\`window_started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL ? MINUTE), 1, \`attempts\` + 1),
               \`window_started_at\` = IF(\`window_started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL ? MINUTE), UTC_TIMESTAMP(6), \`window_started_at\`)`,
            [key, windowMinutes, windowMinutes]
          );
          const [rows] = await conn.query(
            "SELECT `attempts` FROM `admin_login_limits` WHERE `key_hash` = ? LIMIT 1",
            [key]
          );
          await conn.commit();
          const attempts = Number(rows[0]?.attempts ?? 0);
          return { data: attempts <= maxAttempts, error: null };
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }
      if (fn === "super_dashboard_snapshot") {
        const [orgsRaw] = await pool.query("SELECT * FROM `organizations` ORDER BY `created_at`, `id`");
        const [userStatsRaw] = await pool.query(
          `SELECT \`organization_id\`,
                  SUM(CASE WHEN \`role\` = 'employee' THEN 1 ELSE 0 END) AS total_employees,
                  SUM(CASE WHEN \`role\` = 'employee' AND \`status\` = 'active' THEN 1 ELSE 0 END) AS active_employees
           FROM \`approved_users\`
           WHERE \`role\` IN ('employee', 'admin')
           GROUP BY \`organization_id\``
        );
        const [adminsRaw] = await pool.query(
          `SELECT \`organization_id\`, \`user_id\`, \`name\`, \`email\`
           FROM \`approved_users\`
           WHERE \`role\` = 'admin' AND \`status\` = 'active'
           ORDER BY \`user_id\``
        );
        const [trackingRaw] = await pool.query(
          `SELECT \`organization_id\`, COUNT(DISTINCT \`user_id\`) AS active_tracking_users
           FROM \`device_status\`
           WHERE \`status\` = 'monitoring' AND \`last_seen\` > DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 3 MINUTE)
           GROUP BY \`organization_id\``
        );
        const [storageRaw] = await pool.query(
          `SELECT \`organization_id\`, COUNT(*) AS screenshots_count, COALESCE(SUM(\`size_bytes\`), 0) AS storage_bytes
           FROM \`screenshots\`
           WHERE \`status\` = 'uploaded'
           GROUP BY \`organization_id\``
        );
        const userStats = new Map(userStatsRaw.map((r) => [String(r.organization_id), r]));
        const trackingStats = new Map(trackingRaw.map((r) => [String(r.organization_id), Number(r.active_tracking_users ?? 0)]));
        const storageStats = new Map(storageRaw.map((r) => [String(r.organization_id), r]));
        const adminsByOrg = /* @__PURE__ */ new Map();
        for (const a of adminsRaw) {
          const oid = String(a.organization_id);
          if (!adminsByOrg.has(oid)) adminsByOrg.set(oid, []);
          adminsByOrg.get(oid).push({ user_id: a.user_id, name: a.name, email: a.email });
        }
        const orgMeta = getTableMeta("organizations");
        let activeOrgs = 0;
        let inactiveOrgs = 0;
        let totalEmployees = 0;
        let activeTrackingUsers = 0;
        let totalStorageBytes = 0;
        const organizations = orgsRaw.map((raw) => {
          const org = deserializeRow(orgMeta, raw);
          const id = String(org.id);
          const us = userStats.get(id);
          const ss = storageStats.get(id);
          const totalEmp = Number(us?.total_employees ?? 0);
          const activeEmp = Number(us?.active_employees ?? 0);
          const activeTrack = trackingStats.get(id) ?? 0;
          const bytes = Number(ss?.storage_bytes ?? 0);
          const shotCount = Number(ss?.screenshots_count ?? 0);
          if (org.status === "active") activeOrgs++;
          else inactiveOrgs++;
          totalEmployees += totalEmp;
          activeTrackingUsers += activeTrack;
          totalStorageBytes += bytes;
          return {
            ...org,
            admins: adminsByOrg.get(id) ?? [],
            total_employees: totalEmp,
            active_employees: activeEmp,
            active_tracking_users: activeTrack,
            storage_bytes: bytes,
            screenshots_count: shotCount
          };
        });
        return {
          data: {
            organizations,
            summary: {
              total_organizations: organizations.length,
              active_organizations: activeOrgs,
              inactive_organizations: inactiveOrgs,
              total_employees: totalEmployees,
              active_tracking_users: activeTrackingUsers,
              total_storage_bytes: totalStorageBytes
            }
          },
          error: null
        };
      }
      if (fn === "admin_daily_usage") {
        const orgId = String(args.p_organization_id ?? "");
        const date = String(args.p_date ?? "");
        const [rows] = await pool.query(
          `SELECT l.\`app_name\`, l.\`url\`, l.\`duration_seconds\`
           FROM \`application_logs\` l
           JOIN \`approved_users\` u ON u.\`user_id\` = l.\`user_id\`
           WHERE l.\`organization_id\` = ?
             AND u.\`organization_id\` = ?
             AND u.\`role\` = 'employee'
             AND l.\`local_date\` = ?
             AND l.\`duration_seconds\` > 0`,
          [orgId, orgId, date]
        );
        const appMap = /* @__PURE__ */ new Map();
        const siteMap = /* @__PURE__ */ new Map();
        let totalSeconds = 0;
        let websiteSeconds = 0;
        for (const r of rows) {
          const secs = Number(r.duration_seconds ?? 0);
          const app = String(r.app_name ?? "");
          totalSeconds += secs;
          appMap.set(app, (appMap.get(app) ?? 0) + secs);
          if (typeof r.url === "string" && r.url) {
            const m = /^https?:\/\/([^/?#@]+)(?:[/?#]|$)/i.exec(r.url);
            if (m) {
              const host = m[1].toLowerCase();
              websiteSeconds += secs;
              siteMap.set(host, (siteMap.get(host) ?? 0) + secs);
            }
          }
        }
        const top = (map) => [...map.entries()].map(([label, seconds]) => ({ label, seconds })).sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label)).slice(0, 5);
        return {
          data: { totalSeconds, websiteSeconds, apps: top(appMap), sites: top(siteMap) },
          error: null
        };
      }
      if (fn === "chat_storage_usage") {
        const orgId = String(args.p_organization_id ?? "");
        const [rows] = await pool.query(
          "SELECT COUNT(*) AS file_count, COALESCE(SUM(`file_size`), 0) AS total_bytes FROM `chat_message_attachments` WHERE `organization_id` = ?",
          [orgId]
        );
        const r = rows[0] ?? {};
        return {
          data: [{ file_count: Number(r.file_count ?? 0), total_bytes: Number(r.total_bytes ?? 0) }],
          error: null
        };
      }
      if (fn === "review_leave_atomic") {
        const orgId = String(args.p_organization_id ?? "");
        const requestId = String(args.p_request_id ?? "");
        const decision = String(args.p_decision ?? "");
        const actorUserId = String(args.p_actor_user_id ?? "");
        const remarks = args.p_remarks !== void 0 && args.p_remarks !== null ? String(args.p_remarks) : null;
        if (decision !== "approved" && decision !== "rejected") {
          return { data: null, error: { message: "Invalid leave decision" } };
        }
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const [reqRows] = await conn.query(
            "SELECT * FROM `leave_requests` WHERE `id` = ? AND `organization_id` = ? FOR UPDATE",
            [requestId, orgId]
          );
          const reqRaw = reqRows[0];
          if (!reqRaw) {
            await conn.rollback();
            return { data: null, error: { message: "LEAVE_NOT_FOUND" } };
          }
          if (reqRaw.status !== "pending") {
            await conn.rollback();
            return { data: null, error: { message: "LEAVE_ALREADY_PROCESSED" } };
          }
          const reqYear = Number(String(reqRaw.from_date).slice(0, 4));
          const [ltRows] = await conn.query(
            "SELECT `default_annual_quota` FROM `leave_types` WHERE `id` = ? AND `organization_id` = ? LIMIT 1",
            [reqRaw.leave_type_id, orgId]
          );
          const quota = Number(ltRows[0]?.default_annual_quota ?? 0);
          await conn.query(
            `INSERT IGNORE INTO \`leave_balances\` (\`id\`, \`organization_id\`, \`user_id\`, \`leave_type_id\`, \`year\`, \`allocated_days\`, \`used_days\`, \`pending_days\`)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0)`,
            [import_node_crypto.default.randomUUID(), orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear, quota]
          );
          const totalDays = Number(reqRaw.total_days ?? 0);
          if (decision === "approved") {
            await conn.query(
              `UPDATE \`leave_balances\`
               SET \`pending_days\` = GREATEST(0, \`pending_days\` - ?),
                   \`used_days\` = \`used_days\` + ?,
                   \`updated_at\` = UTC_TIMESTAMP(6)
               WHERE \`organization_id\` = ? AND \`user_id\` = ? AND \`leave_type_id\` = ? AND \`year\` = ?`,
              [totalDays, totalDays, orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear]
            );
          } else {
            await conn.query(
              `UPDATE \`leave_balances\`
               SET \`pending_days\` = GREATEST(0, \`pending_days\` - ?),
                   \`updated_at\` = UTC_TIMESTAMP(6)
               WHERE \`organization_id\` = ? AND \`user_id\` = ? AND \`leave_type_id\` = ? AND \`year\` = ?`,
              [totalDays, orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear]
            );
          }
          await conn.query(
            `UPDATE \`leave_requests\`
             SET \`status\` = ?, \`reviewed_by\` = ?, \`reviewed_at\` = UTC_TIMESTAMP(6), \`remarks\` = ?, \`updated_at\` = UTC_TIMESTAMP(6)
             WHERE \`id\` = ? AND \`organization_id\` = ?`,
            [decision, actorUserId, remarks, requestId, orgId]
          );
          const [updatedRows] = await conn.query(
            "SELECT * FROM `leave_requests` WHERE `id` = ? AND `organization_id` = ? LIMIT 1",
            [requestId, orgId]
          );
          await conn.commit();
          return { data: deserializeRow(getTableMeta("leave_requests"), updatedRows[0]), error: null };
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }
      if (fn === "cleanup_organization_history") {
        const orgId = String(args.p_organization_id ?? "").trim();
        const cutoffIso = String(args.p_cutoff ?? "");
        if (!orgId) return { data: null, error: { message: "p_organization_id is required" } };
        const cutoff = toMariaDatetime(cutoffIso);
        const lockName = `timetrack_retention:${orgId}`.slice(0, 64);
        const conn = await pool.getConnection();
        try {
          const [lockRows] = await conn.query("SELECT GET_LOCK(?, 0) AS got", [lockName]);
          if (Number(lockRows[0]?.got ?? 0) !== 1) {
            return { data: 0, error: null };
          }
          try {
            const [wsRows] = await conn.query(
              "SELECT `timezone` FROM `workspace_settings` WHERE `organization_id` = ? LIMIT 1",
              [orgId]
            );
            const tz = String(wsRows[0]?.timezone || "Asia/Kolkata");
            const cutoffDate = new Intl.DateTimeFormat("en-CA", {
              timeZone: tz,
              year: "numeric",
              month: "2-digit",
              day: "2-digit"
            }).format(new Date(Date.parse(cutoffIso)));
            let total = 0;
            const runDel = async (sql, params) => {
              const [res] = await conn.query(sql, params);
              total += Number(res.affectedRows ?? 0);
            };
            await runDel("DELETE FROM `employee_audit_logs` WHERE `organization_id` = ? AND `timestamp` < ?", [orgId, cutoff]);
            await runDel("DELETE FROM `time_segments` WHERE `organization_id` = ? AND COALESCE(`end_at`, `start_at`) < ?", [orgId, cutoff]);
            await runDel("DELETE FROM `daily_activities` WHERE `organization_id` = ? AND `local_date` < ?", [orgId, cutoffDate]);
            await runDel("DELETE FROM `attendance_sessions` WHERE `organization_id` = ? AND `status` = 'checked_out' AND `checked_out_at` < ?", [orgId, cutoff]);
            await runDel("DELETE FROM `usb_events` WHERE `organization_id` = ? AND `timestamp` < ?", [orgId, cutoff]);
            await runDel("DELETE FROM `application_logs` WHERE `organization_id` = ? AND `local_date` < ?", [orgId, cutoffDate]);
            await runDel("DELETE FROM `alert_logs` WHERE `organization_id` = ? AND `triggered_at` < ?", [orgId, cutoff]);
            await runDel("DELETE FROM `chat_calls` WHERE `organization_id` = ? AND `status` IN ('ended', 'missed', 'declined') AND COALESCE(`ended_at`, `created_at`) < ?", [orgId, cutoff]);
            await runDel(
              `DELETE FROM \`user_sessions\`
               WHERE \`organization_id\` = ?
                 AND ((\`revoked_at\` IS NOT NULL AND \`revoked_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY))
                   OR (\`expires_at\` IS NOT NULL AND \`expires_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY)))`,
              [orgId]
            );
            return { data: total, error: null };
          } finally {
            await conn.query("SELECT RELEASE_LOCK(?)", [lockName]);
          }
        } finally {
          conn.release();
        }
      }
      return { data: null, error: { message: `Unsupported RPC: ${fn}` } };
    } catch (err) {
      return { data: null, error: mapMysqlError(err) };
    }
  }
  async function runMaintenanceTick() {
    await pool.query(
      "DELETE FROM `live_screen_sessions` WHERE `expires_at` <= UTC_TIMESTAMP(6) OR `viewer_until` <= UTC_TIMESTAMP(6)"
    );
    await pool.query(
      `DELETE FROM \`chat_call_signals\`
       WHERE (\`consumed_at\` IS NOT NULL AND \`consumed_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 2 MINUTE))
          OR \`created_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE)`
    );
    await pool.query(
      `UPDATE \`chat_calls\`
       SET \`status\` = 'missed', \`ended_at\` = UTC_TIMESTAMP(6), \`end_reason\` = 'timeout', \`updated_at\` = UTC_TIMESTAMP(6)
       WHERE \`status\` = 'ringing' AND \`started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 90 SECOND)`
    );
    await pool.query(
      `UPDATE \`chat_call_participants\` p
       JOIN \`chat_calls\` c ON c.\`id\` = p.\`call_id\`
       SET p.\`status\` = IF(c.\`status\` = 'missed', 'missed', 'left'),
           p.\`video_enabled\` = 0,
           p.\`screen_sharing\` = 0,
           p.\`left_at\` = COALESCE(p.\`left_at\`, c.\`ended_at\`, UTC_TIMESTAMP(6))
       WHERE c.\`status\` IN ('ended', 'missed', 'declined')
         AND p.\`status\` IN ('ringing', 'joined')`
    );
  }
  return {
    pool,
    storage: storage2,
    from: (table) => new MariaQueryBuilder(pool, table),
    rpc: runRpc,
    ping: async () => {
      await pool.query("SELECT 1");
    },
    runMaintenanceTick,
    close: () => pool.end(),
    nowUtcDatetime
  };
}

// server/s3StorageAdapter.ts
var import_client_s3 = require("@aws-sdk/client-s3");
var import_s3_request_presigner = require("@aws-sdk/s3-request-presigner");

// server/storageAdapter.ts
var import_node_crypto2 = __toESM(require("crypto"));
var import_promises = __toESM(require("fs/promises"));
var import_node_path2 = __toESM(require("path"));
var ALLOWED_BUCKETS = /* @__PURE__ */ new Set(["screenshots", "chat-attachments"]);
function normalizeObjectPath(raw) {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) {
    throw new Error("Invalid storage path");
  }
  const parts = cleaned.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === "..") {
      throw new Error("Invalid storage path segment");
    }
  }
  return parts.join("/");
}
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64url");
}
function base64UrlDecode(input) {
  return Buffer.from(input, "base64url");
}
var LocalDiskStorageAdapter = class {
  rootDir;
  publicBaseUrl;
  signingSecret;
  constructor(options) {
    this.rootDir = import_node_path2.default.resolve(options.rootDir);
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, "");
    this.signingSecret = options.signingSecret;
    if (!this.signingSecret || this.signingSecret.length < 16) {
      throw new Error("STORAGE_SIGNING_SECRET must be at least 16 characters");
    }
  }
  resolveSafeFilePath(bucket, objectPath) {
    if (!ALLOWED_BUCKETS.has(bucket)) {
      throw new Error(`Unsupported storage bucket: ${bucket}`);
    }
    const safeRel = normalizeObjectPath(objectPath);
    const bucketDir = import_node_path2.default.resolve(this.rootDir, bucket);
    const full = import_node_path2.default.resolve(bucketDir, safeRel);
    if (!full.startsWith(bucketDir + import_node_path2.default.sep)) {
      throw new Error("Storage path traversal blocked");
    }
    return full;
  }
  signToken(payload) {
    const body = base64UrlEncode(JSON.stringify(payload));
    const sig = import_node_crypto2.default.createHmac("sha256", this.signingSecret).update(body).digest("base64url");
    return `${body}.${sig}`;
  }
  verifyToken(token, expectedOp) {
    if (!token || typeof token !== "string") return null;
    const dot = token.indexOf(".");
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = import_node_crypto2.default.createHmac("sha256", this.signingSecret).update(body).digest("base64url");
    const left = Buffer.from(sig);
    const right = Buffer.from(expectedSig);
    if (left.length !== right.length || !import_node_crypto2.default.timingSafeEqual(left, right)) {
      return null;
    }
    try {
      const payload = JSON.parse(base64UrlDecode(body).toString("utf8"));
      if (payload.op !== expectedOp) return null;
      if (!ALLOWED_BUCKETS.has(payload.bucket)) return null;
      if (!payload.objectPath || typeof payload.exp !== "number") return null;
      if (Date.now() > payload.exp) return null;
      normalizeObjectPath(payload.objectPath);
      return payload;
    } catch {
      return null;
    }
  }
  async writeObject(bucket, objectPath, data) {
    const filePath = this.resolveSafeFilePath(bucket, objectPath);
    await import_promises.default.mkdir(import_node_path2.default.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${import_node_crypto2.default.randomUUID()}.tmp`;
    await import_promises.default.writeFile(tmpPath, data);
    await import_promises.default.rename(tmpPath, filePath);
  }
  async readObjectRange(bucket, objectPath, rangeHeader) {
    const filePath = this.resolveSafeFilePath(bucket, objectPath);
    let stat;
    try {
      stat = await import_promises.default.stat(filePath);
    } catch (err) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
    if (!stat.isFile()) return null;
    const totalSize = stat.size;
    if (!rangeHeader) {
      const bytes = await import_promises.default.readFile(filePath);
      return { bytes, totalSize, start: 0, end: Math.max(0, totalSize - 1), status: 200 };
    }
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) {
      const bytes = await import_promises.default.readFile(filePath);
      return { bytes, totalSize, start: 0, end: Math.max(0, totalSize - 1), status: 200 };
    }
    const start = match[1] ? Number(match[1]) : 0;
    const rawEnd = match[2] ? Number(match[2]) : totalSize - 1;
    const end = Math.min(rawEnd, Math.max(0, totalSize - 1));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
      return { bytes: Buffer.alloc(0), totalSize, start: 0, end: 0, status: 206 };
    }
    const length = end - start + 1;
    const handle = await import_promises.default.open(filePath, "r");
    try {
      const buf = Buffer.alloc(length);
      await handle.read(buf, 0, length, start);
      return { bytes: buf, totalSize, start, end, status: 206 };
    } finally {
      await handle.close();
    }
  }
  from(bucket) {
    const self = this;
    return {
      async upload(objectPath, body, options) {
        try {
          const filePath = self.resolveSafeFilePath(bucket, objectPath);
          if (options?.upsert === false) {
            try {
              await import_promises.default.access(filePath);
              return { data: null, error: { message: "The resource already exists", statusCode: "409" } };
            } catch {
            }
          }
          const buf = body instanceof ArrayBuffer ? Buffer.from(body) : Buffer.from(body);
          await self.writeObject(bucket, objectPath, buf);
          return { data: { path: normalizeObjectPath(objectPath) }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "Upload failed" } };
        }
      },
      async remove(paths) {
        try {
          for (const raw of paths) {
            if (!raw) continue;
            try {
              const filePath = self.resolveSafeFilePath(bucket, raw);
              await import_promises.default.unlink(filePath);
            } catch (err) {
              if (err?.code !== "ENOENT") throw err;
            }
          }
          return { data: paths.map((p) => ({ name: p })), error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "Delete failed" } };
        }
      },
      async copy(fromPath, toPath) {
        try {
          const src = self.resolveSafeFilePath(bucket, fromPath);
          const dst = self.resolveSafeFilePath(bucket, toPath);
          await import_promises.default.mkdir(import_node_path2.default.dirname(dst), { recursive: true });
          await import_promises.default.copyFile(src, dst);
          return { data: { path: normalizeObjectPath(toPath) }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "Copy failed" } };
        }
      },
      async createSignedUrl(objectPath, expiresInSeconds) {
        try {
          const safe = normalizeObjectPath(objectPath);
          const token = self.signToken({
            op: "download",
            bucket,
            objectPath: safe,
            exp: Date.now() + Math.max(10, expiresInSeconds) * 1e3
          });
          const signedUrl = `${self.publicBaseUrl}/storage/download?token=${encodeURIComponent(token)}`;
          return { data: { signedUrl }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "Sign failed" } };
        }
      },
      async createSignedUrls(paths, expiresInSeconds) {
        const results = [];
        for (const raw of paths) {
          const res = await this.createSignedUrl(raw, expiresInSeconds);
          results.push({
            path: raw,
            signedUrl: res.data?.signedUrl ?? null,
            error: res.error?.message ?? null
          });
        }
        return { data: results, error: null };
      },
      async createSignedUploadUrl(objectPath, options) {
        try {
          const safe = normalizeObjectPath(objectPath);
          const token = self.signToken({
            op: "upload",
            bucket,
            objectPath: safe,
            exp: Date.now() + 2 * 60 * 60 * 1e3
          });
          const signedUrl = `${self.publicBaseUrl}/storage/upload?token=${encodeURIComponent(token)}${options?.upsert ? "&upsert=1" : ""}`;
          return { data: { signedUrl, path: safe, token }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "Upload URL sign failed" } };
        }
      }
    };
  }
};
function guessMimeType(objectPath) {
  const ext = import_node_path2.default.extname(objectPath).toLowerCase();
  const map = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".zip": "application/zip",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4"
  };
  return map[ext] ?? "application/octet-stream";
}

// server/s3StorageAdapter.ts
var ALLOWED_LOGICAL_BUCKETS = /* @__PURE__ */ new Set(["screenshots", "chat-attachments"]);
function normalizeS3Key(raw) {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) {
    throw new Error("Invalid storage path");
  }
  const parts = cleaned.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === "..") {
      throw new Error("Invalid storage path segment");
    }
  }
  return parts.join("/");
}
function encodeCopySourceKey(key) {
  return key.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}
var S3StorageAdapter = class {
  client;
  screenshotsBucket;
  chatBucket;
  sharedBucket;
  region;
  constructor(config) {
    this.region = config.region.trim();
    if (!this.region) {
      throw new Error("AWS_REGION is required for S3 storage");
    }
    const screenshotsBucket = (config.screenshotsBucket || config.bucket || "").trim();
    const chatBucket = (config.chatBucket || config.bucket || "").trim();
    if (!screenshotsBucket || !chatBucket) {
      throw new Error(
        "Set AWS_S3_BUCKET (or both AWS_S3_BUCKET_SCREENSHOTS and AWS_S3_BUCKET_CHAT) for S3 storage"
      );
    }
    this.screenshotsBucket = screenshotsBucket;
    this.chatBucket = chatBucket;
    this.sharedBucket = screenshotsBucket === chatBucket;
    this.client = config.client ?? new import_client_s3.S3Client({
      region: this.region,
      ...config.endpoint ? { endpoint: config.endpoint.trim() } : {},
      ...config.forcePathStyle ? { forcePathStyle: true } : {}
    });
  }
  resolveTarget(logicalBucket, objectPath) {
    if (!ALLOWED_LOGICAL_BUCKETS.has(logicalBucket)) {
      throw new Error(`Unsupported storage bucket: ${logicalBucket}`);
    }
    const normalizedPath = normalizeS3Key(objectPath);
    const bucket = logicalBucket === "screenshots" ? this.screenshotsBucket : this.chatBucket;
    const key = this.sharedBucket ? `${logicalBucket}/${normalizedPath}` : normalizedPath;
    return { bucket, key, normalizedPath };
  }
  getBuckets() {
    return this.sharedBucket ? [this.screenshotsBucket] : [this.screenshotsBucket, this.chatBucket];
  }
  async checkHealth() {
    const buckets = this.getBuckets();
    for (const Bucket of buckets) {
      await this.client.send(new import_client_s3.HeadBucketCommand({ Bucket }));
    }
    return { ok: true, buckets };
  }
  from(logicalBucket) {
    const self = this;
    return {
      async upload(objectPath, body, options) {
        try {
          const { bucket, key, normalizedPath } = self.resolveTarget(logicalBucket, objectPath);
          const payload = body instanceof ArrayBuffer ? new Uint8Array(body) : body;
          await self.client.send(
            new import_client_s3.PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: payload,
              ContentType: options?.contentType || guessMimeType(normalizedPath),
              ...options?.upsert === false ? { IfNoneMatch: "*" } : {}
            })
          );
          return { data: { path: normalizedPath }, error: null };
        } catch (err) {
          const e = err;
          if (e?.name === "PreconditionFailed" || e?.$metadata?.httpStatusCode === 412) {
            return { data: null, error: { message: "The resource already exists", statusCode: "409" } };
          }
          return { data: null, error: { message: err instanceof Error ? err.message : "S3 upload failed" } };
        }
      },
      async remove(paths) {
        try {
          const valid = paths.filter(Boolean);
          if (!valid.length) return { data: [], error: null };
          const targets = valid.map((p) => self.resolveTarget(logicalBucket, p));
          const bucket = targets[0].bucket;
          for (let i = 0; i < targets.length; i += 1e3) {
            const batch = targets.slice(i, i + 1e3);
            const res = await self.client.send(
              new import_client_s3.DeleteObjectsCommand({
                Bucket: bucket,
                Delete: {
                  Objects: batch.map((t) => ({ Key: t.key })),
                  Quiet: true
                }
              })
            );
            if (res.Errors && res.Errors.length > 0) {
              return {
                data: null,
                error: { message: `S3 delete failed for ${res.Errors.length} object(s)` }
              };
            }
          }
          return { data: valid.map((p) => ({ name: p })), error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "S3 delete failed" } };
        }
      },
      async copy(fromPath, toPath) {
        try {
          const src = self.resolveTarget(logicalBucket, fromPath);
          const dst = self.resolveTarget(logicalBucket, toPath);
          await self.client.send(
            new import_client_s3.CopyObjectCommand({
              Bucket: dst.bucket,
              Key: dst.key,
              CopySource: `${src.bucket}/${encodeCopySourceKey(src.key)}`
            })
          );
          return { data: { path: dst.normalizedPath }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "S3 copy failed" } };
        }
      },
      async createSignedUrl(objectPath, expiresInSeconds) {
        try {
          const { bucket, key } = self.resolveTarget(logicalBucket, objectPath);
          const expiresIn = Math.max(10, Math.min(604800, Math.floor(expiresInSeconds)));
          const signedUrl = await (0, import_s3_request_presigner.getSignedUrl)(
            self.client,
            new import_client_s3.GetObjectCommand({ Bucket: bucket, Key: key }),
            { expiresIn }
          );
          return { data: { signedUrl }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "S3 sign failed" } };
        }
      },
      async createSignedUrls(paths, expiresInSeconds) {
        const results = [];
        for (const raw of paths) {
          const res = await this.createSignedUrl(raw, expiresInSeconds);
          results.push({
            path: raw,
            signedUrl: res.data?.signedUrl ?? null,
            error: res.error?.message ?? null
          });
        }
        return { data: results, error: null };
      },
      async createSignedUploadUrl(objectPath, options) {
        try {
          const { bucket, key, normalizedPath } = self.resolveTarget(logicalBucket, objectPath);
          const signedUrl = await (0, import_s3_request_presigner.getSignedUrl)(
            self.client,
            new import_client_s3.PutObjectCommand({
              Bucket: bucket,
              Key: key,
              ContentType: guessMimeType(normalizedPath),
              ...options?.upsert === false ? { IfNoneMatch: "*" } : {}
            }),
            { expiresIn: 2 * 60 * 60 }
          );
          return { data: { signedUrl, path: normalizedPath, token: "" }, error: null };
        } catch (err) {
          return { data: null, error: { message: err instanceof Error ? err.message : "S3 upload sign failed" } };
        }
      }
    };
  }
};
function getS3ConfigFromEnv(env = process.env) {
  const bucket = env.AWS_S3_BUCKET?.trim() || env.AWS_BUCKET?.trim() || "";
  const screenshotsBucket = env.AWS_S3_BUCKET_SCREENSHOTS?.trim() || "";
  const chatBucket = env.AWS_S3_BUCKET_CHAT?.trim() || "";
  const hasAnyBucket = Boolean(bucket || screenshotsBucket && chatBucket);
  if (!hasAnyBucket) return null;
  const region = env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim() || "";
  if (!region) {
    throw new Error("AWS_REGION must be set when S3 bucket env vars are configured");
  }
  return {
    region,
    bucket: bucket || void 0,
    screenshotsBucket: screenshotsBucket || void 0,
    chatBucket: chatBucket || void 0,
    endpoint: env.AWS_S3_ENDPOINT?.trim() || void 0,
    forcePathStyle: String(env.AWS_S3_FORCE_PATH_STYLE || env.AWS_USE_PATH_STYLE_ENDPOINT || "").toLowerCase() === "true"
  };
}

// server/index.ts
loadEnvFile();
function resolveDefaultStaticDir() {
  if (process.env.ADMIN_STATIC_DIR) return import_node_path3.default.resolve(process.env.ADMIN_STATIC_DIR);
  const localDir = import_node_path3.default.join(process.cwd(), "web-admin-dist");
  if (import_node_fs2.default.existsSync(localDir)) return localDir;
  const parentDir = import_node_path3.default.resolve(process.cwd(), "..", "web-admin-dist");
  if (import_node_fs2.default.existsSync(parentDir)) return parentDir;
  return localDir;
}
var PORT = Number(process.env.PORT || 3e3);
var PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
var STORAGE_ROOT = import_node_path3.default.resolve(process.env.STORAGE_ROOT || import_node_path3.default.join(process.cwd(), "storage"));
var STORAGE_SIGNING_SECRET = (process.env.STORAGE_SIGNING_SECRET || "").trim();
var STATIC_DIR = resolveDefaultStaticDir();
var MAX_REQUEST_BYTES = 35 * 1024 * 1024;
var s3Config = getS3ConfigFromEnv();
var localStorage = s3Config ? null : (() => {
  if (!STORAGE_SIGNING_SECRET || STORAGE_SIGNING_SECRET.length < 16) {
    console.error(
      `FATAL: Set STORAGE_SIGNING_SECRET (at least 16 random characters) in environment variables (cwd=${process.cwd()}, received length=${STORAGE_SIGNING_SECRET.length}).`
    );
    process.exit(1);
  }
  return new LocalDiskStorageAdapter({
    rootDir: STORAGE_ROOT,
    publicBaseUrl: PUBLIC_BASE_URL,
    signingSecret: STORAGE_SIGNING_SECRET
  });
})();
var s3Storage = s3Config ? new S3StorageAdapter(s3Config) : null;
var storage = s3Storage ?? localStorage;
var storageMode = s3Storage ? "s3" : "local";
var db = createMariaDbClient(getMariaConfigFromEnv(), storage);
var adminApiHandler = createAdminApiHandler({
  db,
  env: (key) => process.env[key]
});
var retentionHandler = createRetentionCleanupHandler({
  db
});
var STATIC_MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};
function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy(new Error("PAYLOAD_TOO_LARGE"));
        reject(new Error("PAYLOAD_TOO_LARGE"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
async function nodeToFetchRequest(req, url) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === void 0) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await readRawBody(req, MAX_REQUEST_BYTES) : void 0;
  return new Request(url.toString(), {
    method: req.method || "GET",
    headers,
    body: body && body.length > 0 ? new Uint8Array(body) : void 0
  });
}
async function sendFetchResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  const buf = Buffer.from(await response.arrayBuffer());
  res.end(buf);
}
async function serveStaticFile(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.statusCode = 400;
    res.end("Bad request");
    return true;
  }
  if (decoded.includes("\0")) {
    res.statusCode = 400;
    res.end("Bad request");
    return true;
  }
  const normalized = import_node_path3.default.posix.normalize(decoded);
  const rel = normalized.replace(/^\/+/, "");
  let target = import_node_path3.default.resolve(STATIC_DIR, rel || "index.html");
  if (target !== STATIC_DIR && !target.startsWith(STATIC_DIR + import_node_path3.default.sep)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return true;
  }
  try {
    const stat = await import_promises2.default.stat(target);
    if (stat.isDirectory()) {
      target = import_node_path3.default.join(target, "index.html");
    }
    const data = await import_promises2.default.readFile(target);
    const ext = import_node_path3.default.extname(target).toLowerCase();
    res.statusCode = 200;
    res.setHeader("Content-Type", STATIC_MIME[ext] ?? "application/octet-stream");
    if (target.includes(`${import_node_path3.default.sep}assets${import_node_path3.default.sep}`)) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      res.setHeader("Cache-Control", "no-cache");
    }
    res.end(req.method === "HEAD" ? void 0 : data);
    return true;
  } catch {
    if (import_node_path3.default.extname(rel) === "") {
      const indexFile = import_node_path3.default.join(STATIC_DIR, "index.html");
      try {
        const html = await import_promises2.default.readFile(indexFile);
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(req.method === "HEAD" ? void 0 : html);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}
var server = import_node_http.default.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", PUBLIC_BASE_URL);
    const pathname = url.pathname;
    if (pathname === "/health" && (req.method === "GET" || req.method === "HEAD")) {
      try {
        await db.ping();
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ok: true, db: "mariadb", storage: storageMode }));
      } catch {
        res.statusCode = 503;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ok: false, db: "unreachable", storage: storageMode }));
      }
      return;
    }
    if (pathname === "/functions/v1/admin-api" || pathname === "/api/admin-api") {
      const fetchReq = await nodeToFetchRequest(req, url);
      const fetchRes = await adminApiHandler(fetchReq);
      await sendFetchResponse(res, fetchRes);
      return;
    }
    if (pathname === "/functions/v1/retention-cleanup" || pathname === "/api/retention-cleanup") {
      const fetchReq = await nodeToFetchRequest(req, url);
      const fetchRes = await retentionHandler(fetchReq);
      await sendFetchResponse(res, fetchRes);
      return;
    }
    if (pathname === "/storage/download" && (req.method === "GET" || req.method === "HEAD")) {
      if (!localStorage) {
        res.statusCode = 404;
        res.end("Local storage disabled (using S3)");
        return;
      }
      const token = url.searchParams.get("token") || "";
      const payload = localStorage.verifyToken(token, "download");
      if (!payload) {
        res.statusCode = 403;
        res.end("Invalid or expired storage URL");
        return;
      }
      const result = await localStorage.readObjectRange(payload.bucket, payload.objectPath, req.headers.range);
      if (!result) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      res.statusCode = result.status;
      res.setHeader("Content-Type", guessMimeType(payload.objectPath));
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=60");
      if (result.status === 206) {
        res.setHeader("Content-Range", `bytes ${result.start}-${result.end}/${result.totalSize}`);
      }
      res.setHeader("Content-Length", String(result.bytes.length));
      res.end(req.method === "HEAD" ? void 0 : result.bytes);
      return;
    }
    if (pathname === "/storage/upload" && (req.method === "PUT" || req.method === "POST")) {
      if (!localStorage) {
        res.statusCode = 404;
        res.end("Local storage disabled (using S3)");
        return;
      }
      const token = url.searchParams.get("token") || "";
      const payload = localStorage.verifyToken(token, "upload");
      if (!payload) {
        res.statusCode = 403;
        res.end("Invalid or expired upload URL");
        return;
      }
      const body = await readRawBody(req, MAX_REQUEST_BYTES);
      await localStorage.writeObject(payload.bucket, payload.objectPath, body);
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, path: payload.objectPath }));
      return;
    }
    const served = await serveStaticFile(req, res, pathname);
    if (!served) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Not found" }));
    }
  } catch (err) {
    if (err instanceof Error && err.message === "PAYLOAD_TOO_LARGE") {
      res.statusCode = 413;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Payload too large" }));
      return;
    }
    console.error("Server request error:", err instanceof Error ? err.message : "unknown");
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Internal server error" }));
    } else {
      res.end();
    }
  }
});
var maintenanceTimer = setInterval(() => {
  void db.runMaintenanceTick().catch((err) => {
    console.error("Maintenance tick failed:", err instanceof Error ? err.message : "unknown");
  });
}, 6e4);
maintenanceTimer.unref();
server.listen(PORT, () => {
  console.log(`Sky Track Plesk server listening on port ${PORT} (base URL: ${PUBLIC_BASE_URL})`);
});
process.on("SIGTERM", () => {
  clearInterval(maintenanceTimer);
  server.close(() => {
    void db.close().finally(() => process.exit(0));
  });
});
//# sourceMappingURL=index.cjs.map