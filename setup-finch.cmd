@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-finch.ps1" %*
if errorlevel 1 (
  echo Setup failed. See docs\WINDOWS.md.
  pause
  exit /b 1
)
if "%~1"=="" start "" "http://127.0.0.1:3000"
