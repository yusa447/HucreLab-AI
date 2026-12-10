param(
  [ValidateSet('export', 'restore-test')][string]$Action = 'export',
  [string]$PgHost = '127.0.0.1',
  [int]$PgPort = 5432,
  [string]$PgUser = 'hasta_sesi',
  [string]$SourceDb = 'hucrelab_ai',
  [string]$TestDb = 'hucrelab_ai_test',
  [string]$DumpFile = (Join-Path $PSScriptRoot 'export-demo.sql')
)
$ErrorActionPreference = 'Stop'

if ($Action -eq 'export') {
  if (!(Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw 'pg_dump bulunamadi. PostgreSQL bin klasorunu PATH icine ekleyin.'
  }
  # Yalnızca izinli 5 V2 tablosunun şeması + anonim kurmaca araştırma laboratuvarları (arastirma_laboratuvarlari) export edilir.
  # Kullanıcı, oturum, OAuth, analiz ve olası eski V1 tabloları kesinlikle dışlanır.
  & pg_dump -h $PgHost -p $PgPort -U $PgUser -d $SourceDb `
    --no-owner --no-privileges `
    --table=kullanicilar `
    --table=kullanici_oturumlari `
    --table=bagli_hesaplar `
    --table=hucre_analizleri `
    --table=arastirma_laboratuvarlari `
    --exclude-table-data=kullanicilar `
    --exclude-table-data=kullanici_oturumlari `
    --exclude-table-data=bagli_hesaplar `
    --exclude-table-data=hucre_analizleri `
    -f $DumpFile
  if ($LASTEXITCODE -ne 0) { throw "pg_dump basarisiz: $LASTEXITCODE" }
  Write-Host "Anonim V2 export olusturuldu: $DumpFile"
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
