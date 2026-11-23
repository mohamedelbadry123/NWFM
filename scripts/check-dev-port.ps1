param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('backend', 'frontend', 'operations-backend', 'operations-frontend')]
    [string]$Component
)

# Exit codes: 0 = free, 1 = healthy NWFM service, 2 = conflict or unhealthy service.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\dev-services.ps1"
$service = Get-NwfmDevService $Component
$port = $service.Port
try {
    if (-not (Test-NwfmPortListening $port)) { exit 0 }
    if (Test-NwfmDevService $service) {
        Write-Host "$($service.Name) is already running on port $port."
        exit 1
    }
} catch {
    Write-Host "Could not verify the $($service.Name): $($_.Exception.Message)"
}

Write-Host "ERROR: Port $port is occupied, but a healthy $($service.Name) could not be verified."
Write-Host 'Resolve the conflicting application or unhealthy server, then rerun start-dev.bat.'
Write-Host 'NWFM development uses frontend 4200, backend 5081, operations frontend 4210 and operations backend 5082. No alternate port will be selected.'
exit 2
