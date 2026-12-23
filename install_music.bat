@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0apps\music\node_modules" (
  echo Installing dependencies...
  call corepack pnpm install --filter nemogrim-music
  if errorlevel 1 goto failed
)

call corepack pnpm --filter nemogrim-music bundle
if errorlevel 1 goto failed

start "" "%~dp0Nemogrim Music.lnk"
if errorlevel 1 goto failed
endlocal
exit /b 0

:failed
echo.
echo Nemogrim Music could not be installed or started. See the message above.
echo If the app is already open, close it and try again.
pause
endlocal
exit /b 1
