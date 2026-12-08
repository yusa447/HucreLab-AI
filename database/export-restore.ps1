param(
  [ValidateSet('export', 'restore-test')][string]$Action = 'export',
  [string]$PgHost = '127.0.0.1',
  [int]$PgPort = 5432,
  [string]$PgUser = 'hasta_sesi',
  [string]$SourceDb = 'hasta_sesi',
  [string]$TestDb = 'hasta_sesi_test',
  [string]$DumpFile = (Join-Path $PSScriptRoot 'export-demo.sql')
)
$ErrorActionPreference = 'Stop'

if ($Action -eq 'export') {
  if (!(Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw 'pg_dump bulunamadi. PostgreSQL bin klasorunu PATH icine ekleyin.'
  }
  # Yalnizca tam sema + anonim kurmaca arastirma laboratuvarlari (research_labs) export edilir.
  # Kullanici, oturum, OAuth ve kullaniciya bagli analiz verileri dislanir; boylece bos DB'ye restore FK hatasi vermez.
  & pg_dump -h $PgHost -p $PgPort -U $PgUser -d $SourceDb `
    --no-owner --no-privileges `
    --exclude-table-data=users `
    --exclude-table-data=user_sessions `
    --exclude-table-data=oauth_accounts `
    --exclude-table-data=cell_analyses `
    --exclude-table-data=visits `
    --exclude-table-data=reports `
    --exclude-table-data=report_events `
    -f $DumpFile
  if ($LASTEXITCODE -ne 0) { throw "pg_dump basarisiz: $LASTEXITCODE" }
  Write-Host "Anonim export olusturuldu: $DumpFile"
} else {
  if (!$TestDb.EndsWith('_test') -or $TestDb -eq $SourceDb) {
    throw 'Guvenlik korumasi: restore-test yalnizca kaynaktan farkli *_test adli test veritabanina uygular.'
  }
  if (!(Get-Command psql -ErrorAction SilentlyContinue)) {
    throw 'psql bulunamadi. PostgreSQL bin klasorunu PATH icine ekleyin.'
  }
  & psql -h $PgHost -p $PgPort -U $PgUser -d $TestDb -v ON_ERROR_STOP=1 -f $DumpFile
  if ($LASTEXITCODE -ne 0) { throw "Restore basarisiz: $LASTEXITCODE" }
  Write-Host "Test veritabanina restore tamamlandi: $TestDb"
}
