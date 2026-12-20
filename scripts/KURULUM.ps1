param(
  [switch]$AutoApprove,
  [switch]$CheckOnly,
  [switch]$SkipDatasets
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

# Yerel ders demosu admin/1234 yalnizca kullanici acikca onaylarsa etkinlestirilir.
$envContent = [IO.File]::ReadAllText($backendEnv)
if ($envContent -notmatch '(?m)^SEED_DEMO_ADMIN=') {
  if (Confirm-Action 'Yerel ders demosu icin admin / 1234 hesabi etkinlestirilsin mi? (Sadece yerel demo icindir)') {
    $envContent = $envContent.TrimEnd() + "`nSEED_DEMO_ADMIN=true`n"
    [IO.File]::WriteAllText($backendEnv, $envContent)
    Write-Host "[OK] SEED_DEMO_ADMIN=true eklendi."
  } else {
    Write-Host "[BILGI] Varsayilan admin demo hesabi etkinlestirilmedi."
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
  & $aiPyFull -c "import torch, cellpose, fastapi, uvicorn; assert ('$aiDevice' != 'cuda') or torch.cuda.is_available()" 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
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
Write-Host "=== 5. CellposeDINO Model Agirligi (cpdino-vitb) Kontrolu ==="
$expectedModelSize = 343599997
$expectedModelSha = '3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F'
$modelCachePath = Join-Path $env:USERPROFILE '.cellpose\models\cpdino-vitb'
$modelOk = $false
if (Test-Path $modelCachePath) {
  $mItem = Get-Item $modelCachePath
  if ($mItem.Length -eq $expectedModelSize) {
    $mHash = (Get-FileHash -Path $modelCachePath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($mHash -eq $expectedModelSha) {
      $modelOk = $true
      Write-Host "[OK] cpdino-vitb agirligi mevcut ve SHA-256 dogrulandi ($($mItem.Length) bayt): $modelCachePath"
    } else {
      Write-Host "[UYARI] cpdino-vitb SHA-256 uyusmuyor ($mHash). Yeniden indirilmesi onerilir."
    }
  } else {
    Write-Host "[UYARI] cpdino-vitb dosya boyutu beklenenden farkli ($($mItem.Length) bayt)."
  }
} else {
  Write-Host "[BILGI] cpdino-vitb agirligi yerel onbellekte bulunamadi: $modelCachePath"
}

if (!$modelOk -and $venvWorking -and (Test-Path $aiPyFull)) {
  Write-Host "[BILGI] Kaynak: Cellpose upstream (MouseLand/cellpose / Hugging Face, yaklasik 344 MB)."
  if (Confirm-Action 'cpdino-vitb model agirligi simdi indirilip SHA-256 dogrulansin mi?') {
    $prevDev = $env:CELLPOSE_DEVICE
    try {
      $env:CELLPOSE_DEVICE = 'cpu'
      & $aiPyFull -c "import hashlib; from pathlib import Path; from cellpose import models; m = models.CellposeModel(gpu=False, pretrained_model='cpdino-vitb'); p = Path(m.pretrained_model); h = hashlib.sha256(p.read_bytes()).hexdigest().upper(); print('MODEL_PATH:', p, 'SIZE:', p.stat().st_size, 'SHA256:', h); assert h == '$expectedModelSha', 'SHA-256 mismatch'"
      if ($LASTEXITCODE -eq 0) {
        $modelOk = $true
        Write-Host "[OK] cpdino-vitb indirildi ve SHA-256 dogrulandi."
      } else {
        Write-Host "[UYARI] cpdino-vitb indirilemedi veya dogrulanamadi. Ilk analiz isteginde tekrar denenecektir."
      }
    } finally {
      $env:CELLPOSE_DEVICE = $prevDev
    }
  } else {
    Write-Host "[ATLANDI] cpdino-vitb ilk analiz isteginde otomatik indirilecektir (internet gerekir)."
  }
}

Write-Host ""
Write-Host "=== 6. CellViT WSL/Ubuntu Python Ortami (H&E Doku Analizi) ==="
$heWslReady = $false
$heWslPythonResolved = $null
$wslCmd = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (!$wslCmd) {
  Write-Host "[UYARI] WSL (wsl.exe) bulunamadi. CellViT (H&E Doku Analizi) kurulumu yapilamadi."
  Write-Host "        WSL2 ve Ubuntu kurup Windows'u yeniden baslattiktan sonra KURULUM.bat dosyasini tekrar calistirin."
} else {
  $wslProbe = (& wsl.exe -e sh -c "echo WSL_OK" 2>&1) -join ' '
  if ($LASTEXITCODE -ne 0 -or $wslProbe -notmatch 'WSL_OK') {
    Write-Host "[UYARI] WSL2/Ubuntu hazir degil veya yeniden baslatma gerektiriyor."
    Write-Host "        Cikti: $wslProbe"
    Write-Host "        CellViT testi gecmis sayilmaz. WSL2/Ubuntu hazir olunca KURULUM.bat dosyasini tekrar calistirin."
  } else {
    $shWin = Join-Path $aiDir 'setup-cellvit-wsl.sh'
    $shResolved = [IO.Path]::GetFullPath($shWin)
    if ($shResolved -match '^([A-Za-z]):[\\/](.*)$') {
      $shWsl = "/mnt/$($matches[1].ToLower())/$($matches[2].Replace('\','/'))"
    } else {
      $shWsl = $shResolved.Replace('\','/')
    }
    Write-Host "[..] WSL/Ubuntu icinde CellViT ortami dogrulaniyor/hazirlaniyor..."
    $shOut = & wsl.exe -e bash "$shWsl" 2>&1
    $shExit = $LASTEXITCODE
    foreach ($line in $shOut) { Write-Host "     $line" }
    if ($shExit -eq 0) {
      foreach ($line in $shOut) {
        if ("$line" -match '^CELLVIT_WSL_PYTHON=(.+)$') {
          $heWslPythonResolved = $matches[1].Trim()
        }
      }
      if ($heWslPythonResolved) {
        $heWslReady = $true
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
      Write-Host "[UYARI] CellViT WSL ortami kurulamadi veya CUDA dogrulanamadi (exit=$shExit)."
      Write-Host "        CellposeDINO kullanilabilir; CellViT H&E canli analizi icin WSL/CUDA ortamini tamamlayin."
    }
  }
}

$parentDir = Split-Path -Parent $root
$siblingCache = Join-Path $parentDir 'HucreLab-CellViT-Histoloji-Test\model-cache\CellViT-256-x40-AMP.pth'
$localCache = Join-Path $localDir 'cellvit-cache\CellViT-256-x40-AMP.pth'
if (Test-Path $siblingCache) {
  Write-Host "[OK] CellViT agirligi onbellekte bulundu: $siblingCache"
} elseif (Test-Path $localCache) {
  Write-Host "[OK] CellViT agirligi proje onbelleginde bulundu: $localCache"
} else {
  Write-Host "[BILGI] CellViT-256-x40-AMP.pth (~179 MB) henuz onbellekte degil; kaynak: TIO-IKIM/CellViT (ilk canli H&E analizinde indirilir)."
}

Write-Host ""
Write-Host "=== 7. Opsiyonel Veri Setleri Durumu ==="
$dsManifest = Join-Path $localDir 'datasets\manifest.json'
if (Test-Path $dsManifest) {
  Write-Host "[OK] BBBC009v1 / BBBC039v1 veri seti manifesti mevcut: .local/datasets/manifest.json"
} else {
  Write-Host "[BILGI] BBBC009v1 (5 DIC, CC0) ve BBBC039v1 (200 floresan, CC0) henuz indirilmedi."
  Write-Host "        Kaynaklar: https://data.broadinstitute.org/bbbc/BBBC009/ ve BBBC039/"
  if ($SkipDatasets) {
    Write-Host "[ATLANDI] -SkipDatasets secenegi nedeniyle BBBC indirmesi atlandi. Daha sonra: scripts\setup-datasets.py"
  } elseif ($venvWorking -and (Test-Path $aiPyFull) -and (Confirm-Action 'BBBC009v1 ve BBBC039v1 simdi indirilsin mi? (CC0 1.0, yaklasik 120 MB)')) {
    & $aiPyFull (Join-Path $root 'scripts\setup-datasets.py')
    if ($LASTEXITCODE -eq 0 -and (Test-Path $dsManifest)) {
      Write-Host "[OK] BBBC veri setleri indirildi ve manifest hazirlandi."
    } else {
      Write-Host "[UYARI] BBBC veri seti kurulumu tamamlanamadi; uygulama ornek goruntu ile calismaya devam eder."
    }
  } else {
    Write-Host "[ATLANDI] BBBC veri setleri daha sonra scripts\setup-datasets.py ile kurulabilir."
  }
}

$heDirs = @('HucreLab-PanNuke-Teknik-Test', 'HucreLab-MoNuSeg', 'HucreLab-CellViT-Histoloji-Test')
$missingHe = @()
foreach ($hd in $heDirs) {
  if (Test-Path (Join-Path $parentDir $hd)) {
    Write-Host "[OK] Opsiyonel H&E veri klasoru bulundu: ..\$hd"
  } else {
    $missingHe += $hd
  }
}
if ($missingHe.Count -gt 0) {
  Write-Host "[BILGI] Opsiyonel H&E veri klasorleri eksik: $($missingHe -join ', ')"
}

Write-Host ""
Write-Host "=== Kurulum Ozeti ==="
Write-Host "- CellposeDINO (Windows) : $(if ($venvWorking) { "HAZIR ($aiPyRef)" } else { 'EKSIK' })"
Write-Host "- CellViT (WSL/Ubuntu)   : $(if ($heWslReady) { "HAZIR ($heWslPythonResolved)" } else { 'EKSIK / DOGRULANAMADI' })"
Write-Host "- Uygulamayi baslatmak   : BASLAT.bat (veya BASLAT_YEREL.bat)"
Write-Host "- Internet modu icin     : BASLAT_INTERNET.bat (istege bagli)"
Write-Host "- Durdurmak icin         : DURDUR.bat"
Write-Host "- Durum kontrolu         : DURUM.bat"
