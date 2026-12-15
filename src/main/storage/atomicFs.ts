import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.promises.mkdir(dirPath, { recursive: true });
}

export function ensureDirSync(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export async function atomicWriteFile(filePath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDir(dir);
  const tmpName = `${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);

  const handle = await fs.promises.open(tmpPath, 'w', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }

  try {
    await fs.promises.rename(tmpPath, filePath);
  } catch (err) {
    // Clean up temporary file if rename fails
    await fs.promises.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

export async function atomicWriteJson(filePath: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value, null, 2);
  await atomicWriteFile(filePath, serialized);
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return null;
    throw err;
  }
}
