param(
    # One or more services, comma separated: backend, frontend, operations-backend, operations-frontend.
    [Parameter(Mandatory = $true)]
    [string]$Component,
    [int]$TimeoutSeconds = 900,
    # A page to open in the default browser once every service is ready.
    [string]$Open
)

# Exit codes: 0 = every service is ready, 1 = a service did not become ready in time.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\dev-services.ps1"
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
foreach ($name in ($Component -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
    $service = Get-NwfmDevService $name
    Write-Host "Waiting for the $($service.Name) on port $($service.Port)..."
    while ($true) {
        $ready = $false
        try { $ready = (Test-NwfmPortListening $service.Port) -and (Test-NwfmDevService $service) } catch { }
        if ($ready) { break }
        if ((Get-Date) -gt $deadline) {
            Write-Host "The $($service.Name) did not become ready within $TimeoutSeconds seconds. Check its server window."
            exit 1
        }
        Start-Sleep -Seconds 2
    }
}

if ($Open) {
    Write-Host "Opening $Open"
    Start-Process $Open
}
exit 0
