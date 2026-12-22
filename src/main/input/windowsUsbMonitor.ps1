$ErrorActionPreference = 'SilentlyContinue'

function Get-UsbStorageDrives {
  $result = @{}
  $disks = Get-Disk | Where-Object { $_.BusType -eq 'USB' }
  foreach ($disk in $disks) {
    $serial = if ($disk.SerialNumber) { $disk.SerialNumber.Trim() } else { '' }
    $friendly = if ($disk.FriendlyName) { $disk.FriendlyName.Trim() } else { '' }
    $partitions = Get-Partition -DiskNumber $disk.Number | Where-Object { $_.DriveLetter }
    if ($partitions) {
      foreach ($part in $partitions) {
        $letter = "$($part.DriveLetter):"
        $vol = Get-Volume -DriveLetter $part.DriveLetter
        $label = if ($vol -and $vol.FileSystemLabel) { $vol.FileSystemLabel.Trim() } elseif ($friendly) { $friendly } else { 'USB Drive' }
        $size = if ($vol -and $vol.Size) { [int64]$vol.Size } elseif ($disk.Size) { [int64]$disk.Size } else { 0 }
        $key = "$letter|$serial"
        $result[$key] = @{
          driveLetter  = $letter
          volumeLabel  = $label
          serialNumber = $serial
          sizeBytes    = $size
        }
      }
    } else {
      $key = "|$serial|$($disk.Number)"
      $result[$key] = @{
        driveLetter  = ''
        volumeLabel  = if ($friendly) { $friendly } else { 'USB Drive' }
        serialNumber = $serial
        sizeBytes    = if ($disk.Size) { [int64]$disk.Size } else { 0 }
      }
    }
  }
  return $result
}

$previous = Get-UsbStorageDrives

while ($true) {
  Start-Sleep -Seconds 2
  $current = Get-UsbStorageDrives
  $now = (Get-Date).ToUniversalTime().ToString('o')

  foreach ($key in $current.Keys) {
    if (-not $previous.ContainsKey($key)) {
      $item = $current[$key]
      $payload = @{
        eventType    = 'connected'
        driveLetter  = $item.driveLetter
        volumeLabel  = $item.volumeLabel
        serialNumber = $item.serialNumber
        sizeBytes    = $item.sizeBytes
        timestamp    = $now
      } | ConvertTo-Json -Compress
      [Console]::Out.WriteLine($payload)
      [Console]::Out.Flush()
    }
  }

  foreach ($key in $previous.Keys) {
    if (-not $current.ContainsKey($key)) {
      $item = $previous[$key]
      $payload = @{
        eventType    = 'disconnected'
        driveLetter  = $item.driveLetter
        volumeLabel  = $item.volumeLabel
        serialNumber = $item.serialNumber
        sizeBytes    = $item.sizeBytes
        timestamp    = $now
      } | ConvertTo-Json -Compress
      [Console]::Out.WriteLine($payload)
      [Console]::Out.Flush()
    }
  }

  $previous = $current
}
