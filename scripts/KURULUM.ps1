param(
  [switch]$AutoApprove,
  [switch]$CheckOnly,
  [switch]$CpuOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$logDir = Join-Path $localDir 'logs'
$configPath = Join-Path $localDir 'services.config.json'
$backendDir = Join-Path $root 'backend'
$backendEnv = Join-Path $backendDir '.env'
$aiDir = Join-Path $root 'ai_service'

if (!$CheckOnly) {
  New-Item -ItemType Directory -Path $localDir -Force | Out-Null
  New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

function Confirm-Action([string]$Question) {
  if ($AutoApprove) { return $true }
  $ans = Read-Host "$Question [E/H]"
  return ($ans -match '^[eEyY]')
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}

function Refresh-ProcessPath {
  $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $u = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:PATH = (@($m, $u) | Where-Object { $_ }) -join ';'
}

function Find-PostgresBinDir {
  if (Test-Path -LiteralPath $configPath) {
    try {
      $c = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($c.pgBinDir) {
        $resolved = if ([IO.Path]::IsPathRooted($c.pgBinDir)) { $c.pgBinDir } else { Join-Path $root $c.pgBinDir }
        if ((Test-Path -LiteralPath (Join-Path $resolved 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $resolved 'initdb.exe'))) {
          return $c.pgBinDir
        }
      }
    } catch {}
  }
  $portable = Join-Path $localDir 'pgsql\bin'
  if ((Test-Path -LiteralPath (Join-Path $portable 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $portable 'initdb.exe'))) {
    return '.local/pgsql/bin'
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

function Invoke-SafeCommand([string]$FilePath, [string]$Arguments, [int]$TimeoutMs = 10000) {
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
    if ("$($res.StdOut)$($res.StdErr)" -match '(?i)Access is denied|Erişim engellendi|Erisim engellendi|permission denied|not authorized') {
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

function Find-Python311 {
  $candidates = @()
  $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
  if ($pyLauncher) { $candidates += @{ Cmd = $pyLauncher.Source; Args = '-3.11 --version'; ExecArgs = @('-3.11'); Label = 'py -3.11' } }
  $pyCmd = Get-Command python -ErrorAction SilentlyContinue
  if ($pyCmd) { $candidates += @{ Cmd = $pyCmd.Source; Args = '--version'; ExecArgs = @(); Label = 'python' } }
  $stdPaths = @()
  if ($env:LOCALAPPDATA) { $stdPaths += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe') }
  if ($env:ProgramFiles) { $stdPaths += (Join-Path $env:ProgramFiles 'Python311\python.exe') }
  $stdPaths += 'C:\Python311\python.exe'
  foreach ($venvCfg in @((Join-Path $aiDir '.venv-cuda\pyvenv.cfg'), (Join-Path $aiDir '.venv-cpu\pyvenv.cfg'))) {
    if (Test-Path -LiteralPath $venvCfg) {
      try {
        foreach ($line in [IO.File]::ReadAllLines($venvCfg, [Text.Encoding]::UTF8)) {
          if ($line -match '^\s*home\s*=\s*(.+)$') {
            $stdPaths += (Join-Path $matches[1].Trim() 'python.exe')
          }
        }
      } catch {}
    }
  }
  $seen = @{}
  foreach ($sp in $stdPaths) {
    if ($sp -and !$seen.ContainsKey($sp.ToLowerInvariant()) -and (Test-Path -LiteralPath $sp)) {
      $seen[$sp.ToLowerInvariant()] = $true
      $candidates += @{ Cmd = $sp; Args = '--version'; ExecArgs = @(); Label = $sp }
    }
  }

  $accessDeniedDetails = @()
  foreach ($c in $candidates) {
    $r = Invoke-SafeCommand -FilePath $c.Cmd -Arguments $c.Args
    $combined = ("$($r.StdOut) $($r.StdErr)").Trim()
    if ($r.ExitCode -eq 0 -and $combined -match 'Python\s+3\.11(\.\d+)?') {
      return @{ Found = $true; AccessDenied = $false; Cmd = $c.Cmd; Args = $c.ExecArgs; Version = $combined; Detail = $c.Label }
    }
    if ($r.AccessDenied) {
      $reason = if ($r.Error) { $r.Error } else { $combined }
      $accessDeniedDetails += "$($c.Label): $reason"
    }
  }
  if ($accessDeniedDetails.Count -gt 0) {
    return @{ Found = $false; AccessDenied = $true; Cmd = $null; Args = @(); Version = $null; Detail = ($accessDeniedDetails -join ' | ') }
  }
  return @{ Found = $false; AccessDenied = $false; Cmd = $null; Args = @(); Version = $null; Detail = 'Uyumlu Python 3.11 bulunamadi' }
}

function Test-PortInUse([int]$Port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $conn) { return $true }
  } catch {}
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(800, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch { return $false } finally { $client.Dispose() }
}

function Find-FreePort([int]$StartPort, [int]$EndPort) {
  foreach ($p in $StartPort..$EndPort) {
    if (!(Test-PortInUse $p)) { return $p }
  }
  throw "$StartPort-$EndPort araliginda bos port bulunamadi."
}

Write-Host "=== 1. Sistem Gereksinimleri Kontrolu ==="

# 1a. Node.js 24+
$nodeOk = $false
if (Get-Command node -ErrorAction SilentlyContinue) {
  $nodeVer = (node -v).Trim()
  if ($nodeVer -match '^v(\d+)\.' -and [int]$matches[1] -ge 24) {
    $nodeOk = $true
    Write-Host "[OK] Node.js: $nodeVer"
  } else {
    Write-Host "[UYARI] Node.js surumu eski ($nodeVer). Node.js 24+ onerilir."
  }
} else {
  Write-Host "[EKSIK] Node.js bulunamadi."
}
if (!$nodeOk -and !$CheckOnly) {
  if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'Node.js 24 winget ile kurulsun mu?')) {
    & winget install --id OpenJS.NodeJS -e --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw 'Node.js kurulumu basarisiz. https://nodejs.org adresinden manuel kurun.' }
    Refresh-ProcessPath
  } else {
    throw 'Node.js 24+ gereklidir. https://nodejs.org adresinden kurup KURULUM.bat dosyasini yeniden calistirin.'
  }
}

# 1b. Python 3.11
$pyInfo = Find-Python311
$pyOk = [bool]$pyInfo.Found
if ($pyOk) {
  Write-Host "[OK] Python: $($pyInfo.Version) ($($pyInfo.Detail))"
} elseif ($pyInfo.AccessDenied) {
  Write-Host "[ENGEL] Python 3.11 erisim engeli (sandbox/politika kisiti) nedeniyle calistirilamadi: $($pyInfo.Detail)"
  if (!$CheckOnly) {
    throw "Python 3.11 erisim engeli nedeniyle dogrulanamadi ($($pyInfo.Detail)). Python eksik olarak varsayilmadi ve otomatik kurulum baslatilmadi; normal Windows kullanici oturumunda KURULUM.bat dosyasini yeniden calistirin."
  }
} else {
  Write-Host "[EKSIK] Python 3.11 bulunamadi."
  if (!$CheckOnly) {
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'Python 3.11 winget ile kurulsun mu?')) {
      & winget install --id Python.Python.3.11 -e --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 kurulumu basarisiz.' }
      Refresh-ProcessPath
      $pyInfo = Find-Python311
      if (!$pyInfo.Found) {
        throw 'Python 3.11 kurulumdan sonra da dogrulanamadi. Yeni bir terminal acip KURULUM.bat dosyasini yeniden calistirin.'
      }
      Write-Host "[OK] Python: $($pyInfo.Version) ($($pyInfo.Detail))"
    } else {
      throw 'Python 3.11 gereklidir. https://www.python.org/downloads/ adresinden kurup KURULUM.bat dosyasini yeniden calistirin.'
    }
  }
}

# 1c. Git (dinov3 bagimliligi icin)
$gitOk = [bool](Get-Command git -ErrorAction SilentlyContinue)
if ($gitOk) {
  Write-Host "[OK] Git: $(git --version)"
} else {
  Write-Host "[EKSIK] Git bulunamadi (dinov3 paketi icin gerekli)."
  if (!$CheckOnly) {
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'Git winget ile kurulsun mu?')) {
      & winget install --id Git.Git -e --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) { throw 'Git kurulumu basarisiz.' }
      Refresh-ProcessPath
    } else {
      throw 'Git gereklidir. https://git-scm.com/download/win adresinden kurun.'
    }
  }
}

