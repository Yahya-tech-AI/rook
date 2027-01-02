# Rook installer for Windows (manual fallback).
# Use the Rook setup .exe when you can. This script does the same install from an
# unpacked bundle. Run it as Administrator to install for all users in
# C:\Program Files\Rook. Without admin rights it installs for your user only in
# %LOCALAPPDATA%\Programs\Rook, so double-clicking install-windows.cmd works.
# It searches for node, npm, or npx (PATH, common folders, version managers, and
# the registry) before it asks you to install Node.js. It asks for the install
# folder, copies Rook there, adds a "rook" command to the system PATH, installs
# Ollama from ollama.com when Ollama is missing, and can pull optional local
# models. It writes an uninstaller, Start Menu shortcuts, and copies rook.ico.
#
# Options:
#   -InstallDir <path>   install folder (skips the folder prompt)
#   -UserScope           install for the current user only. No admin rights needed:
#                        default folder %LOCALAPPDATA%\Programs\Rook, user PATH,
#                        HKCU registry keys, Start Menu shortcut in your profile.
#                        This happens automatically when admin rights are missing.
# Environment variables:
#   ROOK_NODE_EXE        path to node.exe (set by install-windows.cmd)
#   ROOK_INSTALL_DIR     same as -InstallDir
#   ROOK_USER_SCOPE=1    same as -UserScope
#   ROOK_SKIP_OLLAMA=1   skip the Ollama install
#   ROOK_MODELS          model picks, comma separated (for example "qwen3:4b,qwen3:8b")
#                        or "none" for no models
# Put OllamaSetup.exe next to this script to skip the Ollama download.
# Requires Node.js 20 or newer.

param(
    [string]$InstallDir = '',
    [switch]$UserScope
)

$ErrorActionPreference = 'Stop'
$MinNodeMajor = 20
$OllamaUrl = 'https://ollama.com/download/OllamaSetup.exe'
$useUserScope = $UserScope.IsPresent -or ($env:ROOK_USER_SCOPE -eq '1')

try {
    $currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $currentPrincipal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
    $isAdmin = $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {
    $isAdmin = $false
}
if (-not $useUserScope -and -not $isAdmin) {
    Write-Host ''
    Write-Host 'No admin rights found. Installing Rook for your user only.' -ForegroundColor Yellow
    Write-Host 'For all users, right-click install-windows.cmd and pick Run as administrator.'
    $useUserScope = $true
}

if ($useUserScope) {
    $scope = 'User'
    $DefaultInstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Rook'
    $RookKey = 'HKCU:\Software\Rook'
    $UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Rook'
    $StartMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Rook'
} else {
    $scope = 'Machine'
    $DefaultInstallDir = Join-Path $env:ProgramFiles 'Rook'
    $RookKey = 'HKLM:\Software\Rook'
    $UninstallKey = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Rook'
    $StartMenuDir = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Rook'
}

$ModelChoices = @(
    @{ Key = '1'; Name = 'qwen3:4b'; Size = '2.6 GB'; For = 'low memory (8 GB RAM)' },
    @{ Key = '2'; Name = 'qwen3:8b'; Size = '5.2 GB'; For = 'mid range (16 GB RAM)' },
    @{ Key = '3'; Name = 'qwen3-coder:30b'; Size = '19 GB'; For = 'high end, complex tasks (32 GB RAM)' }
)

function Stop-WithError {
    param([string]$Message)
    Write-Host ''
    Write-Host "Rook setup failed: $Message" -ForegroundColor Red
    Write-Host ''
    exit 1
}

function Find-Ollama {
    $command = Get-Command ollama -ErrorAction SilentlyContinue
    if ($null -ne $command) {
        return $command.Source
    }
    $candidates = @()
    if ($env:LOCALAPPDATA) { $candidates += Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe' }
    if ($env:ProgramFiles) { $candidates += Join-Path $env:ProgramFiles 'Ollama\ollama.exe' }
    if (${env:ProgramFiles(x86)}) { $candidates += Join-Path ${env:ProgramFiles(x86)} 'Ollama\ollama.exe' }
    if ($env:ProgramW6432) { $candidates += Join-Path $env:ProgramW6432 'Ollama\ollama.exe' }
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            return $candidate
        }
    }
    return ''
}

