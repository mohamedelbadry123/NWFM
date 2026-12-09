param(
    # The Compose project whose own containers may already hold the ports.
    [string]$Project = 'nwfm-local'
)

# Exit codes: 0 = every NWFM port is free or held by this Compose project, 2 = another program holds one.
$ErrorActionPreference = 'Continue'
$ports = [ordered]@{ '4200' = 'frontend'; '4210' = 'operations frontend'; '5081' = 'API'; '5082' = 'operations API' }
# Docker Desktop's own forwarders; who is really behind them is read from Docker below.
$dockerProcesses = @('com.docker.backend', 'wslrelay', 'vpnkit', 'com.docker.proxy', 'docker-proxy')
$conflicts = @()

foreach ($port in $ports.Keys) {
    # Windows PowerShell drops inner quotes when calling native programs, so read all labels and parse.
    foreach ($line in (docker ps --filter "publish=$port" --format '{{.Names}}|{{.Labels}}' 2>$null)) {
        $name, $labels = $line -split '\|', 2
        $owner = if ($labels -match '(?:^|,)com\.docker\.compose\.project=([^,]*)') { $Matches[1] } else { '(none)' }
        if ($owner -ne $Project) {
            $conflicts += "Port $port ($($ports[$port])) is published by Docker container '$name' from project '$owner'. Stop it with: docker stop $name"
        }
    }
    $listeners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($processId in ($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if (-not $process -or $dockerProcesses -contains $process.ProcessName) { continue }
        $hint = ''
        $command = (Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue).CommandLine
        if ($command -match 'ng\.js"?\s+serve' -or $command -match 'NWFM\.(Operations\.)?Api') {
            $hint = ' It is a start-dev.bat server: press Ctrl+C in its window or close it.'
        }
        $conflicts += "Port $port ($($ports[$port])) is used by $($process.ProcessName) (PID $processId).$hint"
    }
}

if ($conflicts.Count -eq 0) { exit 0 }
Write-Host 'ERROR: NWFM Docker needs ports 4200, 4210, 5081 and 5082, but some are in use:'
$conflicts | ForEach-Object { Write-Host "  - $_" }
Write-Host 'Free them, then rerun start-docker.bat. No alternate port will be selected.'
exit 2
