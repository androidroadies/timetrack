import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const releaseApi = 'https://api.github.com/repos/androidroadies/timetrack/releases/latest';
const releaseDownload = 'https://github.com/androidroadies/timetrack/releases/download/';

export type MacArchitecture = 'x64' | 'arm64';

/** Prefer the native Apple silicon installer even when running under Rosetta. */
export async function getMacArchitecture(): Promise<MacArchitecture> {
  if (process.arch === 'arm64') return 'arm64';
  try {
    const { stdout } = await execFileAsync('/usr/sbin/sysctl', ['-n', 'sysctl.proc_translated'], { timeout: 5000 });
    if (stdout.trim() === '1') return 'arm64';
  } catch {
    // This setting is unavailable on Intel Macs.
  }
  return 'x64';
}

/** Electron's Mac updater requires a signed application. */
export async function hasDeveloperIdSignature(appPath: string): Promise<boolean> {
  try {
    const { stderr } = await execFileAsync('/usr/bin/codesign', ['--display', '--verbose=4', appPath], { timeout: 10000 });
    return /^Authority=Developer ID Application:/m.test(stderr);
  } catch {
    return false;
  }
}

function parseVersion(version: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

export function createMacReleaseUpdate(currentVersion: string, arch: MacArchitecture, openExternal: (url: string) => Promise<void>) {
  return {
    async check(): Promise<string | null> {
      const response = await fetch(releaseApi, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`Could not check GitHub releases (HTTP ${response.status}).`);
      const release = await response.json() as { tag_name?: string; assets?: { name: string }[] };
      const latest = parseVersion(release.tag_name ?? '');
      const current = parseVersion(currentVersion);
      if (!latest || !current) throw new Error('Could not read the release version.');
      const newer = latest.some((part, i) => part !== current[i] && latest.slice(0, i).every((n, j) => n === current[j]) && part > current[i]!);
      if (!newer) return null;
      const installer = `Sky-Track-${release.tag_name!.replace(/^v/, '')}-${arch}.dmg`;
      if (!release.assets?.some(asset => asset.name === installer)) {
        throw new Error('The Mac installer for this release is not available yet. Try again later.');
      }
      return release.tag_name!.replace(/^v/, '');
    },
    async open(version: string): Promise<void> {
      if (!parseVersion(version)) throw new Error('Invalid release version.');
      await openExternal(`${releaseDownload}v${version}/Sky-Track-${version}-${arch}.dmg`);
    },
  };
}