# 1d. NVIDIA GPU / CUDA kontrolu
$aiDevice = 'cpu'
if (!$CpuOnly -and (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
  $nv = Invoke-SafeCommand -FilePath 'nvidia-smi' -Arguments '--query-gpu=name,memory.total,driver_version --format=csv,noheader'
  if ($nv.ExitCode -eq 0 -and $nv.StdOut.Trim()) {
    $aiDevice = 'cuda'
    Write-Host "[OK] NVIDIA GPU algilandi: $($nv.StdOut.Trim())"
  } else {
    Write-Host "[BILGI] NVIDIA GPU algilanamadi; AI servisi CPU modunda yapilandirilacak."
  }
} else {
  Write-Host "[BILGI] AI servisi CPU modunda yapilandirilacak."
}

# 1e. PostgreSQL araclari kontrolu
$pgBinRef = Find-PostgresBinDir
if ($pgBinRef) {
  Write-Host "[OK] PostgreSQL araclari bulundu: $pgBinRef"
} else {
  Write-Host "[EKSIK] PostgreSQL (initdb.exe / pg_ctl.exe) bulunamadi."
  if (!$CheckOnly) {
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'PostgreSQL 18 winget ile kurulsun mu?')) {
      & winget install --id PostgreSQL.PostgreSQL.18 -e --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) {
        Write-Host "[UYARI] PostgreSQL 18 winget ile kurulamadi; PostgreSQL 17 deneniyor..."
        & winget install --id PostgreSQL.PostgreSQL.17 -e --accept-package-agreements --accept-source-agreements
      }
      if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL kurulumu basarisiz. https://www.postgresql.org/download/windows/ adresinden kurun.' }
      Refresh-ProcessPath
      $pgBinRef = Find-PostgresBinDir
    } else {
      throw 'PostgreSQL 17/18 gereklidir. Resmi Windows kurulumunu yapip KURULUM.bat dosyasini yeniden calistirin.'
    }
  }
}

