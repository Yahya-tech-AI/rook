@echo off
setlocal EnableExtensions

rem Rook launcher. Finds node.exe on PATH, next to npm or npx, in common
rem install folders, or in ROOK_NODE_EXE, then runs the bundled app.

set "ROOK_NODE="
if defined ROOK_NODE_EXE if exist "%ROOK_NODE_EXE%" set "ROOK_NODE=%ROOK_NODE_EXE%"
if not defined ROOK_NODE for %%T in (node.exe node) do if not "%%~$PATH:T"=="" set "ROOK_NODE=%%~$PATH:T"
if not defined ROOK_NODE call :FindNodeFromTool npm
if not defined ROOK_NODE call :FindNodeFromTool npx
if not defined ROOK_NODE if exist "%ProgramFiles%\nodejs\node.exe" set "ROOK_NODE=%ProgramFiles%\nodejs\node.exe"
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

if not defined ROOK_NODE (
  echo Rook needs Node.js 20 or newer.
  echo Node.js was not found as node, npm, or npx on this computer.
  echo Install the LTS version from https://nodejs.org/ and run rook again.
  exit /b 1
)

"%ROOK_NODE%" "%~dp0..\app\bin\rook.js" %*
exit /b %ERRORLEVEL%

:FindNodeFromTool
set "ROOK_TOOL="
for %%T in (%~1.cmd %~1.exe %~1) do if not defined ROOK_TOOL if not "%%~$PATH:T"=="" set "ROOK_TOOL=%%~$PATH:T"
if not defined ROOK_TOOL goto :eof
for %%I in ("%ROOK_TOOL%") do if exist "%%~dpInode.exe" set "ROOK_NODE=%%~dpInode.exe"
goto :eof
