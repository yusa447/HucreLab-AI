param(
  [switch]$AutoApprove,
  [switch]$CheckOnly,
  [switch]$SkipDatasets,
  [switch]$EnableDemoAdmin
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localDir = Join-Path $root '.local'
$configPath = Join-Path $localDir 'services.config.json'
$backendDir = Join-Path $root 'backend'
$backendEnv = Join-Path $backendDir '.env'
$aiDir = Join-Path $root 'ai_service'

if (!$CheckOnly -and !(Test-Path $localDir)) { New-Item -ItemType Directory -Path $localDir -Force | Out-Null }

function Confirm-Action([string]$Question) {
  if ($AutoApprove) { return $true }
  $ans = Read-Host "$Question [E/H]"
  return ($ans -match '^[eEyY]')
}

function Find-PostgresBinDir {
  if (Test-Path $configPath) {
    try {
      $c = Get-Content $configPath -Raw | ConvertFrom-Json
      if ($c.pgBinDir) {
        $resolved = if ([IO.Path]::IsPathRooted($c.pgBinDir)) { $c.pgBinDir } else { Join-Path $root $c.pgBinDir }
        if (Test-Path (Join-Path $resolved 'pg_ctl.exe')) { return $c.pgBinDir }
      }
    } catch {}
  }
  $portable = Join-Path $localDir 'pgsql\bin'
  if (Test-Path (Join-Path $portable 'pg_ctl.exe')) { return '.local/pgsql/bin' }
  $pf = if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'PostgreSQL' } else { $null }
  if ($pf -and (Test-Path $pf)) {
    $cand = Get-ChildItem $pf -Directory -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'bin' } |
      Where-Object { Test-Path (Join-Path $_ 'pg_ctl.exe') } |
      Select-Object -First 1
    if ($cand) { return $cand }
  }
  $psqlCmd = Get-Command psql.exe -ErrorAction SilentlyContinue
  if ($psqlCmd) { return (Split-Path $psqlCmd.Source -Parent) }
  return $null
}

function Find-PostgresDataDir([string]$PgBinRef) {
  if (Test-Path (Join-Path $localDir 'pgdata')) { return '.local/pgdata' }
  if ($PgBinRef -and [IO.Path]::IsPathRooted($PgBinRef)) {
    $parent = Split-Path $PgBinRef -Parent
    $sysData = Join-Path $parent 'data'
    if (Test-Path $sysData) { return $sysData }
  }
  return '.local/pgdata'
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
  } else {
    throw 'Node.js 24+ gereklidir. https://nodejs.org adresinden kurup KURULUM.bat dosyasini yeniden calistirin.'
  }
}

# 1b. Python 3.11
$pyOk = $false
if (Get-Command py -ErrorAction SilentlyContinue) {
  $pyVer = (& py -3.11 --version 2>&1) -join ''
  if ($LASTEXITCODE -eq 0 -and $pyVer -match '3\.11') {
    $pyOk = $true
    Write-Host "[OK] Python: $pyVer"
  }
}
if (!$pyOk) {
  Write-Host "[EKSIK] Python 3.11 (py -3.11) bulunamadi."
  if (!$CheckOnly) {
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'Python 3.11 winget ile kurulsun mu?')) {
      & winget install --id Python.Python.3.11 -e --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 kurulumu basarisiz.' }
    } else {
      throw 'Python 3.11 gereklidir. https://www.python.org/downloads/ adresinden kurup yeniden deneyin.'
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
    } else {
      throw 'Git gereklidir. https://git-scm.com/download/win adresinden kurun.'
    }
  }
}

# 1d. NVIDIA RTX GPU / CUDA kontrolu
$aiDevice = 'cpu'
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $gpuInfo = (& nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader 2>&1) -join ''
  if ($LASTEXITCODE -eq 0 -and $gpuInfo) {
    $aiDevice = 'cuda'
    Write-Host "[OK] NVIDIA GPU algilandi: $gpuInfo"
    Write-Host "     Kurulum sonunda PyTorch CUDA + torch.cuda.is_available() gercek olarak sinanacaktir."
  } else {
    Write-Host "[BILGI] NVIDIA GPU algilanamadi; AI servisi CPU modunda yapilandirilacak."
  }
} else {
  Write-Host "[BILGI] nvidia-smi bulunamadi; AI servisi CPU modunda yapilandirilacak."
}

