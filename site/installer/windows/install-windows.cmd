@echo off
setlocal EnableExtensions

rem Rook installer launcher for the portable .zip.
rem It finds node, npm, or npx before it asks you to download Node.js.
rem Extra arguments pass through, for example: install-windows.cmd -UserScope

set "ROOK_NODE="
call :FindNode
if defined ROOK_NODE goto :NodeFound

echo.
echo Rook needs Node.js 20 or newer.
echo Node.js was not found on this computer as node, npm, or npx.
echo.
echo Download the LTS version from https://nodejs.org/
echo Then open a new terminal and run install-windows.cmd again.
echo.
if /i "%ROOK_NO_BROWSER%"=="1" goto :NoNodeEnd
set "ROOK_OPEN=Y"
set /p "ROOK_OPEN=Open nodejs.org now? [Y/n]: "
if /i "%ROOK_OPEN%"=="n" goto :NoNodeEnd
start "" "https://nodejs.org/"
:NoNodeEnd
echo.
pause
exit /b 1

:NodeFound
for %%I in ("%ROOK_NODE%") do set "ROOK_NODE_DIR=%%~dpI"
if defined ROOK_NODE_DIR set "PATH=%ROOK_NODE_DIR%;%PATH%"
set "ROOK_NODE_EXE=%ROOK_NODE%"
echo Using Node.js: "%ROOK_NODE%"

set "ROOK_PS=powershell"
where powershell >nul 2>nul
if not errorlevel 1 goto :HavePowerShell
set "ROOK_PS=pwsh"
where pwsh >nul 2>nul
if errorlevel 1 goto :NoPowerShell
:HavePowerShell

"%ROOK_PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "ROOK_EXIT=%ERRORLEVEL%"
echo.
if not "%ROOK_EXIT%"=="0" goto :InstallFailed
echo Rook is ready. Open a new terminal and run: rook --offline
echo.
pause
exit /b 0

:InstallFailed
echo Rook was not installed. Read the message above.
echo.
pause
exit /b %ROOK_EXIT%

:NoPowerShell
echo.
echo Rook setup needs PowerShell. Windows 10 and 11 include it.
echo.
pause
exit /b 1

:FindNode
if defined ROOK_NODE goto :eof
for %%T in (node.exe node) do if not defined ROOK_NODE if not "%%~$PATH:T"=="" set "ROOK_NODE=%%~$PATH:T"
if defined ROOK_NODE goto :eof
if defined ROOK_NODE_EXE if exist "%ROOK_NODE_EXE%" set "ROOK_NODE=%ROOK_NODE_EXE%"
if defined ROOK_NODE goto :eof
call :FindNodeFromTool npm
if defined ROOK_NODE goto :eof
call :FindNodeFromTool npx
if defined ROOK_NODE goto :eof
if exist "%ProgramFiles%\nodejs\node.exe" set "ROOK_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined ROOK_NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "ROOK_NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined ROOK_NODE if exist "%ProgramW6432%\nodejs\node.exe" set "ROOK_NODE=%ProgramW6432%\nodejs\node.exe"
if not defined ROOK_NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "ROOK_NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined ROOK_NODE if defined NVM_SYMLINK if exist "%NVM_SYMLINK%\node.exe" set "ROOK_NODE=%NVM_SYMLINK%\node.exe"
if not defined ROOK_NODE if defined NVM_HOME if exist "%NVM_HOME%\node.exe" set "ROOK_NODE=%NVM_HOME%\node.exe"
if not defined ROOK_NODE if exist "%APPDATA%\nvm\current\node.exe" set "ROOK_NODE=%APPDATA%\nvm\current\node.exe"
if not defined ROOK_NODE if exist "%USERPROFILE%\.volta\bin\node.exe" set "ROOK_NODE=%USERPROFILE%\.volta\bin\node.exe"
if not defined ROOK_NODE if exist "%LOCALAPPDATA%\Volta\bin\node.exe" set "ROOK_NODE=%LOCALAPPDATA%\Volta\bin\node.exe"
if not defined ROOK_NODE if exist "%USERPROFILE%\scoop\shims\node.exe" set "ROOK_NODE=%USERPROFILE%\scoop\shims\node.exe"
if not defined ROOK_NODE if exist "%ProgramData%\chocolatey\bin\node.exe" set "ROOK_NODE=%ProgramData%\chocolatey\bin\node.exe"
goto :eof

:FindNodeFromTool
set "ROOK_TOOL="
for %%T in (%~1.cmd %~1.exe %~1) do if not defined ROOK_TOOL if not "%%~$PATH:T"=="" set "ROOK_TOOL=%%~$PATH:T"
if not defined ROOK_TOOL goto :eof
for %%I in ("%ROOK_TOOL%") do if exist "%%~dpInode.exe" set "ROOK_NODE=%%~dpInode.exe"
goto :eof
