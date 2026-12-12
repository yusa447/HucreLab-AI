param(
  [switch]$SkipTunnel,
  [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$logDir = Join-Path $localDir 'logs'
$configPath = Join-Path $localDir 'services.config.json'
$pidsPath = Join-Path $localDir 'services.pids.json'
$publicEnvPath = Join-Path $localDir 'public.env'

if (!(Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return $raw }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
}

function Read-SafeEnvValue([string]$filePath, [string]$key, [string]$defaultVal = '') {
  if (!(Test-Path $filePath)) { return $defaultVal }
  foreach ($line in (Get-Content $filePath)) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
    $idx = $trimmed.IndexOf('=')
    if ($idx -le 0) { continue }
    $k = $trimmed.Substring(0, $idx).Trim()
    if ($k -eq $key) {
      return $trimmed.Substring($idx + 1).Trim()
    }
  }
  return $defaultVal
}

if (!(Test-Path $publicEnvPath)) {
  throw "Public yapilandirma dosyasi bulunamadi: $publicEnvPath. Once 'node --env-file=.env scripts/setup-public-db.js' komutunu calistirin veya backend/.env.public.example sablonunu inceleyin."
}

$cfg = [ordered]@{
  pgBinDir     = '.local/pgsql/bin'
  pgDataDir    = '.local/pgdata'
  pgPort       = 5432
  aiPort       = 8001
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
$aiPort = [int]$cfg.aiPort
$publicPort = [int](Read-SafeEnvValue $publicEnvPath 'PUBLIC_PORT' '8080')
$publicUrl = Read-SafeEnvValue $publicEnvPath 'FRONTEND_ORIGIN' 'https://squash-thinly-cresting.ngrok-free.dev'
$ngrokExe = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'ngrok\ngrok.exe' } else { '' }
$rootRegex = [Regex]::Escape($root)

function Get-ListenPid([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Test-HttpJson([string]$Url, [int]$TimeoutSec = 3) {
  try { return Invoke-RestMethod -Uri $Url -TimeoutSec $TimeoutSec -ErrorAction Stop } catch { return $null }
}

function Get-HttpStatus([string]$Url, [string]$Method = 'GET', [hashtable]$Headers = @{}, [string]$Body = $null) {
  try {
    $params = @{
      Uri             = $Url
      Method          = $Method
      Headers         = $Headers
      UseBasicParsing = $true
      TimeoutSec      = 5
      ErrorAction     = 'Stop'
    }
    if (-not [string]::IsNullOrEmpty($Body)) {
      $params.Body = $Body
      $params.ContentType = 'application/json'
    }
    $resp = Invoke-WebRequest @params
    return [int]$resp.StatusCode
  } catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
      return [int]$_.Exception.Response.StatusCode
    }
    return 0
  }
}

function Start-Detached([string]$CommandLine, [string]$WorkingDir) {
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine               = $CommandLine
    CurrentDirectory          = $WorkingDir
    ProcessStartupInformation = $startup
  }
  if ($res.ReturnValue -ne 0) {
    throw "Bagimsiz surec baslatilamadi (WMI kod: $($res.ReturnValue))."
  }
  return [int]$res.ProcessId
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSec, [string]$Label, [string]$LogFile = '') {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 500
  }
  $logHint = if ($LogFile) { " Log: $LogFile" } else { '' }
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

$startedPids = New-Object System.Collections.Generic.List[int]
$startedPgHere = $false

function Stop-ProcessTree([int]$RootPid) {
  try {
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $RootPid" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
      Stop-ProcessTree -RootPid ([int]$child.ProcessId)
    }
  } catch {}
  try {
    $proc = Get-Process -Id $RootPid -ErrorAction SilentlyContinue
    if ($proc) { Stop-Process -Id $RootPid -Force -ErrorAction SilentlyContinue }
  } catch {}
}

