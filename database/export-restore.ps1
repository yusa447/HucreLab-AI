param(
  [ValidateSet('export', 'restore-test')][string]$Action = 'restore-test',
  [string]$SourceDb = 'hucrelab_ai',
  [string]$TargetDb = 'hucrelab_ai_test',
  [string]$PgUser = '',
  [int]$PgPort = 0,
  [string]$OutputFile = '',
  [switch]$AllowNonEmpty
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root '.local\services.config.json'
$envFile = Join-Path $root 'backend\.env'
$exportFile = Join-Path $PSScriptRoot 'export-demo.sql'
if (!$OutputFile) { $OutputFile = Join-Path $root '.local\schema-export.sql' }

$envPass = ''
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in [IO.File]::ReadAllLines($envFile, [Text.Encoding]::UTF8)) {
    if (!$PgUser -and $line -match '^PGUSER=(.+)$') { $PgUser = $matches[1].Trim() }
    if ($PgPort -le 0 -and $line -match '^PGPORT=(\d+)$') { $PgPort = [int]$matches[1] }
    if (!$envPass -and $line -match '^PGPASSWORD=(.*)$') { $envPass = $matches[1].Trim() }
  }
}
if (!$PgUser) { $PgUser = 'hucrelab' }
if ($PgPort -le 0 -and (Test-Path -LiteralPath $configPath)) {
  try {
    $cPort = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cPort.pgPort) { $PgPort = [int]$cPort.pgPort }
  } catch {}
}
if ($PgPort -le 0) {
  throw 'PGPORT belirlenemedi. Once KURULUM.bat calistirin veya -PgPort parametresi verin.'
}

$pgBin = $null
if (Test-Path -LiteralPath $configPath) {
  try {
    $c = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($c.pgBinDir) {
      $cand = if ([IO.Path]::IsPathRooted($c.pgBinDir)) { $c.pgBinDir } else { Join-Path $root $c.pgBinDir }
      if (Test-Path -LiteralPath (Join-Path $cand 'psql.exe')) { $pgBin = $cand }
    }
  } catch {}
}
if (!$pgBin) {
  $pf = if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'PostgreSQL' } else { $null }
  if ($pf -and (Test-Path -LiteralPath $pf)) {
    $pgBin = Get-ChildItem -LiteralPath $pf -Directory -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'bin' } |
      Where-Object { Test-Path -LiteralPath (Join-Path $_ 'psql.exe') } |
      Select-Object -First 1
  }
}
if (!$pgBin) {
  $psqlCmd = Get-Command psql.exe -ErrorAction SilentlyContinue
  if ($psqlCmd) { $pgBin = Split-Path -Parent $psqlCmd.Source }
}
if (!$pgBin) { throw 'PostgreSQL bin dizini (psql.exe) bulunamadi.' }

$psql = Join-Path $pgBin 'psql.exe'
$pgDump = Join-Path $pgBin 'pg_dump.exe'

$prevPgPass = $env:PGPASSWORD
$hadPgPass = Test-Path Env:PGPASSWORD
try {
  if (!$env:PGPASSWORD -and $envPass -and $envPass -ne 'BURAYA_YEREL_PAROLANIZI_YAZIN') {
    $env:PGPASSWORD = $envPass
  }
  if ($Action -eq 'export') {
    $outDir = Split-Path -Parent $OutputFile
    if ($outDir -and !(Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
    if ([IO.Path]::GetFullPath($OutputFile) -ieq [IO.Path]::GetFullPath($exportFile)) {
      throw 'Guvenlik korumasi: anonim laboratuvar verilerini korumak icin export-demo.sql uzerine --schema-only yazilmaz. Farkli bir -OutputFile belirtin.'
    }
    & $pgDump -h 127.0.0.1 -p $PgPort -U $PgUser -d $SourceDb --schema-only --no-owner --no-privileges -f $OutputFile
    if ($LASTEXITCODE -ne 0) { throw 'pg_dump basarisiz.' }
    Write-Host "[OK] Sema export edildi: $OutputFile"
  } else {
    if ($TargetDb -notmatch '_test$') {
      throw "Guvenlik korumasi: restore-test yalnizca *_test ile biten bos test veritabanlarinda calisir (verilen: $TargetDb)."
    }
    if (!(Test-Path -LiteralPath $exportFile)) { throw "export-demo.sql bulunamadi: $exportFile" }
    if (!$AllowNonEmpty) {
      $tblCount = (& $psql -h 127.0.0.1 -p $PgPort -U $PgUser -d $TargetDb -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1) -join ''
      if ($LASTEXITCODE -ne 0) { throw "Hedef veritabani ($TargetDb) kontrol edilemedi (port: $PgPort)." }
      if ([int]$tblCount.Trim() -gt 0) {
        throw "Guvenlik korumasi: $TargetDb bos degil ($($tblCount.Trim()) tablo var). Uzerine yazmak icin -AllowNonEmpty kullanin veya bos bir *_test veritabani belirtin."
      }
    }
    & $psql -h 127.0.0.1 -p $PgPort -U $PgUser -d $TargetDb -v ON_ERROR_STOP=1 -f $exportFile
    if ($LASTEXITCODE -ne 0) { throw "export-demo.sql geri yukleme basarisiz (hedef DB: $TargetDb)." }
    Write-Host "[OK] Anonim export $TargetDb veritabanina basariyla yuklendi (port: $PgPort)."
  }
} finally {
  if ($hadPgPass) { $env:PGPASSWORD = $prevPgPass } else { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}
