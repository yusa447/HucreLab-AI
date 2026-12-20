param(
  [ValidateSet('init', 'start', 'stop', 'status')][string]$Action = 'start',
  [int]$Port = 0
)
$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $projectDir '.local'
$dataDir = Join-Path $localDir 'pgdata'
$logDir = Join-Path $localDir 'logs'
$logFile = Join-Path $logDir 'postgres.log'
$envFile = Join-Path $projectDir 'backend\.env'
$configPath = Join-Path $localDir 'services.config.json'
$adminFile = Join-Path $localDir 'postgres-admin-password.txt'

function Find-PgBinDir {
  if (Test-Path -LiteralPath $configPath) {
    try {
      $c = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($c.pgBinDir) {
        $resolved = if ([IO.Path]::IsPathRooted($c.pgBinDir)) { $c.pgBinDir } else { Join-Path $projectDir $c.pgBinDir }
        if ((Test-Path -LiteralPath (Join-Path $resolved 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $resolved 'initdb.exe'))) {
          return $resolved
        }
      }
    } catch {}
  }
  $portable = Join-Path $localDir 'pgsql\bin'
  if ((Test-Path -LiteralPath (Join-Path $portable 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $portable 'initdb.exe'))) {
    return $portable
  }
  $pf = if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'PostgreSQL' } else { $null }
  if ($pf -and (Test-Path -LiteralPath $pf)) {
    $cand = Get-ChildItem -LiteralPath $pf -Directory -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'bin' } |
      Where-Object { (Test-Path -LiteralPath (Join-Path $_ 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $_ 'initdb.exe')) } |
      Select-Object -First 1
    if ($cand) { return $cand }
  }
  $initCmd = Get-Command initdb.exe -ErrorAction SilentlyContinue
  if ($initCmd) { return (Split-Path -Parent $initCmd.Source) }
  $psqlCmd = Get-Command psql.exe -ErrorAction SilentlyContinue
  if ($psqlCmd) {
    $dir = Split-Path -Parent $psqlCmd.Source
    if (Test-Path -LiteralPath (Join-Path $dir 'pg_ctl.exe')) { return $dir }
  }
  return $null
}

function Test-PortInUse([int]$p) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $conn) { return $true }
  } catch {}
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $p, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(800, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch { return $false } finally { $client.Dispose() }
}

function Set-PrivateFileAcl([string]$Path) {
  if (!(Test-Path -LiteralPath $Path)) { return }
  try {
    if ($env:USERNAME) {
      & icacls.exe $Path /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
    }
  } catch {}
}

function Find-FreePgPort([int]$preferred = 5432) {
  if ($preferred -gt 0 -and !(Test-PortInUse $preferred)) { return $preferred }
  foreach ($cand in 5432..5449) {
    if (!(Test-PortInUse $cand)) { return $cand }
  }
  throw '5432-5449 araliginda bos PostgreSQL portu bulunamadi.'
}

function Invoke-Pg([string]$BinDir, [string]$Name, [string[]]$Arguments) {
  & (Join-Path $BinDir $Name) @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Name basarisiz (kod: $LASTEXITCODE)" }
}

