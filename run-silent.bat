@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo [Toolkit] Dependencies are not installed. Run: npm.cmd install
  pause
  exit /b 1
)
start "" wscript.exe "%~dp0run.vbs"
