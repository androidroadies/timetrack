import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';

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
const RESTART_BACKOFF_MS = 60_000;
const MAX_BUFFERED_ENTRIES = 1_000;
const DEFAULT_SNAPSHOT_LIMIT = 150;

const WINDOWS_APP_USAGE_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class SkyTrackWinInfo {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  public static void WatchParentPipe() {
    var t = new Thread(() => {
      try { while (Console.ReadLine() != null) {} } finally { Environment.Exit(0); }
    });
    t.IsBackground = true;
    t.Start();
  }
}
"@
[SkyTrackWinInfo]::WatchParentPipe()
$uiaLoaded = $false
try {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes -ErrorAction Stop
  $uiaLoaded = $true
} catch {
  $uiaLoaded = $false
}
$browsers = @('chrome', 'msedge', 'firefox', 'brave', 'opera', 'opera_gx', 'vivaldi', 'arc', 'zen', 'chromium', 'waterfox', 'floorp', 'iexplore')
$sb = New-Object System.Text.StringBuilder 512
while ($true) {
  try {
    $hwnd = [SkyTrackWinInfo]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      $sb.Length = 0
      [void][SkyTrackWinInfo]::GetWindowText($hwnd, $sb, 512)
      $pidOut = 0
      [void][SkyTrackWinInfo]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
      $proc = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
      if ($proc) {
        $address = $null
        if ($uiaLoaded -and ($proc.ProcessName -in $browsers)) {
          try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
            $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
            $pending = [System.Collections.Generic.Queue[System.Windows.Automation.AutomationElement]]::new()
            $pending.Enqueue($root)
            for ($visited = 0; $pending.Count -gt 0 -and $visited -lt 180; $visited++) {
              $element = $pending.Dequeue()
              $current = $element.Current
              if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Document) { continue }
              if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and -not $current.IsOffscreen -and (
                  $current.AutomationId -in @('addressEditBox', 'address-field', 'urlbar-input', 'urlbar', 'omnibox') -or
                  $current.Name -in @('Address and search bar', 'Address and search field', 'Address bar', 'Search or enter address'))) {
                $pattern = $null
                if (-not $current.HasKeyboardFocus -and $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
                  $address = $pattern.Current.Value
                }
                break
              }
              for ($child = $walker.GetFirstChild($element); $child -and $pending.Count -lt 180; $child = $walker.GetNextSibling($child)) {
                $pending.Enqueue($child)
              }
            }
          } catch {
            # Keep the application sample when the browser does not expose its address bar.
          }
        }
        if ([SkyTrackWinInfo]::GetForegroundWindow() -eq $hwnd) {
          $line = (@{ appName = $proc.ProcessName; windowTitle = $sb.ToString(); address = $address } | ConvertTo-Json -Compress)
          [Console]::Out.WriteLine($line)
          [Console]::Out.Flush()
        }
      }
    }
  } catch {
    # Ignore transient OS polling errors.
  }
  Start-Sleep -Milliseconds 5000
}
`;

export function normalizeBrowserAddress(address: string): string | null {
  const value = address.trim();
  if (!value || /\s/.test(value)) return null;

  const hasWebScheme = /^https?:\/\//i.test(value);
  if (!hasWebScheme && !/^(?:localhost|[^:/?#]+\.[^:/?#]+|\[[\da-f:]+\])(?::\d+)?(?:[/?#]|$)/i.test(value)) {
    return null;
  }
  try {
    const url = new URL(hasWebScheme ? value : `https://${value}`);
    if (url.username || url.password) return null;
    // Query strings and fragments may contain session tokens or other transient data.
    return `${url.origin}${url.pathname}`.slice(0, 500);
  } catch {
    return null;
  }
}

function getWindowBucket(nowMs: number): { startIso: string; endIso: string } {
  const startMs = Math.floor(nowMs / WINDOW_MS) * WINDOW_MS;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(startMs + WINDOW_MS).toISOString(),
  };
}

export class AppUsageTracker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private retryAfter = 0;
  private entries = new Map<string, AppLogEntry>();

  start() {
    if (process.platform !== 'win32' || this.child || Date.now() < this.retryAfter) return;
    const executable = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const encoded = Buffer.from(WINDOWS_APP_USAGE_SCRIPT, 'utf16le').toString('base64');
    const child = spawn(
      executable,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: 'pipe' },
    );
    this.child = child;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (rawLine) => {
      if (this.child !== child) return;
      this.recordRawLine(rawLine, Date.now());
    });
    child.stderr.resume();
    const closed = () => {
      lines.close();
      if (this.child === child) {
        this.child = null;
        this.retryAfter = Date.now() + RESTART_BACKOFF_MS;
      }
    };
    child.once('error', closed);
    child.once('exit', closed);
    child.stdin.on('error', () => undefined);
  }

  stop() {
    const child = this.child;
    this.child = null;
    if (child) {
      try {
        child.stdin.end();
      } catch {
        // Ignore broken pipe errors during shutdown.
      }
      if (!child.killed) {
        child.kill();
      }
    }
  }

  recordRawLine(rawLine: string, sampledAt = Date.now()) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) return;
    try {
      const sample = JSON.parse(line) as {
        appName?: unknown;
        windowTitle?: unknown;
        address?: unknown;
      };
      if (typeof sample.appName !== 'string' || !sample.appName.trim()) return;
      const appName = sample.appName.trim();
      const windowTitle =
        typeof sample.windowTitle === 'string' ? sample.windowTitle.trim().slice(0, 300) || null : null;
      const url = typeof sample.address === 'string' ? normalizeBrowserAddress(sample.address) : null;
      const { startIso, endIso } = getWindowBucket(sampledAt);
      const key = JSON.stringify([startIso, appName, url, windowTitle]);

      const existing = this.entries.get(key);
      if (existing) {
        existing.durationSeconds += Math.round(POLL_MS / 1000);
      } else {
        if (this.entries.size >= MAX_BUFFERED_ENTRIES) {
          const oldestKey = this.entries.keys().next().value;
          if (oldestKey !== undefined) this.entries.delete(oldestKey);
        }
        this.entries.set(key, {
          id: randomUUID(),
          windowStart: startIso,
          windowEnd: endIso,
          appName,
          windowTitle,
          url,
          durationSeconds: Math.round(POLL_MS / 1000),
        });
      }
    } catch {
      // Ignore malformed lines from PowerShell stdout.
    }
  }

  snapshot(maxItems = DEFAULT_SNAPSHOT_LIMIT): AppLogEntry[] {
    const all = Array.from(this.entries.values(), (entry) => ({ ...entry }));
    if (all.length <= maxItems) return all;
    return all
      .sort((a, b) => a.windowStart.localeCompare(b.windowStart))
      .slice(0, maxItems);
  }

  acknowledge(sent: AppLogEntry[]) {
    const nowBucket = getWindowBucket(Date.now()).startIso;
    const sentDurations = new Map(sent.map((item) => [item.id, item.durationSeconds]));
    for (const [key, entry] of this.entries) {
      if (entry.windowStart !== nowBucket && sentDurations.get(entry.id) === entry.durationSeconds) {
        this.entries.delete(key);
      }
    }
  }
}
