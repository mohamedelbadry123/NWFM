param(
    [Parameter(Mandatory = $true)]
    [string]$Path
)

# Creates the local Docker .env from .env.example with a new tenant ID and independent random secrets.
# Never overwrites an existing file: the database on this machine and the media volume are bound to its tenant and password.
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) {
    Write-Host "$Path already exists; it was left unchanged."
    exit 0
}

$example = Join-Path (Split-Path $Path -Parent) '.env.example'
if (-not (Test-Path $example)) { throw ".env.example was not found next to $Path." }

$random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
function New-RandomBytes([int]$Count) {
    $bytes = New-Object byte[] $Count
    $random.GetBytes($bytes)
    return $bytes
}

# 40 letters and digits with at least one upper, lower and digit, which SQL Server's policy requires.
function New-SqlPassword {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    while ($true) {
        $value = -join (New-RandomBytes 40 | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
        if ($value -cmatch '[A-Z]' -and $value -cmatch '[a-z]' -and $value -match '[0-9]') { return $value }
    }
}

$values = @{
    'NWFM_TENANT_ID'        = [guid]::NewGuid().ToString()
    'NWFM_RUNTIME_PASSWORD' = New-SqlPassword
    'NWFM_JWT_SIGNING_KEY'  = [Convert]::ToBase64String((New-RandomBytes 48))
}

$lines = Get-Content $example | ForEach-Object {
    if ($_ -match '^([A-Z_]+)=(.*)$' -and $values.ContainsKey($Matches[1])) { "$($Matches[1])=$($values[$Matches[1]])" }
    else { $_ }
}
[System.IO.File]::WriteAllLines($Path, [string[]]$lines, (New-Object System.Text.UTF8Encoding $false))
Write-Host "Created $Path with a new tenant ID and random secrets. Keep it: the database volumes are bound to it."
exit 0
