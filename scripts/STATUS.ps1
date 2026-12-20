$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$rootNorm = [IO.Path]::GetFullPath($root).TrimEnd('\', '/')
$expectedPgDataDir = [IO.Path]::GetFullPath((Join-Path $rootNorm '.local\pgdata')).TrimEnd('\', '/')
$localDir = Join-Path $root '.local'
$configPath = Join-Path $localDir 'services.config.json'

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return [IO.Path]::GetFullPath($raw) }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
}

function Invoke-SafeProcess([string]$FilePath, [string]$Arguments, [int]$TimeoutMs = 5000) {
  $res = @{ ExitCode = -1; StdOut = ''; StdErr = ''; AccessDenied = $false; Error = $null }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = $Arguments
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  try {
    if (!$proc.Start()) {
      $res.Error = 'Surec baslatilamadi'
      return $res
    }
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()
    if (!$proc.WaitForExit($TimeoutMs)) {
      try { $proc.Kill() } catch {}
      $res.Error = 'Zaman asimi'
      return $res
    }
    $res.ExitCode = $proc.ExitCode
    $res.StdOut = $outTask.Result
    $res.StdErr = $errTask.Result
    if ("$($res.StdOut)$($res.StdErr)" -match '(?i)Access is denied|Erişim engellendi|Erisim engellendi|permission denied') {
      $res.AccessDenied = $true
    }
  } catch [System.ComponentModel.Win32Exception] {
    $res.Error = $_.Exception.Message
    if ($_.Exception.NativeErrorCode -in @(5, 1260)) { $res.AccessDenied = $true }
  } catch [System.UnauthorizedAccessException] {
    $res.Error = $_.Exception.Message
    $res.AccessDenied = $true
  } catch {
    $res.Error = $_.Exception.Message
  } finally {
    $proc.Dispose()
  }
  return $res
}

function Test-TcpPort([int]$Port, [int]$TimeoutMs = 1200) {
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

function Get-PortProbe([int]$Port) {
  $probe = @{ Pid = $null; TcpOpen = (Test-TcpPort $Port); CimAvailable = $true }
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($conn) { $probe.Pid = [int]$conn.OwningProcess }
  } catch {
    $msg = "$($_.Exception.Message)"
    if ($msg -notmatch 'No .*MSFT_NetTCPConnection') {
      $probe.CimAvailable = $false
    }
  }
  return $probe
}

