# The NWFM development services and how to recognise each one. Dot-sourced by the dev scripts.
$NwfmDevServices = [ordered]@{
    'backend'             = @{ Name = 'NWFM backend'; Port = 5081; Health = 'NWFM' }
    'frontend'            = @{ Name = 'NWFM frontend'; Port = 4200; Title = '<title>NWFM[^<]*</title>' }
    'operations-backend'  = @{ Name = 'NWFM Operations backend'; Port = 5082; Health = 'NWFM.Operations' }
    'operations-frontend' = @{ Name = 'NWFM Operations frontend'; Port = 4210; Title = '<title>NWFM[^<]*Operations</title>' }
}

function Get-NwfmDevService([string]$Component) {
    $service = $NwfmDevServices[$Component]
    if (-not $service) { throw "Unknown NWFM development service '$Component'." }
    return $service
}

function Test-NwfmPortListening([int]$Port) {
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return [bool]($listeners | Where-Object { $_.Port -eq $Port })
}

# True when the expected NWFM service answers on its port. Request failures are thrown to the caller.
function Test-NwfmDevService($Service) {
    if ($Service.Health) {
        $health = Invoke-RestMethod "http://localhost:$($Service.Port)/health" -TimeoutSec 5
        return ($health.application -eq $Service.Health -and $health.status -eq 'ok')
    }
    $page = Invoke-WebRequest "http://127.0.0.1:$($Service.Port)/" -UseBasicParsing -TimeoutSec 5
    return ($page.StatusCode -eq 200 -and $page.Content -match $Service.Title)
}
