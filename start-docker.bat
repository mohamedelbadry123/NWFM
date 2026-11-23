@echo off
setlocal
cd /d "%~dp0"

rem Usage: start-docker.bat [stop] [skip-init] [nobrowser]
set "openBrowser=1"
set "initialize=1"
for %%A in (%*) do (
    if /i "%%~A"=="stop" goto stop
    if /i "%%~A"=="nobrowser" set "openBrowser=0"
    if /i "%%~A"=="skip-init" set "initialize=0"
)

echo Starting NWFM in Docker...
echo.
where docker >nul 2>&1
if errorlevel 1 (
    echo ERROR: Install Docker Desktop, then try again.
    goto failed
)
docker info >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker is not running. Start Docker Desktop, wait until it is ready, then try again.
    goto failed
)

if not exist ".env" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\new-docker-env.ps1" -Path "%~dp0.env"
    if errorlevel 1 goto failed
)

rem Check every port before touching any container; this project's own containers may hold them.
set "composeProject=nwfm-local"
for /f "usebackq tokens=1,* delims==" %%K in (".env") do (
    if /i "%%K"=="NWFM_COMPOSE_PROJECT" if not "%%L"=="" set "composeProject=%%L"
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-docker-ports.ps1" -Project "%composeProject%"
if errorlevel 1 goto failed

if "%initialize%"=="1" (
    rem The database lives on the SQL Server installed on this machine, not in a container.
    rem Initialization runs on this machine with the local Windows-authentication connection: it applies
    rem migrations, seeds the administrator and operator accounts, then provisions the request login.
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\initialize-docker-database.ps1"
    if errorlevel 1 (
        echo.
        echo ERROR: Database initialization failed. Review the messages above.
        goto failed
    )
)

echo Starting the applications...
docker compose up --build -d backend frontend operations-backend operations-frontend
if errorlevel 1 (
    echo.
    echo ERROR: The applications could not start. Review the messages above.
    goto failed
)

echo.
echo Frontend:                http://localhost:4200
echo API explorer:            http://localhost:5081/swagger
echo Operations frontend:     http://localhost:4210
echo Operations API explorer: http://localhost:5082/swagger
echo.
echo Seeded sign-ins:  administrator@localhost / Administrator1!   operator@localhost / Operator1!
echo These are local development accounts only.
echo Logs:  docker compose logs -f      Stop:  start-docker.bat stop
echo.

if "%openBrowser%"=="0" exit /b 0
set "browserFailed=0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component backend,frontend -TimeoutSeconds 300 -Open http://localhost:4200
if errorlevel 1 set "browserFailed=1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component operations-backend,operations-frontend -TimeoutSeconds 300 -Open http://localhost:4210
if errorlevel 1 set "browserFailed=1"
if "%browserFailed%"=="1" (
    echo.
    echo Some applications did not become ready. Check them with: docker compose logs
    goto failed
)
exit /b 0

:stop
echo Stopping NWFM containers. The database on this machine and the media volume are kept.
docker compose down
exit /b %errorlevel%

:failed
echo.
pause
exit /b 1
