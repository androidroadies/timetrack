import { defineConfig } from 'tsup';
import fs from 'node:fs';
import path from 'node:path';

function loadDotEnv(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), '.env');
  const parsed: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return parsed;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    const unquoted = rawValue.replace(/^["']|["']$/g, '');
    parsed[key] = unquoted;
  }
  return parsed;
}

const dotEnv = loadDotEnv();
const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID ?? dotEnv.GOOGLE_OAUTH_CLIENT_ID ?? '';
const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? dotEnv.GOOGLE_OAUTH_CLIENT_SECRET ?? '';
const rootFolderId =
  process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID ??
  dotEnv.GOOGLE_DRIVE_ROOT_FOLDER_ID ??
  '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM';
const supabaseUrl =
  process.env.SUPABASE_URL ??
  dotEnv.SUPABASE_URL ??
  'https://kiwiwaulrwquokzukdsn.supabase.co';
const supabaseKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  dotEnv.SUPABASE_PUBLISHABLE_KEY ??
  'sb_publishable_HgJdi1L-ZoZAZjVV5Uca7w_NevX4RYH';

export default defineConfig({
  tsconfig: 'tsconfig.main.json',
  entry: {
    'main/index': 'src/main/index.ts',
    'preload/index': 'src/preload/index.ts',
  },
  format: ['cjs'],
  outDir: 'dist',
  outExtension: () => ({ js: '.cjs' }),
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: false,
  splitting: false,
  bundle: true,
  external: ['electron'],
  noExternal: ['zod'],
  define: {
    __BUILD_SUPABASE_URL__: JSON.stringify(supabaseUrl),
    __BUILD_SUPABASE_KEY__: JSON.stringify(supabaseKey),
    __BUILD_GOOGLE_OAUTH_CLIENT_ID__: JSON.stringify(clientId),
    __BUILD_GOOGLE_OAUTH_CLIENT_SECRET__: JSON.stringify(clientSecret),
    __BUILD_GOOGLE_DRIVE_ROOT_FOLDER_ID__: JSON.stringify(rootFolderId),
  },
});