function Cleanup-PartialStart {
  Write-Host "[!] Baslatma basarisiz oldu; once tunel, sonra bu oturumda baslatilan surecler temizleniyor..."
  # Once olasi ngrok tunelini kapat
  try {
    $ngList = @(Get-CimInstance Win32_Process -Filter "Name='ngrok.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -match "127\.0\.0\.1:$publicPort" })
    foreach ($ng in $ngList) { Stop-Process -Id ([int]$ng.ProcessId) -Force -ErrorAction SilentlyContinue }
  } catch {}
  foreach ($procId in $startedPids) {
    Stop-ProcessTree -RootPid $procId
  }
  if ($startedPgHere -and ($pgDataDir -match '\.local[\\/]pgdata$')) {
    $pgCtlLocal = Join-Path $pgBinDir 'pg_ctl.exe'
    if ((Test-Path $pgCtlLocal) -and (Test-Path $pgDataDir)) {
      try { & $pgCtlLocal -D $pgDataDir -m fast stop 2>&1 | Out-Null } catch {}
    }
  }
}

try {
  Write-Host "=== HücreLab AI Public Mod Baslatma ==="

  # 0. Guvenlik kapisi gecmeden acik bir ngrok tuneli varsa once kapat
  $preNgrok = @(Get-CimInstance Win32_Process -Filter "Name='ngrok.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match "127\.0\.0\.1:$publicPort" })
  if ($preNgrok.Count -gt 0) {
    Write-Host "[..] Guvenlik kontrolu oncesi mevcut ngrok tuneli kapatiliyor..."
    foreach ($pn in $preNgrok) {
      Stop-Process -Id ([int]$pn.ProcessId) -Force -ErrorAction Stop
      Start-Sleep -Milliseconds 300
      if (Get-Process -Id ([int]$pn.ProcessId) -ErrorAction SilentlyContinue) {
        throw "Mevcut ngrok sureci (PID: $($pn.ProcessId)) kapatilamadi."
      }
    }
  }

  # 1. PostgreSQL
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
      $startedPgHere = $true
      Wait-Until -TimeoutSec 20 -Label 'PostgreSQL' -LogFile $pgLog -Condition {
        & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
        ($LASTEXITCODE -eq 0) -and ($null -ne (Get-ListenPid $pgPort))
      } | Out-Null
      Write-Host "[OK] PostgreSQL ($pgPort) hazir."
    }
  } elseif ($existingPgProc -and $existingPgProc.ProcessName -eq 'postgres') {
    Write-Host "[OK] Sistem PostgreSQL servisi ($pgPort, PID: $existingPgPid) zaten calisiyor."
  } else {
    throw "PostgreSQL bulunamadi (port $pgPort). Once KURULUM.bat calistirin."
  }

  # 2. FastAPI + CellposeDINO CUDA (yalnizca yerel 127.0.0.1:8001)
  $aiLog = Join-Path $logDir 'ai.log'
  $aiHealth = Test-HttpJson "http://127.0.0.1:$aiPort/health"
  if ($aiHealth -and $aiHealth.status -eq 'ok' -and $aiHealth.model -eq 'cpdino-vitb' -and $aiHealth.device -eq $cfg.aiDevice) {
    Write-Host "[OK] FastAPI CellposeDINO ($aiPort, model: $($aiHealth.model), cihaz: $($aiHealth.device), loaded=$($aiHealth.loaded)) zaten calisiyor."
  } else {
    $existingAiPid = Get-ListenPid $aiPort
    if ($existingAiPid) {
      throw "Port $aiPort baska bir surec tarafindan kullaniliyor (PID: $existingAiPid)."
    }
    if (!(Test-Path $aiPythonExe)) {
      throw "Python sanal ortami bulunamadi: $aiPythonExe"
    }
    Write-Host "[..] FastAPI CellposeDINO ($aiPort, $($cfg.aiDevice)) baslatiliyor..."
    $aiDir = Join-Path $root 'ai_service'
    $aiCmd = "cmd.exe /c `"set CELLPOSE_DEVICE=$($cfg.aiDevice)&& `"$aiPythonExe`" -m uvicorn main:app --app-dir `"$aiDir`" --host 127.0.0.1 --port $aiPort >> `"$aiLog`" 2>&1`""
    $aiShellPid = Start-Detached -CommandLine $aiCmd -WorkingDir $aiDir
    $startedPids.Add($aiShellPid) | Out-Null
    Wait-Until -TimeoutSec 45 -Label 'FastAPI CellposeDINO' -LogFile $aiLog -Condition {
      $h = Test-HttpJson "http://127.0.0.1:$aiPort/health"
      ($null -ne $h) -and ($h.status -eq 'ok') -and ($h.model -eq 'cpdino-vitb') -and ($h.device -eq $cfg.aiDevice)
    } | Out-Null
    $newAiPid = Get-ListenPid $aiPort
    if ($newAiPid) {
      $pids['ai'] = $newAiPid
      $startedPids.Add($newAiPid) | Out-Null
    }
    Save-Pids
    $aiHealth = Test-HttpJson "http://127.0.0.1:$aiPort/health"
    Write-Host "[OK] FastAPI CellposeDINO ($aiPort, model: $($aiHealth.model), cihaz: $($aiHealth.device), loaded=$($aiHealth.loaded)) hazir."
  }

  # 3. Tek-Origin Public Gateway (127.0.0.1:8080)
  $gwLog = Join-Path $logDir 'public-gateway.log'
  $gwHealth = Test-HttpJson "http://127.0.0.1:$publicPort/api/health"
  if ($gwHealth -and $gwHealth.status -eq 'ok' -and $gwHealth.mode -eq 'public') {
    Write-Host "[OK] Public Gateway (127.0.0.1:$publicPort) zaten calisiyor."
  } else {
    $existingGwPid = Get-ListenPid $publicPort
    if ($existingGwPid) {
      throw "Port $publicPort baska bir surec tarafindan kullaniliyor (PID: $existingGwPid)."
    }
    $nodeCmdInfo = Get-Command node -ErrorAction SilentlyContinue
    if (!$nodeCmdInfo) { throw 'Node.js bulunamadi.' }
    $backendDir = Join-Path $root 'backend'
    Write-Host "[..] Public Gateway (127.0.0.1:$publicPort) baslatiliyor..."
    $gwCmd = "cmd.exe /c `"`"$($nodeCmdInfo.Source)`" --env-file=`"$publicEnvPath`" src/public-server.js >> `"$gwLog`" 2>&1`""
    $gwShellPid = Start-Detached -CommandLine $gwCmd -WorkingDir $backendDir
    $startedPids.Add($gwShellPid) | Out-Null
    Wait-Until -TimeoutSec 20 -Label 'Public Gateway' -LogFile $gwLog -Condition {
      $h = Test-HttpJson "http://127.0.0.1:$publicPort/api/health"
      ($null -ne $h) -and ($h.status -eq 'ok') -and ($h.database -eq 'connected') -and ($h.mode -eq 'public')
    } | Out-Null
    $newGwPid = Get-ListenPid $publicPort
    if ($newGwPid) {
      $pids['publicGateway'] = $newGwPid
      $startedPids.Add($newGwPid) | Out-Null
    }
    Save-Pids
    Write-Host "[OK] Public Gateway (127.0.0.1:$publicPort) hazir."
  }

  # 4. Tunel oncesi zorunlu saglik ve guvenlik kapisi
  Write-Host "[..] Tunel oncesi guvenlik ve saglik kontrolleri calistiriliyor..."

  $gwHealth = Test-HttpJson "http://127.0.0.1:$publicPort/api/health"
  if (-not ($gwHealth -and $gwHealth.status -eq 'ok' -and $gwHealth.database -eq 'connected' -and $gwHealth.mode -eq 'public')) {
    throw "Public Gateway /api/health kontrolu basarisiz."
  }

  $aiCheck = Test-HttpJson "http://127.0.0.1:$aiPort/health"
  if (-not ($aiCheck -and $aiCheck.status -eq 'ok' -and $aiCheck.model -eq 'cpdino-vitb' -and $aiCheck.device -eq $cfg.aiDevice)) {
    throw "FastAPI CellposeDINO /health kontrolu basarisiz."
  }

  $indexStatus = Get-HttpStatus "http://127.0.0.1:$publicPort/index.html"
  if ($indexStatus -ne 200) {
    throw "Public Gateway /index.html kontrolu basarisiz (HTTP $indexStatus)."
  }

  foreach ($blockedPath in @('/.env', '/backend/.env', '/ngrok.yml', '/.local/public.env', '/database/export-demo.sql')) {
    $st = Get-HttpStatus "http://127.0.0.1:$publicPort$blockedPath"
    if ($st -ne 404) {
      throw "Guvenlik kontrolu basarisiz: $blockedPath HTTP 404 yerine $st dondurdu!"
    }
  }

  $demoLoginStatus = Get-HttpStatus `
    -Url "http://127.0.0.1:$publicPort/api/auth/login" `
    -Method 'POST' `
    -Headers @{ Origin = "http://127.0.0.1:$publicPort" } `
    -Body '{"kullanici_adi":"admin","parola":"1234","adminOnly":true}'
  if ($demoLoginStatus -ne 401 -and $demoLoginStatus -ne 403) {
    throw "Guvenlik kontrolu basarisiz: demo admin girisi engellenmedi (HTTP $demoLoginStatus)!"
  }

  $unauthAdminStatus = Get-HttpStatus "http://127.0.0.1:$publicPort/api/admin/overview"
  if ($unauthAdminStatus -ne 401) {
    throw "Guvenlik kontrolu basarisiz: yetkisiz /api/admin/overview HTTP $unauthAdminStatus dondurdu!"
  }

  $evilOriginStatus = Get-HttpStatus `
    -Url "http://127.0.0.1:$publicPort/api/auth/login" `
    -Method 'POST' `
    -Headers @{ Origin = 'https://evil.example' } `
    -Body '{"kullanici_adi":"test","parola":"test123"}'
  if ($evilOriginStatus -ne 403) {
    throw "Guvenlik kontrolu basarisiz: yabanci Origin engellenmedi (HTTP $evilOriginStatus)!"
  }

  Write-Host "[OK] Tum tunel oncesi saglik ve guvenlik kontrolleri gecti."

  if ($SkipTunnel) {
    Write-Host "[OK] -SkipTunnel verildi; ngrok tuneli acilmadi."
    Write-Host "Yerel Public Gateway: http://127.0.0.1:$publicPort"
    exit 0
  }

  # 5. Ngrok HTTPS tuneli (yalnizca 127.0.0.1:8080, inspect kapali)
  if ([string]::IsNullOrWhiteSpace($ngrokExe) -or !(Test-Path $ngrokExe)) {
    throw "ngrok.exe bulunamadi (beklenen konum: %LOCALAPPDATA%\ngrok\ngrok.exe)."
  }

  $ngrokLog = Join-Path $logDir 'ngrok.log'
  $existingNgrok = Get-CimInstance Win32_Process -Filter "Name='ngrok.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match "127\.0\.0\.1:$publicPort" } |
    Select-Object -First 1

  if ($existingNgrok) {
    Write-Host "[OK] Ngrok tuneli zaten calisiyor (PID: $($existingNgrok.ProcessId))."
    $pids['ngrok'] = [int]$existingNgrok.ProcessId
    Save-Pids
  } else {
    Write-Host "[..] Ngrok HTTPS tuneli baslatiliyor (yalnizca 127.0.0.1:$publicPort, --inspect=false)..."
    $ngrokCmd = "`"$ngrokExe`" http 127.0.0.1:$publicPort --url $publicUrl --inspect=false --log `"$ngrokLog`" --log-level warn"
    $ngrokPid = Start-Detached -CommandLine $ngrokCmd -WorkingDir $root
    $startedPids.Add($ngrokPid) | Out-Null
    Start-Sleep -Seconds 3
    $alive = Get-Process -Id $ngrokPid -ErrorAction SilentlyContinue
    if (-not $alive) {
      throw "Ngrok sureci baslatildiktan sonra sonlandi. Log dosyasini kontrol edin: $ngrokLog"
    }
    $pids['ngrok'] = $ngrokPid
    Save-Pids
    Write-Host "[OK] Ngrok tuneli aktif (PID: $ngrokPid)."
  }

  Write-Host ""
  Write-Host "=== HücreLab AI Public Mod Hazir ==="
  Write-Host "Public HTTPS Adresi : $publicUrl"
  Write-Host "Yerel Gateway       : http://127.0.0.1:$publicPort (yalnizca bu port tunele acik)"
  Write-Host "Public Veritabani   : hucrelab_ai_public (demo admin kapali)"
  Write-Host "Loglar              : $logDir"

  if (-not $NoBrowser) {
    Start-Process $publicUrl | Out-Null
  }
} catch {
  Write-Host "[HATA] $($_.Exception.Message)" -ForegroundColor Red
  Cleanup-PartialStart
  exit 1
}
