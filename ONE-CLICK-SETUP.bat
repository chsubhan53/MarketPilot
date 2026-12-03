@echo off
title MarketPilot Command Center - One Click Setup
cd /d "%~dp0"
echo ========================================
echo      MARKETPILOT ONE-CLICK SETUP
echo ========================================
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\one-click-setup.ps1"
if errorlevel 1 (
    echo.
    echo SETUP ERROR - Please review the message above.
    pause
)
