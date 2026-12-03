$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Host.UI.RawUI.WindowTitle = "MarketPilot One-Click Setup"

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "       MARKETPILOT COMMAND CENTER" -ForegroundColor Cyan
Write-Host "           ONE-CLICK SETUP" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

function Refresh-Path {
    $MachinePath = [Environment]::GetEnvironmentVariable("Path","Machine")
    $UserPath = [Environment]::GetEnvironmentVariable("Path","User")
    $env:Path = "$MachinePath;$UserPath;$env:LOCALAPPDATA\Programs\nodejs;$env:ProgramFiles\nodejs"
}

Write-Host "`n[1/6] Checking Node.js..." -ForegroundColor Yellow
Refresh-Path

$NodeOK = $false
if (Get-Command node -ErrorAction SilentlyContinue) {
    $Major = [int](& node -p "process.versions.node.split('.')[0]")
    if ($Major -ge 22) { $NodeOK = $true }
}

if (-not $NodeOK) {
    Write-Host "Node.js LTS 22+ required. Checking Winget..." -ForegroundColor Yellow

    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "Winget nahi mila. https://nodejs.org se Node.js LTS 22+ install karein, phir setup dobara chalayein."
    }

    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements --force

    if ($LASTEXITCODE -ne 0) {
        throw "Node.js installation failed. Node.js LTS manually install karke dobara run karein."
    }

    Refresh-Path
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw "Node.js install ho gaya ho sakta hai. PowerShell close karke setup dobara run karein."
    }

    $Major = [int](& node -p "process.versions.node.split('.')[0]")
    if ($Major -lt 22) { throw "Node.js 22+ required." }
}

Write-Host "Node: $(node -v)" -ForegroundColor Green
Write-Host "NPM:  $(npm -v)" -ForegroundColor Green

Write-Host "`n[2/6] Checking Google Chrome..." -ForegroundColor Yellow
$ChromePaths = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$Chrome = $ChromePaths | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($Chrome) {
    Write-Host "Chrome found: $Chrome" -ForegroundColor Green
} else {
    Write-Warning "Google Chrome nahi mila. Agent/Chrome features ke liye Chrome install karein."
}

Write-Host "`n[3/6] Installing project dependencies..." -ForegroundColor Yellow
if (Test-Path (Join-Path $Root "package-lock.json")) {
    npm ci
} else {
    npm install
}
if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }

Write-Host "`n[4/6] Running syntax checks..." -ForegroundColor Yellow
npm run check
if ($LASTEXITCODE -ne 0) { throw "Syntax check failed. Setup stopped." }

Write-Host "`n[5/6] Running automated tests..." -ForegroundColor Yellow
npm test
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Some tests did not pass. Review the output above."
}

Write-Host "`n[6/6] Creating Desktop shortcut..." -ForegroundColor Yellow
$ShortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "MarketPilot Command Center.lnk"
$StartFile = Join-Path $Root "start.bat"

$Shell = New-Object -ComObject WScript.Shell
$Shortcut = $Shell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "$env:ComSpec"
$Shortcut.Arguments = "/c `"`"$StartFile`"`""
$Shortcut.WorkingDirectory = $Root
$Shortcut.Description = "Launch MarketPilot Command Center"
$Shortcut.Save()

Write-Host "`nSETUP COMPLETE!" -ForegroundColor Green
Write-Host "Desktop shortcut created." -ForegroundColor Green
Write-Host "Starting MarketPilot..." -ForegroundColor Cyan

npm start
if ($LASTEXITCODE -ne 0) {
    Write-Warning "MarketPilot exited with an error."
}