if ($CheckOnly) {
  if (!$nodeOk -or !$pyOk -or !$gitOk -or !$pgBinRef) {
    Write-Host "=== Kontrol modu (-CheckOnly): eksik gereksinimler bulundu. ==="
    exit 1
  }
  Write-Host "=== Kontrol modu (-CheckOnly) basarili. Degisiklik yapilmadi. ==="
  exit 0
}

Write-Host ""
Write-Host "=== 2. Izole Yapilandirma (.local/services.config.json) ve PostgreSQL ==="
$aiPythonRel = if ($aiDevice -eq 'cuda') { 'ai_service/.venv-cuda/Scripts/python.exe' } else { 'ai_service/.venv-cpu/Scripts/python.exe' }

$pgPort = 0
$backendPort = 3000
$aiPort = 8001
$frontendPort = 5500
if (Test-Path -LiteralPath $configPath) {
  try {
    $existingCfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($existingCfg.pgPort) { $pgPort = [int]$existingCfg.pgPort }
    if ($existingCfg.backendPort) { $backendPort = [int]$existingCfg.backendPort }
    if ($existingCfg.aiPort) { $aiPort = [int]$existingCfg.aiPort }
    if ($existingCfg.frontendPort) { $frontendPort = [int]$existingCfg.frontendPort }
  } catch {}
}
if ($pgPort -le 0) {
  $pgPort = Find-FreePort 5432 5449
}

