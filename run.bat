@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo [Toolkit] Dependencies are not installed.
  echo [Toolkit] Run: npm.cmd install
  echo.
  pause
  exit /b 1
)

node scripts\start.js %*
if errorlevel 1 (
  echo.
  echo [Toolkit] The application exited with an error.
  pause
)
endlocal
