# Rook installer for Windows (manual fallback).
# Use the Rook setup .exe when you can. This script does the same install
# from an unpacked bundle: copies Rook to %LOCALAPPDATA%\Programs\Rook,
# adds a "rook" command to the user PATH, and can pull optional local models.
# Requires Node.js 20 or newer. No admin rights needed.

$ErrorActionPreference = 'Stop'
$MinNodeMajor = 20

$ModelChoices = @(
    @{ Key = '1'; Name = 'qwen3:4b'; Size = '2.6 GB' },
    @{ Key = '2'; Name = 'llama3.2:3b'; Size = '2.0 GB' },
    @{ Key = '3'; Name = 'qwen2.5-coder:7b'; Size = '4.7 GB' },
    @{ Key = '4'; Name = 'qwen3:8b'; Size = '5.2 GB' }
)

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
    Write-Host 'Open a new terminal, then run the installer again.'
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

# Optional local models. Choose none with ROOK_MODELS=none.
$selectedModels = @()
$selection = ''
if ($env:ROOK_MODELS) {
    $selection = $env:ROOK_MODELS
} elseif ([Environment]::UserInteractive) {
    Write-Host ''
    Write-Host 'Models are optional. Rook also works online without local models.' -ForegroundColor Cyan
    foreach ($choice in $ModelChoices) {
        Write-Host ("  {0}) {1,-18} {2}" -f $choice.Key, $choice.Name, $choice.Size)
    }
    Write-Host '  5) none'
    $answer = Read-Host 'Choose models by number, comma separated (Enter for 1)'
    if ($null -eq $answer) { $answer = '' }
    $selection = $answer.Trim()
    if (-not $selection) { $selection = '1' }
}
if ($selection -and $selection -notmatch '^(n|none|0|5)$') {
    foreach ($pick in $selection.Split(',', ' ')) {
        $value = $pick.Trim()
        if (-not $value) { continue }
        $match = $ModelChoices | Where-Object { $_.Key -eq $value }
        if ($match) {
            $selectedModels += $match.Name
        } elseif ($value -match '^[A-Za-z0-9._:/-]+$') {
            $selectedModels += $value
        } else {
            Write-Host "Ignoring unknown choice: $value" -ForegroundColor Yellow
        }
    }
}
$selectedModels = @($selectedModels | Select-Object -Unique)

$pullLater = @()
$ollamaMissing = $false
if ($selectedModels.Count -gt 0) {
    $ollama = Get-Command ollama -ErrorAction SilentlyContinue
    if ($null -eq $ollama) {
        $ollamaMissing = $true
        $pullLater += $selectedModels
        Write-Host ''
        Write-Host 'Ollama is not installed. Models need Ollama.' -ForegroundColor Yellow
        Write-Host 'Install it from https://ollama.com/download, then run pull-models.cmd.'
    } else {
        foreach ($model in $selectedModels) {
            Write-Host ''
            Write-Host "Downloading model $model. This can take several minutes." -ForegroundColor Cyan
            & ollama pull $model
            if ($LASTEXITCODE -ne 0) {
                $pullLater += $model
            }
        }
    }
}

$pullScript = Join-Path $installDir 'pull-models.cmd'
if ($pullLater.Count -gt 0) {
    $lines = @('@echo off', 'echo Pulling the Rook models you picked. This can take several minutes.')
    foreach ($model in $pullLater) { $lines += "ollama pull $model" }
    $lines += 'pause'
    Set-Content -Path $pullScript -Value $lines -Encoding Ascii
    Write-Host "Wrote $pullScript" -ForegroundColor Yellow
}

# Make the first picked model the default offline model when there is no config yet.
if ($selectedModels.Count -gt 0 -and $selectedModels[0] -ne 'qwen3:4b') {
    $rookHome = if ($env:ROOK_HOME) { $env:ROOK_HOME } else { Join-Path $env:USERPROFILE '.rook' }
    $configFile = Join-Path $rookHome 'config.json'
    if (-not (Test-Path $configFile)) {
        New-Item -ItemType Directory -Force -Path $rookHome | Out-Null
        $config = @{
            profiles = @{
                local = @{ model = $selectedModels[0] }
            }
        } | ConvertTo-Json -Depth 5
        Set-Content -Path $configFile -Value $config -Encoding Ascii
        Write-Host "Set the default offline model to $($selectedModels[0])." -ForegroundColor Cyan
    }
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
if ($selectedModels.Count -gt 0) {
    Write-Host '  2. Run: rook --offline'
} else {
    Write-Host '  2. Run: rook --offline   (after you pull a model: ollama pull qwen3:4b)'
    Write-Host '     Or use online mode: set ARK_API_KEY, then run: rook --online'
}
if ($ollamaMissing) {
    Write-Host ''
    Write-Host "Models still need Ollama. After you install it, run: $pullScript" -ForegroundColor Yellow
}
Write-Host ''
