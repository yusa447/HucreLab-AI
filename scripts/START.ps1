param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$logDir = Join-Path $localDir 'logs'
$configPath = Join-Path $localDir 'services.config.json'
$pidsPath = Join-Path $localDir 'services.pids.json'

if (!(Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return $raw }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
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
if (Test-Path $configPath) {
  $userCfg = Get-Content $configPath -Raw | ConvertFrom-Json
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
$rootRegex = [Regex]::Escape($root.TrimEnd('\','/')) + '(?=[\\/\"''\s]|$)'

function Get-ListenPid([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Test-OwnedProcess([int]$ProcessId, [string]$CmdPattern) {
  if (!$ProcessId) { return $false }
  $p = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if (!$p -or !$p.CommandLine) { return $false }
  return (($p.CommandLine -match $rootRegex) -and ($p.CommandLine -match $CmdPattern))
}

function Test-HttpJson([string]$Url, [int]$TimeoutSec = 3) {
  try { return Invoke-RestMethod -Uri $Url -TimeoutSec $TimeoutSec -ErrorAction Stop } catch { return $null }
}

function Test-FrontendReady([int]$Port) {
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/index.html" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    return ($resp.StatusCode -eq 200 -and $resp.Content -match 'HücreLab AI|Hasta Sesi')
  } catch { return $false }
}

function Start-Detached([string]$CommandLine, [string]$WorkingDir) {
  # ShowWindow = 0 (SW_HIDE): gorunur CMD/konsol penceresi acmadan, CLI/VS Code kapansa da calisan bagimsiz surec.
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine               = $CommandLine
    CurrentDirectory          = $WorkingDir
    ProcessStartupInformation = $startup
  }
  if ($res.ReturnValue -ne 0) {
    throw "Bagimsiz surec baslatilamadi (WMI kod: $($res.ReturnValue)): $CommandLine"
  }
  return [int]$res.ProcessId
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

$pids = @{}
if (Test-Path $pidsPath) {
  try {
    $loaded = Get-Content $pidsPath -Raw | ConvertFrom-Json
    foreach ($p in $loaded.PSObject.Properties) { $pids[$p.Name] = $p.Value }
  } catch {}
}
function Save-Pids { ($pids | ConvertTo-Json) | Set-Content -Path $pidsPath -Encoding UTF8 }

Write-Host "=== HücreLab AI Servis Baslatma ==="

# 1. PostgreSQL (tasinabilir pg_ctl veya sistem PostgreSQL servisi)
$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
$pgLog = Join-Path $logDir 'postgres.log'
$existingPgPid = Get-ListenPid $pgPort
$existingPgProc = if ($existingPgPid) { Get-Process -Id $existingPgPid -ErrorAction SilentlyContinue } else { $null }

if ((Test-Path $pgCtl) -and (Test-Path $pgDataDir)) {
  & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "[OK] PostgreSQL ($pgPort) zaten calisiyor."
  } elseif ($existingPgProc -and $existingPgProc.ProcessName -eq 'postgres') {
    Write-Host "[OK] Sistem PostgreSQL servisi ($pgPort, PID: $existingPgPid) zaten calisiyor."
  } elseif ($existingPgPid) {
    throw "Port $pgPort baska bir surec tarafindan kullaniliyor (PID: $existingPgPid)."
  } else {
    Write-Host "[..] PostgreSQL ($pgPort) baslatiliyor..."
    $pgCmd = "`"$pgCtl`" -D `"$pgDataDir`" -l `"$pgLog`" -o `"-p $pgPort`" start"
    Start-Detached -CommandLine $pgCmd -WorkingDir $pgBinDir | Out-Null
    Wait-Until -TimeoutSec 20 -Label 'PostgreSQL' -LogFile $pgLog -Condition {
      & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
      ($LASTEXITCODE -eq 0) -and ($null -ne (Get-ListenPid $pgPort))
    } | Out-Null
    Write-Host "[OK] PostgreSQL ($pgPort) hazir."
  }
} elseif ($existingPgProc -and $existingPgProc.ProcessName -eq 'postgres') {
  Write-Host "[OK] Sistem PostgreSQL servisi ($pgPort, PID: $existingPgPid) zaten calisiyor."
} else {
  throw "PostgreSQL bulunamadi veya calismiyor. Once KURULUM.bat calistirin veya PostgreSQL servisini baslatin."
}
$pids['postgresDataDir'] = $pgDataDir
Save-Pids

# 2. Node.js / Express Backend
$backendDir = Join-Path $root 'backend'
$backendScript = Join-Path $backendDir 'src\server.js'
$backendEnv = Join-Path $backendDir '.env'
if (!(Test-Path $backendEnv)) { throw "backend/.env bulunamadi. Once KURULUM.bat dosyasini calistirin." }
$healthUrl = "http://127.0.0.1:$backendPort/api/health"
$existingApiPid = Get-ListenPid $backendPort
$health = Test-HttpJson $healthUrl
if ($health -and $health.status -eq 'ok' -and $health.database -eq 'connected') {
  if (Test-OwnedProcess -ProcessId $existingApiPid -CmdPattern 'src[\\/]server\.js') {
    Write-Host "[OK] Backend Express ($backendPort) zaten bu klasorden calisiyor (DB: connected)."
    $pids['backend'] = $existingApiPid
    Save-Pids
  } else {
    throw "Port $backendPort baska bir proje klasorune ait Backend sureci tarafindan kullaniliyor (PID: $existingApiPid). Once diger kurulumu DURDUR.bat ile kapatin."
  }
} else {
  $existingApiPid = Get-ListenPid $backendPort
  if ($existingApiPid) {
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $existingApiPid" -ErrorAction SilentlyContinue
    if ($procInfo -and $procInfo.CommandLine -match $rootRegex -and $procInfo.CommandLine -match 'src[\\/]server\.js') {
      Wait-Until -TimeoutSec 10 -Label 'Backend /api/health' -Condition {
        $h = Test-HttpJson $healthUrl
        $h -and $h.status -eq 'ok' -and $h.database -eq 'connected'
      } | Out-Null
      $pids['backend'] = $existingApiPid
      Save-Pids
      Write-Host "[OK] Backend Express ($backendPort) hazir (PID: $existingApiPid)."
    } else {
      throw "Port $backendPort baska bir uygulama tarafindan kullaniliyor (PID: $existingApiPid)."
    }
  } else {
    Write-Host "[..] Backend Express ($backendPort) baslatiliyor..."
    $backendLog = Join-Path $logDir 'backend.log'
    $backendCmd = "cmd.exe /c `"set PORT=$backendPort&& set PGPORT=$pgPort&& set AI_SERVICE_URL=http://127.0.0.1:$aiPort&& set FRONTEND_ORIGIN=http://127.0.0.1:$frontendPort&& node --env-file=.env `"$backendScript`" >> `"$backendLog`" 2>&1`""
    Start-Detached -CommandLine $backendCmd -WorkingDir $backendDir | Out-Null
    Wait-Until -TimeoutSec 15 -Label 'Backend Express' -LogFile $backendLog -Condition {
      $h = Test-HttpJson $healthUrl
      $h -and $h.status -eq 'ok' -and $h.database -eq 'connected'
    } | Out-Null
    $pids['backend'] = Get-ListenPid $backendPort
    Save-Pids
    Write-Host "[OK] Backend Express ($backendPort) hazir (PID: $($pids['backend']))."
  }
}

# 3. Python FastAPI + CellposeDINO CUDA
$aiDir = Join-Path $root 'ai_service'
$aiHealthUrl = "http://127.0.0.1:$aiPort/health"
$existingAiPid = Get-ListenPid $aiPort
$aiHealth = Test-HttpJson $aiHealthUrl
if ($aiHealth -and $aiHealth.status -eq 'ok' -and $aiHealth.model -eq 'cpdino-vitb') {
  if (Test-OwnedProcess -ProcessId $existingAiPid -CmdPattern 'uvicorn\s+main:app') {
    Write-Host "[OK] AI Servisi ($aiPort) zaten bu klasorden calisiyor (model: $($aiHealth.model), cihaz: $($aiHealth.device))."
    $pids['ai'] = $existingAiPid
    Save-Pids
  } else {
    throw "Port $aiPort baska bir proje klasorune ait AI servisi tarafindan kullaniliyor (PID: $existingAiPid). Once diger kurulumu DURDUR.bat ile kapatin."
  }
} else {
  $existingAiPid = Get-ListenPid $aiPort
  if ($existingAiPid) { throw "Port $aiPort baska bir uygulama tarafindan kullaniliyor (PID: $existingAiPid)." }
  if (!(Test-Path $aiPythonExe)) { throw "Python AI ortami bulunamadi: $aiPythonExe. .local/services.config.json dosyasini kontrol edin." }
  Write-Host "[..] AI Servisi ($aiPort, $($cfg.aiDevice)) baslatiliyor..."
  $aiLog = Join-Path $logDir 'ai.log'
  $cellposeModelsDir = Join-Path $localDir 'models\cellpose'
  $aiCmd = "cmd.exe /c `"set CELLPOSE_DEVICE=$($cfg.aiDevice)&& set CELLPOSE_LOCAL_MODELS_PATH=$cellposeModelsDir&& `"$aiPythonExe`" -m uvicorn main:app --app-dir `"$aiDir`" --host 127.0.0.1 --port $aiPort >> `"$aiLog`" 2>&1`""
  Start-Detached -CommandLine $aiCmd -WorkingDir $aiDir | Out-Null
  Wait-Until -TimeoutSec 45 -Label 'AI FastAPI Servisi' -LogFile $aiLog -Condition {
    $a = Test-HttpJson $aiHealthUrl
    $a -and $a.status -eq 'ok' -and $a.model -eq 'cpdino-vitb' -and $a.device -eq $cfg.aiDevice
  } | Out-Null
  $aiHealth = Test-HttpJson $aiHealthUrl
  $pids['ai'] = Get-ListenPid $aiPort
  Save-Pids
  Write-Host "[OK] AI Servisi ($aiPort) hazir (cihaz: $($aiHealth.device), PID: $($pids['ai']))."
}

# 4. Frontend (yalnizca bu proje klasorune ait serve-frontend.js kabul edilir)
$feScript = Join-Path $backendDir 'scripts\serve-frontend.js'
if (Test-FrontendReady $frontendPort) {
  $fp = Get-ListenPid $frontendPort
  if (Test-OwnedProcess -ProcessId $fp -CmdPattern 'serve-frontend\.js') {
    Write-Host "[OK] Frontend ($frontendPort) zaten bu klasorden calisiyor."
    $pids['frontend'] = $fp
    $pids['frontendExternal'] = $false
    Save-Pids
  } else {
    throw "Port $frontendPort baska bir proje klasoru veya harici sunucu tarafindan kullaniliyor (PID: $fp). Once diger sunucuyu kapatin."
  }
} else {
  $existingFePid = Get-ListenPid $frontendPort
  if ($existingFePid) { throw "Port $frontendPort baska bir uygulama tarafindan kullaniliyor (PID: $existingFePid)." }
  Write-Host "[..] Frontend sunucusu ($frontendPort) baslatiliyor..."
  $feLog = Join-Path $logDir 'frontend.log'
  $feCmd = "cmd.exe /c `"set FRONTEND_PORT=$frontendPort&& node `"$feScript`" >> `"$feLog`" 2>&1`""
  Start-Detached -CommandLine $feCmd -WorkingDir $backendDir | Out-Null
  Wait-Until -TimeoutSec 10 -Label 'Frontend Sunucusu' -LogFile $feLog -Condition {
    Test-FrontendReady $frontendPort
  } | Out-Null
  $pids['frontend'] = Get-ListenPid $frontendPort
  $pids['frontendExternal'] = $false
  Save-Pids
  Write-Host "[OK] Frontend ($frontendPort) hazir (PID: $($pids['frontend']))."
}

$appUrl = "http://127.0.0.1:$frontendPort/index.html"
Write-Host ""
Write-Host "Tum HücreLab AI servisleri hazir: $appUrl"
if (!$NoBrowser) { Start-Process $appUrl }