# 1e. PostgreSQL kontrolu
$pgBinRef = Find-PostgresBinDir
if ($pgBinRef) {
  Write-Host "[OK] PostgreSQL bulundu: $pgBinRef"
} else {
  Write-Host "[EKSIK] PostgreSQL bulunamadi."
  if (!$CheckOnly) {
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Confirm-Action 'PostgreSQL 18 winget ile kurulsun mu?')) {
      & winget install --id PostgreSQL.PostgreSQL.18 -e --accept-package-agreements --accept-source-agreements
      if ($LASTEXITCODE -ne 0) {
        Write-Host "[UYARI] PostgreSQL 18 winget ile kurulamadi; PostgreSQL 17 deneniyor..."
        & winget install --id PostgreSQL.PostgreSQL.17 -e --accept-package-agreements --accept-source-agreements
      }
      if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL kurulumu basarisiz. https://www.postgresql.org/download/windows/ adresinden kurun.' }
      $pgBinRef = Find-PostgresBinDir
    } else {
      throw 'PostgreSQL gereklidir. Resmi Windows kurulumunu yapip KURULUM.bat dosyasini yeniden calistirin.'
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
Write-Host "=== 2. Yerel Yapilandirma (.local/services.config.json ve backend/.env) ==="
$pgDataRef = Find-PostgresDataDir $pgBinRef
$aiPythonRel = if ($aiDevice -eq 'cuda') { 'ai_service/.venv-cuda/Scripts/python.exe' } else { 'ai_service/.venv-cpu/Scripts/python.exe' }

$needConfigWrite = !(Test-Path $configPath)
if (!$needConfigWrite) {
  try {
    $existingCfg = Get-Content $configPath -Raw | ConvertFrom-Json
    $checkPg = if ([IO.Path]::IsPathRooted($existingCfg.pgBinDir)) { $existingCfg.pgBinDir } else { Join-Path $root $existingCfg.pgBinDir }
    if (!(Test-Path $checkPg)) {
      Write-Host "[UYARI] Mevcut .local/services.config.json icindeki PostgreSQL yolu gecersiz; guncelleniyor."
      $needConfigWrite = $true
    }
  } catch { $needConfigWrite = $true }
}

if ($needConfigWrite) {
  $cfgPgPort = 5432
  if (Test-Path $backendEnv) {
    $envLines = Get-Content $backendEnv -ErrorAction SilentlyContinue
    foreach ($line in $envLines) {
      if ($line -match '^\s*PGPORT\s*=\s*(\d+)\s*$') {
        $parsedPort = [int]$matches[1]
        if ($parsedPort -ge 1 -and $parsedPort -le 65535) { $cfgPgPort = $parsedPort }
        break
      }
    }
  }
  $cfgObj = [ordered]@{
    pgBinDir     = if ($pgBinRef) { $pgBinRef } else { '.local/pgsql/bin' }
    pgDataDir    = $pgDataRef
    pgPort       = $cfgPgPort
    backendPort  = 3000
    aiPort       = 8001
    frontendPort = 5500
    aiPythonExe  = $aiPythonRel
    aiDevice     = $aiDevice
  }
  ($cfgObj | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
  Write-Host "[OK] .local/services.config.json hazirlandi (pgPort: $cfgPgPort)."
} else {
  # Dis mutlak Python sanal ortami bagimliligini kaldir: daima proje ici goreli yolu kullan.
  $existingCfg = Get-Content $configPath -Raw | ConvertFrom-Json
  if ($existingCfg.aiPythonExe -and [IO.Path]::IsPathRooted($existingCfg.aiPythonExe)) {
    Write-Host "[BILGI] Dis mutlak aiPythonExe yolu proje ici ortam ile degistiriliyor: $aiPythonRel"
    $existingCfg.aiPythonExe = $aiPythonRel
    $existingCfg.aiDevice = $aiDevice
    ($existingCfg | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
  } else {
    Write-Host "[OK] Mevcut .local/services.config.json dogrulandi ve korundu."
  }
}

$portablePgCtl = Join-Path $localDir 'pgsql\bin\pg_ctl.exe'
if (!(Test-Path $backendEnv)) {
  if (Test-Path $portablePgCtl) {
    Write-Host "[..] Tasinabilir PostgreSQL baslatiliyor ve backend/.env olusturuluyor..."
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'database\local-postgres.ps1') init
    if ($LASTEXITCODE -ne 0) { throw 'Tasinabilir PostgreSQL init basarisiz.' }
  } else {
    $psqlExe = if ($pgBinRef) {
      $resolvedBin = if ([IO.Path]::IsPathRooted($pgBinRef)) { $pgBinRef } else { Join-Path $root $pgBinRef }
      Join-Path $resolvedBin 'psql.exe'
    } else { $null }
    $dbProvisioned = $false
    if ($psqlExe -and (Test-Path $psqlExe) -and (Confirm-Action 'Sistem PostgreSQL uzerinde hasta_sesi rolu ve hucrelab_ai veritabani otomatik olusturulsun mu?')) {
      $secPass = Read-Host 'PostgreSQL postgres yonetici parolasini girin' -AsSecureString
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPass)
      $pgSuperPass = try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
      $prevPgPass = $env:PGPASSWORD
      try {
        $env:PGPASSWORD = $pgSuperPass
        $roleExists = (& $psqlExe -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'hasta_sesi';" 2>&1) -join ''
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL postgres baglantisi kurulamadi.' }
        if ($roleExists.Trim() -ne '1') {
          $appPassword = [guid]::NewGuid().ToString('N')
          & $psqlExe -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE hasta_sesi LOGIN PASSWORD '$appPassword';"
          if ($LASTEXITCODE -ne 0) { throw 'hasta_sesi rolu olusturulamadi.' }
        } else {
          Write-Host "[BILGI] hasta_sesi rolu zaten mevcut; mevcut kurulumlari bozmamak icin parolasi degistirilmeyecek."
          $secApp = Read-Host 'Mevcut hasta_sesi kullanicisinin parolasini girin' -AsSecureString
          $bstrApp = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secApp)
          $appPassword = try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstrApp) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstrApp) }
        }
        $dbExists = (& $psqlExe -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'hucrelab_ai';" 2>&1) -join ''
        if ($dbExists.Trim() -ne '1') {
          & $psqlExe -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE hucrelab_ai OWNER hasta_sesi ENCODING 'UTF8';"
          if ($LASTEXITCODE -ne 0) { throw 'hucrelab_ai veritabani olusturulamadi.' }
        }
        $envText = "PGHOST=127.0.0.1`nPGPORT=5432`nPGDATABASE=hucrelab_ai`nPGUSER=hasta_sesi`nPGPASSWORD=$appPassword`nPORT=3000`nFRONTEND_ORIGIN=http://127.0.0.1:5500`nAI_SERVICE_URL=http://127.0.0.1:8001`nGEMINI_API_KEY=`n"
        [IO.File]::WriteAllText($backendEnv, $envText)
        $dbProvisioned = $true
        Write-Host "[OK] Sistem PostgreSQL'de hasta_sesi rolu, hucrelab_ai veritabani ve backend/.env hazirlandi."
      } finally {
        $env:PGPASSWORD = $prevPgPass
      }
    }
    if (!$dbProvisioned) {
      Copy-Item (Join-Path $backendDir '.env.example') $backendEnv
      Write-Host "[UYARI] backend/.env ornekten kopyalandi. Lutfen sistem PostgreSQL parolanizi backend/.env icine yazin."
    }
  }
}

