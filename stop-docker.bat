@echo off
setlocal
cd /d "%~dp0"

rem Stops and removes the NWFM containers started by start-docker.bat.
rem Kept: the database on this machine's SQL Server, the media and key volumes, the built images and .env.
where docker >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker was not found. Install Docker Desktop, then try again.
    goto failed
)
docker info >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker is not running. Start Docker Desktop, wait until it is ready, then try again.
    goto failed
)

echo Stopping NWFM containers...
docker compose down
if errorlevel 1 (
    echo.
    echo ERROR: The containers could not be stopped. Review the messages above.
    goto failed
)

echo.
echo NWFM containers stopped. The database, media volume and images were kept.
echo Start again with start-docker.bat skip-init
exit /b 0

:failed
echo.
pause
exit /b 1