function Format-PidTag($Probe) {
  if ($Probe.Pid) { return "PID $($Probe.Pid)" }
  if (!$Probe.CimAvailable) { return 'PID dogrulanamadi (CIM kisitli)' }
  return 'PID -'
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

$rows = @()

# 1. PostgreSQL (CIM bagimsiz: pg_ctl + pg_isready + TcpClient + postmaster.pid)
$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
$pgIsReady = Join-Path $pgBinDir 'pg_isready.exe'
$pgDataNorm = if ($pgDataDir) { [IO.Path]::GetFullPath($pgDataDir).TrimEnd('\', '/') } else { '' }
$isIsolated = ($pgDataNorm -ieq $expectedPgDataDir)
$pgProbe = Get-PortProbe $pgPort
$pgState = 'KAPALI'
$pgDetail = 'Port dinlenmiyor'
$pgReadyOk = $false
if (Test-Path -LiteralPath $pgIsReady) {
  $rdy = Invoke-SafeProcess -FilePath $pgIsReady -Arguments "-h 127.0.0.1 -p $pgPort -t 2"
  if ($rdy.ExitCode -eq 0) { $pgReadyOk = $true }
}

if ($isIsolated -and (Test-Path -LiteralPath $pgCtl) -and (Test-Path -LiteralPath (Join-Path $pgDataDir 'PG_VERSION'))) {
  $ctl = Invoke-SafeProcess -FilePath $pgCtl -Arguments "-D `"$pgDataDir`" status"
  $pmPid = $null
  $pmPidFile = Join-Path $pgDataDir 'postmaster.pid'
  if (Test-Path -LiteralPath $pmPidFile) {
    try {
      $firstLine = (Get-Content -LiteralPath $pmPidFile -TotalCount 1 -ErrorAction Stop).Trim()
      $parsedPm = 0
      if ([int]::TryParse($firstLine, [ref]$parsedPm) -and $parsedPm -gt 0) { $pmPid = $parsedPm }
    } catch {}
  }
  $effPid = if ($pgProbe.Pid) { "PID $($pgProbe.Pid)" } elseif ($pmPid) { "PID $pmPid" } else { (Format-PidTag $pgProbe) }

  if ($ctl.ExitCode -eq 0 -and ($pgProbe.TcpOpen -or $pgReadyOk)) {
    $pgState = 'CALISIYOR'
    $pgDetail = "$effPid · izole kume (.local/pgdata)"
  } elseif ($ctl.AccessDenied -or $null -ne $ctl.Error) {
    if ($pgProbe.TcpOpen -or $pgReadyOk) {
      $pgState = 'DOGRULANAMADI'
      $pgDetail = "Port $pgPort acik; pg_ctl durumu kisitli ortamda dogrulanamadi"
    } else {
      $pgState = 'DOGRULANAMADI'
      $pgDetail = 'Durum kisitli CIM/erisim ortaminda dogrulanamadi'
    }
  } elseif ($ctl.ExitCode -eq 0) {
    $pgState = 'DOGRULANAMADI'
    $pgDetail = "$effPid · pg_ctl calisiyor dedi ancak port dogrulanamadi"
  } elseif ($pgProbe.Pid) {
    $pgState = 'CAKISMA'
    $pgDetail = "Portta baska surec (PID $($pgProbe.Pid))"
  } elseif ($pgProbe.TcpOpen -or $pgReadyOk) {
    $pgState = if (!$pgProbe.CimAvailable) { 'DOGRULANAMADI' } else { 'CAKISMA' }
    $pgDetail = if (!$pgProbe.CimAvailable) { "Port $pgPort acik ancak surec sahipligi dogrulanamadi (CIM kisitli)" } else { "Port $pgPort baska surec tarafindan dinleniyor" }
  }
} elseif ($pgProbe.Pid) {
  $pgProc = Get-Process -Id $pgProbe.Pid -ErrorAction SilentlyContinue
  if ($pgProc -and $pgProc.ProcessName -eq 'postgres') {
    $pgState = 'HARICI (IZOLE DEGIL)'
    $pgDetail = "PID $($pgProbe.Pid) (sistem servisi; .local/pgdata yok)"
  } else {
    $pgState = 'CAKISMA'
    $pgDetail = "Portta baska surec (PID $($pgProbe.Pid))"
  }
} elseif ($pgProbe.TcpOpen -or $pgReadyOk) {
  $pgState = 'DOGRULANAMADI'
  $pgDetail = "Port $pgPort acik ancak surec sahipligi dogrulanamadi (CIM kisitli)"
} elseif (!$pgProbe.CimAvailable) {
  $pgState = 'KAPALI'
  $pgDetail = 'Port dinlenmiyor (CIM kisitli)'
}
$rows += [PSCustomObject]@{ Bilesen = 'PostgreSQL'; Port = "$pgPort"; Durum = $pgState; Detay = $pgDetail }

# 2. Node.js / Express
$beProbe = Get-PortProbe $backendPort
$beState = 'KAPALI'
$beDetail = 'Erisilemiyor'
try {
  $h = Invoke-RestMethod -Uri "http://127.0.0.1:$backendPort/api/health" -TimeoutSec 3 -ErrorAction Stop
  if ($h.status -eq 'ok' -and $h.database -eq 'connected') {
    $beState = 'CALISIYOR'
    $beDetail = "$(Format-PidTag $beProbe) · DB: $($h.database)"
  } else {
    $beState = 'BEKLENMEYEN'
    $beDetail = "$(Format-PidTag $beProbe) · gecersiz yanit"
  }
} catch {
  if ($beProbe.Pid -or $beProbe.TcpOpen) {
    $beState = 'HATA'
    $beDetail = "$(Format-PidTag $beProbe) · /api/health basarisiz"
  }
}
$rows += [PSCustomObject]@{ Bilesen = 'Node.js / Express'; Port = "$backendPort"; Durum = $beState; Detay = $beDetail }

# 3. FastAPI
$aiProbe = Get-PortProbe $aiPort
$aiState = 'KAPALI'
$aiDetail = 'Erisilemiyor'
$aiHealth = $null
try {
  $aiHealth = Invoke-RestMethod -Uri "http://127.0.0.1:$aiPort/health" -TimeoutSec 3 -ErrorAction Stop
  if ($aiHealth.status -eq 'ok' -and $aiHealth.model -eq 'cpdino-vitb') {
    $aiState = 'CALISIYOR'
    $aiDetail = "$(Format-PidTag $aiProbe) · cihaz=$($aiHealth.device) · loaded=$($aiHealth.loaded)"
  } else {
    $aiState = 'CAKISMA'
    $aiDetail = "$(Format-PidTag $aiProbe) · beklenen yanit yok"
  }
} catch {
  if ($aiProbe.Pid -or $aiProbe.TcpOpen) {
    $aiState = 'CAKISMA'
    $aiDetail = "$(Format-PidTag $aiProbe) · /health yanit vermiyor"
  }
}
$rows += [PSCustomObject]@{ Bilesen = 'FastAPI'; Port = "$aiPort"; Durum = $aiState; Detay = $aiDetail }

# 4. Frontend
$feProbe = Get-PortProbe $frontendPort
$feState = 'KAPALI'
$feDetail = 'Erisilemiyor'
try {
  $r = Invoke-WebRequest -Uri "http://127.0.0.1:$frontendPort/index.html" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
  if ($r.StatusCode -eq 200 -and $r.Content -match 'HücreLab AI|HucreLab AI') {
    $feState = 'CALISIYOR'
    $feDetail = "$(Format-PidTag $feProbe) · http://127.0.0.1:$frontendPort/index.html"
  } else {
    $feState = 'CAKISMA'
    $feDetail = "$(Format-PidTag $feProbe) · icerik dogrulanamadi"
  }
} catch {
  if ($feProbe.Pid -or $feProbe.TcpOpen) {
    $feState = 'CAKISMA'
    $feDetail = "$(Format-PidTag $feProbe) · yanit vermiyor"
  }
}
$rows += [PSCustomObject]@{ Bilesen = 'Frontend'; Port = "$frontendPort"; Durum = $feState; Detay = $feDetail }

# 5. CUDA / CPU
$hwState = 'CPU'
$hwDetail = "Yapilandirilan: $($cfg.aiDevice) · Cekirdek: $([Environment]::ProcessorCount)"
if ($aiHealth) {
  if ($aiHealth.cuda_available -and $aiHealth.device -eq 'cuda') {
    $hwState = 'CUDA HAZIR'
    $hwDetail = "$($aiHealth.gpu_name) ($($aiHealth.vram_total_gb) GB VRAM)"
  } elseif ($aiHealth.cuda_available) {
    $hwState = 'CPU (GPU MEVCUT)'
    $hwDetail = "Aktif: CPU · GPU: $($aiHealth.gpu_name)"
  } else {
    $hwState = 'CPU'
    $hwDetail = "Aktif: CPU ($($aiHealth.cpu_cores) cekirdek)"
  }
} elseif (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $nv = Invoke-SafeProcess -FilePath 'nvidia-smi' -Arguments '--query-gpu=name,memory.total --format=csv,noheader'
  if ($nv.ExitCode -eq 0 -and $nv.StdOut.Trim()) {
    $hwState = 'GPU ALGILANDI'
    $hwDetail = "$($nv.StdOut.Trim()) (servis kapali)"
  }
}
$rows += [PSCustomObject]@{ Bilesen = 'CUDA / CPU'; Port = '-'; Durum = $hwState; Detay = $hwDetail }

# 6 & 7. CellposeDINO & CellViT
$cpState = 'EKSIK'
$cpDetail = '.local/models/cellpose/cpdino-vitb bulunamadi'
$cvState = 'EKSIK'
$cvDetail = '.local/models/cellvit/CellViT-256-x40-AMP.pth bulunamadi'
if (Test-Path -LiteralPath $aiPythonExe) {
  try {
    $modelJson = (& $aiPythonExe (Join-Path $root 'scripts\setup-models.py') --verify-only --json 2>$null) -join ''
    $mObj = $modelJson | ConvertFrom-Json
    if ($mObj.cellpose.ok) {
      $cpState = 'HAZIR'
      $cpDetail = "SHA-256 OK ($([math]::Round($mObj.cellpose.size / 1MB, 1)) MB) · FastAPI loaded=$($aiHealth.loaded)"
    } else {
      $cpState = 'EKSIK/HATALI'
      $cpDetail = $mObj.cellpose.detail
    }
    $cvImportOk = $false
    $cvImp = Invoke-SafeProcess -FilePath $aiPythonExe -Arguments '-c "import cellvit.models.cell_segmentation.cellvit_256"' -TimeoutMs 15000
    if ($cvImp.ExitCode -eq 0) { $cvImportOk = $true }
    $pnManifest = Join-Path $root '.local\he-datasets\pannuke\manifest.json'
    $pnCount = 0
    if (Test-Path -LiteralPath $pnManifest) {
      try {
        $pnParsed = Get-Content -LiteralPath $pnManifest -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $pnParsed) {
          $pnCount = if ($pnParsed -is [System.Array]) { $pnParsed.Length } else { 1 }
        }
      } catch {}
    }
    $mnManifest = Join-Path $root '.local\he-datasets\monuseg\manifest.json'
    $mnCount = 0
    if (Test-Path -LiteralPath $mnManifest) {
      try {
        $mnParsed = Get-Content -LiteralPath $mnManifest -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $mnParsed) {
          $mnCount = if ($mnParsed -is [System.Array]) { $mnParsed.Length } else { 1 }
        }
      } catch {}
    }
    $cmuPng = Join-Path $root '.local\he-preview\cmu-1-small-region-orig.png'
    $cmuGeo = Join-Path $root '.local\he-datasets\cmu\cikti\CMU-1-Small-Region\cells.geojson'
    $cmuLabel = if (Test-Path -LiteralPath $cmuPng) {
      if (Test-Path -LiteralPath $cmuGeo) { 'CMU: hazir' } else { 'CMU: orijinal hazir (GeoJSON yok)' }
    } else { 'CMU: eksik' }
    if ($mObj.cellvit.ok -and $cvImportOk) {
      $cvState = 'HAZIR'
      $cvDetail = "SHA-256 OK ($([math]::Round($mObj.cellvit.size / 1MB, 1)) MB) · $pnCount PanNuke, $mnCount MoNuSeg, $cmuLabel"
    } elseif ($mObj.cellvit.ok) {
      $cvState = 'PAKET EKSIK'
      $cvDetail = 'Agirlik OK ancak cellvit Python modulu import edilemedi'
    } else {
      $cvState = 'EKSIK/HATALI'
      $cvDetail = $mObj.cellvit.detail
    }
  } catch {
    $cpDetail = 'Model dogrulama betigi calistirilamadi'
    $cvDetail = 'Model dogrulama betigi calistirilamadi'
  }
} else {
  $cpDetail = 'Python AI sanal ortami henuz kurulmamis'
  $cvDetail = 'Python AI sanal ortami henuz kurulmamis'
}
$rows += [PSCustomObject]@{ Bilesen = 'CellposeDINO'; Port = '-'; Durum = $cpState; Detay = $cpDetail }
$rows += [PSCustomObject]@{ Bilesen = 'CellViT'; Port = '-'; Durum = $cvState; Detay = $cvDetail }

$rows | Format-Table -AutoSize
