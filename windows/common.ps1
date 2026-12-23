# Shared by install.ps1 and uninstall.ps1. Keep this file ASCII.
$ServerTask = 'Roman wallpaper server'
$UnlockTask = 'Roman wallpaper unlock check'
$WallpaperFolder = 'roman-first-images'      # folder in the Lively library
$LivelyData = Join-Path $env:LOCALAPPDATA 'Lively Wallpaper'

function Write-Utf8($Path, $Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

# Lively.exe of the installer version (the Store version keeps its data elsewhere)
function Find-Lively {
  $keys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
          'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
          'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  $dirs = @(Get-ItemProperty $keys -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -like 'Lively Wallpaper*' -and $_.InstallLocation } |
            ForEach-Object InstallLocation)
  $dirs += "$env:ProgramFiles\Lively Wallpaper", "$env:LOCALAPPDATA\Programs\Lively Wallpaper"
  foreach ($d in $dirs) {
    $exe = Join-Path $d 'Lively.exe'
    if (Test-Path $exe) { return $exe }
  }
}

function Stop-Lively($Lively) {
  if (-not (Get-Process Lively -ErrorAction SilentlyContinue)) { return }
  & $Lively app --shutdown true | Out-Null
  foreach ($i in 1..20) {
    if (-not (Get-Process Lively -ErrorAction SilentlyContinue)) { return }
    Start-Sleep 1
  }
  Get-Process Lively, Lively.UI.WinUI -ErrorAction SilentlyContinue | Stop-Process -Force
}

# The monitors, the way Lively stores them in WallpaperLayout.json
if (-not ('RomanWallpaper.Displays' -as [type])) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace RomanWallpaper {
  public static class Displays {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DISPLAY_DEVICE {
      public int cb;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
      public int StateFlags;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplayDevices(string dev, uint i, ref DISPLAY_DEVICE dd, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    // physical pixels like Lively, also with display scaling above 100 %
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

    // device path (\\?\DISPLAY#...) and name of the active monitor on a display output
    public static string[] Monitor(string output) {
      var dd = new DISPLAY_DEVICE(); dd.cb = Marshal.SizeOf(dd);
      for (uint i = 0; EnumDisplayDevices(output, i, ref dd, 1 /* interface name */); i++) {
        if ((dd.StateFlags & 1 /* active */) != 0) return new[] { dd.DeviceID, dd.DeviceString };
        dd.cb = Marshal.SizeOf(dd);
      }
      return new[] { "", "" };
    }
    public static long Handle(int x, int y) {
      var p = new POINT(); p.X = x; p.Y = y;
      return MonitorFromPoint(p, 2).ToInt64();
    }
  }
}
'@
}

function Get-LivelyDisplays {
  [RomanWallpaper.Displays]::SetProcessDPIAware() | Out-Null
  $i = 0
  foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
    $i++
    $id, $name = [RomanWallpaper.Displays]::Monitor($s.DeviceName)
    $b = $s.Bounds; $w = $s.WorkingArea
    [pscustomobject][ordered]@{
      isStale     = $false
      Bounds      = "$($b.X), $($b.Y), $($b.Width), $($b.Height)"
      DeviceId    = $id
      DeviceName  = $s.DeviceName
      DisplayName = $name
      HMonitor    = [pscustomobject]@{ value = [RomanWallpaper.Displays]::Handle($b.X + 1, $b.Y + 1) }
      Index       = $i
      IsPrimary   = $s.Primary
      WorkingArea = "$($w.X), $($w.Y), $($w.Width), $($w.Height)"
    }
  }
}
