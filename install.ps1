# install.ps1 - install (or remove) the Bin Sync CEP panel for Premiere Pro.
#
# What it writes, and nothing else:
#   1. a directory JUNCTION at %APPDATA%\Adobe\CEP\extensions\<bundleId>
#      -> this repo's extension\ folder, so edits in the repo are live in Premiere
#   2. HKCU\Software\Adobe\CSXS.9 ... CSXS.15  ->  PlayerDebugMode = "1"  (string)
#      Adobe's flag that lets unsigned CEP extensions load. Needed for a self-built panel.
#
# Usage:
#   install.cmd                                              (double-click wrapper)
#   powershell -File install.ps1                             install
#   powershell -File install.ps1 -Uninstall                  remove the junction
#   powershell -File install.ps1 -Uninstall -ClearDebugFlags also remove PlayerDebugMode
#
# Premiere must be RESTARTED after install: CEP reads the extensions folder at launch.

[CmdletBinding()]
param(
    [switch]$Uninstall,
    [switch]$ClearDebugFlags,
    [string]$ExtensionDir
)

$ErrorActionPreference = 'Stop'

$bundleId = 'com.rishabh.binsync'
$source   = if ($ExtensionDir) { $ExtensionDir } else { Join-Path $PSScriptRoot 'extension' }
$cepRoot  = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$target   = Join-Path $cepRoot $bundleId
$csxsVersions = 9..15

function Write-Step($text) { Write-Host "  $text" }
function Write-Head($text) { Write-Host ""; Write-Host $text -ForegroundColor Cyan }

function Test-IsReparsePoint($path) {
    if (-not (Test-Path -LiteralPath $path)) { return $false }
    $item = Get-Item -LiteralPath $path -Force
    return [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Remove-Junction($path) {
    # cmd's rmdir removes only the link. PowerShell's Remove-Item -Recurse can follow a
    # junction and delete the TARGET's contents, which would be catastrophic here.
    & cmd.exe /c rmdir "$path" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to remove junction: $path" }
}

if ($Uninstall) {
    Write-Head 'Bin Sync - uninstall'
    if (Test-IsReparsePoint $target) {
        Remove-Junction $target
        Write-Step "Removed junction: $target"
    } elseif (Test-Path -LiteralPath $target) {
        Write-Warning "$target exists but is NOT a junction - leaving it alone. Delete it by hand if you want it gone."
    } else {
        Write-Step "Nothing installed at $target"
    }

    if ($ClearDebugFlags) {
        foreach ($v in $csxsVersions) {
            $key = "HKCU:\Software\Adobe\CSXS.$v"
            if (Test-Path -LiteralPath $key) {
                Remove-ItemProperty -Path $key -Name 'PlayerDebugMode' -ErrorAction SilentlyContinue
            }
        }
        Write-Step "Cleared PlayerDebugMode from CSXS.$($csxsVersions[0]) to CSXS.$($csxsVersions[-1])"
    } else {
        Write-Step 'PlayerDebugMode flags left in place (add -ClearDebugFlags to remove them).'
    }
    Write-Host ''
    exit 0
}

Write-Head 'Bin Sync - install'

# 1. Source check
$manifest = Join-Path $source 'CSXS\manifest.xml'
if (-not (Test-Path -LiteralPath $manifest)) {
    throw "No CSXS\manifest.xml under '$source' - run this from the repo folder or pass -ExtensionDir."
}
if (-not ([xml](Get-Content -LiteralPath $manifest -Raw)).ExtensionManifest) {
    throw 'manifest.xml is not a valid ExtensionManifest.'
}
Write-Step "Source: $source"

# 2. Extensions folder
if (-not (Test-Path -LiteralPath $cepRoot)) {
    New-Item -ItemType Directory -Path $cepRoot -Force | Out-Null
    Write-Step "Created $cepRoot"
}

# 3. Junction (replace an existing one; refuse to touch a real folder)
if (Test-IsReparsePoint $target) {
    Remove-Junction $target
    Write-Step 'Replaced existing junction'
} elseif (Test-Path -LiteralPath $target) {
    throw "$target exists and is not a junction. Move or delete it, then re-run."
}

New-Item -ItemType Junction -Path $target -Target $source | Out-Null
Write-Step "Junction: $target -> $source"

# 4. Unsigned-extension flag
foreach ($v in $csxsVersions) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
    New-ItemProperty -Path $key -Name 'PlayerDebugMode' -Value '1' -PropertyType String -Force | Out-Null
}
Write-Step "PlayerDebugMode=1 set for CSXS.$($csxsVersions[0]) to CSXS.$($csxsVersions[-1])"

# 5. Verify
Write-Head 'Verify'
$ok = $true
if (-not (Test-Path -LiteralPath (Join-Path $target 'CSXS\manifest.xml'))) {
    Write-Warning 'manifest.xml is not readable through the junction.'
    $ok = $false
} else {
    Write-Step 'manifest.xml readable through the junction'
}
if (-not (Test-Path -LiteralPath (Join-Path $target 'jsx\binsync.jsx'))) {
    Write-Warning 'jsx\binsync.jsx is not readable through the junction.'
    $ok = $false
} else {
    Write-Step 'jsx\binsync.jsx readable through the junction'
}
$mode = (Get-ItemProperty -Path 'HKCU:\Software\Adobe\CSXS.11' -Name PlayerDebugMode -ErrorAction SilentlyContinue).PlayerDebugMode
if ($mode -eq '1') {
    Write-Step 'PlayerDebugMode reads back as 1'
} else {
    Write-Warning 'PlayerDebugMode did not read back'
    $ok = $false
}

Write-Host ''
if ($ok) {
    Write-Host 'Installed.' -ForegroundColor Green
} else {
    Write-Host 'Installed with warnings - read above.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host 'Next:' -ForegroundColor Cyan
Write-Step '1. Restart Premiere (CEP only scans extensions at launch).'
Write-Step '2. Open a project that lives inside ads\.'
Write-Step '3. Window > Extensions > Bin Sync'
Write-Step '4. Run the buttons in order: 0, 1, 2, 5, 3, 4'
Write-Host ''
