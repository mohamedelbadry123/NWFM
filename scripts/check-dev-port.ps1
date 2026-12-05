param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('backend', 'frontend')]
    [string]$Component,
    [switch]$WaitUntilReady
)

# Preflight: 0 = free, 1 = healthy NWFM service, 2 = unverifiable.
# Wait mode: 0 = ready, 2 = timed out.
$ErrorActionPreference = 'Stop'
$port = if ($Component -eq 'backend') { 5081 } else { 4200 }
function Get-ServiceState {
    try {
        $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if (-not ($listeners | Where-Object { $_.Port -eq $port })) { return 0 }

        if ($Component -eq 'backend') {
            $health = Invoke-RestMethod "http://127.0.0.1:$port/health" -TimeoutSec 5
            if ($health.application -eq 'NWFM' -and $health.status -eq 'ok') { return 1 }
        } else {
            $page = Invoke-WebRequest "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 5
            if ($page.StatusCode -eq 200 -and $page.Content -match '<title>NWFM[^<]*</title>') { return 1 }
        }
    } catch {
        if (-not $WaitUntilReady) { Write-Host "Could not verify the NWFM ${Component}: $($_.Exception.Message)" }
    }
    return 2
}

if ($WaitUntilReady) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ((Get-ServiceState) -eq 1) {
            Write-Host "NWFM $Component is ready on port $port."
            exit 0
        }
        Start-Sleep -Seconds 2
    } while ($timer.Elapsed.TotalMinutes -lt 5)
    Write-Host "ERROR: The NWFM $Component did not become ready on port $port within five minutes."
    Write-Host "Check the NWFM $Component server window for the startup error."
    exit 2
}

$state = Get-ServiceState
if ($state -eq 0) { exit 0 }
if ($state -eq 1) {
    Write-Host "NWFM $Component is already running on port $port."
    exit 1
}

Write-Host "ERROR: Port $port is occupied, but a healthy NWFM $Component could not be verified."
Write-Host 'Resolve the conflicting application or unhealthy server, then rerun start-dev.bat.'
Write-Host 'NWFM development uses frontend 4200 and backend 5081. No alternate port will be selected.'
exit 2