$cfgObj = [ordered]@{
  pgBinDir     = if ($pgBinRef) { $pgBinRef } else { '.local/pgsql/bin' }
  pgDataDir    = '.local/pgdata'
  pgPort       = $pgPort
  backendPort  = $backendPort
  aiPort       = $aiPort
  frontendPort = $frontendPort
  aiPythonExe  = $aiPythonRel
  aiDevice     = $aiDevice
}
Write-Utf8NoBom $configPath ($cfgObj | ConvertTo-Json)
Write-Host "[OK] .local/services.config.json hazir (izole pgDataDir=.local/pgdata, pgPort=$pgPort)."

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'database\local-postgres.ps1') -Action init -Port $pgPort
if ($LASTEXITCODE -ne 0) { throw 'Izole PostgreSQL kurulumu basarisiz.' }

$envLines = [IO.File]::ReadAllLines($backendEnv, [Text.Encoding]::UTF8)
foreach ($line in $envLines) {
  if ($line -match '^PGPORT=(\d+)$') {
    $cfgObj.pgPort = [int]$matches[1]
    $pgPort = [int]$matches[1]
  }
}
Write-Utf8NoBom $configPath ($cfgObj | ConvertTo-Json)

Write-Host ""
Write-Host "=== 3. Backend (Node.js) Paketleri ve Veritabani Semasi ==="
Set-Location -LiteralPath $backendDir
$expressOk = Test-Path -LiteralPath (Join-Path $backendDir 'node_modules\express\package.json')
$pgPkgOk = Test-Path -LiteralPath (Join-Path $backendDir 'node_modules\pg\package.json')
if (!$expressOk -or !$pgPkgOk) {
  Write-Host "[..] backend npm ci calistiriliyor..."
  & npm.cmd ci
  if ($LASTEXITCODE -ne 0) { throw 'npm ci basarisiz.' }
} else {
  Write-Host "[OK] backend/node_modules dogrulandi (express, pg)."
}

Write-Host "[..] PostgreSQL sema, migrations (002..007) ve anonim demo verileri uygulaniyor..."
& npm.cmd run db:setup
if ($LASTEXITCODE -ne 0) {
  throw 'db:setup basarisiz oldu. Izole PostgreSQL baglantisini ve backend/.env dosyasini kontrol edin.'
}

Write-Host ""
Write-Host "=== 4. Python AI Sanal Ortami (CellposeDINO + CellViT · $aiDevice) ==="
$aiPyFull = Join-Path $root $aiPythonRel
$venvWorking = $false
if (Test-Path -LiteralPath $aiPyFull) {
  & $aiPyFull -c "import torch, torchvision, cellpose, fastapi, uvicorn, cv2, skimage, scipy, einops, numba, pandas, pyarrow; import cellvit.models.cell_segmentation.cellvit_256; assert ('$aiDevice' != 'cuda') or torch.cuda.is_available()" 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    $venvWorking = $true
    Write-Host "[OK] Python AI sanal ortami hazir ve dogrulandi: $aiPythonRel"
  } else {
    Write-Host "[UYARI] Mevcut Python sanal ortami eksik veya bu makineyle uyumsuz; yeniden hazirlaniyor..."
  }
}
if (!$venvWorking) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $aiDir 'setup.ps1') -Device $aiDevice
  if ($LASTEXITCODE -ne 0 -and $aiDevice -eq 'cuda') {
    Write-Host "[UYARI] CUDA kurulumu basarisiz oldu; CPU moduna geciliyor..."
    $aiDevice = 'cpu'
    $aiPythonRel = 'ai_service/.venv-cpu/Scripts/python.exe'
    $aiPyFull = Join-Path $root $aiPythonRel
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $aiDir 'setup.ps1') -Device cpu
    if ($LASTEXITCODE -ne 0) { throw 'AI servisi CPU kurulumu da basarisiz.' }
    $cfgObj.aiDevice = $aiDevice
    $cfgObj.aiPythonExe = $aiPythonRel
    Write-Utf8NoBom $configPath ($cfgObj | ConvertTo-Json)
  } elseif ($LASTEXITCODE -ne 0) {
    throw 'Python AI sanal ortam kurulumu basarisiz.'
  }
}

