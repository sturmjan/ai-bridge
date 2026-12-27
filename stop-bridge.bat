@echo off
REM Kills all node.exe processes (careful: stops other Node apps too).
REM Pro presnejsi ukonceni pouzij Task Manager a najdi node.exe se server.js.
title AI Bridge - stop
echo Stopping all node.exe processes...
taskkill /F /IM node.exe
echo.
pause