# Yerel ALMS ders demosu admin/1234 yalnizca acikca secilirse etkinlestirilir (-AutoApprove tek basina acmaz).
$envContent = [IO.File]::ReadAllText($backendEnv)
if ($envContent -notmatch '(?m)^SEED_DEMO_ADMIN=') {
  $enableDemo = $false
  if ($EnableDemoAdmin) {
    $enableDemo = $true
  } elseif (!$AutoApprove) {
    $enableDemo = Confirm-Action 'Yerel ALMS ders demosu icin admin / 1234 hesabi etkinlestirilsin mi? (Varsayilan: Hayir, sadece yerel demo icindir)'
  }
  if ($enableDemo) {
    $envContent = $envContent.TrimEnd() + "`nSEED_DEMO_ADMIN=true`n"
    [IO.File]::WriteAllText($backendEnv, $envContent)
    Write-Host "[OK] SEED_DEMO_ADMIN=true eklendi (yalnizca yerel ALMS demosu)."
  } else {
    Write-Host "[BILGI] Varsayilan demo admin hesabi etkinlestirilmedi (etkinlestirmek icin -EnableDemoAdmin kullanin)."
  }
}

Write-Host ""
Write-Host "=== 3. Backend (Node.js) Bagimliliklari ve Veritabani Semasi ==="
Set-Location $backendDir
if (!(Test-Path (Join-Path $backendDir 'node_modules'))) {
  if (Confirm-Action 'Backend Node.js paketleri (npm ci) kurulsun mu?') {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci basarisiz.' }
  }
} else {
  Write-Host "[OK] backend/node_modules zaten mevcut."
}