function Find-Node {
    $candidates = New-Object System.Collections.Generic.List[string]

    # 1. Explicit path from install-windows.cmd or the user.
    if ($env:ROOK_NODE_EXE) {
        $candidates.Add([string]$env:ROOK_NODE_EXE)
    }

    # 2. node, npm, and npx on PATH. If npm or npx is on PATH, look next to it for node.exe.
    foreach ($tool in @('node', 'node.exe', 'npm.cmd', 'npm', 'npx.cmd', 'npx')) {
        $command = Get-Command $tool -ErrorAction SilentlyContinue
        if ($null -ne $command -and $command.Source) {
            $source = [string]$command.Source
            if ($tool -like 'node*') {
                $candidates.Add($source)
            } else {
                $folder = Split-Path -Parent $source
                if ($folder) {
                    $candidates.Add((Join-Path $folder 'node.exe'))
                }
            }
        }
    }

    # 3. Registry entries from the Node.js installer and App Paths.
    $regKeys = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\node.exe',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\node.exe',
        'HKLM:\SOFTWARE\Node.js',
        'HKCU:\SOFTWARE\Node.js'
    )
    foreach ($key in $regKeys) {
        try {
            $item = Get-ItemProperty -Path $key -ErrorAction Stop
            $props = @($item.'(default)', $item.InstallPath, $item.InstallLocation, $item.Path)
            foreach ($prop in $props) {
                if ($prop) {
                    $value = [string]$prop
                    if ($value) {
                        $clean = $value.Trim().Trim('"')
                        $candidates.Add($clean)
                        if (-not $clean.ToLowerInvariant().EndsWith('node.exe')) {
                            $candidates.Add((Join-Path $clean 'node.exe'))
                        }
                    }
                }
            }
        } catch {
            # The key does not exist on this computer.
        }
    }

    # 4. Common install folders.
    if ($env:ProgramFiles) { $candidates.Add((Join-Path $env:ProgramFiles 'nodejs\node.exe')) }
    if (${env:ProgramFiles(x86)}) { $candidates.Add((Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe')) }
    if ($env:ProgramW6432) { $candidates.Add((Join-Path $env:ProgramW6432 'nodejs\node.exe')) }
    if ($env:LOCALAPPDATA) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'))
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Volta\bin\node.exe'))
    }
    if ($env:NVM_SYMLINK) { $candidates.Add((Join-Path $env:NVM_SYMLINK 'node.exe')) }
    if ($env:NVM_HOME) { $candidates.Add((Join-Path $env:NVM_HOME 'node.exe')) }
    if ($env:APPDATA) { $candidates.Add((Join-Path $env:APPDATA 'nvm\current\node.exe')) }
    if ($env:USERPROFILE) {
        $candidates.Add((Join-Path $env:USERPROFILE '.volta\bin\node.exe'))
        $candidates.Add((Join-Path $env:USERPROFILE 'scoop\shims\node.exe'))
    }
    if ($env:ProgramData) { $candidates.Add((Join-Path $env:ProgramData 'chocolatey\bin\node.exe')) }

    foreach ($candidate in $candidates) {
        if (-not $candidate) { continue }
        $path = ([string]$candidate).Trim().Trim('"')
        if (-not $path) { continue }
        try {
            if (-not (Test-Path -LiteralPath $path)) { continue }
            $item = Get-Item -LiteralPath $path -ErrorAction Stop
            if ($item.PSIsContainer) {
                $path = Join-Path $path 'node.exe'
                if (-not (Test-Path -LiteralPath $path)) { continue }
                $item = Get-Item -LiteralPath $path -ErrorAction Stop
            }
            if ($item.Name -ieq 'node.exe') {
                return $item.FullName
            }
        } catch {
            # Skip paths that cannot be read.
        }
    }
    return ''
}

function Start-OllamaApp {
    $apps = @()
    if ($env:LOCALAPPDATA) { $apps += Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe' }
    if ($env:ProgramFiles) { $apps += Join-Path $env:ProgramFiles 'Ollama\ollama app.exe' }
    if (${env:ProgramFiles(x86)}) { $apps += Join-Path ${env:ProgramFiles(x86)} 'Ollama\ollama app.exe' }
    if ($env:ProgramW6432) { $apps += Join-Path $env:ProgramW6432 'Ollama\ollama app.exe' }
    foreach ($app in $apps) {
        if (Test-Path $app) {
            # Start Ollama so model pulls can reach the local server.
            try { Start-Process -FilePath $app | Out-Null } catch { }
            Start-Sleep -Seconds 4
            return $true
        }
    }
    return $false
}

function Install-OllamaIfMissing {
    $ollama = Find-Ollama
    if ($ollama) {
        Write-Host 'Ollama is already installed. Skipped the Ollama install.' -ForegroundColor Cyan
        return $ollama
    }
    if ($env:ROOK_SKIP_OLLAMA -eq '1') {
        Write-Host 'Skipped the Ollama install (ROOK_SKIP_OLLAMA=1).' -ForegroundColor Yellow
        return ''
    }
    # Reuse a local OllamaSetup.exe next to this script or in TEMP before downloading.
    $setup = ''
    $localSetup = $false
    $candidates = @()
    if ($PSScriptRoot) { $candidates += (Join-Path $PSScriptRoot 'OllamaSetup.exe') }
    if ($env:TEMP) { $candidates += (Join-Path $env:TEMP 'OllamaSetup.exe') }
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            $setup = $candidate
            $localSetup = $true
            Write-Host "Using the local Ollama setup: $setup" -ForegroundColor Cyan
            break
        }
    }
    if (-not $setup) {
        $setup = Join-Path $env:TEMP 'OllamaSetup-rook.exe'
        if (Test-Path $setup) {
            Remove-Item -Force $setup
        }
        Write-Host "Downloading Ollama from $OllamaUrl ..." -ForegroundColor Cyan
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -Uri $OllamaUrl -OutFile $setup -UseBasicParsing
        } catch {
            Write-Host "Could not download Ollama. Check your internet connection. $($_.Exception.Message)" -ForegroundColor Yellow
            return ''
        }
    }
    Write-Host 'Installing Ollama. This can take a minute.' -ForegroundColor Cyan
    try {
        Start-Process -FilePath $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait | Out-Null
    } catch {
        # Try the plain silent flag below.
    }
    $ollama = Find-Ollama
    if (-not $ollama) {
        try { Start-Process -FilePath $setup -ArgumentList '/S' -Wait | Out-Null } catch { }
        $ollama = Find-Ollama
    }
    if (-not $localSetup) {
        Remove-Item -Force -ErrorAction SilentlyContinue $setup
    }
    if ($ollama) {
        Write-Host "Ollama is ready: $ollama" -ForegroundColor Green
    } else {
        Write-Host 'The Ollama install did not finish. Install it from https://ollama.com/download.' -ForegroundColor Yellow
    }
    return $ollama
}

