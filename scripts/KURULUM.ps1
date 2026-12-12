param(
  [switch]$AutoApprove,
  [switch]$CheckOnly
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
  $cfgObj = [ordered]@{
    pgBinDir     = if ($pgBinRef) { $pgBinRef } else { '.local/pgsql/bin' }
    pgDataDir    = $pgDataRef
    pgPort       = 5432
    backendPort  = 3000
    aiPort       = 8001
    frontendPort = 5500
    aiPythonExe  = $aiPythonRel
    aiDevice     = $aiDevice
  }
  ($cfgObj | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
  Write-Host "[OK] .local/services.config.json hazirlandi."
} else {
  Write-Host "[OK] Mevcut .local/services.config.json dogrulandi ve korundu."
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
Write-Host "=== 4. Python AI Servisi (CellposeDINO ViT-B · $aiDevice) ==="
$aiPyRef = $aiPythonRel
if (Test-Path $configPath) {
  try {
    $cAi = Get-Content $configPath -Raw | ConvertFrom-Json
    if ($cAi.aiPythonExe) { $aiPyRef = $cAi.aiPythonExe }
  } catch {}
}
$aiPyFull = if ([IO.Path]::IsPathRooted($aiPyRef)) { $aiPyRef } else { Join-Path $root $aiPyRef }
$venvWorking = $false
if (Test-Path $aiPyFull) {
  & $aiPyFull -c "import torch, cellpose, fastapi, uvicorn; assert ('$aiDevice' != 'cuda') or torch.cuda.is_available()" 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    $venvWorking = $true
    Write-Host "[OK] Python AI sanal ortami ve CUDA/paket uyumu dogrulandi: $aiPyRef"
  } else {
    Write-Host "[UYARI] Mevcut Python sanal ortami bozuk veya bu makineyle uyumsuz: $aiPyRef"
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
  if (Confirm-Action "Python AI ortami ($aiDevice) kurulsun mu? (PyTorch + CellposeDINO birkac GB indirebilir)") {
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
    if (Test-Path $configPath) {
      $updCfg = Get-Content $configPath -Raw | ConvertFrom-Json
      $updCfg.aiDevice = $aiDevice
      $updCfg.aiPythonExe = $aiPythonRel
      ($updCfg | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8
    }
  } else {
    Write-Host "[ATLANDI] AI ortami daha sonra ai_service\setup.ps1 ile kurulabilir."
  }
}

Write-Host ""
Write-Host "=== Kurulum Ozeti ==="
Write-Host "- Yerel baslatmak icin   : BASLAT_YEREL.bat (veya .\scripts\START.ps1)"
Write-Host "- Internet modu icin     : BASLAT_INTERNET.bat (veya .\scripts\START_PUBLIC.ps1)"
Write-Host "- Durdurmak icin         : DURDUR.bat (veya .\scripts\STOP.ps1)"
Write-Host "- Durum kontrolu         : DURUM.bat (veya .\scripts\STATUS.ps1)"