if (Confirm-Action 'PostgreSQL sema, migration ve ornek veriler (npm run db:setup) uygulansin mi? Mevcut kayitlar korunur.') {
  if ([IO.File]::ReadAllText($backendEnv) -match 'BURAYA_YEREL_PAROLANIZI_YAZIN') {
    throw 'backend/.env icinde hala ornek parola bulunuyor. Once PostgreSQL parolanizi ve hucrelab_ai veritabanini ayarlayip KURULUM.bat dosyasini yeniden calistirin.'
  }
  & npm.cmd run db:setup
  if ($LASTEXITCODE -ne 0) {
    throw 'db:setup basarisiz oldu. PostgreSQL servisinin calistigindan ve backend/.env parolasinin dogru oldugundan emin olun.'
  }
}

Write-Host ""
Write-Host "=== 4. CellposeDINO Windows Python Ortami (ViT-B · $aiDevice) ==="
# Daima proje ici Windows sanal ortami kullanilir (dis kullanici klasorlerine bagimli degildir).
$aiPyRef = $aiPythonRel
$aiPyFull = Join-Path $root $aiPyRef
$venvWorking = $false
if (Test-Path $aiPyFull) {
  $prevEapPy = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $aiPyFull -c "import torch, cellpose, fastapi, uvicorn; assert ('$aiDevice' != 'cuda') or torch.cuda.is_available()" 2>&1 | Out-Null
    $pyCheckExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEapPy
  }
  if ($pyCheckExit -eq 0) {
    $venvWorking = $true
    Write-Host "[OK] Proje ici Windows Python AI ortami ve CUDA/paket uyumu dogrulandi: $aiPyRef"
  } else {
    Write-Host "[UYARI] Mevcut proje ici Python sanal ortami bozuk veya uyumsuz: $aiPyRef"
  }
}
if ($venvWorking -and (Test-Path $configPath)) {
  $syncCfg = Get-Content $configPath -Raw | ConvertFrom-Json
  if ($syncCfg.aiDevice -ne $aiDevice -or $syncCfg.aiPythonExe -ne $aiPyRef) {
    $syncCfg.aiDevice = $aiDevice
    $syncCfg.aiPythonExe = $aiPyRef
    ($syncCfg | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
  }
}
if (!$venvWorking) {
  $ptSource = if ($aiDevice -eq 'cuda') { 'https://download.pytorch.org/whl/cu128' } else { 'https://download.pytorch.org/whl/cpu' }
  Write-Host "[BILGI] Kaynaklar: PyTorch ($ptSource), Cellpose (MouseLand/cellpose) ve DINOv3 (PyPI/GitHub)."
  if (Confirm-Action "Proje ici Python AI ortami ($aiDevice) kurulsun mu? (PyTorch + CellposeDINO birkac GB indirebilir)") {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $aiDir 'setup.ps1') -Device $aiDevice
    if ($LASTEXITCODE -ne 0 -and $aiDevice -eq 'cuda') {
      Write-Host "[UYARI] CUDA ortami kurulamadi veya GPU uyumlu degil; otomatik olarak CPU moduna geciliyor..."
      $aiDevice = 'cpu'
      $aiPythonRel = 'ai_service/.venv-cpu/Scripts/python.exe'
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $aiDir 'setup.ps1') -Device cpu
      if ($LASTEXITCODE -ne 0) { throw 'AI servisi CPU kurulumu da basarisiz.' }
      Write-Host "[OK] AI servisi CPU fallback modunda hazirlandi."
    } elseif ($LASTEXITCODE -ne 0) {
      throw 'AI servisi kurulumu basarisiz.'
    }
    $aiPyRef = $aiPythonRel
    $aiPyFull = Join-Path $root $aiPythonRel
    $venvWorking = $true
    if (Test-Path $configPath) {
      $updCfg = Get-Content $configPath -Raw | ConvertFrom-Json
      $updCfg.aiDevice = $aiDevice
      $updCfg.aiPythonExe = $aiPythonRel
      ($updCfg | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
    }
    Write-Host "[OK] Proje ici CellposeDINO ortami hazirlandi ($aiDevice): $aiPythonRel"
  } else {
    Write-Host "[ATLANDI] AI ortami daha sonra ai_service\setup.ps1 ile kurulabilir."
  }
}

