# Installs the Roman wallpaper on Windows. Run it through install.cmd.
#  1. The tile server (server.py) runs as a scheduled task at every logon,
#     windowless under pythonw.
#  2. The wallpaper goes into the Lively Wallpaper library and is set on every
#     monitor.
#  3. A scheduled task at every unlock restarts Lively if a screen stays frozen
#     (see unlock_check.pyw).
# Keep this file ASCII: Windows PowerShell 5.1 reads it in the ANSI code page.
param(
  [int]$Port = 8765,
  [int]$CacheMB = 200,
  # URL options, see "Options" in README.md, e.g. -Query 'target=carina&speed=medium'
  [string]$Query = 'target=all',
  # only install the server; set up the wallpaper host yourself
  [switch]$NoLively
)
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'roman-wallpaper'
$User = "$env:USERDOMAIN\$env:USERNAME"
$Url = "http://127.0.0.1:$Port/?$Query"   # not localhost: Windows tries ::1 first and loses ~2 s per connection
. (Join-Path $PSScriptRoot 'common.ps1')

# --- Python -----------------------------------------------------------------
function Find-Python {
  # python.org installs register themselves; on PATH, skip the Microsoft Store stubs
  $keys = 'HKCU:\Software\Python\PythonCore\3*\InstallPath',
          'HKLM:\Software\Python\PythonCore\3*\InstallPath',
          'HKLM:\Software\WOW6432Node\Python\PythonCore\3*\InstallPath'
  $found = @(foreach ($k in $keys) {
    Get-ItemProperty $k -ErrorAction SilentlyContinue | ForEach-Object {
      if ($_.ExecutablePath) { $_.ExecutablePath } else { Join-Path $_.'(default)' 'python.exe' }
    }
  })
  $found += @(Get-Command python.exe, python3.exe -All -ErrorAction SilentlyContinue |
              Where-Object Source -notlike '*\WindowsApps\*' | ForEach-Object Source)
  foreach ($p in $found) {
    if ($p -and (Test-Path $p)) {
      $ok = & $p -c 'import sys; print(sys.version_info >= (3, 8))' 2>$null
      if ($ok -eq 'True') { return $p }
    }
  }
}
$Python = Find-Python
if (-not $Python) {
  Write-Host 'Python 3.8 or newer is required. Install it with:'
  Write-Host '  winget install -e --id Python.Python.3.12'
  Write-Host 'then run install.cmd again.'
  exit 1
}
$Pythonw = Join-Path (Split-Path $Python) 'pythonw.exe'
Write-Host "Python: $Python"

$Osd = Join-Path $Dir 'static\vendor\openseadragon.min.js'
if (-not (Test-Path $Osd) -or (Get-Item $Osd).Length -eq 0) {
  Write-Host 'Downloading OpenSeadragon 5.0.1...'
  New-Item -ItemType Directory -Force (Split-Path $Osd) | Out-Null
  Invoke-WebRequest -UseBasicParsing -OutFile $Osd `
    https://cdn.jsdelivr.net/npm/openseadragon@5.0.1/build/openseadragon/openseadragon.min.js
}

# --- tile server task ---------------------------------------------------------
New-Item -ItemType Directory -Force $Data | Out-Null
$principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
$action = New-ScheduledTaskAction -Execute $Pythonw -WorkingDirectory $Dir -Argument (
  "`"$Dir\server.py`" --port $Port --cache-mb $CacheMB --log-file `"$Data\server.log`"")
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew -Priority 7
if (Get-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $ServerTask
}
Register-ScheduledTask -TaskName $ServerTask -Force -Action $action -Principal $principal -Settings $settings `
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $User) `
  -Description 'Roman Space Telescope First Images live wallpaper: tile proxy and page server' | Out-Null
Start-ScheduledTask -TaskName $ServerTask