function New-RookShortcut {
    param(
        [string]$Path,
        [string]$Target,
        [string]$Arguments,
        [string]$WorkingDirectory,
        [string]$Description,
        [string]$Icon = ''
    )
    try {
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($Path)
        $shortcut.TargetPath = $Target
        if ($Arguments) { $shortcut.Arguments = $Arguments }
        if ($WorkingDirectory) { $shortcut.WorkingDirectory = $WorkingDirectory }
        if ($Description) { $shortcut.Description = $Description }
        if ($Icon) { $shortcut.IconLocation = $Icon }
        $shortcut.WindowStyle = 1
        $shortcut.Save()
        return $true
    } catch {
        Write-Host "Warning: could not write shortcut $Path. $($_.Exception.Message)" -ForegroundColor Yellow
        return $false
    }
}

$BundleDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceApp = Join-Path $BundleDir 'app'
if (-not (Test-Path (Join-Path $SourceApp 'bin\rook.js'))) {
    Stop-WithError 'The app folder is missing. Extract the whole bundle again and retry.'
}

$appVersion = '0.1.0'
try {
    $appVersion = [string]((Get-Content (Join-Path $SourceApp 'package.json') -Raw | ConvertFrom-Json).version)
} catch {
    $appVersion = '0.1.0'
}
if (-not $appVersion) { $appVersion = '0.1.0' }

