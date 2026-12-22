import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { browserBlockPatterns } from '../../../supabase/functions/_shared/blockedUrls';

const execFileAsync = promisify(execFile);

const policyScript = String.raw`
$ErrorActionPreference = 'Stop'
$rules = ConvertFrom-Json $env:SKYTRACK_BROWSER_RULES
$user = [Microsoft.Win32.Registry]::CurrentUser
$machine = [Microsoft.Win32.Registry]::LocalMachine
$statePath = 'Software\Sky Track\BrowserPolicy'
$targets = @(
  @{ name = 'Chrome'; path = 'Software\Policies\Google\Chrome\URLBlocklist'; values = @($rules.chromium) },
  @{ name = 'Edge'; path = 'Software\Policies\Microsoft\Edge\URLBlocklist'; values = @($rules.chromium) },
  @{ name = 'Firefox'; path = 'Software\Policies\Mozilla\Firefox\WebsiteFilter\Block'; values = @($rules.firefox) }
)
$problems = [System.Collections.Generic.List[string]]::new()
foreach ($target in $targets) {
  $state = $null
  $policy = $null
  $machinePolicy = $null
  try {
    $state = $user.OpenSubKey($statePath, $true)
    $previous = if ($state) { $state.GetValue($target.name) } else { $null }
    if (-not $previous -and $target.values.Count -eq 0) { continue }
    $policy = $user.OpenSubKey($target.path, $true)
    $machinePolicy = $machine.OpenSubKey($target.path)
    if ($target.values.Count -gt 0 -and $machinePolicy -and $machinePolicy.ValueCount -gt 0) {
      throw 'a machine policy already controls this blocklist'
    }

    # An interrupted write may leave either the previous or the next value in each slot.
    $owned = @{}
    if ($previous) {
      $slots = ConvertFrom-Json $previous
      foreach ($slot in $slots) {
        $owned[[string]$slot.index] = @($slot.values)
      }
    }
    if ($policy) {
      if ($policy.SubKeyCount -gt 0) { throw 'an existing policy controls this blocklist' }
      foreach ($index in $policy.GetValueNames()) {
        if (-not $owned.ContainsKey($index) -or $owned[$index] -cnotcontains $policy.GetValue($index)) {
          throw 'an existing policy controls this blocklist'
        }
      }
    }

    if (-not $state) { $state = $user.CreateSubKey($statePath) }
    $journal = @()
    $desired = @()
    for ($i = 0; $i -lt $target.values.Count; $i++) {
      $index = [string]($i + 1)
      $desired += @{ index = $index; values = @([string]$target.values[$i]) }
      $actual = if ($policy) { $policy.GetValue($index) } else { $null }
      $journal += @{ index = $index; values = @($actual, [string]$target.values[$i]) }
    }
    if ($policy) {
      foreach ($index in $policy.GetValueNames()) {
        if ([int]$index -gt $target.values.Count) {
          $journal += @{ index = $index; values = @($policy.GetValue($index)) }
        }
      }
    }
    $state.SetValue($target.name, (ConvertTo-Json -InputObject $journal -Depth 4 -Compress))
    if ($target.values.Count -gt 0 -and -not $policy) { $policy = $user.CreateSubKey($target.path) }
    foreach ($slot in $desired) { $policy.SetValue($slot.index, $slot.values[0]) }
    foreach ($slot in $journal) {
      if ([int]$slot.index -gt $target.values.Count) { $policy.DeleteValue($slot.index, $false) }
    }
    if ($desired.Count -eq 0) {
      if ($policy) {
        $policy.Dispose()
        $policy = $null
        $user.DeleteSubKey($target.path, $false)
      }
      $state.DeleteValue($target.name, $false)
    } else {
      $state.SetValue($target.name, (ConvertTo-Json -InputObject $desired -Depth 4 -Compress))
    }
  } catch {
    $problems.Add($target.name + ': ' + $_.Exception.Message)
  } finally {
    if ($machinePolicy) { $machinePolicy.Dispose() }
    if ($policy) { $policy.Dispose() }
    if ($state) { $state.Dispose() }
  }
}
ConvertTo-Json -InputObject @($problems.ToArray()) -Compress
`;

export async function applyWindowsBrowserPolicy(rules: string[]): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(policyScript, 'utf16le').toString('base64')],
    {
      env: { ...process.env, SKYTRACK_BROWSER_RULES: JSON.stringify(browserBlockPatterns(rules)) },
      timeout: 10_000,
      windowsHide: true,
    },
  );
  return JSON.parse(stdout.trim()) as string[];
}
