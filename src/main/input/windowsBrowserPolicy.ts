import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { browserBlockPatterns } from '../../../supabase/functions/_shared/blockedUrls';

const execFileAsync = promisify(execFile);
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const policyScript = String.raw`
$ErrorActionPreference = 'Stop'
$rules = ConvertFrom-Json $env:SKYTRACK_BROWSER_RULES
$user = [Microsoft.Win32.Registry]::CurrentUser
$machine = [Microsoft.Win32.Registry]::LocalMachine
$destination = if ($machineWrite) { $machine } else { $user }
$statePath = 'Software\Sky Track\BrowserPolicy'
$targets = @(
  @{ name = 'Chrome'; path = 'Software\Policies\Google\Chrome\URLBlocklist'; values = @($rules.chromium) },
  @{ name = 'Edge'; path = 'Software\Policies\Microsoft\Edge\URLBlocklist'; values = @($rules.chromium) },
  @{ name = 'Firefox'; path = 'Software\Policies\Mozilla\Firefox\WebsiteFilter\Block'; values = @($rules.firefox) }
)
$problems = [System.Collections.Generic.List[string]]::new()
$requiresAdmin = $false
foreach ($target in $targets) {
  $state = $null
  $policy = $null
  $machinePolicy = $null
  $machineState = $null
  try {
    if (-not $machineWrite) {
      $machineState = $machine.OpenSubKey($statePath)
      $machineOwned = $machineState -and $machineState.GetValue($target.name)
      $machinePolicy = $machine.OpenSubKey($target.path)
      if ($machineOwned -or ($target.values.Count -gt 0 -and $machinePolicy -and $machinePolicy.ValueCount -gt 0)) {
        $actual = if ($machinePolicy) { $machinePolicy.GetValueNames() | ForEach-Object { $machinePolicy.GetValue($_) } }
        $missing = @($target.values | Where-Object { $actual -cnotcontains $_ })
        if ($missing.Count -gt 0 -or ($machineOwned -and @($actual | Where-Object { $null -ne $_ }).Count -ne $target.values.Count)) {
          if ($machineOwned) {
            $requiresAdmin = $true
            $problems.Add($target.name + ': administrator approval is needed to update the device policy')
            continue
          }
          throw 'a machine policy already controls this blocklist'
        }
        # Machine policy takes precedence. Remove any previous Sky Track rules for this user.
        $target.values = @()
      }
    }
    $state = $destination.OpenSubKey($statePath)
    $previous = if ($state) { $state.GetValue($target.name) } else { $null }
    if (-not $previous -and $target.values.Count -eq 0) { continue }
    $policy = $destination.OpenSubKey($target.path, $true)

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

    if ($state) { $state.Dispose() }
    $state = $destination.CreateSubKey($statePath)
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
    if ($target.values.Count -gt 0 -and -not $policy) { $policy = $destination.CreateSubKey($target.path) }
    foreach ($slot in $desired) { $policy.SetValue($slot.index, $slot.values[0]) }
    foreach ($slot in $journal) {
      if ([int]$slot.index -gt $target.values.Count) { $policy.DeleteValue($slot.index, $false) }
    }
    if ($desired.Count -eq 0) {
      if ($policy) {
        $policy.Dispose()
        $policy = $null
        $destination.DeleteSubKey($target.path, $false)
      }
      $state.DeleteValue($target.name, $false)
    } else {
      $state.SetValue($target.name, (ConvertTo-Json -InputObject $desired -Depth 4 -Compress))
    }
  } catch {
    $cause = $_.Exception.GetBaseException()
    if (-not $machineWrite -and ($cause -is [UnauthorizedAccessException] -or $cause -is [System.Security.SecurityException])) {
      $requiresAdmin = $true
      $problems.Add($target.name + ': Windows requires administrator approval to apply the blocklist')
    } else {
      $problems.Add($target.name + ': ' + $_.Exception.Message)
    }
  } finally {
    if ($machineState) { $machineState.Dispose() }
    if ($machinePolicy) { $machinePolicy.Dispose() }
    if ($policy) { $policy.Dispose() }
    if ($state) { $state.Dispose() }
  }
}
ConvertTo-Json -InputObject @{ problems = @($problems.ToArray()); requiresAdmin = $requiresAdmin } -Compress
if ($machineWrite -and $problems.Count -gt 0) { exit 1 }
`;

type PolicyResult = { problems: string[]; requiresAdmin: boolean };

export async function applyWindowsBrowserPolicy(rules: string[]): Promise<PolicyResult> {
  if (process.platform !== 'win32') return { problems: [], requiresAdmin: false };
  const { stdout } = await execFileAsync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(policyScript, 'utf16le').toString('base64')],
    {
      env: { ...process.env, SKYTRACK_BROWSER_RULES: JSON.stringify(browserBlockPatterns(rules)) },
      timeout: 10_000,
      windowsHide: true,
    },
  );
  return JSON.parse(stdout.trim()) as PolicyResult;
}

export async function applyWindowsBrowserPolicyAsAdmin(rules: string[]): Promise<void> {
  const data = Buffer.from(JSON.stringify(browserBlockPatterns(rules)), 'utf8').toString('base64');
  const body = `$machineWrite = $true
$env:SKYTRACK_BROWSER_RULES = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))
${policyScript}`;
  const encoded = gzipSync(body).toString('base64');
  // Embed only base64 data. The elevated process never loads code from a writable file.
  const command = `$payload=[IO.MemoryStream]::new([Convert]::FromBase64String('${encoded}')); $zip=[IO.Compression.GZipStream]::new($payload,[IO.Compression.CompressionMode]::Decompress); $reader=[IO.StreamReader]::new($zip); & ([scriptblock]::Create($reader.ReadToEnd()))`;
  const launcher = String.raw`
$ErrorActionPreference = 'Stop'
$process = Start-Process -FilePath $env:SKYTRACK_POLICY_POWERSHELL -ArgumentList @('-NoProfile', '-NonInteractive', '-Command', $env:SKYTRACK_POLICY_ELEVATED_COMMAND) -Verb RunAs -WindowStyle Hidden -PassThru -Wait
exit $process.ExitCode
`;
  await execFileAsync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(launcher, 'utf16le').toString('base64')],
    {
      env: { ...process.env, SKYTRACK_POLICY_POWERSHELL: powershell, SKYTRACK_POLICY_ELEVATED_COMMAND: command },
      timeout: 120_000,
      windowsHide: true,
    },
  );
}
