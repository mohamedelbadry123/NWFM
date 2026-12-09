@echo off
setlocal
cd /d "%~dp0"

if /i "%~1"=="backend" goto backend
if /i "%~1"=="frontend" goto frontend
if /i "%~1"=="operations-backend" goto operationsBackend
if /i "%~1"=="operations-frontend" goto operationsFrontend
if /i "%~1"=="browser" goto browser

set "openBrowser=1"
if /i "%~1"=="nobrowser" set "openBrowser=0"

echo Starting NWFM development applications...
echo.
where dotnet >nul 2>&1
if errorlevel 1 (
    echo ERROR: Install the .NET 10 SDK, then try again.
    goto failed
)
where node >nul 2>&1
if errorlevel 1 (
    echo ERROR: Install Node.js 22.22.3 or newer in the 22.x release line.
    goto failed
)
where npm >nul 2>&1
if errorlevel 1 (
    echo ERROR: npm was not found. Reinstall Node.js with npm included.
    goto failed
)

rem Verify service identity before reusing occupied ports. Check all before starting any.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" backend
set "backendState=%errorlevel%"
if %backendState% GEQ 2 goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" frontend
set "frontendState=%errorlevel%"
if %frontendState% GEQ 2 goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" operations-backend
set "operationsBackendState=%errorlevel%"
if %operationsBackendState% GEQ 2 goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" operations-frontend
set "operationsFrontendState=%errorlevel%"
if %operationsFrontendState% GEQ 2 goto failed

if "%backendState%"=="0" (
    start "NWFM Backend" /D "%~dp0" "%ComSpec%" /k ""%~f0" backend"
)
if "%frontendState%"=="0" (
    start "NWFM Frontend" /D "%~dp0" "%ComSpec%" /k ""%~f0" frontend"
)
rem Both APIs build the same module projects, so the operations API waits for the first build to finish.
rem It also relies on the NWFM backend for timers, outbox delivery and integrations.
set "operationsBackendArgs=operations-backend"
if "%backendState%"=="0" set "operationsBackendArgs=operations-backend after-backend"
if "%operationsBackendState%"=="0" (
    start "NWFM Operations Backend" /D "%~dp0" "%ComSpec%" /k ""%~f0" %operationsBackendArgs%"
)
if "%operationsFrontendState%"=="0" (
    start "NWFM Operations Frontend" /D "%~dp0" "%ComSpec%" /k ""%~f0" operations-frontend"
)
if "%openBrowser%"=="1" (
    start "NWFM Browser" /min /D "%~dp0" "%ComSpec%" /c ""%~f0" browser"
)

echo Waiting for the APIs and frontends to be ready...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component backend,frontend,operations-backend,operations-frontend
if errorlevel 1 goto failed

echo.
echo Frontend:                http://localhost:4200
echo API explorer:            http://localhost:5081/swagger
echo Operations frontend:     http://localhost:4210
echo Operations API explorer: http://localhost:5082/swagger
echo.
echo To stop an application, press Ctrl+C in its server window.
exit /b 0

:backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" backend
if errorlevel 2 exit /b 1
if errorlevel 1 exit /b 0
title NWFM Backend
echo Starting the backend. SQL Server must be available.
dotnet run --project "%~dp0backend\src\NWFM.Api" --launch-profile NWFM
if errorlevel 1 (
    echo.
    echo Backend stopped with an error. Review the messages above.
    exit /b 1
)
exit /b 0

:frontend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" frontend
if errorlevel 2 exit /b 1
if errorlevel 1 exit /b 0
title NWFM Frontend
cd /d "%~dp0frontend"
call :installFrontend
if errorlevel 1 exit /b 1
call npm start -- --host 127.0.0.1 --port 4200
exit /b %errorlevel%

:operationsBackend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" operations-backend
if errorlevel 2 exit /b 1
if errorlevel 1 exit /b 0
title NWFM Operations Backend
if /i "%~2"=="after-backend" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component backend
    if errorlevel 1 echo Continuing without a ready NWFM backend.
)
echo Starting the operations backend. SQL Server must be available.
dotnet run --project "%~dp0backend\src\NWFM.Operations.Api" --launch-profile NWFM.Operations
if errorlevel 1 (
    echo.
    echo Operations backend stopped with an error. Review the messages above.
    exit /b 1
)
exit /b 0

:operationsFrontend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-dev-port.ps1" operations-frontend
if errorlevel 2 exit /b 1
if errorlevel 1 exit /b 0
title NWFM Operations Frontend
cd /d "%~dp0frontend"
rem The frontend window installs dependencies on a first run; wait for it rather than install twice.
if not exist "node_modules\@angular\cli\bin\ng.js" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component frontend
)
call :installFrontend
if errorlevel 1 exit /b 1
call npm run start:operations -- --host 127.0.0.1 --port 4210
exit /b %errorlevel%

:browser
title NWFM Browser
set "browserFailed=0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component backend,frontend -Open http://localhost:4200
if errorlevel 1 set "browserFailed=1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component operations-backend,operations-frontend -Open http://localhost:4210
if errorlevel 1 set "browserFailed=1"
if "%browserFailed%"=="1" (
    echo.
    echo Some applications were not opened. Review their server windows.
    pause
)
exit /b 0

:installFrontend
if not exist "node_modules\@angular\cli\bin\ng.js" (
    echo Installing frontend dependencies for the first run...
    call npm ci
    if errorlevel 1 exit /b 1
)
exit /b 0

:failed
echo.
pause
exit /b 1
