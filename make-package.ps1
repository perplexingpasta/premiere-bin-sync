# make-package.ps1 - build dist\bin-sync-<version>.zip for installing on another PC.
#
# The zip holds exactly: extension\ (panel + engine), install.cmd, install.ps1, INSTALL.txt.
# The version is read from extension\CSXS\manifest.xml.

$ErrorActionPreference = 'Stop'

$root     = $PSScriptRoot
$manifest = [xml](Get-Content -LiteralPath (Join-Path $root 'extension\CSXS\manifest.xml') -Raw)
$version  = $manifest.ExtensionManifest.ExtensionBundleVersion
$dist     = Join-Path $root 'dist'
$stage    = Join-Path $dist "bin-sync-$version"
$zip      = Join-Path $dist "bin-sync-$version.zip"

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
if (Test-Path -LiteralPath $zip)   { Remove-Item -LiteralPath $zip -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

& robocopy.exe (Join-Path $root 'extension') (Join-Path $stage 'extension') /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
$global:LASTEXITCODE = 0
Copy-Item -LiteralPath (Join-Path $root 'install.cmd') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'install.ps1') -Destination $stage

@"
Bin Sync $version - a Premiere Pro panel that mirrors folders on disk into project bins.

Install (Windows):
  1. Close Premiere Pro.
  2. Unzip this folder anywhere and double-click install.cmd.
  3. Start Premiere Pro, then Window > Extensions > Bin Sync.
  4. The panel log should say "Escape self-test: 9 vectors agree".

Uninstall:
  powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
"@ | Set-Content -LiteralPath (Join-Path $stage 'INSTALL.txt') -Encoding ascii

Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
Remove-Item -LiteralPath $stage -Recurse -Force
Write-Host "Built $zip"
