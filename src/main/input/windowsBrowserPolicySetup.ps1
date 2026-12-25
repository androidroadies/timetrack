param(
  [ValidateSet('install', 'uninstall')]
  [string]$Action = 'install',
  [string]$AppExe = ''
)

$ErrorActionPreference = 'Stop'

$view = if ([Environment]::Is64BitOperatingSystem) {
  [Microsoft.Win32.RegistryView]::Registry64
} else {
  [Microsoft.Win32.RegistryView]::Default
}
$machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, $view)

$rootStatePath = 'Software\Sky Track'
$statePath = 'Software\Sky Track\BrowserPolicy'
$initializedValue = 'Initialized'
$targets = @(
  @{ name = 'Chrome'; path = 'Software\Policies\Google\Chrome\URLBlocklist' },
  @{ name = 'Edge'; path = 'Software\Policies\Microsoft\Edge\URLBlocklist' },
  @{ name = 'Firefox'; path = 'Software\Policies\Mozilla\Firefox\WebsiteFilter\Block' }
)

$usersSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')
$delegatedRights = [System.Security.AccessControl.RegistryRights]::ReadKey -bor [System.Security.AccessControl.RegistryRights]::SetValue
$delegatedRule = New-Object System.Security.AccessControl.RegistryAccessRule(
  $usersSid,
  $delegatedRights,
  [System.Security.AccessControl.InheritanceFlags]::None,
  [System.Security.AccessControl.PropagationFlags]::None,
  [System.Security.AccessControl.AccessControlType]::Allow
)

function Get-OwnedSlots($stateKey, [string]$targetName) {
  if (-not $stateKey) { return $null }
  $raw = $stateKey.GetValue($targetName)
  if (-not $raw) { return $null }
  $owned = @{}
  foreach ($slot in (ConvertFrom-Json $raw)) {
    $owned[[string]$slot.index] = @($slot.values)
  }
  return $owned
}

function Test-KeyUnmanaged($baseKey, $stateKey, $target) {
  $policy = $baseKey.OpenSubKey($target.path, $false)
  if (-not $policy) { return $true }
  try {
    if ($policy.SubKeyCount -gt 0) { return $false }
    $names = $policy.GetValueNames()
    if ($names.Count -eq 0) { return $true }
    $owned = Get-OwnedSlots $stateKey $target.name
    if ($null -eq $owned) { return $false }
    foreach ($index in $names) {
      if (-not $owned.ContainsKey($index) -or $owned[$index] -cnotcontains $policy.GetValue($index)) {
        return $false
      }
    }
    return $true
  } finally {
    $policy.Dispose()
  }
}

function Grant-DelegatedWrite($baseKey, [string]$path) {
  $key = $baseKey.CreateSubKey($path, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree)
  try {
    $acl = $key.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
    $acl.SetAccessRule($delegatedRule)
    $key.SetAccessControl($acl)
  } finally {
    $key.Dispose()
  }
}

function Remove-DelegatedWrite($baseKey, [string]$path) {
  $key = $baseKey.OpenSubKey($path, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]::ReadPermissions -bor [System.Security.AccessControl.RegistryRights]::ChangePermissions)
  if (-not $key) { return }
  try {
    $acl = $key.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
    $rules = $acl.GetAccessRules($true, $false, [System.Security.Principal.SecurityIdentifier])
    $changed = $false
    foreach ($rule in $rules) {
      if (
        $rule.IdentityReference.Equals($usersSid) -and
        $rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow -and
        $rule.RegistryRights -eq $delegatedRights
      ) {
        [void]$acl.RemoveAccessRuleSpecific($rule)
        $changed = $true
      }
    }
    if ($changed) {
      $key.SetAccessControl($acl)
    }
  } finally {
    $key.Dispose()
  }
}

