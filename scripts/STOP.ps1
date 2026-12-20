$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$rootNorm = [IO.Path]::GetFullPath($root).TrimEnd('\', '/')
$expectedPgDataDir = [IO.Path]::GetFullPath((Join-Path $rootNorm '.local\pgdata')).TrimEnd('\', '/')
$localDir = Join-Path $root '.local'
$configPath = Join-Path $localDir 'services.config.json'
$pidsPath = Join-Path $localDir 'services.pids.json'

function Resolve-ProjectPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ([IO.Path]::IsPathRooted($raw)) { return [IO.Path]::GetFullPath($raw) }
  return [IO.Path]::GetFullPath((Join-Path $root $raw))
}

function Test-CommandHasExactTarget([string]$CmdLine, [string]$TargetFullPath, [bool]$IsDirectory) {
  if ([string]::IsNullOrWhiteSpace($CmdLine) -or [string]::IsNullOrWhiteSpace($TargetFullPath)) { return $false }
  $normRootEsc = [Regex]::Escape($rootNorm) -replace '\\\\', '[\\/]'
  # Require a real path separator immediately after the project root (never whitespace or prefix match).
  if ($CmdLine -notmatch ("(?i)(?<=^|[\s`"'\=])" + $normRootEsc + '[\\/]')) { return $false }
  $normTarget = [IO.Path]::GetFullPath($TargetFullPath).TrimEnd('\', '/')
  $targetEsc = [Regex]::Escape($normTarget) -replace '\\\\', '[\\/]'
  if ($IsDirectory) {
    return ($CmdLine -match ("(?i)(?<=^|[\s`"'\=])" + $targetEsc + '(?=$|[\s"''\\/])'))
  }
  return ($CmdLine -match ("(?i)(?<=^|[\s`"'\=])" + $targetEsc + '(?=$|[\s"''])'))
}

function Get-ListenPidSafe([int]$Port) {
  $res = @{ Pid = $null; CimAvailable = $true }
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($conn) { $res.Pid = [int]$conn.OwningProcess }
  } catch {
    $msg = "$($_.Exception.Message)"
    if ($msg -match 'No .*MSFT_NetTCPConnection') {
      $res.CimAvailable = $true
    } else {
      $res.CimAvailable = $false
    }
  }
  return $res
}

function Get-ProcessOwnership([int]$ProcessId, [string]$TargetPath, [bool]$IsDirectory, [string]$CmdPattern, [string]$ExpectedStartTimeUtc = $null) {
  if (!$ProcessId -or $ProcessId -le 0) { return @{ State = 'NOT_FOUND' } }
  $proc = $null
  try {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
  } catch {
    return @{ State = 'UNVERIFIED'; Reason = 'CIM erisimi kisitli' }
  }
  if (!$proc) { return @{ State = 'NOT_FOUND' } }
  if ([string]::IsNullOrWhiteSpace($proc.CommandLine)) {
    return @{ State = 'UNVERIFIED'; Reason = 'Komut satiri okunamadi' }
  }
  if ($ExpectedStartTimeUtc -and $proc.CreationDate) {
    try {
      $expectedDt = [DateTimeOffset]::Parse($ExpectedStartTimeUtc).UtcDateTime
      $actualDt = ([datetime]$proc.CreationDate).ToUniversalTime()
      if ([Math]::Abs(($actualDt - $expectedDt).TotalSeconds) -gt 2) {
        return @{ State = 'PID_REUSED'; Process = $proc }
      }
    } catch {}
  }
  $exactPathOk = Test-CommandHasExactTarget -CmdLine $proc.CommandLine -TargetFullPath $TargetPath -IsDirectory $IsDirectory
  $cmdOk = ($proc.CommandLine -match $CmdPattern)
  if ($exactPathOk -and $cmdOk) {
    return @{ State = 'OWNED'; Process = $proc }
  }
  return @{ State = 'FOREIGN'; Process = $proc }
}

function Get-SavedPidEntry($entry) {
  if ($null -eq $entry) { return @{ Pid = $null; StartTimeUtc = $null } }
  if ($entry -is [int] -or $entry -is [long] -or $entry -is [string]) {
    $parsed = 0
    if ([int]::TryParse("$entry", [ref]$parsed) -and $parsed -gt 0) {
      return @{ Pid = $parsed; StartTimeUtc = $null }
    }
    return @{ Pid = $null; StartTimeUtc = $null }
  }
  if ($null -ne $entry.pid) {
    return @{ Pid = [int]$entry.pid; StartTimeUtc = if ($entry.startTimeUtc) { "$($entry.startTimeUtc)" } else { $null } }
  }
  return @{ Pid = $null; StartTimeUtc = $null }
}

$cfg = [ordered]@{
  pgBinDir     = '.local/pgsql/bin'
  pgDataDir    = '.local/pgdata'
  backendPort  = 3000
  aiPort       = 8001
  frontendPort = 5500
}
if (Test-Path -LiteralPath $configPath) {
  $userCfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($k in @($cfg.Keys)) {
    if ($null -ne $userCfg.$k -and "$($userCfg.$k)" -ne '') { $cfg[$k] = $userCfg.$k }
  }
}

$pgBinDir = Resolve-ProjectPath $cfg.pgBinDir
$pgDataDir = Resolve-ProjectPath $cfg.pgDataDir
$pids = @{}
if (Test-Path -LiteralPath $pidsPath) {
  try {
    $loaded = Get-Content -LiteralPath $pidsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($p in $loaded.PSObject.Properties) { $pids[$p.Name] = $p.Value }
  } catch {}
}

$savedProjectRootMismatch = $false
if ($pids.ContainsKey('projectRoot') -and $pids['projectRoot']) {
  $savedRootNorm = [IO.Path]::GetFullPath("$($pids['projectRoot'])").TrimEnd('\', '/')
  if ($savedRootNorm -ine $rootNorm) {
    $savedProjectRootMismatch = $true
    Write-Host "[UYARI] services.pids.json farkli bir proje kokune ait ($savedRootNorm); kayitli PID degerleri yok sayilacak."
  }
}

function Stop-VerifiedService([string]$Label, $SavedEntry, [int]$Port, [string]$TargetPath, [bool]$IsDirectory, [string]$CmdPattern) {
  $targetPid = $null
  $expectedStart = $null
  if (!$savedProjectRootMismatch) {
    $parsed = Get-SavedPidEntry $SavedEntry
    $targetPid = $parsed.Pid
    $expectedStart = $parsed.StartTimeUtc
  }

  $ownership = $null
  if ($targetPid) {
    $ownership = Get-ProcessOwnership -ProcessId $targetPid -TargetPath $TargetPath -IsDirectory $IsDirectory -CmdPattern $CmdPattern -ExpectedStartTimeUtc $expectedStart
  }

  if (!$targetPid -or ($ownership -and $ownership.State -eq 'NOT_FOUND')) {
    $probe = Get-ListenPidSafe $Port
    if (!$probe.CimAvailable -and !$probe.Pid) {
      Write-Host "[DOGRULANAMADI] $Label (port $Port) CIM erisimi kisitli oldugu icin kontrol edilemedi; hicbir surec sonlandirilmadi."
      return
    }
    if ($probe.Pid) {
      $targetPid = $probe.Pid
      $expectedStart = $null
      $ownership = Get-ProcessOwnership -ProcessId $targetPid -TargetPath $TargetPath -IsDirectory $IsDirectory -CmdPattern $CmdPattern
    } else {
      Write-Host "[--] $Label zaten calismiyor."
      return
    }
  }

  if ($ownership.State -eq 'OWNED') {
    Stop-Process -Id $targetPid -Force -ErrorAction Stop
    Start-Sleep -Milliseconds 300
    if (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) {
      throw "$Label (PID: $targetPid) durdurulamadi."
    }
    Write-Host "[OK] $Label durduruldu (PID: $targetPid)."
  } elseif ($ownership.State -eq 'UNVERIFIED') {
    Write-Host "[DOGRULANAMADI] $Label (PID: $targetPid) sahipligi dogrulanamadi ($($ownership.Reason)); yabanci surec riskine karsi dokunulmadi."
  } elseif ($ownership.State -eq 'PID_REUSED') {
    Write-Host "[ATLANDI] $Label kayitli PID ($targetPid) yeniden kullanilmis (baslangic zamani uyusmuyor); dokunulmadi."
  } else {
    Write-Host "[ATLANDI] Port $Port uzerindeki surec (PID: $targetPid) bu teslim paketine ait degil; dokunulmadi."
  }
}

Write-Host "=== HücreLab AI Servis Durdurma ==="

Stop-VerifiedService -Label 'Frontend (serve-frontend.js)' -SavedEntry $pids['frontend'] -Port ([int]$cfg.frontendPort) -TargetPath (Join-Path $rootNorm 'backend\scripts\serve-frontend.js') -IsDirectory $false -CmdPattern 'serve-frontend\.js'
Stop-VerifiedService -Label 'Backend Express' -SavedEntry $pids['backend'] -Port ([int]$cfg.backendPort) -TargetPath (Join-Path $rootNorm 'backend\src\server.js') -IsDirectory $false -CmdPattern 'src[\\/]server\.js'
Stop-VerifiedService -Label 'AI FastAPI' -SavedEntry $pids['ai'] -Port ([int]$cfg.aiPort) -TargetPath (Join-Path $rootNorm 'ai_service') -IsDirectory $true -CmdPattern 'uvicorn\s+main:app'

$pgCtl = Join-Path $pgBinDir 'pg_ctl.exe'
$pgDataNorm = if ($pgDataDir) { [IO.Path]::GetFullPath($pgDataDir).TrimEnd('\', '/') } else { '' }
if ($pgDataNorm -ieq $expectedPgDataDir) {
  if ((Test-Path -LiteralPath $pgCtl) -and (Test-Path -LiteralPath (Join-Path $pgDataDir 'PG_VERSION'))) {
    & $pgCtl -D $pgDataDir status 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
      & $pgCtl -D $pgDataDir -m fast -w stop | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Izole PostgreSQL durdurulamadi (kod: $LASTEXITCODE)." }
      Write-Host "[OK] Izole PostgreSQL (.local/pgdata) guvenli sekilde durduruldu."
    } else {
      Write-Host "[--] Izole PostgreSQL zaten calismiyor."
    }
  } else {
    Write-Host "[--] Izole PostgreSQL kumesi bulunamadi; sistem PostgreSQL servisine dokunulmadi."
  }
} else {
  Write-Host "[ATLANDI] PostgreSQL veri dizini ($pgDataDir) bu teslim paketinin .local/pgdata dizini degil; kapatilmadi."
}

if (Test-Path -LiteralPath $pidsPath) { Remove-Item -LiteralPath $pidsPath -Force -ErrorAction SilentlyContinue }
Write-Host "Durdurma islemi tamamlandi."
