import fs from 'node:fs';
import path from 'node:path';

export function loadEnvFile(filePath?: string): void {
  const candidates = filePath
    ? [filePath]
    : [
        path.resolve(process.cwd(), '.env'),
        path.resolve(process.cwd(), 'server', '.env'),
        path.resolve(__dirname, '..', '.env'),
        path.resolve(__dirname, '..', '..', '.env'),
      ];

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (process.env[key] !== undefined && process.env[key]!.trim() !== '') continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val !== '') process.env[key] = val;
    }
    console.log(`Loaded env file: ${candidate}`);
  }
}

export function getMariaConfigFromEnv() {
  const host = (process.env.DB_HOST || 'localhost').trim();
  const port = Number(process.env.DB_PORT || 3306);
  const database = (process.env.DB_NAME || 'admin_skytrack').trim();
  const user = (process.env.DB_USER || 'skytrack').trim();
  const password = process.env.DB_PASSWORD ?? '';
  const ssl = String(process.env.DB_SSL || '').toLowerCase() === 'true';
  const connectionLimit = Math.max(2, Number(process.env.DB_POOL_LIMIT || 10));

  if (!database || !user) {
    throw new Error('DB_NAME and DB_USER must be configured');
  }
  return { host, port, database, user, password, ssl, connectionLimit };
}