$nodeExe = Find-Node
if (-not $nodeExe) {
    Write-Host ''
    Write-Host 'Rook needs Node.js 20 or newer.' -ForegroundColor Yellow
    Write-Host 'Node.js was not found on this computer (checked node, npm, and npx).'
    Write-Host 'Also checked PATH, common install folders, nvm, Volta, Scoop, Chocolatey, and the registry.'
    Write-Host 'Install the LTS version from https://nodejs.org/ (choose the LTS version).'
    Write-Host 'Open a new terminal, then run the installer again.'
    Write-Host ''
    exit 1
}
$nodeDir = Split-Path -Parent $nodeExe
if ($nodeDir) { $env:Path = "$nodeDir;$env:Path" }
Write-Host "Using Node.js: $nodeExe"

$nodeVersion = [string](& $nodeExe -p "process.versions.node" 2>$null)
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

# Pick the install folder. Default: C:\Program Files\Rook (machine scope)
# or %LOCALAPPDATA%\Programs\Rook (user scope).
if ($env:ROOK_INSTALL_DIR) {
    $installDir = $env:ROOK_INSTALL_DIR
} elseif ($InstallDir) {
    $installDir = $InstallDir
} else {
    $installDir = $DefaultInstallDir
    $canAsk = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
    if ($canAsk) {
        Write-Host ''
        Write-Host "Rook installs to $DefaultInstallDir by default." -ForegroundColor Cyan
        $answer = Read-Host "Install folder (Enter for $DefaultInstallDir)"
        if ($null -ne $answer -and $answer.Trim()) {
            $installDir = $answer.Trim().Trim('"')
        }
    }
}
try {
    $installDir = [System.IO.Path]::GetFullPath($installDir).TrimEnd('\')
} catch {
    Stop-WithError "The install folder is not valid: $installDir"
}
if ($installDir -match '^[A-Za-z]:$') {
    Stop-WithError 'Choose a folder inside a drive, not the drive itself.'
}

$binDir = Join-Path $installDir 'bin'
$targetApp = Join-Path $installDir 'app'
$launcherPath = Join-Path $binDir 'rook.cmd'
$iconPath = ''

Write-Host ''
Write-Host "Installing Rook for Node.js $nodeVersion..." -ForegroundColor Cyan
Write-Host "  Folder: $installDir"
Write-Host "  Scope:  $scope"

try {
    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    if (Test-Path $targetApp) {
        Remove-Item -Recurse -Force $targetApp
    }
    Copy-Item -Recurse -Force $SourceApp $targetApp
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    $launcherSource = Join-Path $BundleDir 'bin\rook.cmd'
    if (Test-Path -LiteralPath $launcherSource) {
        Copy-Item -Force -LiteralPath $launcherSource -Destination $launcherPath
    } else {
        $launcher = @(
            '@echo off',
            'node "%~dp0..\app\bin\rook.js" %*'
        )
        Set-Content -Path $launcherPath -Value $launcher -Encoding Ascii
    }
    $iconSource = Join-Path $SourceApp 'brand\rook.ico'
    if (Test-Path -LiteralPath $iconSource) {
        $iconPath = Join-Path $installDir 'rook.ico'
        Copy-Item -Force -LiteralPath $iconSource -Destination $iconPath
    }
} catch {
    Stop-WithError "Could not copy the files. $($_.Exception.Message)"
}

# Add the bin folder to the PATH for the chosen scope.
$pathUpdated = $false
try {
    $oldPath = [Environment]::GetEnvironmentVariable('Path', $scope)
    if ($null -eq $oldPath) { $oldPath = '' }
    $alreadyOnPath = $false
    foreach ($entry in $oldPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries)) {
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
    New-Item -Path $RookKey -Force | Out-Null
    if (-not $alreadyOnPath) {
        if ($oldPath.Trim()) {
            $newPath = $oldPath.TrimEnd(';') + ';' + $binDir
        } else {
            $newPath = $binDir
        }
        # Keep the old PATH so the uninstaller can put it back.
        New-ItemProperty -Path $RookKey -Name 'OldPath' -Value $oldPath -PropertyType ExpandString -Force | Out-Null
        if ($useUserScope) {
            [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        } else {
            [Environment]::SetEnvironmentVariable('Path', $newPath, 'Machine')
        }
        $pathUpdated = $true
    }
    $env:Path = "$binDir;$env:Path"
} catch {
    Write-Host "Warning: could not update the PATH. $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "You can still run Rook with: $launcherPath"
}

# Record the install for Apps & features.
try {
    New-ItemProperty -Path $RookKey -Name 'InstallDir' -Value $installDir -PropertyType String -Force | Out-Null
    New-ItemProperty -Path $RookKey -Name 'Scope' -Value $scope -PropertyType String -Force | Out-Null
    New-Item -Path $UninstallKey -Force | Out-Null
    New-ItemProperty -Path $UninstallKey -Name 'DisplayName' -Value "Rook $appVersion" -PropertyType String -Force | Out-Null
    New-ItemProperty -Path $UninstallKey -Name 'DisplayVersion' -Value $appVersion -PropertyType String -Force | Out-Null
    New-ItemProperty -Path $UninstallKey -Name 'Publisher' -Value 'Rook' -PropertyType String -Force | Out-Null
    New-ItemProperty -Path $UninstallKey -Name 'InstallLocation' -Value $installDir -PropertyType String -Force | Out-Null
    New-ItemProperty -Path $UninstallKey -Name 'UninstallString' -Value ('"' + (Join-Path $installDir 'uninstall.cmd') + '"') -PropertyType String -Force | Out-Null
    if ($iconPath) {
        New-ItemProperty -Path $UninstallKey -Name 'DisplayIcon' -Value $iconPath -PropertyType String -Force | Out-Null
    }
} catch {
    Write-Host "Warning: could not write the uninstall entry. $($_.Exception.Message)" -ForegroundColor Yellow
}

# Write the uninstaller. It puts the PATH back as it was and removes shortcuts.
$uninstallScript = @'
# Removes Rook. Uses the same scope as the install (__ROOK_SCOPE__).
$ErrorActionPreference = 'Stop'
$scope = '__ROOK_SCOPE__'
$installDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$binDir = Join-Path $installDir 'bin'
$rookKey = '__ROOK_KEY__'
$uninstallKey = '__ROOK_UNINSTALL_KEY__'
$startMenuDir = '__ROOK_START_MENU__'
$oldPath = ''
try {
    $oldPath = [string](Get-ItemProperty -Path $rookKey -Name OldPath -ErrorAction Stop).OldPath
} catch {
    $oldPath = ''
}
$current = [string][Environment]::GetEnvironmentVariable('Path', $scope)
if ($oldPath) {
    if ($current -ieq ($oldPath + ';' + $binDir)) {
        [Environment]::SetEnvironmentVariable('Path', $oldPath, $scope)
    }
} elseif ($current -ieq $binDir) {
    [Environment]::SetEnvironmentVariable('Path', '', $scope)
}
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $startMenuDir
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'app')
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $binDir
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'pull-models.cmd')
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'uninstall.ps1')
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'uninstall.cmd')
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'rook.ico')
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $rookKey
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $uninstallKey
Remove-Item -Force -ErrorAction SilentlyContinue $installDir
Write-Host 'Rook was removed. Ollama was not changed.'
'@
$uninstallScript = $uninstallScript.Replace('__ROOK_SCOPE__', $scope).Replace('__ROOK_KEY__', $RookKey).Replace('__ROOK_UNINSTALL_KEY__', $UninstallKey).Replace('__ROOK_START_MENU__', $StartMenuDir.Replace("'", "''"))
try {
    Set-Content -Path (Join-Path $installDir 'uninstall.ps1') -Value $uninstallScript -Encoding Ascii
    $uninstallCmd = @(
        '@echo off',
        'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1"',
        'pause'
    )
    Set-Content -Path (Join-Path $installDir 'uninstall.cmd') -Value $uninstallCmd -Encoding Ascii
} catch {
    Write-Host "Warning: could not write the uninstaller. $($_.Exception.Message)" -ForegroundColor Yellow
}

