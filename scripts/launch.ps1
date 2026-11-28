<#
  Global File Manager — Smart First-Run Launcher (Windows PowerShell)
  Usage (Chris Titus style): irm https://raw.githubusercontent.com/mtsadiq/global-file-manager/main/scripts/launch.ps1 | iex
#>
$ErrorActionPreference = "Stop"
$InstallDir = "$env:LOCALAPPDATA\GlobalFileManager"
$RepoZip = "https://github.com/mtsadiq/global-file-manager/archive/refs/heads/main.zip"

Write-Host "`n============================================" -ForegroundColor Cyan
Write-Host "   Global File Manager — Smart Launcher" -ForegroundColor Cyan
Write-Host "============================================`n" -ForegroundColor Cyan

# Check Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js is required to run the core server." -ForegroundColor Yellow
  $ans = Read-Host "Press [Y] to auto-install Node.js via winget, or [N] to cancel"
  if ($ans -match "^[Yy]") {
    winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    Write-Host "Node.js installed! Please re-open PowerShell and run this command again." -ForegroundColor Green
    exit 0
  } else { exit 1 }
}

if (Test-Path "$InstallDir\package.json" -and (Test-Path "$InstallDir\node_modules")) {
  Write-Host "[OK] Core files are already installed at: $InstallDir" -ForegroundColor Green
  Read-Host "Press ENTER (OK) to open Global File Manager"
} else {
  Write-Host "[First Run] Core files are not installed yet." -ForegroundColor Yellow
  $confirm = Read-Host "Press [Y] to auto-download and install Global File Manager now"
  if ($confirm -notmatch "^[Yy]") { exit 0 }

  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  $TmpZip = "$env:TEMP\gfm-main.zip"
  Write-Host "Downloading Global File Manager..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri $RepoZip -OutFile $TmpZip
  Expand-Archive -Path $TmpZip -DestinationPath "$env:TEMP\gfm-extract" -Force
  Copy-Item -Path "$env:TEMP\gfm-extract\global-file-manager-main\*" -Destination $InstallDir -Recurse -Force
  Remove-Item $TmpZip, "$env:TEMP\gfm-extract" -Recurse -Force

  Push-Location $InstallDir
  Write-Host "Installing dependencies..." -ForegroundColor Cyan
  npm install --omit=dev
  Pop-Location
  Write-Host "[OK] Installation complete!" -ForegroundColor Green
}

Push-Location $InstallDir
Start-Process "http://localhost:8080"
node src/server/index.js
Pop-Location
