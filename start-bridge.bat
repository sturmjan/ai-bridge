@echo off
REM ============================================================
REM  AI Bridge - quick start (CLI daemon)
REM  Double-click and keep the window open. Closing it stops the bridge.
REM ============================================================
title AI Bridge
cd /d "%~dp0"

REM ============================================================
REM  WORKAROUND pro Node.js 20.12.2+ / 22+ / 24 spawn EINVAL.
REM  CVE-2024-27980 fix v Node odmita spawn .cmd/.bat bez shell:true.
REM  --security-revert nelze pres NODE_OPTIONS, musi jit primo do node.
REM ============================================================

REM Pripadny override - normalne se claude.cmd najde v %APPDATA%\npm\
REM set "CLAUDE_CODE_PATH=%APPDATA%\npm\node_modules\@anthropic-ai\claude-code\cli.js"

REM Kontrola Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Download it from https://nodejs.org and try again.
  pause
  exit /b 1
)

REM Prvni spusteni - instalace zavislosti
if not exist "node_modules\" (
  echo [INFO] First run, installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo.
echo ============================================================
echo  AI Bridge is running.
echo  GUI: http://127.0.0.1:7778/ui
echo  External API: port 7777
echo  Close this window or press Ctrl+C to stop.
echo ============================================================
echo.

node src/server.js

echo.
echo Bridge stopped.
pause