Write-Host ""
Write-Host "=== 5. Model Agirliklari (CellposeDINO + CellViT · SHA-256 Dogrulamali) ==="
& $aiPyFull (Join-Path $root 'scripts\setup-models.py')
if ($LASTEXITCODE -ne 0) { throw 'Model agirliklari hazirlanamadi.' }

Write-Host ""
Write-Host "=== 6. Lisansli Gercek Demo Veri Setleri ==="
Write-Host "[..] BBBC009v1 (5 DIC) ve BBBC039v1 (200 floresan) hazirlaniyor..."
& $aiPyFull (Join-Path $root 'scripts\setup-datasets.py')
if ($LASTEXITCODE -ne 0) { throw 'BBBC demo veri setleri hazirlanamadi.' }

Write-Host "[..] PanNuke H&E veri seti alt kumesi (200 ornek) hazirlaniyor..."
& $aiPyFull (Join-Path $root 'scripts\setup-he-datasets.py') pannuke --limit 200
if ($LASTEXITCODE -ne 0) {
  Write-Host "[UYARI] PanNuke 200 ornek hazirlanamadi; mevcut kurulum korunarak devam ediliyor."
}

Write-Host "[..] MoNuSeg 2018 veri seti (33 gecerli ornek) hazirlaniyor..."
& $aiPyFull (Join-Path $root 'scripts\prepare-monuseg.py')
if ($LASTEXITCODE -ne 0) {
  Write-Host "[UYARI] MoNuSeg 2018 hazirlanamadi (opsiyonel veri seti). PanNuke canli analizi calisir."
}

Write-Host "[..] CMU-1-Small-Region H&E teknik demo onizlemesi hazirlaniyor..."
& $aiPyFull (Join-Path $root 'scripts\setup-he-datasets.py') cmu
if ($LASTEXITCODE -ne 0) {
  Write-Host "[UYARI] CMU-1-Small-Region indirilemedi (opsiyonel teknik demo). PanNuke/MoNuSeg canli analizi calisir."
}

Write-Host ""
Write-Host "=== 7. Kurulum Sonu Dogrulama ==="
Set-Location -LiteralPath $root
$env:CELLPOSE_LOCAL_MODELS_PATH = Join-Path $root '.local\models\cellpose'
$env:CELLVIT_CACHE = Join-Path $root '.local\models\cellvit'
& $aiPyFull (Join-Path $root 'scripts\setup-models.py') --verify-only
if ($LASTEXITCODE -ne 0) { throw 'Model agirlik dogrulamasi basarisiz.' }

& $aiPyFull -c "import torch, cellpose, fastapi, uvicorn; import cellvit.models.cell_segmentation.cellvit_256; print('[OK] Python AI import dogrulamasi:', torch.__version__, 'cuda=', torch.cuda.is_available())"
if ($LASTEXITCODE -ne 0) { throw 'Python AI dogrulamasi basarisiz.' }

