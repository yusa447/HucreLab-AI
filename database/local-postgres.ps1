param([ValidateSet('init', 'start', 'stop', 'status')][string]$Action = 'start')
$ErrorActionPreference = 'Stop'
$projectDir = Split-Path $PSScriptRoot -Parent
$localDir = Join-Path $projectDir '.local'
$binDir = Join-Path $localDir 'pgsql/bin'
$dataDir = Join-Path $localDir 'pgdata'
$logFile = Join-Path $localDir 'postgres.log'
$envFile = Join-Path $projectDir 'backend/.env'
if (!(Test-Path (Join-Path $binDir 'pg_ctl.exe'))) { throw 'Önce README.md ve KURULUM.bat adımlarını takip ederek PostgreSQL kurulumunu tamamlayın.' }
function Invoke-Pg([string]$Name, [string[]]$Arguments) {
  & (Join-Path $binDir $Name) @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Name başarısız: $LASTEXITCODE" }
}
if ($Action -eq 'init') {
  if (Test-Path $envFile) { throw '.env zaten var. Yeniden başlatmak için start kullanın.' }
  $adminFile = Join-Path $localDir 'postgres-admin-password.txt'
  $adminPassword = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  $appPassword = [guid]::NewGuid().ToString('N')
  $passwordFile = Join-Path $localDir 'init-password.txt'
  if (!(Test-Path $dataDir)) {
    [IO.File]::WriteAllText($passwordFile, $adminPassword)
    [IO.File]::WriteAllText($adminFile, $adminPassword)
    try {
      Invoke-Pg 'initdb.exe' @('-D', $dataDir, '-U', 'postgres', '-E', 'UTF8', '--locale=C', '--auth=scram-sha-256', "--pwfile=$passwordFile")
    } finally { Remove-Item -LiteralPath $passwordFile -ErrorAction SilentlyContinue }
    Add-Content -Encoding ascii (Join-Path $dataDir 'postgresql.conf') "`nlisten_addresses = '127.0.0.1'`nport = 5432`ntimezone = 'Europe/Istanbul'"
  } else {
    $adminPassword = [IO.File]::ReadAllText($adminFile)
  }
  & (Join-Path $binDir 'pg_ctl.exe') -D $dataDir status
  if ($LASTEXITCODE -ne 0) { Invoke-Pg 'pg_ctl.exe' @('-D', $dataDir, '-l', $logFile, '-w', 'start') }
  $previousPassword = $env:PGPASSWORD
  try {
    $env:PGPASSWORD = $adminPassword
    Invoke-Pg 'psql.exe' @('-h', '127.0.0.1', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "CREATE ROLE hasta_sesi LOGIN PASSWORD '$appPassword';")
    Invoke-Pg 'createdb.exe' @('-h', '127.0.0.1', '-U', 'postgres', '-O', 'hasta_sesi', '-E', 'UTF8', 'hucrelab_ai')
  } finally { $env:PGPASSWORD = $previousPassword }
  $environment = "PGHOST=127.0.0.1`nPGPORT=5432`nPGDATABASE=hucrelab_ai`nPGUSER=hasta_sesi`nPGPASSWORD=$appPassword`nPORT=3000`nFRONTEND_ORIGIN=http://127.0.0.1:5500`nAI_SERVICE_URL=http://127.0.0.1:8001`nGEMINI_API_KEY=`n"
  [IO.File]::WriteAllText($envFile, $environment)
  Write-Host 'PostgreSQL ve backend/.env hazır. Yönetici parolası .local altında saklandı.'
} elseif ($Action -eq 'start') {
  & (Join-Path $binDir 'pg_ctl.exe') -D $dataDir status
  if ($LASTEXITCODE -ne 0) { Invoke-Pg 'pg_ctl.exe' @('-D', $dataDir, '-l', $logFile, '-w', 'start') }
} elseif ($Action -eq 'stop') {
  Invoke-Pg 'pg_ctl.exe' @('-D', $dataDir, '-m', 'fast', '-w', 'stop')
} else { Invoke-Pg 'pg_ctl.exe' @('-D', $dataDir, 'status') }
