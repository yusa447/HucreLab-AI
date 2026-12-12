$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$configPath = Join-Path $localDir 'services.config.json'
$pidsPath = Join-Path $localDir 'services.pids.json'

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return $raw }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
}

$cfg = [ordered]@{
  pgBinDir     = '.local/pgsql/bin'
  pgDataDir    = '.local/pgdata'
  backendPort  = 3000
  aiPort       = 8001
  frontendPort = 5500
  publicPort   = 8080
}
if (Test-Path $configPath) {
  $userCfg = Get-Content $configPath -Raw | ConvertFrom-Json
  foreach ($k in @($cfg.Keys)) {
    if ($null -ne $userCfg.$k -and "$($userCfg.$k)" -ne '') { $cfg[$k] = $userCfg.$k }
  }
}

$pgBinDir = Resolve-ProjectPath $cfg.pgBinDir
$pgDataDir = Resolve-ProjectPath $cfg.pgDataDir
$rootRegex = [Regex]::Escape($root.TrimEnd('\','/')) + '(?=[\\/\"''\s]|$)'
$pids = @{}
if (Test-Path $pidsPath) {
  try {
    $loaded = Get-Content $pidsPath -Raw | ConvertFrom-Json
    foreach ($p in $loaded.PSObject.Properties) { $pids[$p.Name] = $p.Value }
  } catch {}
}

function Stop-VerifiedService([string]$Label, $SavedPid, [int]$Port, [string]$CmdPattern) {
  $targetPid = $null
  if ($SavedPid) { $targetPid = [int]$SavedPid }
  if (!$targetPid) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { $targetPid = [int]$conn.OwningProcess }
  }
  if (!$targetPid) {
    Write-Host "[--] $Label zaten calismiyor."
    return
  }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
  if (!$proc) {
    Write-Host "[--] $Label zaten durmus."
    return
  }
  # Yalnizca bu Hasta_Sesi proje kokune ait komut satiri dogrulanirsa durdur.
  if (($proc.CommandLine -match $rootRegex) -and ($proc.CommandLine -match $CmdPattern)) {
    Stop-Process -Id $targetPid -Force -ErrorAction Stop
    Start-Sleep -Milliseconds 300
    if (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) {
      throw "$Label (PID: $targetPid) durdurulamadi."
    }
    Write-Host "[OK] $Label durduruldu (PID: $targetPid)."
  } else {
    Write-Host "[ATLANDI] Port $Port uzerindeki surec (PID: $targetPid) bu Hasta Sesi projesine ait degil; dokunulmadi."
  }
}

Write-Host "=== HücreLab AI Servis Durdurma ==="

# 1. Once ngrok tunelini kapat (dis erisimi derhal kes)
$publicPort = [int]$cfg.publicPort
$ngrokProcs = @(Get-CimInstance Win32_Process -Filter "Name='ngrok.exe'" -ErrorAction SilentlyContinue |
  Where-Object { ($_.CommandLine -match "127\.0\.0\.1:$publicPort") -or ($pids['ngrok'] -and [int]$_.ProcessId -eq [int]$pids['ngrok']) })
if ($ngrokProcs.Count -gt 0) {
  foreach ($np in $ngrokProcs) {
    $npId = [int]$np.ProcessId
    Stop-Process -Id $npId -Force -ErrorAction Stop
    Start-Sleep -Milliseconds 300
    if (Get-Process -Id $npId -ErrorAction SilentlyContinue) {
      throw "Ngrok tuneli (PID: $npId) durdurulamadi."
    }
    Write-Host "[OK] Ngrok tuneli durduruldu (PID: $npId)."
  }
} else {
  Write-Host "[--] Ngrok tuneli zaten calismiyor."
}

# 2. Public Gateway (127.0.0.1:8080)
Stop-VerifiedService -Label 'Public Gateway (public-server.js)' -SavedPid $pids['publicGateway'] -Port $publicPort -CmdPattern 'src[\\/]public-server\.js'

# 3. Yerel servisler
Stop-VerifiedService -Label 'Frontend (serve-frontend.js)' -SavedPid $pids['frontend'] -Port ([int]$cfg.frontendPort) -CmdPattern 'serve-frontend\.js'
Stop-VerifiedService -Label 'Backend Express' -SavedPid $pids['backend'] -Port ([int]$cfg.backendPort) -CmdPattern 'src[\\/]server\.js'
Stop-VerifiedService -Label 'AI FastAPI' -SavedPid $pids['ai'] -Port ([int]$cfg.aiPort) -CmdPattern 'uvicorn\s+main:app'

$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
if ((Test-Path $pgCtl) -and (Test-Path $pgDataDir)) {
  if ($pgDataDir -match '\.local[\\/]pgdata$') {
    & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
      & $pgCtl -D $pgDataDir -m fast -w stop | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "PostgreSQL durdurulamadi (kod: $LASTEXITCODE)." }
      Write-Host "[OK] Tasinabilir PostgreSQL guvenli sekilde durduruldu."
    } else {
      Write-Host "[--] PostgreSQL zaten calismiyor."
    }
  } else {
    Write-Host "[ATLANDI] Sistem PostgreSQL veri dizini ($pgDataDir) paylasilan servis oldugu icin kapatilmadi."
  }
} else {
  Write-Host "[--] PostgreSQL pg_ctl veya veri klasoru bulunamadi."
}

if (Test-Path $pidsPath) { Remove-Item $pidsPath -Force -ErrorAction SilentlyContinue }
Write-Host "Durdurma islemi tamamlandi."
