# Removes what install.ps1 set up. Run it through uninstall.cmd. Keep this file ASCII.
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'roman-wallpaper'
. (Join-Path $PSScriptRoot 'common.ps1')

foreach ($t in $ServerTask, $UnlockTask) {
  if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $t
    Unregister-ScheduledTask -TaskName $t -Confirm:$false
  }
}
# a server started by hand from this folder
$server = [regex]::Escape((Join-Path $Dir 'server.py'))
Get-CimInstance Win32_Process -Filter "Name like 'python%'" |
  Where-Object { $_.CommandLine -match $server } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# Lively: put the previous wallpaper back and remove ours from the library
$Lively = Find-Lively
$layoutFile = Join-Path $LivelyData 'WallpaperLayout.json'
$backup = Join-Path $Data 'WallpaperLayout.before.json'
$inLayout = (Test-Path $layoutFile) -and ((Get-Content $layoutFile -Raw) -match [regex]::Escape($WallpaperFolder))
if ($inLayout -and $Lively) {
  $wasRunning = [bool](Get-Process Lively -ErrorAction SilentlyContinue)
  Stop-Lively $Lively
  if (Test-Path $backup) { Copy-Item $backup $layoutFile -Force } else { Write-Utf8 $layoutFile '[]' }
  if ($wasRunning) { Start-Process $Lively }
}
$settingsFile = Join-Path $LivelyData 'Settings.json'
$lib = Join-Path $LivelyData 'Library'
if (Test-Path $settingsFile) {
  $dir = (Get-Content $settingsFile -Raw | ConvertFrom-Json).WallpaperDir
  if ($dir) { $lib = $dir }
}
$wp = Join-Path $lib "wallpapers\$WallpaperFolder"
if (Test-Path $wp) { Remove-Item -Recurse -Force $wp }

# tile cache, coverage maps, logs
foreach ($d in (Join-Path $env:TEMP 'roman-tile-cache'), (Join-Path $env:USERPROFILE '.cache\roman-wallpaper'), $Data) {
  if (Test-Path $d) { Remove-Item -Recurse -Force $d }
}
Write-Host 'Removed the Roman wallpaper tasks, its Lively wallpaper and the tile cache.'
