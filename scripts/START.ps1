param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$rootNorm = [IO.Path]::GetFullPath($root).TrimEnd('\', '/')
$expectedPgDataDir = [IO.Path]::GetFullPath((Join-Path $rootNorm '.local\pgdata')).TrimEnd('\', '/')
$localDir = Join-Path $root '.local'
$logDir = Join-Path $localDir 'logs'
$configPath = Join-Path $localDir 'services.config.json'
$pidsPath = Join-Path $localDir 'services.pids.json'

if (!(Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return [IO.Path]::GetFullPath($raw) }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
}

function Test-CommandHasExactTarget([string]$CmdLine, [string]$TargetFullPath, [bool]$IsDirectory) {
  if ([string]::IsNullOrWhiteSpace($CmdLine) -or [string]::IsNullOrWhiteSpace($TargetFullPath)) { return $false }
  $normRootEsc = [Regex]::Escape($rootNorm) -replace '\\\\', '[\\/]'
  if ($CmdLine -notmatch ("(?i)(?<=^|[\s`"'\=])" + $normRootEsc + '[\\/]')) { return $false }
  $normTarget = [IO.Path]::GetFullPath($TargetFullPath).TrimEnd('\', '/')
  $targetEsc = [Regex]::Escape($normTarget) -replace '\\\\', '[\\/]'
  if ($IsDirectory) {
    return ($CmdLine -match ("(?i)(?<=^|[\s`"'\=])" + $targetEsc + '(?=$|[\s"''\\/])'))
  }
  return ($CmdLine -match ("(?i)(?<=^|[\s`"'\=])" + $targetEsc + '(?=$|[\s"''])'))
}

function Test-TcpPort([int]$Port, [int]$TimeoutMs = 1000) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

$cfg = [ordered]@{
  pgBinDir     = '.local/pgsql/bin'
  pgDataDir    = '.local/pgdata'
  pgPort       = 5432
  backendPort  = 3000
  aiPort       = 8001
  frontendPort = 5500
  aiPythonExe  = 'ai_service/.venv-cuda/Scripts/python.exe'
  aiDevice     = 'cuda'
}
if (Test-Path -LiteralPath $configPath) {
  $userCfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($k in @($cfg.Keys)) {
    if ($null -ne $userCfg.$k -and "$($userCfg.$k)" -ne '') { $cfg[$k] = $userCfg.$k }
  }
}

$pgBinDir = Resolve-ProjectPath $cfg.pgBinDir
$pgDataDir = Resolve-ProjectPath $cfg.pgDataDir
$aiPythonExe = Resolve-ProjectPath $cfg.aiPythonExe
$pgPort = [int]$cfg.pgPort
$backendPort = [int]$cfg.backendPort
$aiPort = [int]$cfg.aiPort
$frontendPort = [int]$cfg.frontendPort
$cellposeModelsDir = Join-Path $root '.local\models\cellpose'
$cellvitModelsDir = Join-Path $root '.local\models\cellvit'
$hePannukeDir = Join-Path $root '.local\he-datasets\pannuke'
$heMonusegDir = Join-Path $root '.local\he-datasets\monuseg'
$heCmuDir = Join-Path $root '.local\he-datasets\cmu'

function Get-ListenPid([int]$Port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($conn) { return [int]$conn.OwningProcess }
  } catch {}
  return $null
}

function Get-ProcessStartTimeUtc([int]$ProcessId) {
  if (!$ProcessId -or $ProcessId -le 0) { return $null }
  try {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($p -and $p.CreationDate) {
      return ([datetime]$p.CreationDate).ToUniversalTime().ToString('o')
    }
  } catch {}
  try {
    $gp = Get-Process -Id $ProcessId -ErrorAction Stop
    if ($gp.StartTime) { return $gp.StartTime.ToUniversalTime().ToString('o') }
  } catch {}
  return $null
}

function Test-OwnedProcess([int]$ProcessId, [string]$TargetPath, [bool]$IsDirectory, [string]$CmdPattern) {
  if (!$ProcessId) { return $false }
  $p = $null
  try {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
  } catch {
    return $false
  }
  if (!$p -or !$p.CommandLine) { return $false }
  return ((Test-CommandHasExactTarget -CmdLine $p.CommandLine -TargetFullPath $TargetPath -IsDirectory $IsDirectory) -and ($p.CommandLine -match $CmdPattern))
}

function Test-HttpJson([string]$Url, [int]$TimeoutSec = 3) {
  try { return Invoke-RestMethod -Uri $Url -TimeoutSec $TimeoutSec -ErrorAction Stop } catch { return $null }
}

function Test-FrontendReady([int]$Port) {
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/index.html" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    return ($resp.StatusCode -eq 200 -and $resp.Content -match 'HücreLab AI|HucreLab AI')
  } catch { return $false }
}

function Start-Detached([string]$FilePath, [string]$Arguments, [string]$WorkingDir) {
  $fullCmd = "`"$FilePath`" $Arguments"
  try {
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly -ErrorAction Stop
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -ErrorAction Stop -Arguments @{
      CommandLine               = $fullCmd
      CurrentDirectory          = $WorkingDir
      ProcessStartupInformation = $startup
    }
    if ($res.ReturnValue -eq 0) {
      return [int]$res.ProcessId
    }
    Write-Host "[UYARI] WMI/CIM surec baslatma kodu $($res.ReturnValue); Start-Process yedegi deneniyor..."
  } catch {
    Write-Host "[UYARI] CIM erisimi kullanilamadi; Start-Process yedegi deneniyor..."
  }
  try {
    $proc = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $WorkingDir -WindowStyle Hidden -PassThru -ErrorAction Stop
    return [int]$proc.Id
  } catch {
    throw "Bagimsiz surec baslatilamadi ($FilePath $Arguments): $($_.Exception.Message)"
  }
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSec, [string]$Label, [string]$LogFile = '') {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 500
  }
  $logHint = if ($LogFile) { " Ayrintilar icin log dosyasini inceleyin: $LogFile" } else { '' }
  throw "$Label $TimeoutSec saniye icinde hazir olmadi.$logHint"
}

$pids = [ordered]@{
  projectRoot     = $rootNorm
  postgresDataDir = $pgDataDir
}
if (Test-Path -LiteralPath $pidsPath) {
  try {
    $loaded = Get-Content -LiteralPath $pidsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($p in $loaded.PSObject.Properties) {
      if ($p.Name -ne 'projectRoot' -and $p.Name -ne 'postgresDataDir') {
        $pids[$p.Name] = $p.Value
      }
    }
  } catch {}
}
function Save-Pids {
  [IO.File]::WriteAllText($pidsPath, ($pids | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
}
function Set-PidRecord([string]$Name, $ProcessId) {
  if ($ProcessId) {
    $pids[$Name] = [ordered]@{
      pid          = [int]$ProcessId
      startTimeUtc = (Get-ProcessStartTimeUtc ([int]$ProcessId))
    }
  }
}

Write-Host "=== HücreLab AI Yerel Servis Baslatma ==="

# 1. PostgreSQL (yalnizca bu paketin izole kumesi)
$pgDataNorm = if ($pgDataDir) { [IO.Path]::GetFullPath($pgDataDir).TrimEnd('\', '/') } else { '' }
if ($pgDataNorm -ine $expectedPgDataDir) {
  throw "Guvenlik korumasi: services.config.json icindeki pgDataDir ($pgDataDir) bu paketin izole .local/pgdata dizini degil."
}
$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
$pgLog = Join-Path $logDir 'postgres.log'
if ((Test-Path -LiteralPath $pgCtl) -and (Test-Path -LiteralPath (Join-Path $pgDataDir 'PG_VERSION'))) {
  & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "[OK] Izole PostgreSQL ($pgPort) zaten calisiyor."
  } else {
    $existingPgPid = Get-ListenPid $pgPort
    if ($existingPgPid -or (Test-TcpPort $pgPort)) {
      $pidInfo = if ($existingPgPid) { "PID: $existingPgPid" } else { "PID dogrulanamadi" }
      throw "Port $pgPort baska bir surec tarafindan kullaniliyor ($pidInfo). Sistem sureci kapatilmadi; .local/services.config.json icinde farkli bir pgPort belirleyin veya KURULUM.bat calistirin."
    }
    Write-Host "[..] Izole PostgreSQL ($pgPort) baslatiliyor..."
    Start-Detached -FilePath $pgCtl -Arguments "-D `"$pgDataDir`" -l `"$pgLog`" -o `"-p $pgPort`" start" -WorkingDir $pgBinDir | Out-Null
    Wait-Until -TimeoutSec 20 -Label 'PostgreSQL' -LogFile $pgLog -Condition {
      & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
      ($LASTEXITCODE -eq 0) -and (Test-TcpPort $pgPort)
    } | Out-Null
    Write-Host "[OK] Izole PostgreSQL ($pgPort) hazir."
  }
} else {
  throw "Bu teslim paketine ait izole PostgreSQL kumesi (.local/pgdata) bulunamadi. Sistem PostgreSQL servisine dokunulmadi; once KURULUM.bat dosyasini calistirin."
}
Save-Pids

# 2. Node.js / Express Backend
$backendDir = Join-Path $root 'backend'
$backendScript = Join-Path $backendDir 'src\server.js'
$backendEnv = Join-Path $backendDir '.env'
if (!(Test-Path -LiteralPath $backendEnv)) {
  throw "backend/.env bulunamadi. Once KURULUM.bat dosyasini calistirin."
}
$healthUrl = "http://127.0.0.1:$backendPort/api/health"
$existingApiPid = Get-ListenPid $backendPort
$health = Test-HttpJson $healthUrl
if ($health -and $health.status -eq 'ok' -and $health.database -eq 'connected') {
  if ($existingApiPid -and (Test-OwnedProcess -ProcessId $existingApiPid -TargetPath $backendScript -IsDirectory $false -CmdPattern 'src[\\/]server\.js')) {
    Write-Host "[OK] Backend Express ($backendPort) zaten bu klasorden calisiyor (DB: connected)."
    Set-PidRecord 'backend' $existingApiPid
    Save-Pids
  } else {
    $pidInfo = if ($existingApiPid) { "PID: $existingApiPid" } else { "PID dogrulanamadi" }
    throw "Port $backendPort baska bir proje klasorune ait veya sahipligi dogrulanamayan Backend sureci tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
  }
} elseif ($existingApiPid -or (Test-TcpPort $backendPort)) {
  $pidInfo = if ($existingApiPid) { "PID: $existingApiPid" } else { "PID dogrulanamadi" }
  throw "Port $backendPort baska bir uygulama tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
} else {
  Write-Host "[..] Backend Express ($backendPort) baslatiliyor..."
  $backendLog = Join-Path $logDir 'backend.log'
  $beCmdPath = Join-Path $localDir 'run-backend.cmd'
  $beCmdLines = @(
    '@echo off',
    'chcp 65001 >nul',
    "set `"PORT=$backendPort`"",
    "set `"PGPORT=$pgPort`"",
    "set `"AI_SERVICE_URL=http://127.0.0.1:$aiPort`"",
    "set `"FRONTEND_ORIGIN=http://127.0.0.1:$frontendPort`"",
    "set `"HE_PYTHON_EXE=$aiPythonExe`"",
    "set `"HE_CELLVIT_CACHE_DIR=$cellvitModelsDir`"",
    "set `"HE_PANNUKE_DIR=$hePannukeDir`"",
    "set `"HE_MONUSEG_DIR=$heMonusegDir`"",
    "set `"HE_PREVIEW_DIR=$heCmuDir`"",
    "set `"CELLVIT_DEVICE=$($cfg.aiDevice)`"",
    "cd /d `"$backendDir`"",
    "node --env-file=.env `"$backendScript`" >> `"$backendLog`" 2>&1"
  )
  [IO.File]::WriteAllText($beCmdPath, ($beCmdLines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false)))
  Start-Detached -FilePath 'cmd.exe' -Arguments "/c `"$beCmdPath`"" -WorkingDir $backendDir | Out-Null
  Wait-Until -TimeoutSec 20 -Label 'Backend Express' -LogFile $backendLog -Condition {
    $h = Test-HttpJson $healthUrl
    $h -and $h.status -eq 'ok' -and $h.database -eq 'connected'
  } | Out-Null
  $bePid = Get-ListenPid $backendPort
  Set-PidRecord 'backend' $bePid
  Save-Pids
  $bePidLabel = if ($bePid) { "$bePid" } else { 'dogrulanamadi' }
  Write-Host "[OK] Backend Express ($backendPort) hazir (PID: $bePidLabel)."
}

# 3. Python FastAPI + CellposeDINO (CUDA / CPU)
$aiDir = Join-Path $root 'ai_service'
$aiHealthUrl = "http://127.0.0.1:$aiPort/health"
$existingAiPid = Get-ListenPid $aiPort
$aiHealth = Test-HttpJson $aiHealthUrl
if ($aiHealth -and $aiHealth.status -eq 'ok' -and $aiHealth.model -eq 'cpdino-vitb') {
  if ($existingAiPid -and (Test-OwnedProcess -ProcessId $existingAiPid -TargetPath $aiDir -IsDirectory $true -CmdPattern 'uvicorn\s+main:app')) {
    Write-Host "[OK] AI Servisi ($aiPort) zaten bu klasorden calisiyor (cihaz: $($aiHealth.device))."
    Set-PidRecord 'ai' $existingAiPid
    Save-Pids
  } else {
    $pidInfo = if ($existingAiPid) { "PID: $existingAiPid" } else { "PID dogrulanamadi" }
    throw "Port $aiPort baska bir proje klasorune ait veya sahipligi dogrulanamayan AI servisi tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
  }
} elseif ($existingAiPid -or (Test-TcpPort $aiPort)) {
  $pidInfo = if ($existingAiPid) { "PID: $existingAiPid" } else { "PID dogrulanamadi" }
  throw "Port $aiPort baska bir uygulama tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
} else {
  if (!(Test-Path -LiteralPath $aiPythonExe)) {
    throw "Python AI sanal ortami bulunamadi: $aiPythonExe. Once KURULUM.bat dosyasini calistirin."
  }
  Write-Host "[..] AI Servisi ($aiPort, $($cfg.aiDevice)) baslatiliyor..."
  $aiLog = Join-Path $logDir 'ai.log'
  $aiCmdPath = Join-Path $localDir 'run-ai.cmd'
  $aiCmdLines = @(
    '@echo off',
    'chcp 65001 >nul',
    "set `"CELLPOSE_DEVICE=$($cfg.aiDevice)`"",
    "set `"CELLPOSE_LOCAL_MODELS_PATH=$cellposeModelsDir`"",
    "cd /d `"$aiDir`"",
    "`"$aiPythonExe`" -m uvicorn main:app --app-dir `"$aiDir`" --host 127.0.0.1 --port $aiPort >> `"$aiLog`" 2>&1"
  )
  [IO.File]::WriteAllText($aiCmdPath, ($aiCmdLines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false)))
  Start-Detached -FilePath 'cmd.exe' -Arguments "/c `"$aiCmdPath`"" -WorkingDir $aiDir | Out-Null
  Wait-Until -TimeoutSec 60 -Label 'AI FastAPI Servisi' -LogFile $aiLog -Condition {
    $a = Test-HttpJson $aiHealthUrl
    $a -and $a.status -eq 'ok' -and $a.model -eq 'cpdino-vitb'
  } | Out-Null
  $aiHealth = Test-HttpJson $aiHealthUrl
  $aiPid = Get-ListenPid $aiPort
  Set-PidRecord 'ai' $aiPid
  Save-Pids
  $aiPidLabel = if ($aiPid) { "$aiPid" } else { 'dogrulanamadi' }
  Write-Host "[OK] AI Servisi ($aiPort) hazir (cihaz: $($aiHealth.device), PID: $aiPidLabel)."
}

# 4. Frontend (yalnizca bu paketin serve-frontend.js sunucusu; dinamik API adresi /runtime-config.js uzerinden verilir)
$feScript = Join-Path $backendDir 'scripts\serve-frontend.js'
if (Test-FrontendReady $frontendPort) {
  $fp = Get-ListenPid $frontendPort
  if ($fp -and (Test-OwnedProcess -ProcessId $fp -TargetPath $feScript -IsDirectory $false -CmdPattern 'serve-frontend\.js')) {
    Write-Host "[OK] Frontend ($frontendPort) zaten bu klasorden calisiyor."
    Set-PidRecord 'frontend' $fp
    Save-Pids
  } else {
    $pidInfo = if ($fp) { "PID: $fp" } else { "PID dogrulanamadi" }
    throw "Port $frontendPort baska bir proje veya sahipligi dogrulanamayan sunucu tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
  }
} else {
  $existingFePid = Get-ListenPid $frontendPort
  if ($existingFePid -or (Test-TcpPort $frontendPort)) {
    $pidInfo = if ($existingFePid) { "PID: $existingFePid" } else { "PID dogrulanamadi" }
    throw "Port $frontendPort baska bir uygulama tarafindan kullaniliyor ($pidInfo). Yabanci surec kapatilmadi."
  }
  Write-Host "[..] Frontend sunucusu ($frontendPort -> API: $backendPort) baslatiliyor..."
  $feLog = Join-Path $logDir 'frontend.log'
  $feCmdPath = Join-Path $localDir 'run-frontend.cmd'
  $feCmdLines = @(
    '@echo off',
    'chcp 65001 >nul',
    "set `"FRONTEND_PORT=$frontendPort`"",
    "set `"BACKEND_PORT=$backendPort`"",
    "set `"API_BASE_URL=http://127.0.0.1:$backendPort/api`"",
    "cd /d `"$backendDir`"",
    "node `"$feScript`" >> `"$feLog`" 2>&1"
  )
  [IO.File]::WriteAllText($feCmdPath, ($feCmdLines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false)))
  Start-Detached -FilePath 'cmd.exe' -Arguments "/c `"$feCmdPath`"" -WorkingDir $backendDir | Out-Null
  Wait-Until -TimeoutSec 15 -Label 'Frontend Sunucusu' -LogFile $feLog -Condition {
    Test-FrontendReady $frontendPort
  } | Out-Null
  $fePid = Get-ListenPid $frontendPort
  Set-PidRecord 'frontend' $fePid
  Save-Pids
  $fePidLabel = if ($fePid) { "$fePid" } else { 'dogrulanamadi' }
  Write-Host "[OK] Frontend ($frontendPort) hazir (PID: $fePidLabel)."
}

$appUrl = "http://127.0.0.1:$frontendPort/index.html"
Write-Host ""
Write-Host "Tum HücreLab AI yerel servisleri hazir: $appUrl"
if (!$NoBrowser) { Start-Process $appUrl }
