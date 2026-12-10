$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$configPath = Join-Path $localDir 'services.config.json'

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
}
if (Test-Path $configPath) {
  $userCfg = Get-Content $configPath -Raw | ConvertFrom-Json
  foreach ($k in @($cfg.Keys)) {
    if ($null -ne $userCfg.$k -and "$($userCfg.$k)" -ne '') { $cfg[$k] = $userCfg.$k }
  }
}

$pgBinDir = Resolve-ProjectPath $cfg.pgBinDir
$pgDataDir = Resolve-ProjectPath $cfg.pgDataDir
$pgPort = [int]$cfg.pgPort
$backendPort = [int]$cfg.backendPort
$aiPort = [int]$cfg.aiPort
$frontendPort = [int]$cfg.frontendPort

function Get-ListenPid([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

$rows = @()

# 1. PostgreSQL
$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
$pgPid = Get-ListenPid $pgPort
$pgState = 'KAPALI'
$pgDetail = 'Port dinlenmiyor'
if ((Test-Path $pgCtl) -and (Test-Path $pgDataDir)) {
  & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0 -and $pgPid) {
    $pgState = 'CALISIYOR'
    $pgDetail = "PID $pgPid (pg_ctl ok)"
  } elseif ($pgPid) {
    $pgState = 'CAKISMA'
    $pgDetail = "Portta baska surec (PID $pgPid)"
  }
} elseif ($pgPid) {
  $pgProc = Get-Process -Id $pgPid -ErrorAction SilentlyContinue
  if ($pgProc -and $pgProc.ProcessName -eq 'postgres') {
    $pgState = 'CALISIYOR'
    $pgDetail = "PID $pgPid (sistem servisi)"
  } else {
    $pgState = 'CAKISMA'
    $pgDetail = "Portta baska surec (PID $pgPid)"
  }
}
$rows += [PSCustomObject]@{ Servis = 'PostgreSQL'; Port = $pgPort; Durum = $pgState; Detay = $pgDetail }

# 2. Backend Express
$bePid = Get-ListenPid $backendPort
$beState = 'KAPALI'
$beDetail = 'Erisilemiyor'
try {
  $h = Invoke-RestMethod -Uri "http://127.0.0.1:$backendPort/api/health" -TimeoutSec 3 -ErrorAction Stop
  if ($h.status -eq 'ok' -and $h.database -eq 'connected') {
    $beState = 'CALISIYOR'
    $beDetail = "PID $bePid · DB: $($h.database)"
  } else {
    $beState = 'BEKLENMEYEN YANIT'
    $beDetail = "PID $bePid · gecersiz /api/health icerigi"
  }
} catch {
  if ($bePid) {
    $beState = 'HATA / DB KAPALI'
    $beDetail = "PID $bePid · /api/health basarisiz"
  }
}
$rows += [PSCustomObject]@{ Servis = 'Backend (Express)'; Port = $backendPort; Durum = $beState; Detay = $beDetail }

# 3. AI FastAPI
$aiPid = Get-ListenPid $aiPort
$aiState = 'KAPALI'
$aiDetail = 'Erisilemiyor'
try {
  $a = Invoke-RestMethod -Uri "http://127.0.0.1:$aiPort/health" -TimeoutSec 3 -ErrorAction Stop
  if ($a.status -eq 'ok' -and $a.model -eq 'cpdino-vitb') {
    $aiState = 'CALISIYOR'
    $aiDetail = "PID $aiPid · $($a.model) · $($a.device) · loaded=$($a.loaded)"
  } else {
    $aiState = 'CAKISMA'
    $aiDetail = "PID $aiPid · beklenen cpdino-vitb yaniti yok"
  }
} catch {
  if ($aiPid) {
    $aiState = 'CAKISMA'
    $aiDetail = "PID $aiPid · /health yanit vermiyor"
  }
}
$rows += [PSCustomObject]@{ Servis = 'AI Servisi (FastAPI)'; Port = $aiPort; Durum = $aiState; Detay = $aiDetail }

# 4. Frontend
$fePid = Get-ListenPid $frontendPort
$feState = 'KAPALI'
$feDetail = 'Erisilemiyor'
try {
  $r = Invoke-WebRequest -Uri "http://127.0.0.1:$frontendPort/index.html" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
  if ($r.StatusCode -eq 200 -and $r.Content -match 'HücreLab AI|Hasta Sesi') {
    $feState = 'CALISIYOR'
    $feDetail = "PID $fePid · http://127.0.0.1:$frontendPort/index.html"
  } else {
    $feState = 'CAKISMA'
    $feDetail = "PID $fePid · HücreLab AI icerigi dogrulanamadi"
  }
} catch {
  if ($fePid) {
    $feState = 'CAKISMA'
    $feDetail = "PID $fePid · index.html yanit vermiyor"
  }
}
$rows += [PSCustomObject]@{ Servis = 'Frontend (Web)'; Port = $frontendPort; Durum = $feState; Detay = $feDetail }

$rows | Format-Table -AutoSize
