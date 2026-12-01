# Builds the Windows installer into .\dist  (needs internet for electron-builder's first run)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
npm install
npm test
if ($LASTEXITCODE -ne 0) { Write-Host 'Tests failed - not building.' -ForegroundColor Red; exit 1 }
npm run dist
if ($LASTEXITCODE -ne 0) { Write-Host 'Build failed.' -ForegroundColor Red; exit 1 }
Write-Host "`nInstaller created in .\dist  (look for 'MarketPilot Command Center Setup 3.0.0.exe')" -ForegroundColor Green
Get-ChildItem .\dist -Filter *.exe | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,1)}}
