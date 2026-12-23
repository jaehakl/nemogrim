@echo off
setlocal
cd /d "%~dp0"
set "PATH=%PATH%;%USERPROFILE%\.cargo\bin"

where cargo >nul 2>nul
if errorlevel 1 (
  echo Rust is required to build this app. Install it with:
  echo   winget install Rustlang.Rustup
  goto failed
)

if not exist "%~dp0apps\file\node_modules" (
  echo Installing dependencies...
  call corepack pnpm install --filter nemogrim-file
  if errorlevel 1 goto failed
)

echo Building. The first build takes several minutes.
call corepack pnpm --filter nemogrim-file bundle
if errorlevel 1 goto failed

start "" "%~dp0Nemogrim File.lnk"
if errorlevel 1 goto failed
endlocal
exit /b 0

:failed
echo.
echo Nemogrim File could not be installed or started. See the message above.
echo If the app is already open, close it and try again.
pause
endlocal
exit /b 1