Write-Host ""
Write-Host "=== 5. Model Agirliklari (cpdino-vitb ve CellViT-256-x40-AMP.pth) ==="
$cellposeModelOk = $false
$cellvitModelOk = $false
$modelsScript = Join-Path $root 'scripts\setup-models-and-data.py'
$setupPy = if ($venvWorking -and (Test-Path $aiPyFull)) { $aiPyFull } elseif (Get-Command py -ErrorAction SilentlyContinue) { 'py' } else { $null }
if ($setupPy -and (Test-Path $modelsScript)) {
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    if ($setupPy -eq 'py') {
      $mOut = & py -3.11 $modelsScript models 2>&1
    } else {
      $mOut = & $setupPy $modelsScript models 2>&1
    }
    $mExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  foreach ($line in $mOut) {
    Write-Host "     $line"
    if ("$line" -match '^MODELS_JSON=(.+)$') {
      try {
        $mJson = $matches[1] | ConvertFrom-Json
        $cellposeModelOk = [bool]$mJson.cellpose.ok
        $cellvitModelOk = [bool]$mJson.cellvit.ok
      } catch {}
    }
  }
  if ($mExit -ne 0) {
    Write-Host "[UYARI] Bir veya daha fazla model agirligi indirilemedi/dogrulanamadi. Eksik dosyalar hazir sayilmaz."
  }
} else {
  Write-Host "[UYARI] Python veya scripts\setup-models-and-data.py bulunamadi; model agirliklari dogrulanamadi."
}

