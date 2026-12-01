@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Dependencies are not installed yet. Run scripts\setup.ps1 first.
  pause
  exit /b 1
)
call npm start
