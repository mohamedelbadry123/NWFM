$ErrorActionPreference = 'Stop'
trap {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

# Initializes the NWFM_MeterAndCorrectiveDemo database on the SQL Server installed on this machine for the Docker stack.
# Nothing runs in a container here and no extra SQL login is created:
#   1. the API initializes the database natively with the local connection from appsettings.json
#      (Server=localhost;Database=NWFM_MeterAndCorrectiveDemo;Integrated Security=True), i.e. your Windows identity:
#      migrations, SQL objects and the administrator and operator accounts
#   2. the restricted nwfm_request login is provisioned with the same Windows identity
# The containers then reach the host with nwfm_request only, because they cannot use Windows authentication.
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$envFile = Join-Path $root '.env'
if (-not (Test-Path $envFile)) { throw '.env was not found. Run start-docker.bat to create it.' }
$settings = @{}
foreach ($line in Get-Content $envFile) {
    if ($line -match '^([A-Z_]+)=(.*)$' -and $Matches[2].Trim() -ne '') { $settings[$Matches[1]] = $Matches[2].Trim() }
}
foreach ($required in 'NWFM_TENANT_ID', 'NWFM_RUNTIME_PASSWORD', 'NWFM_JWT_SIGNING_KEY') {
    if (-not $settings.ContainsKey($required)) { throw "$required is missing from .env. See .env.example." }
}
if ($settings.ContainsKey('NWFM_SQL_HOST') -and $settings['NWFM_SQL_HOST'] -ne 'host.docker.internal') {
    throw 'Initialization only addresses the SQL Server on this machine. Set NWFM_SQL_HOST=host.docker.internal or initialize that server separately.'
}
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw 'Install the .NET 10 SDK to initialize the database.' }

# Initialization needs the request hosts stopped.
& cmd.exe /d /c 'docker compose stop backend operations-backend >nul 2>&1'

Write-Host 'Initializing the NWFM_MeterAndCorrectiveDemo database on this machine with your Windows identity...'
$variables = @{
    ASPNETCORE_ENVIRONMENT  = 'Development'
    Application__TenantId   = $settings['NWFM_TENANT_ID']
    JwtSettings__SigningKey = $settings['NWFM_JWT_SIGNING_KEY']
}
try {
    foreach ($name in $variables.Keys) { Set-Item "Env:$name" $variables[$name] }
    & dotnet run --project (Join-Path $root 'backend/src/NWFM.Api') --no-launch-profile -- `
        --DatabaseStartup:InitializeOnly=true --DatabaseStartup:ApplyMigrations=true `
        --DatabaseStartup:SeedData=true --DatabaseStartup:ApplySqlObjects=true
    if ($LASTEXITCODE -ne 0) { throw 'Database initialization failed. Review the messages above.' }
}
finally {
    foreach ($name in $variables.Keys) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
}

Write-Host 'Provisioning the restricted request login...'
try {
    $env:NWFM_TENANT_ID = $settings['NWFM_TENANT_ID']
    $env:NWFM_RUNTIME_PASSWORD = $settings['NWFM_RUNTIME_PASSWORD']
    & (Join-Path $PSScriptRoot 'provision-local-runtime.ps1')
}
finally {
    Remove-Item Env:NWFM_RUNTIME_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:NWFM_TENANT_ID -ErrorAction SilentlyContinue
}
exit 0
