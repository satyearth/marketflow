@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.18 or newer is required to run MarketFlow.
  echo Please download and install Node.js 22 LTS from https://nodejs.org/
  pause
  exit /b 1
)

node scripts\install.mjs %*
if errorlevel 1 (
  echo.
  echo Installation encountered an error.
  pause
  exit /b 1
)
pause
