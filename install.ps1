# install.ps1 - install (or remove) the Bin Sync CEP panel for Premiere Pro.
#
# What it writes, and nothing else:
#   1. %APPDATA%\Adobe\CEP\extensions\<bundleId>
#        default: a COPY of extension\ (robocopy /MIR) - works on any PC, no repo needed
#        -Dev:    a directory JUNCTION to this repo's extension\ folder, so edits are live
#   2. HKCU\Software\Adobe\CSXS.9 ... CSXS.15  ->  PlayerDebugMode = "1"  (string)
#      Adobe's flag that lets unsigned CEP extensions load. Needed for a self-built panel.
#
# Usage:
#   install.cmd                                              (double-click wrapper) copy install
#   powershell -File install.ps1 -Dev                        junction install, for development
#   powershell -File install.ps1 -Uninstall                  remove the installed panel
#   powershell -File install.ps1 -Uninstall -ClearDebugFlags also remove PlayerDebugMode
#   -Target <folder>                                         install somewhere else (tests only)
#
# Premiere must be RESTARTED after install: CEP reads the extensions folder at launch.

[CmdletBinding()]
param(
    [switch]$Uninstall,
    [switch]$ClearDebugFlags,
    [switch]$Dev,
    [string]$ExtensionDir,
    [string]$Target
)

$ErrorActionPreference = 'Stop'

$bundleId = 'com.rishabh.binsync'
$source   = if ($ExtensionDir) { $ExtensionDir } else { Join-Path $PSScriptRoot 'extension' }
$cepRoot  = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$target   = if ($Target) { $Target } else { Join-Path $cepRoot $bundleId }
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

# A real folder is only ever replaced or removed when it is provably a Bin Sync install.
function Test-IsBinSyncFolder($path) {
    $m = Join-Path $path 'CSXS\manifest.xml'
    if (-not (Test-Path -LiteralPath $m)) { return $false }
    try { return ([xml](Get-Content -LiteralPath $m -Raw)).ExtensionManifest.ExtensionBundleId -eq $bundleId }
    catch { return $false }
}

if ($Uninstall) {
    Write-Head 'Bin Sync - uninstall'
    if (Test-IsReparsePoint $target) {
        Remove-Junction $target
        Write-Step "Removed junction: $target"
    } elseif (Test-IsBinSyncFolder $target) {
        Remove-Item -LiteralPath $target -Recurse -Force
        Write-Step "Removed installed copy: $target"
    } elseif (Test-Path -LiteralPath $target) {
        Write-Warning "$target exists but is not a Bin Sync install - leaving it alone."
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

Write-Head ('Bin Sync - install' + $(if ($Dev) { ' (dev: junction)' } else { ' (copy)' }))

# 1. Source check
$manifest = Join-Path $source 'CSXS\manifest.xml'
if (-not (Test-Path -LiteralPath $manifest)) {
    throw "No CSXS\manifest.xml under '$source' - run this from the folder that holds extension\, or pass -ExtensionDir."
}
if (-not ([xml](Get-Content -LiteralPath $manifest -Raw)).ExtensionManifest) {
    throw 'manifest.xml is not a valid ExtensionManifest.'
}
if (-not (Test-Path -LiteralPath (Join-Path $source 'engine\protocol.js'))) {
    throw "No engine\protocol.js under '$source' - the extension folder is incomplete."
}
Write-Step "Source: $source"

# 2. Parent folder
$parent = Split-Path -Parent $target
if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    Write-Step "Created $parent"
}

# 3. Clear what is there: a junction is unlinked, a Bin Sync folder is replaced, anything else is refused.
if (Test-IsReparsePoint $target) {
    Remove-Junction $target
    Write-Step 'Removed the existing junction'
} elseif (Test-Path -LiteralPath $target) {
    if (-not (Test-IsBinSyncFolder $target)) {
        throw "$target exists and is not a Bin Sync install. Move or delete it, then re-run."
    }
    if ($Dev) {
        Remove-Item -LiteralPath $target -Recurse -Force
        Write-Step 'Removed the existing installed copy'
    }
}

# 4. Install
if ($Dev) {
    New-Item -ItemType Junction -Path $target -Target $source | Out-Null
    Write-Step "Junction: $target -> $source"
} else {
    & robocopy.exe $source $target /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
    # robocopy: 0-7 are success codes, 8 and above are failures.
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
    $global:LASTEXITCODE = 0
    Write-Step "Copied: $source -> $target"
}

# 5. Unsigned-extension flag
foreach ($v in $csxsVersions) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
    New-ItemProperty -Path $key -Name 'PlayerDebugMode' -Value '1' -PropertyType String -Force | Out-Null
}
Write-Step "PlayerDebugMode=1 set for CSXS.$($csxsVersions[0]) to CSXS.$($csxsVersions[-1])"

# 6. Verify
Write-Head 'Verify'
$ok = $true
foreach ($rel in @('CSXS\manifest.xml', 'engine\protocol.js', 'jsx\binsync.jsx')) {
    if (Test-Path -LiteralPath (Join-Path $target $rel)) {
        Write-Step "$rel readable"
    } else {
        Write-Warning "$rel is not readable at $target"
        $ok = $false
    }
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
    exit 1
}
Write-Host ''
Write-Host 'Next:' -ForegroundColor Cyan
Write-Step '1. Restart Premiere (CEP only scans extensions at launch).'
Write-Step '2. Window > Extensions > Bin Sync'
Write-Step '3. Check the panel log says "Escape self-test: 9 vectors agree".'
Write-Host ''