Write-Host ""
Write-Host "=== 6. CellViT WSL/Ubuntu Python Ortami (H&E Doku Analizi) ==="
$heWslVenvOk = $false
$heWslPythonResolved = $null
$wslCmd = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (!$wslCmd) {
  Write-Host "[EKSIK ON KOSUL] WSL (wsl.exe) bulunamadi."
  Write-Host "                 Cozum: Yonetici PowerShell'de 'wsl --install -d Ubuntu-24.04' calistirip bilgisayari yeniden baslatin."
} else {
  $distroRaw = (& wsl.exe -l -q 2>&1)
  $distroList = @($distroRaw | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ -and $_ -notmatch '^docker-desktop' })
  if ($LASTEXITCODE -ne 0 -or $distroList.Count -eq 0) {
    Write-Host "[EKSIK ON KOSUL] WSL kurulu ancak Ubuntu/Linux dagitimi bulunamadi."
    Write-Host "                 Cozum: 'wsl --install -d Ubuntu-24.04' ile Ubuntu kurup Windows'u yeniden baslatin."
  } else {
    $hasUbuntu = @($distroList | Where-Object { $_ -match 'Ubuntu' }).Count -gt 0
    Write-Host "[OK] WSL dagitimi algilandi: $($distroList -join ', ')"
    if (!$hasUbuntu) {
      Write-Host "[BILGI] Ubuntu disinda bir Linux dagitimi bulundu; varsayilan WSL dagitimi kullanilacak."
    }
    $wslProbe = (& wsl.exe -e sh -c "echo WSL_OK" 2>&1) -join ' '
    if ($LASTEXITCODE -ne 0 -or $wslProbe -notmatch 'WSL_OK') {
      Write-Host "[EKSIK ON KOSUL] WSL2/Ubuntu su an baslatilamiyor veya yeniden baslatma gerektiriyor."
      Write-Host "                 Cikti: $wslProbe"
    } else {
      $shWin = Join-Path $aiDir 'setup-cellvit-wsl.sh'
      $shResolved = [IO.Path]::GetFullPath($shWin)
      if ($shResolved -match '^([A-Za-z]):[\\/](.*)$') {
        $shWsl = "/mnt/$($matches[1].ToLower())/$($matches[2].Replace('\','/'))"
      } else {
        $shWsl = $shResolved.Replace('\','/')
      }
      Write-Host "[..] WSL/Ubuntu icinde CellViT ortami dogrulaniyor/hazirlaniyor..."
      $shLf = ([IO.File]::ReadAllText($shWin) -replace "`r`n", "`n" -replace "`r", "`n")
      $shB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($shLf))
      $prevWslEnv = $env:WSLENV
      $prevEap = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        if ($env:CELLVIT_VENV_DIR) {
          $env:WSLENV = if ($prevWslEnv) { "${prevWslEnv}:CELLVIT_VENV_DIR/u" } else { "CELLVIT_VENV_DIR/u" }
        }
        $shOut = & wsl.exe -e bash -c "echo $shB64 | base64 -d | bash" 2>&1
        $shExit = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
        $env:WSLENV = $prevWslEnv
      }
      foreach ($line in $shOut) { Write-Host "     $line" }
      if ($shExit -eq 0) {
        foreach ($line in $shOut) {
          if ("$line" -match '^CELLVIT_WSL_PYTHON=(.+)$') {
            $heWslPythonResolved = $matches[1].Trim()
          }
        }
        if ($heWslPythonResolved) {
          $heWslVenvOk = $true
          if (Test-Path $configPath) {
            $wCfg = Get-Content $configPath -Raw | ConvertFrom-Json
            if ($wCfg.PSObject.Properties['heWslPython']) {
              $wCfg.heWslPython = $heWslPythonResolved
            } else {
              $wCfg | Add-Member -NotePropertyName 'heWslPython' -NotePropertyValue $heWslPythonResolved
            }
            ($wCfg | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
          }
          Write-Host "[OK] CellViT WSL Python ortami kaydedildi: $heWslPythonResolved"
        } else {
          Write-Host "[UYARI] CellViT WSL betigi basarili dondu ancak Python yolu alinamadi."
        }
      } else {
        Write-Host "[EKSIK ON KOSUL] CellViT WSL ortami kurulamadi veya WSL CUDA dogrulanamadi (exit=$shExit)."
        Write-Host "                 Yukaridaki [HATA] satirindaki eksik on kosulu (python3-venv veya NVIDIA WSL CUDA) giderin."
      }
    }
  }
}

$heFullyReady = $heWslVenvOk -and $cellvitModelOk
if ($heWslVenvOk -and !$cellvitModelOk) {
  Write-Host "[UYARI] CellViT Python paketleri kurulu ancak CellViT-256-x40-AMP.pth agirligi hazir degil; model HAZIR sayilmiyor."
}

