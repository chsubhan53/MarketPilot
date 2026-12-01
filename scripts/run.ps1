# Starts MarketPilot Command Center
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path node_modules)) { Write-Host 'Run .\scripts\setup.ps1 first.' -ForegroundColor Yellow; exit 1 }
npm start