function Remove-EmptyKey($baseKey, [string]$path) {
  $key = $baseKey.OpenSubKey($path, $false)
  if (-not $key) { return }
  try {
    $empty = ($key.SubKeyCount -eq 0 -and $key.ValueCount -eq 0)
  } finally {
    $key.Dispose()
  }
  if ($empty) {
    $baseKey.DeleteSubKey($path, $false)
  }
}

function Sync-FirewallRule([string]$exePath, [bool]$removeOnly) {
  $systemRoot = if ($env:SystemRoot) { $env:SystemRoot } else { 'C:\Windows' }
  $netsh = Join-Path $systemRoot 'System32\netsh.exe'
  if (-not (Test-Path -LiteralPath $netsh)) { return }
  $previousPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $netsh advfirewall firewall delete rule name="Sky Track" | Out-Null
    if (-not $removeOnly -and $exePath -and (Test-Path -LiteralPath $exePath)) {
      & $netsh advfirewall firewall add rule name="Sky Track" dir=in action=allow "program=$exePath" profile=domain,private enable=yes | Out-Null
    }
  } catch {
    # Windows Firewall may be disabled or managed by third-party security software.
  } finally {
    $ErrorActionPreference = $previousPref
  }
}

try {
  if ($Action -eq 'install') {
    Grant-DelegatedWrite $machine $statePath
    $state = $machine.OpenSubKey($statePath, $true)
    try {
      $initialized = [System.Collections.Generic.HashSet[string]]::new()
      $rawInit = $state.GetValue($initializedValue)
      if ($rawInit) {
        foreach ($item in @(ConvertFrom-Json $rawInit)) {
          if ($item) { [void]$initialized.Add([string]$item) }
        }
      }

      foreach ($target in $targets) {
        if (-not (Test-KeyUnmanaged $machine $state $target)) {
          continue
        }
        $existingKey = $machine.OpenSubKey($target.path, $false)
        $existed = $null -ne $existingKey
        if ($existingKey) { $existingKey.Dispose() }
        if (-not $existed) {
          [void]$initialized.Add($target.name)
        }
        Grant-DelegatedWrite $machine $target.path
      }

      if ($initialized.Count -gt 0) {
        $state.SetValue($initializedValue, (ConvertTo-Json -InputObject @($initialized) -Compress))
      }
    } finally {
      if ($state) { $state.Dispose() }
    }
    Sync-FirewallRule $AppExe $false
  } else {
    Sync-FirewallRule '' $true
    $state = $machine.OpenSubKey($statePath, $false)
    try {
      $initialized = [System.Collections.Generic.HashSet[string]]::new()
      if ($state) {
        $rawInit = $state.GetValue($initializedValue)
        if ($rawInit) {
          foreach ($item in @(ConvertFrom-Json $rawInit)) {
            [void]$initialized.Add([string]$item)
          }
        }
      }

      foreach ($target in $targets) {
        $owned = Get-OwnedSlots $state $target.name
        $isManagedByUs = $null -ne $owned -and (Test-KeyUnmanaged $machine $state $target)
        $wasCreatedByUs = $initialized.Contains($target.name) -and (Test-KeyUnmanaged $machine $state $target)

        if ($isManagedByUs) {
          $policy = $machine.OpenSubKey($target.path, $true)
          if ($policy) {
            try {
              foreach ($index in @($policy.GetValueNames())) {
                $policy.DeleteValue($index, $false)
              }
            } finally {
              $policy.Dispose()
            }
          }
        }

        if ($isManagedByUs -or $wasCreatedByUs) {
          Remove-DelegatedWrite $machine $target.path
          Remove-EmptyKey $machine $target.path
        } elseif (Test-KeyUnmanaged $machine $state $target) {
          Remove-DelegatedWrite $machine $target.path
        }
      }
    } finally {
      if ($state) { $state.Dispose() }
    }

    $stateCheck = $machine.OpenSubKey($statePath, $false)
    if ($stateCheck) {
      $stateCheck.Dispose()
      $machine.DeleteSubKeyTree($statePath, $false)
    }
    Remove-EmptyKey $machine $rootStatePath
  }
} finally {
  $machine.Dispose()
}
