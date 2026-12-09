@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

rem Rebuilds application images from the current code and restarts only those containers.
rem The database on this machine and the media volume are kept.
rem
rem Usage: rebuild-docker.bat [migrate] [all] [backend] [frontend] [operations-backend] [operations-frontend]
rem        rebuild-docker.bat ops            both operations apps
rem        rebuild-docker.bat mgmt           both management apps
rem        rebuild-docker.bat migrate all    apply new database migrations first, then rebuild everything
rem        (no service names = all four)
rem
rem The images are built with "docker build" rather than "docker compose up --build": recent Compose
rem versions build through Bake, which stops to ask for file-read permission. The image names, build
rem contexts and targets below must match docker-compose.yml.

set "services="
set "migrate=0"
for %%A in (%*) do (
    set "known=0"
    if /i "%%~A"=="migrate" set "migrate=1" & set "known=1"
    if /i "%%~A"=="all" set "services=backend frontend operations-backend operations-frontend" & set "known=1"
    if /i "%%~A"=="ops" set "services=!services! operations-backend operations-frontend" & set "known=1"
    if /i "%%~A"=="mgmt" set "services=!services! backend frontend" & set "known=1"
    if /i "%%~A"=="backend" set "services=!services! backend" & set "known=1"
    if /i "%%~A"=="frontend" set "services=!services! frontend" & set "known=1"
    if /i "%%~A"=="operations-backend" set "services=!services! operations-backend" & set "known=1"
    if /i "%%~A"=="operations-frontend" set "services=!services! operations-frontend" & set "known=1"
    if "!known!"=="0" (
        echo ERROR: Unknown service "%%~A".
        echo Use: migrate, all, ops, mgmt, backend, frontend, operations-backend, operations-frontend
        goto failed
    )
)
if not defined services set "services=backend frontend operations-backend operations-frontend"

docker info >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker is not running. Start Docker Desktop, wait until it is ready, then try again.
    goto failed
)
if not exist ".env" (
    echo ERROR: .env is missing. Run start-docker.bat once first.
    goto failed
)

if "%migrate%"=="1" (
    rem Same step start-docker.bat runs: migrations and seeds on this machine's SQL Server, then the request login.
    echo === Applying database migrations ===
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\initialize-docker-database.ps1"
    if errorlevel 1 (
        echo.
        echo ERROR: Database initialization failed. Review the messages above.
        goto failed
    )
)

set "composeProject=nwfm-local"
for /f "usebackq tokens=1,* delims==" %%K in (".env") do (
    if /i "%%K"=="NWFM_COMPOSE_PROJECT" if not "%%L"=="" set "composeProject=%%L"
)

set "built="
for %%S in (%services%) do (
    rem A service named twice is built once.
    echo " !built! " | findstr /i /c:" %%S " >nul
    if errorlevel 1 (
        if /i "%%S"=="backend" set "context=backend" & set "target=api"
        if /i "%%S"=="frontend" set "context=frontend" & set "target=frontend"
        if /i "%%S"=="operations-backend" set "context=backend" & set "target=operations"
        if /i "%%S"=="operations-frontend" set "context=frontend" & set "target=operations"
        echo.
        echo === Building %%S ===
        docker build -t "%composeProject%-%%S" --target !target! !context!
        if errorlevel 1 (
            echo.
            echo ERROR: %%S could not be built. Review the messages above.
            goto failed
        )
        set "built=!built! %%S"
    )
)

echo.
echo === Restarting:%built% ===
docker compose up -d --no-build%built%
if errorlevel 1 (
    echo.
    echo ERROR: The containers could not be restarted. Review the messages above.
    goto failed
)

set "components="
for %%S in (%built%) do (
    if defined components (set "components=!components!,%%S") else set "components=%%S"
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-dev-service.ps1" -Component %components% -TimeoutSeconds 300
if errorlevel 1 (
    echo.
    echo Some applications did not become ready. Check them with: docker compose logs
    goto failed
)

echo.
echo Rebuilt and running:%built%
echo Frontend: http://localhost:4200   Operations: http://localhost:4210
exit /b 0

:failed
echo.
pause
exit /b 1
