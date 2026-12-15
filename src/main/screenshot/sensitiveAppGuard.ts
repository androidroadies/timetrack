import { execFile } from 'node:child_process';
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
    const { stdout } = await execFileAsync(
      'powershell.exe',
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
      if (fg) labels.push(fg);
    }

    const windows = await this.probe.listWindowTitles().catch(() => []);
    for (const title of windows) {
      if (title) labels.push(title);
    }

    return matchExclusionRule(labels, exclusions);
  }
}
