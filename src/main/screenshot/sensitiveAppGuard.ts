import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WindowProbeSource {
  listWindowTitles(): Promise<string[]>;
  getForegroundWindowLabel?(): Promise<string | null>;
}

export interface SensitiveAppMatch {
  excluded: boolean;
  matchedRule: string | null;
}

export function matchExclusionRule(labels: string[], exclusions: string[]): SensitiveAppMatch {
  const normalizedRules = exclusions
    .map((rule) => rule.trim())
    .filter((rule) => rule.length >= 2);

  if (normalizedRules.length === 0 || labels.length === 0) {
    return { excluded: false, matchedRule: null };
  }

  for (const label of labels) {
    const lowerLabel = label.toLowerCase();
    for (const rule of normalizedRules) {
      if (lowerLabel.includes(rule.toLowerCase())) {
        return { excluded: true, matchedRule: rule };
      }
    }
  }

  return { excluded: false, matchedRule: null };
}

export async function queryWindowsForegroundTitle(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
}
"@
$h = [WinFg]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { exit 0 }
$sb = New-Object System.Text.StringBuilder 512
[void][WinFg]::GetWindowText($h, $sb, 512)
$pidOut = 0
[void][WinFg]::GetWindowThreadProcessId($h, [ref]$pidOut)
$procName = ""
try { $procName = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName } catch {}
Write-Output "$procName|$($sb.ToString())"
`;
  try {
    const powershellExe = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const { stdout } = await execFileAsync(
      powershellExe,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 2500, windowsHide: true },
    );
    const trimmed = stdout.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

export class SensitiveAppGuard {
  private readonly probe: WindowProbeSource;

  constructor(probe: WindowProbeSource) {
    this.probe = probe;
  }

  async check(exclusions: string[]): Promise<SensitiveAppMatch> {
    if (exclusions.length === 0) {
      return { excluded: false, matchedRule: null };
    }

    const labels: string[] = [];
    if (this.probe.getForegroundWindowLabel) {
      const fg = await this.probe.getForegroundWindowLabel().catch(() => null);
      if (fg) {
        labels.push(fg);
        const fgMatch = matchExclusionRule([fg], exclusions);
        if (fgMatch.excluded) {
          return fgMatch;
        }
      }
    }

    const windows = await this.probe.listWindowTitles().catch(() => []);
    for (const title of windows) {
      if (title) labels.push(title);
    }

    return matchExclusionRule(labels, exclusions);
  }
}

const BROWSER_PROCESS_NAMES: Record<string, string> = {
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  firefox: 'Mozilla Firefox',
  brave: 'Brave',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  arc: 'Arc',
};

const FRIENDLY_APP_NAMES: Record<string, string> = {
  excel: 'Microsoft Excel',
  winword: 'Microsoft Word',
  powerpnt: 'Microsoft PowerPoint',
  outlook: 'Microsoft Outlook',
  teams: 'Microsoft Teams',
  'ms-teams': 'Microsoft Teams',
  explorer: 'Windows Explorer',
  applicationframehost: 'Application Frame Host',
  shellexperiencehost: 'Windows Shell Experience Host',
  shellhost: 'ShellHost',
  photos: 'Photos',
  code: 'Visual Studio Code',
  slack: 'Slack',
  discord: 'Discord',
  notion: 'Notion',
  figma: 'Figma',
  postman: 'Postman',
};

const DOMAIN_REGEX = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|co|dev|app|edu|gov|uk|in|de|fr|jp|au|ca))\b/i;

export function parseForegroundAppOrUrl(rawLabel: string): { name: string; type: 'app' | 'url' } | null {
  const sepIdx = rawLabel.indexOf('|');
  const procRaw = (sepIdx >= 0 ? rawLabel.slice(0, sepIdx) : rawLabel).trim();
  const titleRaw = (sepIdx >= 0 ? rawLabel.slice(sepIdx + 1) : '').trim();
  if (!procRaw && !titleRaw) return null;

  const procLower = procRaw.toLowerCase();
  const browserName = BROWSER_PROCESS_NAMES[procLower];
  if (browserName) {
    const domainMatch = titleRaw.match(DOMAIN_REGEX);
    if (domainMatch?.[1]) {
      return { name: domainMatch[1].toLowerCase(), type: 'url' };
    }
    return { name: browserName, type: 'app' };
  }

  const friendlyName = FRIENDLY_APP_NAMES[procLower];
  if (friendlyName) {
    return { name: friendlyName, type: 'app' };
  }

  if (procRaw) {
    return { name: procRaw, type: 'app' };
  }
  return null;
}
