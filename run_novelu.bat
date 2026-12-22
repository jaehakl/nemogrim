@echo off
setlocal
cd /d "%~dp0"

start "Novelu API" /D "%~dp0apps\novelu\api" cmd /k call run.bat
start "Novelu UI" /D "%~dp0apps\novelu\ui" cmd /k call run.bat

rem Open the browser only after the API answers (up to 60 seconds).
echo Waiting for Novelu API...
powershell -NoProfile -Command "$deadline=(Get-Date).AddSeconds(60); while((Get-Date) -lt $deadline){ try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8003/api/health | Out-Null; exit 0 } catch { Start-Sleep -Milliseconds 700 } }; exit 1"
if errorlevel 1 echo Novelu API did not respond within 60 seconds. Check the "Novelu API" window. The UI reconnects automatically once the API is up.

start "" http://127.0.0.1:5176
endlocal
