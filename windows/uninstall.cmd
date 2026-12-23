@echo off
rem Removes the Roman wallpaper on Windows (see README.md).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
rem keep the window open when started by double-click
echo %cmdcmdline% | find /i "%~0" >nul && pause