function New-StrongHexPassword([int]$ByteCount = 24) {
  $bytes = New-Object byte[] $ByteCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

$binDir = Find-PgBinDir
if (!$binDir) {
  throw 'PostgreSQL araclari (initdb.exe / pg_ctl.exe) bulunamadi. Lutfen PostgreSQL 17/18 kurun.'
}

if (!(Test-Path -LiteralPath $localDir)) { New-Item -ItemType Directory -Path $localDir -Force | Out-Null }
if (!(Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

$configuredPort = 0
if (Test-Path -LiteralPath $configPath) {
  try {
    $cfgObj = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cfgObj.pgPort) { $configuredPort = [int]$cfgObj.pgPort }
  } catch {}
}

if ($Action -eq 'init') {
  $pgPort = if ($Port -gt 0) { $Port } elseif ($configuredPort -gt 0) { $configuredPort } else { Find-FreePgPort 5432 }
  $pgCtlExe = Join-Path $binDir 'pg_ctl.exe'

  $clusterExists = Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION')
  if (!$clusterExists) {
    if (Test-PortInUse $pgPort) {
      $pgPort = Find-FreePgPort ($pgPort + 1)
    }
    $adminPassword = New-StrongHexPassword 32
    $passwordFile = Join-Path $localDir 'init-password.txt'
    [IO.File]::WriteAllText($passwordFile, $adminPassword, [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText($adminFile, $adminPassword, [Text.Encoding]::ASCII)
    Set-PrivateFileAcl $passwordFile
    Set-PrivateFileAcl $adminFile
    try {
      Invoke-Pg $binDir 'initdb.exe' @('-D', $dataDir, '-U', 'postgres', '-E', 'UTF8', '--locale=C', '--auth=scram-sha-256', "--pwfile=$passwordFile")
    } finally {
      Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
    }
    Add-Content -Encoding ascii -LiteralPath (Join-Path $dataDir 'postgresql.conf') "`nlisten_addresses = '127.0.0.1'`nport = $pgPort`ntimezone = 'Europe/Istanbul'"
    Write-Host "[OK] Izole proje PostgreSQL kumesi olusturuldu (.local/pgdata, port: $pgPort)."
  } else {
    Write-Host "[OK] Mevcut izole PostgreSQL kumesi korundu (.local/pgdata)."
  }

  & $pgCtlExe -D $dataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    if (Test-PortInUse $pgPort) {
      $pgPort = Find-FreePgPort 5433
      $confPath = Join-Path $dataDir 'postgresql.conf'
      $confText = [IO.File]::ReadAllText($confPath, [Text.Encoding]::ASCII)
      if ($confText -match '(?m)^port\s*=') {
        $confText = [Regex]::Replace($confText, '(?m)^port\s*=.*$', "port = $pgPort")
      } else {
        $confText += "`nport = $pgPort`n"
      }
      [IO.File]::WriteAllText($confPath, $confText, [Text.Encoding]::ASCII)
    }
    Invoke-Pg $binDir 'pg_ctl.exe' @('-D', $dataDir, '-l', $logFile, '-o', "-p $pgPort", '-w', 'start')
  }

  $envUser = 'hucrelab'
  $envDb = 'hucrelab_ai'
  $envPassword = New-StrongHexPassword 24
  $envExists = Test-Path -LiteralPath $envFile
  if ($envExists) {
    $envLines = [IO.File]::ReadAllLines($envFile, [Text.Encoding]::UTF8)
    $parsedPass = ''
    foreach ($line in $envLines) {
      if ($line -match '^PGUSER=(.+)$') { $envUser = $matches[1].Trim() }
      elseif ($line -match '^PGDATABASE=(.+)$') { $envDb = $matches[1].Trim() }
      elseif ($line -match '^PGPASSWORD=(.+)$') { $parsedPass = $matches[1].Trim() }
    }
    if ($parsedPass -and $parsedPass -ne 'BURAYA_YEREL_PAROLANIZI_YAZIN') {
      $envPassword = $parsedPass
    }
    if ($envUser -eq 'postgres') { $envUser = 'hucrelab' }
  }

  if (!(Test-Path -LiteralPath $adminFile)) {
    throw 'Izole PostgreSQL yonetici parola dosyasi bulunamadi: .local/postgres-admin-password.txt'
  }
  $adminPassword = [IO.File]::ReadAllText($adminFile, [Text.Encoding]::ASCII).Trim()
  $prevPgPass = $env:PGPASSWORD
  try {
    $env:PGPASSWORD = $adminPassword
    $safeUser = $envUser -replace "'", "''"
    $safePass = $envPassword -replace "'", "''"
    $roleExists = (& (Join-Path $binDir 'psql.exe') -h 127.0.0.1 -p $pgPort -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = '$safeUser';" 2>&1) -join ''
    if ($LASTEXITCODE -ne 0) { throw "Izole PostgreSQL baglantisi kurulamadi (port: $pgPort)." }
    if ($roleExists.Trim() -ne '1') {
      $createRoleSql = "CREATE ROLE `"$envUser`" LOGIN PASSWORD '$safePass';"
      $createRoleSql | & (Join-Path $binDir 'psql.exe') -h 127.0.0.1 -p "$pgPort" -U postgres -d postgres -v ON_ERROR_STOP=1 -f - | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Izole PostgreSQL rolu olusturulamadi (kod: $LASTEXITCODE)." }
    }
    $safeDb = $envDb -replace "'", "''"
    $dbExists = (& (Join-Path $binDir 'psql.exe') -h 127.0.0.1 -p $pgPort -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$safeDb';" 2>&1) -join ''
    if ($dbExists.Trim() -ne '1') {
      Invoke-Pg $binDir 'createdb.exe' @('-h', '127.0.0.1', '-p', "$pgPort", '-U', 'postgres', '-O', $envUser, '-E', 'UTF8', $envDb)
    }
  } finally {
    $env:PGPASSWORD = $prevPgPass
  }

  if ($envExists) {
    $envText = [IO.File]::ReadAllText($envFile, [Text.Encoding]::UTF8)
    if ($envText -match '(?m)^PGPORT=') {
      $envText = [Regex]::Replace($envText, '(?m)^PGPORT=.*$', "PGPORT=$pgPort")
    } else {
      $envText = $envText.TrimEnd() + "`nPGPORT=$pgPort`n"
    }
    [IO.File]::WriteAllText($envFile, $envText, (New-Object Text.UTF8Encoding($false)))
    Write-Host "[OK] Izole PostgreSQL rolu/veritabani dogrulandi ve mevcut backend/.env korundu (PGPORT=$pgPort)."
    exit 0
  }

  $appPassword = $envPassword
  $envLinesOut = @(
    "PGHOST=127.0.0.1",
    "PGPORT=$pgPort",
    "PGDATABASE=$envDb",
    "PGUSER=$envUser",
    "PGPASSWORD=$appPassword",
    "PORT=3000",
    "FRONTEND_ORIGIN=http://127.0.0.1:5500",
    "AI_SERVICE_URL=http://127.0.0.1:8001",
    "CELLVIT_DEVICE=auto",
    "SEED_DEMO_ADMIN=true",
    "DEMO_ADMIN_USERNAME=admin",
    "DEMO_ADMIN_EMAIL=admin@hucrelab.local",
    "GEMINI_API_KEY=",
    "GOOGLE_CLIENT_ID=",
    "GOOGLE_CLIENT_SECRET=",
    "GOOGLE_REDIRECT_URI=http://127.0.0.1:3000/api/auth/google/callback"
  )
  [IO.File]::WriteAllText($envFile, ($envLinesOut -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
  Set-PrivateFileAcl $envFile
  Write-Host "[OK] Izole PostgreSQL veritabani ($envDb) ve backend/.env hazir (port: $pgPort)."
} elseif ($Action -eq 'start') {
  $pgPort = if ($Port -gt 0) { $Port } elseif ($configuredPort -gt 0) { $configuredPort } else { 5432 }
  if (!(Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION'))) {
    throw 'Izole PostgreSQL kumesi henuz olusturulmamis. Once KURULUM.bat calistirin.'
  }
  & (Join-Path $binDir 'pg_ctl.exe') -D $dataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Invoke-Pg $binDir 'pg_ctl.exe' @('-D', $dataDir, '-l', $logFile, '-o', "-p $pgPort", '-w', 'start')
  }
} elseif ($Action -eq 'stop') {
  if (!(Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION'))) {
    Write-Host '[--] Izole PostgreSQL kumesi bulunamadi.'
    exit 0
  }
  & (Join-Path $binDir 'pg_ctl.exe') -D $dataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Invoke-Pg $binDir 'pg_ctl.exe' @('-D', $dataDir, '-m', 'fast', '-w', 'stop')
    Write-Host '[OK] Izole PostgreSQL guvenli sekilde durduruldu.'
  } else {
    Write-Host '[--] Izole PostgreSQL zaten calismiyor.'
  }
} else {
  if (!(Test-Path -LiteralPath (Join-Path $dataDir 'PG_VERSION'))) {
    Write-Host '[--] Izole PostgreSQL kumesi olusturulmamis.'
    exit 1
  }
  Invoke-Pg $binDir 'pg_ctl.exe' @('-D', $dataDir, 'status')
}
