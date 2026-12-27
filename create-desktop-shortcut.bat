@echo off
REM ============================================================
REM  Vyrobi zastupce "AI Bridge" na plose.
REM
REM  Jen prevolava create-desktop-shortcut.ps1, kde je vsechna logika.
REM  Driv tenhle soubor delal zastupce na start-bridge.bat, tedy na STARY
REM  CLI rezim s cernym oknem konzole a panelem v prohlizeci. To uz neplati
REM  - zastupce ma mirit primo na electron.exe.
REM ============================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0create-desktop-shortcut.ps1"