$pgBinResolved = if ([IO.Path]::IsPathRooted($cfgObj.pgBinDir)) { $cfgObj.pgBinDir } else { Join-Path $root $cfgObj.pgBinDir }
$pgPassLine = $envLines | Where-Object { $_ -match '^PGPASSWORD=(.*)$' } | Select-Object -First 1
$pgUserLine = $envLines | Where-Object { $_ -match '^PGUSER=(.*)$' } | Select-Object -First 1
$pgDbLine = $envLines | Where-Object { $_ -match '^PGDATABASE=(.*)$' } | Select-Object -First 1
$pgUser = ($pgUserLine -replace '^PGUSER=', '').Trim()
$pgDb = ($pgDbLine -replace '^PGDATABASE=', '').Trim()
$prevPgPass = $env:PGPASSWORD
try {
  $env:PGPASSWORD = ($pgPassLine -replace '^PGPASSWORD=', '').Trim()
  $tblCount = (& (Join-Path $pgBinResolved 'psql.exe') -h 127.0.0.1 -p $pgPort -U $pgUser -d $pgDb -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('kullanicilar','kullanici_oturumlari','bagli_hesaplar','hucre_analizleri','arastirma_laboratuvarlari');" 2>&1) -join ''
  if ($LASTEXITCODE -ne 0 -or $tblCount.Trim() -ne '5') {
    throw "PostgreSQL tablo dogrulamasi basarisiz (bulunan tablo: $tblCount)."
  }
  Write-Host "[OK] PostgreSQL baglantisi ve 5 ana tablo dogrulandi (port: $pgPort, db: $pgDb)."
} finally {
  $env:PGPASSWORD = $prevPgPass
}

$bbbcManifestPath = Join-Path $root '.local\datasets\manifest.json'
$pnManifestPath = Join-Path $root '.local\he-datasets\pannuke\manifest.json'
$mnManifestPath = Join-Path $root '.local\he-datasets\monuseg\manifest.json'
$cmuSvsPath = Join-Path $root '.local\he-datasets\cmu\CMU-1-Small-Region.svs'
$cmuPngPath = Join-Path $root '.local\he-preview\cmu-1-small-region-orig.png'
if (!(Test-Path -LiteralPath $bbbcManifestPath) -or !(Test-Path -LiteralPath $pnManifestPath)) { throw 'Demo veri seti manifest dosyalari eksik.' }
try {
  $bbbcObj = Get-Content -LiteralPath $bbbcManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $b09 = ($bbbcObj.datasets | Where-Object { $_.id -eq 'bbbc009v1' } | Select-Object -First 1).image_count
  $b39 = ($bbbcObj.datasets | Where-Object { $_.id -eq 'bbbc039v1' } | Select-Object -First 1).image_count
  if ($b09 -eq 5 -and $b39 -eq 200) {
    Write-Host "[OK] BBBC manifest dogrulandi: BBBC009v1=$b09/5, BBBC039v1=$b39/200."
  } else {
    Write-Host "[UYARI] BBBC ornek sayisi beklenenden farkli: BBBC009v1=$b09/5, BBBC039v1=$b39/200."
  }
} catch {
  throw 'BBBC manifest dosyasi okunamadi.'
}
try {
  $pnParsed = Get-Content -LiteralPath $pnManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $pnCount = if ($pnParsed -is [System.Array]) { $pnParsed.Length } else { 1 }
  if ($pnCount -lt 200) {
    Write-Host "[UYARI] PanNuke ornek sayisi beklenenin altinda: $pnCount/200"
  } else {
    Write-Host "[OK] PanNuke manifest dogrulandi: $pnCount/200 ornek."
  }
} catch {
  throw 'PanNuke manifest dosyasi okunamadi.'
}
if (Test-Path -LiteralPath $mnManifestPath) {
  try {
    $mnParsed = Get-Content -LiteralPath $mnManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $mnCount = if ($mnParsed -is [System.Array]) { $mnParsed.Length } else { 1 }
    if ($mnCount -eq 33) {
      Write-Host "[OK] MoNuSeg 2018 manifest dogrulandi: 33/33 ornek."
    } else {
      Write-Host "[UYARI] MoNuSeg 2018 ornek sayisi beklenenden farkli: $mnCount/33"
    }
  } catch {
    Write-Host "[UYARI] MoNuSeg 2018 manifest dosyasi okunamadi."
  }
} else {
  Write-Host "[UYARI] MoNuSeg 2018 hazir degil (opsiyonel veri seti)."
}
if ((Test-Path -LiteralPath $cmuSvsPath) -and (Test-Path -LiteralPath $cmuPngPath)) {
  Write-Host "[OK] CMU-1-Small-Region orijinal kesit onizlemesi hazir (tam kesit GeoJSON varsa kullanilir)."
} else {
  Write-Host "[UYARI] CMU-1-Small-Region hazir degil (opsiyonel teknik demo)."
}

Write-Host ""
Write-Host "=== Kurulum Basariyla Tamamlandi ==="
Write-Host "- Uygulamayi baslatmak icin : BAŞLAT.bat"
Write-Host "- Durum kontrolu icin       : DURUM.bat"
Write-Host "- Durdurmak icin            : DURDUR.bat"
Write-Host "- Yerel demo admin hesabi   : hazir (yalnizca yerel demo modu; ayrintilar README.md icinde)"
