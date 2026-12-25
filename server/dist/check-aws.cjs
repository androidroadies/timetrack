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

// server/checkAws.ts
var import_node_crypto2 = __toESM(require("crypto"));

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

// server/s3StorageAdapter.ts
var import_client_s3 = require("@aws-sdk/client-s3");
var import_s3_request_presigner = require("@aws-sdk/s3-request-presigner");

// server/storageAdapter.ts
var import_node_crypto = __toESM(require("crypto"));
var import_promises = __toESM(require("fs/promises"));
var import_node_path2 = __toESM(require("path"));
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

// server/checkAws.ts
loadEnvFile();
async function main() {
  const cfg = getS3ConfigFromEnv();
  if (!cfg) {
    const detected = [
      `AWS_REGION=${Boolean(process.env.AWS_REGION?.trim())}`,
      `AWS_DEFAULT_REGION=${Boolean(process.env.AWS_DEFAULT_REGION?.trim())}`,
      `AWS_S3_BUCKET=${Boolean(process.env.AWS_S3_BUCKET?.trim())}`,
      `AWS_BUCKET=${Boolean(process.env.AWS_BUCKET?.trim())}`,
      `AWS_ACCESS_KEY_ID=${Boolean(process.env.AWS_ACCESS_KEY_ID?.trim())}`,
      `AWS_SECRET_ACCESS_KEY=${Boolean(process.env.AWS_SECRET_ACCESS_KEY?.trim())}`
    ].join(", ");
    console.error(
      `S3 is not configured. Set AWS_REGION and AWS_S3_BUCKET (or AWS_BUCKET). Detected: ${detected}`
    );
    process.exit(1);
  }
  const hasAccessKey = Boolean(process.env.AWS_ACCESS_KEY_ID?.trim());
  const hasSecretKey = Boolean(process.env.AWS_SECRET_ACCESS_KEY?.trim());
  console.log(`Checking AWS S3 access (region=${cfg.region}, explicitKeyPair=${hasAccessKey && hasSecretKey})`);
  if (hasAccessKey !== hasSecretKey) {
    throw new Error("Both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set together.");
  }
  const adapter = new S3StorageAdapter(cfg);
  const health = await adapter.checkHealth();
  console.log(`HeadBucket OK for bucket(s): ${health.buckets.join(", ")}`);
  if (process.argv.includes("--probe")) {
    const testPath = `_healthcheck/${import_node_crypto2.default.randomUUID()}.txt`;
    const bucket = adapter.from("screenshots");
    const up = await bucket.upload(testPath, Buffer.from("skytrack-s3-ok"), {
      contentType: "text/plain",
      upsert: true
    });
    if (up.error) throw new Error(`Probe upload failed: ${up.error.message}`);
    const signed = await bucket.createSignedUrl(testPath, 60);
    if (signed.error || !signed.data?.signedUrl) {
      throw new Error(`Probe presign failed: ${signed.error?.message ?? "missing URL"}`);
    }
    const res = await fetch(signed.data.signedUrl);
    if (!res.ok) throw new Error(`Probe download failed with HTTP ${res.status}`);
    const text = await res.text();
    if (text !== "skytrack-s3-ok") throw new Error("Probe content mismatch");
    const rm = await bucket.remove([testPath]);
    if (rm.error) throw new Error(`Probe cleanup failed: ${rm.error.message}`);
    console.log("Full S3 probe passed: upload, presigned GET, download, and delete all succeeded.");
  }
}
main().catch((err) => {
  console.error("AWS S3 check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
//# sourceMappingURL=check-aws.cjs.map