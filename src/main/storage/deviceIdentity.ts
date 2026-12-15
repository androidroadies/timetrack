import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteJson, readJsonFile } from './atomicFs';

export interface DeviceIdentity {
  device_id: string;
  device_name: string;
  os: string;
  platform: NodeJS.Platform;
}

function detectFriendlyOs(): string {
  const platform = os.platform();
  const release = os.release();
  if (platform === 'win32') {
    const parts = release.split('.');
    const build = Number(parts[2] ?? 0);
    if (build >= 22000) return 'Windows 11';
    if (parts[0] === '10') return 'Windows 10';
    return `Windows (${release})`;
  }
  if (platform === 'darwin') {
    const major = Number(release.split('.')[0] ?? 0);
    // Darwin 24 = macOS 15 Sequoia, 23 = Sonoma, 22 = Ventura, 25 = Tahoe
    const macVersion = major >= 20 ? major - 9 : major;
    return `macOS ${macVersion > 0 ? macVersion : release}`;
  }
  return `${platform} ${release}`;
}

function sanitizeDeviceLabel(hostname: string): string {
  const cleaned = hostname.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return cleaned || 'Device';
}

export async function getOrCreateDeviceIdentity(userDataDir: string): Promise<DeviceIdentity> {
  const filePath = path.join(userDataDir, 'device.json');
  const existing = await readJsonFile<{ device_id?: string; created_at?: string }>(filePath);
  const deviceName = sanitizeDeviceLabel(os.hostname());
  const osLabel = detectFriendlyOs();

  if (existing?.device_id && /^[A-Za-z0-9_-]{8,64}$/.test(existing.device_id)) {
    return {
      device_id: existing.device_id,
      device_name: deviceName,
      os: osLabel,
      platform: process.platform,
    };
  }

  const randomSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  const deviceId = `DEV-${deviceName.slice(0, 8).toUpperCase()}-${randomSuffix}`;
  await atomicWriteJson(filePath, {
    device_id: deviceId,
    created_at: new Date().toISOString(),
  });

  return {
    device_id: deviceId,
    device_name: deviceName,
    os: osLabel,
    platform: process.platform,
  };
}
