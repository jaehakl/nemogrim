@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0apps\video\node_modules" (
  echo Installing dependencies...
  call corepack pnpm install --filter nemogrim-video
  if errorlevel 1 goto failed
)

call corepack pnpm --filter nemogrim-video bundle
if errorlevel 1 goto failed

start "" "%~dp0Nemogrim Video.lnk"
if errorlevel 1 goto failed
endlocal
exit /b 0

:failed
echo.
echo Nemogrim Video could not be installed or started. See the message above.
pause
endlocal
exit /b 1
