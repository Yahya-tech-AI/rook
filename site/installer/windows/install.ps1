# Rook installer for Windows.
# Installs into %LOCALAPPDATA%\Programs\Rook by default and adds a "rook" command.
# Requires Node.js 20 or newer. No admin rights needed.

$ErrorActionPreference = 'Stop'
$MinNodeMajor = 20

function Stop-WithError {
    param([string]$Message)
    Write-Host ''
    Write-Host "Rook setup failed: $Message" -ForegroundColor Red
    Write-Host ''
    exit 1
}

$BundleDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceApp = Join-Path $BundleDir 'app'
if (-not (Test-Path (Join-Path $SourceApp 'bin\rook.js'))) {
    Stop-WithError 'The app folder is missing. Extract the whole zip again and retry.'
}

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $nodeCommand) {
    Write-Host ''
    Write-Host 'Rook needs Node.js 20 or newer.' -ForegroundColor Yellow
    Write-Host 'Install Node.js from https://nodejs.org/ (choose the LTS version).'
    Write-Host 'Open a new terminal, then run install-windows.cmd again.'
    Write-Host ''
    exit 1
}

$nodeVersion = [string](& node -p "process.versions.node" 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $nodeVersion) {
    Stop-WithError 'Node.js was found but did not run. Reinstall Node.js 20 or newer from https://nodejs.org/.'
}
$nodeVersion = $nodeVersion.Trim()
if ($nodeVersion -notmatch '^\d+\.') {
    Stop-WithError "Could not read the Node.js version. The installer saw: $nodeVersion"
}
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt $MinNodeMajor) {
    Write-Host ''
    Write-Host "Rook needs Node.js $MinNodeMajor or newer. This computer has $nodeVersion." -ForegroundColor Yellow
    Write-Host 'Install the LTS version from https://nodejs.org/, open a new terminal, then retry.'
    Write-Host ''
    exit 1
}

$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Rook'
if ($env:ROOK_INSTALL_DIR) {
    $installDir = $env:ROOK_INSTALL_DIR
}
$installDir = [System.IO.Path]::GetFullPath($installDir)
$binDir = Join-Path $installDir 'bin'
$targetApp = Join-Path $installDir 'app'
$launcherPath = Join-Path $binDir 'rook.cmd'

Write-Host ''
Write-Host "Installing Rook for Node.js $nodeVersion..." -ForegroundColor Cyan

try {
    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    if (Test-Path $targetApp) {
        Remove-Item -Recurse -Force $targetApp
    }
    Copy-Item -Recurse -Force $SourceApp $targetApp
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    $launcher = @(
        '@echo off',
        'node "%~dp0..\app\bin\rook.js" %*'
    )
    Set-Content -Path $launcherPath -Value $launcher -Encoding Ascii
} catch {
    Stop-WithError "Could not copy the files. $($_.Exception.Message)"
}

# Add the bin folder to the user PATH. No admin rights are needed.
$pathUpdated = $false
try {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($null -eq $userPath) { $userPath = '' }
    $alreadyOnPath = $false
    foreach ($entry in $userPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries)) {
        $clean = $entry.Trim().Trim('"')
        if (-not $clean) { continue }
        try {
            $fullEntry = ([System.IO.Path]::GetFullPath($clean) -replace '[\\/]+$', '')
            $fullBinDir = ($binDir -replace '[\\/]+$', '')
            if ($fullEntry -ieq $fullBinDir) {
                $alreadyOnPath = $true
                break
            }
        } catch {
            # Ignore malformed PATH entries.
        }
    }
    if (-not $alreadyOnPath) {
        if ($userPath.Trim()) {
            $newPath = $userPath.TrimEnd(';') + ';' + $binDir
        } else {
            $newPath = $binDir
        }
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        $pathUpdated = $true
    }
    $env:Path = "$binDir;$env:Path"
} catch {
    Write-Host "Warning: could not update the user PATH. $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "You can still run Rook with: $launcherPath"
}

try {
    $version = [string](& node (Join-Path $targetApp 'bin\rook.js') --version)
    if ($LASTEXITCODE -ne 0) { throw 'The version check exited with an error.' }
} catch {
    Stop-WithError "Rook was copied to $targetApp, but the check did not run. $($_.Exception.Message)"
}

Write-Host ''
Write-Host 'Rook is installed.' -ForegroundColor Green
Write-Host "  Version:  $($version.Trim())"
Write-Host "  Location: $targetApp"
Write-Host "  Command:  $launcherPath"
if ($pathUpdated) {
    Write-Host "  PATH:     Added $binDir to your user PATH."
}
Write-Host ''
Write-Host 'Next steps:'
Write-Host '  1. Open a new terminal so the PATH change takes effect.'
Write-Host '  2. Run: rook --offline'
Write-Host ''
Write-Host 'For offline tasks, install Ollama and pull a model:'
Write-Host '  ollama pull qwen3:4b'
Write-Host ''
