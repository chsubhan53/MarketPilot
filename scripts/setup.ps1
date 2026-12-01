# MarketPilot Command Center - one-time setup (Windows PowerShell)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js was not found. Install the LTS version from https://nodejs.org and run this again.' -ForegroundColor Red
  exit 1
}
Write-Host "Node $(node -v) / npm $(npm -v)"
Write-Host 'Installing dependencies (Electron download is ~100 MB, please wait)...'
npm install
if ($LASTEXITCODE -ne 0) { Write-Host 'npm install failed.' -ForegroundColor Red; exit 1 }
Write-Host 'Running self-checks...'
npm test
if ($LASTEXITCODE -ne 0) { Write-Host 'Some checks failed - see above.' -ForegroundColor Yellow }
Write-Host "`nSetup complete. Start the app with:  npm start   (or  .\scripts\run.ps1 )" -ForegroundColor Green
