import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface AppLogEntry {
  id: string;
  windowStart: string;
  windowEnd: string;
  appName: string;
  windowTitle: string | null;
  url: string | null;
  durationSeconds: number;
}

const POLL_MS = 5_000;
const WINDOW_MS = 5 * 60_000;

const BROWSER_APPS = new Set([
  'chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc', 'safari',
  'google chrome', 'microsoft edge',
]);

function extractDomainFromTitle(appName: string, title: string): string | null {
  if (!BROWSER_APPS.has(appName.toLowerCase())) return null;
  const match = title.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i);
  return match?.[1] ? match[1].toLowerCase() : null;
}

function getWindowBucket(nowMs: number): { startIso: string; endIso: string } {
  const startMs = Math.floor(nowMs / WINDOW_MS) * WINDOW_MS;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(startMs + WINDOW_MS).toISOString(),
  };
}

export class AppUsageTracker {
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private entries = new Map<string, AppLogEntry>();

  start() {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  snapshot(): AppLogEntry[] {
    return Array.from(this.entries.values());
  }

  acknowledge(sent: AppLogEntry[]) {
    const nowBucket = getWindowBucket(Date.now()).startIso;
    for (const item of sent) {
      if (item.windowStart !== nowBucket) {
        this.entries.delete(item.id);
      }
    }
  }

  private async poll() {
    if (this.polling || process.platform !== 'win32') return;
    this.polling = true;
    try {
      const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinInfo {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
}
"@
$hwnd = [WinInfo]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) { exit 0 }
$sb = New-Object System.Text.StringBuilder 512
[void][WinInfo]::GetWindowText($hwnd, $sb, 512)
$pidOut = 0
[void][WinInfo]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
$proc = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
if ($proc) {
  Write-Output "$($proc.ProcessName)|$($sb.ToString())"
}
`;
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 4000, windowsHide: true },
      );
      const line = stdout.trim();
      if (!line) return;
      const sep = line.indexOf('|');
      const appName = (sep >= 0 ? line.slice(0, sep) : line).trim() || 'Unknown';
      const windowTitle = (sep >= 0 ? line.slice(sep + 1) : '').trim() || null;
      const url = windowTitle ? extractDomainFromTitle(appName, windowTitle) : null;
      const { startIso, endIso } = getWindowBucket(Date.now());
      const id = `${startIso}:${appName}:${url ?? windowTitle ?? ''}`.slice(0, 220);

      const existing = this.entries.get(id);
      if (existing) {
        existing.durationSeconds += Math.round(POLL_MS / 1000);
      } else {
        this.entries.set(id, {
          id,
          windowStart: startIso,
          windowEnd: endIso,
          appName,
          windowTitle,
          url,
          durationSeconds: Math.round(POLL_MS / 1000),
        });
      }
    } catch {
      // Ignore transient OS polling errors
    } finally {
      this.polling = false;
    }
  }
}