Write-Host ""
Write-Host "=== 7. Demo Veri Setleri (.local/datasets ve .local/he-datasets) ==="
$bbbcOk = $false
$pnCount = 0
$mnCount = 0
$cmuCount = 0
$dsManifest = Join-Path $localDir 'datasets\manifest.json'
if ($SkipDatasets) {
  Write-Host "[ATLANDI] -SkipDatasets secenegi nedeniyle veri seti hazirligi atlandi."
  if (Test-Path $dsManifest) { $bbbcOk = $true }
  $pnM = Join-Path $localDir 'he-datasets\pannuke\manifest.json'
  $mnM = Join-Path $localDir 'he-datasets\monuseg\manifest.json'
  $cmuP = Join-Path $localDir 'he-preview\cmu-1-small-region-orig.png'
  if (Test-Path $pnM) { try { $pnCount = (Get-Content $pnM -Raw | ConvertFrom-Json).Count } catch {} }
  if (Test-Path $mnM) { try { $mnCount = (Get-Content $mnM -Raw | ConvertFrom-Json).Count } catch {} }
  if (Test-Path $cmuP) { $cmuCount = 1 }
} elseif ($venvWorking -and (Test-Path $aiPyFull)) {
  # 7a. BBBC009v1 (5 DIC) + BBBC039v1 (200 floresan)
  if (Test-Path $dsManifest) {
    $bbbcOk = $true
    Write-Host "[OK] BBBC009v1 / BBBC039v1 manifesti zaten hazir: .local/datasets/manifest.json"
  } else {
    Write-Host "[..] BBBC009v1 ve BBBC039v1 hazirlaniyor (Broad Institute, CC0 1.0)..."
    & $aiPyFull (Join-Path $root 'scripts\setup-datasets.py')
    if ($LASTEXITCODE -eq 0 -and (Test-Path $dsManifest)) {
      $bbbcOk = $true
      Write-Host "[OK] BBBC veri setleri hazirlandi: .local/datasets/"
    } else {
      Write-Host "[UYARI] BBBC veri setleri hazirlanamadi; uygulama gomulu ornek goruntu ile calismaya devam eder."
    }
  }

  # 7b. PanNuke parquet okuma icin polars (yalnizca eksikse kurulur)
  $prevEapPolars = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $aiPyFull -c "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('polars') else 1)" 2>&1 | Out-Null
    $hasPolars = ($LASTEXITCODE -eq 0)
  } finally {
    $ErrorActionPreference = $prevEapPolars
  }
  if (!$hasPolars) {
    Write-Host "[..] PanNuke veri hazirligi icin polars paketi kuruluyor (PyPI)..."
    & $aiPyFull -m pip install "polars>=1.0"
    if ($LASTEXITCODE -ne 0) {
      Write-Host "[UYARI] polars kurulamadi; PanNuke katalogu indirilemeyebilir."
    }
  }

  # 7c. H&E veri setleri (PanNuke 200, MoNuSeg 33, best-effort CMU)
  Write-Host "[..] H&E veri setleri (.local/he-datasets) hazirlaniyor/dogrulaniyor..."
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $heOut = & $aiPyFull $modelsScript he-datasets 2>&1
  } finally {
    $ErrorActionPreference = $prevEap
  }
  foreach ($line in $heOut) {
    Write-Host "     $line"
    if ("$line" -match '^HE_DATASETS_JSON=(.+)$') {
      try {
        $hJson = $matches[1] | ConvertFrom-Json
        $pnCount = [int]$hJson.pannuke
        $mnCount = [int]$hJson.monuseg
        $cmuCount = [int]$hJson.cmu
      } catch {}
    }
  }
} else {
  Write-Host "[UYARI] Windows Python AI ortami hazir olmadigi icin veri setleri indirilemedi."
}

Write-Host ""
Write-Host "=== Kurulum Ozeti ==="
Write-Host "- CellposeDINO (Windows) : $(if ($venvWorking -and $cellposeModelOk) { "HAZIR ($aiPyRef + .local/models/cellpose/cpdino-vitb)" } elseif ($venvWorking) { 'ORTAM HAZIR, AGIRLIK EKSIK' } else { 'EKSIK' })"
Write-Host "- CellViT (WSL/Ubuntu)   : $(if ($heFullyReady) { "HAZIR ($heWslPythonResolved + .local/models/cellvit/CellViT-256-x40-AMP.pth)" } elseif ($heWslVenvOk) { 'ORTAM HAZIR, AGIRLIK EKSIK' } else { 'EKSIK / ON KOSUL GEREKLI' })"
Write-Host "- Veri Setleri (.local)  : BBBC=$(if($bbbcOk){'HAZIR'}else{'EKSIK'}) | PanNuke=$pnCount | MoNuSeg=$mnCount | CMU=$cmuCount"
Write-Host "- Uygulamayi baslatmak   : BASLAT.bat (veya BASLAT_YEREL.bat)"
Write-Host "- Internet modu icin     : BASLAT_INTERNET.bat (istege bagli)"
Write-Host "- Durdurmak icin         : DURDUR.bat"
Write-Host "- Durum kontrolu         : DURUM.bat"
