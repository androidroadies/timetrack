import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const npxCmd = isWin ? 'npx.cmd' : 'npx';

function runProcess(cmd, args, extraEnv = {}) {
  return spawn(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    shell: isWin,
  });
}

async function waitForUrl(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

async function waitForMainBundle(filePath, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(filePath)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

async function main() {
  const viteProc = runProcess(npxCmd, ['vite', '--port', '5173']);
  const tsupProc = runProcess(npxCmd, ['tsup', '--watch']);

  let electronProc = null;

  const cleanup = () => {
    if (electronProc && !electronProc.killed) electronProc.kill();
    if (!viteProc.killed) viteProc.kill();
    if (!tsupProc.killed) tsupProc.kill();
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  await Promise.all([
    waitForUrl('http://localhost:5173'),
    waitForMainBundle(path.resolve(process.cwd(), 'dist/main/index.cjs')),
    waitForMainBundle(path.resolve(process.cwd(), 'dist/preload/index.cjs')),
  ]);

  electronProc = runProcess(npxCmd, ['electron', '.'], {
    VITE_DEV_SERVER_URL: 'http://localhost:5173',
  });

  electronProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