$up = $false
foreach ($i in 1..15) {
  try { $up = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/healthz").Content -eq 'ok' } catch {}
  if ($up) { break }
  Start-Sleep 1
}
if ($up) { Write-Host "Server running: $Url" }
else { Write-Host "The server did not answer yet; see $Data\server.log" }

if ($NoLively) { exit 0 }

# --- Lively Wallpaper -----------------------------------------------------------
$Lively = Find-Lively
if (-not $Lively) {
  Write-Host ''
  Write-Host 'Lively Wallpaper (installer version) was not found. Install it with:'
  Write-Host '  winget install -e --id rocksdanister.LivelyWallpaper'
  Write-Host "then run install.cmd again, or add $Url to any wallpaper host yourself."
  exit 0
}
Write-Host "Lively: $Lively"

$settingsFile = Join-Path $LivelyData 'Settings.json'
if (-not (Test-Path $settingsFile)) {
  # first run: let Lively create its settings and library
  Start-Process $Lively
  foreach ($i in 1..30) { if (Test-Path $settingsFile) { break }; Start-Sleep 1 }
  Start-Sleep 3
}
$lset = Get-Content $settingsFile -Raw | ConvertFrom-Json
$lib = if ($lset.WallpaperDir) { $lset.WallpaperDir } else { Join-Path $LivelyData 'Library' }
$wp = Join-Path $lib "wallpapers\$WallpaperFolder"

# Lively's command line cannot set wallpapers (setwp fails in 2.2.1), so stop
# Lively, put the wallpaper in its library and in its layout, and start it again:
# Lively restores the layout at start.
Stop-Lively $Lively
if (Test-Path $wp) { Remove-Item -Recurse -Force $wp }
Copy-Item -Recurse (Join-Path $PSScriptRoot 'lively') $wp
$index = Join-Path $wp 'index.html'
Write-Utf8 $index ((Get-Content $index -Raw) -replace "var URL = '[^']*';", "var URL = '$Url';")

$layoutFile = Join-Path $LivelyData 'WallpaperLayout.json'
$backup = Join-Path $Data 'WallpaperLayout.before.json'
if ((Test-Path $layoutFile) -and -not (Test-Path $backup) -and
    -not ((Get-Content $layoutFile -Raw) -match [regex]::Escape($WallpaperFolder))) {
  Copy-Item $layoutFile $backup   # uninstall.ps1 puts the previous wallpaper back
}
if ($lset.WallpaperArrangement -eq 0) {
  $entries = @(Get-LivelyDisplays | ForEach-Object { [pscustomobject]@{ Display = $_; LivelyInfoPath = $wp } })
  Write-Utf8 $layoutFile (ConvertTo-Json -Depth 5 -InputObject $entries)
  Write-Host "Wallpaper set on $($entries.Count) monitor(s)."
} else {
  Write-Host 'Lively places wallpapers in Span or Duplicate mode. Pick "Roman First Images"'
  Write-Host 'in the Lively library yourself, or switch Lively to Per Display and run this again.'
}
Start-Process $Lively

# --- unlock check task --------------------------------------------------------
$cls = Get-CimClass -Namespace ROOT\Microsoft\Windows\TaskScheduler -ClassName MSFT_TaskSessionStateChangeTrigger
$unlock = New-CimInstance -CimClass $cls -ClientOnly -Property @{ StateChange = [uint32]8; UserId = $User; Enabled = $true }
$action = New-ScheduledTaskAction -Execute $Pythonw -WorkingDirectory $Dir -Argument (
  "`"$PSScriptRoot\unlock_check.pyw`" --server http://127.0.0.1:$Port --lively `"$Lively`" --log `"$Data\unlock.log`"")
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $UnlockTask -Force -Action $action -Principal $principal -Settings $settings `
  -Trigger $unlock -Description 'Restarts Lively Wallpaper if a Roman wallpaper screen is frozen after unlocking' | Out-Null

Write-Host ''
Write-Host 'Done. In Lively, keep "Start with Windows" on (Settings > General).'
