@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
set "ROOK_EXIT=%ERRORLEVEL%"
echo.
if not "%ROOK_EXIT%"=="0" (
  echo Rook was not installed. Read the message above.
) else (
  echo Rook is ready. Open a new terminal and run: rook --offline
)
echo.
pause
exit /b %ROOK_EXIT%