# Add Start Menu shortcuts for the chosen scope.
try {
    New-Item -ItemType Directory -Force -Path $StartMenuDir | Out-Null
    $comspec = if ($env:ComSpec) { $env:ComSpec } else { 'cmd.exe' }
    $null = New-RookShortcut -Path (Join-Path $StartMenuDir 'Rook.lnk') -Target $comspec -Arguments ('/K ""' + $launcherPath + '""') -WorkingDirectory $env:USERPROFILE -Description 'Rook - Your command line, handled.' -Icon $iconPath
    $uninstallCmdPath = Join-Path $installDir 'uninstall.cmd'
    if (Test-Path $uninstallCmdPath) {
        $null = New-RookShortcut -Path (Join-Path $StartMenuDir 'Uninstall Rook.lnk') -Target $uninstallCmdPath -Arguments '' -WorkingDirectory $installDir -Description 'Remove Rook' -Icon $iconPath
    }
} catch {
    Write-Host "Warning: could not write the Start Menu shortcuts. $($_.Exception.Message)" -ForegroundColor Yellow
}

# Optional local models. Choose none with ROOK_MODELS=none.
$selectedModels = @()
$selection = ''
if ($env:ROOK_MODELS) {
    $selection = $env:ROOK_MODELS
} elseif ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
    Write-Host ''
    Write-Host 'Models are optional. Pick the tier that fits your computer, or none.' -ForegroundColor Cyan
    foreach ($choice in $ModelChoices) {
        Write-Host ("  {0}) {1,-18} {2,-8} {3}" -f $choice.Key, $choice.Name, $choice.Size, $choice.For)
    }
    Write-Host '  4) none'
    $answer = Read-Host 'Choose models by number, comma separated (Enter for 1: low memory)'
    if ($null -eq $answer) { $answer = '' }
    $selection = $answer.Trim()
    if (-not $selection) { $selection = '1' }
}
if ($selection -and $selection -notmatch '^(n|none|0|4|5)$') {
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

# Install Ollama when it is missing. The setup .exe does the same.
Write-Host ''
$ollamaExe = Install-OllamaIfMissing
if ($ollamaExe) {
    if (-not (Start-OllamaApp)) {
        Write-Host 'Start the Ollama app if a model download fails, then run pull-models.cmd.' -ForegroundColor Yellow
    }
}

$pullLater = @()
$ollamaMissing = $false
if ($selectedModels.Count -gt 0) {
    if (-not $ollamaExe) {
        $ollamaMissing = $true
        foreach ($model in $selectedModels) { $pullLater += $model }
        Write-Host ''
        Write-Host 'Ollama is not installed. Models need Ollama.' -ForegroundColor Yellow
        Write-Host 'Install it from https://ollama.com/download, then run pull-models.cmd.'
    } else {
        foreach ($model in $selectedModels) {
            Write-Host ''
            Write-Host "Downloading model $model. This can take several minutes." -ForegroundColor Cyan
            & $ollamaExe pull $model
            $pullFailed = ($LASTEXITCODE -ne 0)
            if ($pullFailed) {
                # Ollama may still be starting. Wait and try once more.
                Write-Host "Retrying model $model after a short wait..." -ForegroundColor Yellow
                Start-Sleep -Seconds 5
                & $ollamaExe pull $model
                $pullFailed = ($LASTEXITCODE -ne 0)
            }
            if ($pullFailed) { $pullLater += $model }
        }
    }
}

$pullScript = Join-Path $installDir 'pull-models.cmd'
if ($pullLater.Count -gt 0) {
    $lines = @('@echo off', 'echo Pulling the Rook models you picked. This can take several minutes.')
    foreach ($model in $pullLater) { $lines += "ollama pull $model" }
    $lines += 'pause'
    try {
        Set-Content -Path $pullScript -Value $lines -Encoding Ascii
        Write-Host "Wrote $pullScript" -ForegroundColor Yellow
    } catch {
        Write-Host "Warning: could not write $pullScript. $($_.Exception.Message)" -ForegroundColor Yellow
    }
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
    $version = [string](& $nodeExe (Join-Path $targetApp 'bin\rook.js') --version)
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
    Write-Host "  PATH:     Added $binDir to the $scope PATH."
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
Write-Host 'To remove Rook later, run: rook uninstall'
Write-Host "Or run uninstall.cmd in $installDir."
Write-Host ''
