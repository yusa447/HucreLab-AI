# Veritabanı Teslimi (`database/`)
- `schema.sql`: Temel Türkçe PostgreSQL şeması (`kullanicilar`, `kullanici_oturumlari`, `bagli_hesaplar`, `hucre_analizleri` [`he_ozeti` dahil], `arastirma_laboratuvarlari`).
- `migrations/002..007`: Idempotent (`IF NOT EXISTS`) şema iyileştirme ve ek sütun migration dosyaları (`007_he_summary.sql` dahil).
- `seed_demo_labs.sql`: 3 anonim örnek araştırma laboratuvarı kaydı (mevcut kayıtları silmez/güncellemez).
- `export-demo.sql` & `export-restore.ps1`: Parola/oturum/kişisel veri içermeyen anonim PostgreSQL export ve boş `*_test` veritabanına güvenli geri yükleme betiği.
- `local-postgres.ps1`: Proje-içi izole `.local/pgdata` PostgreSQL kümesi yönetim betiği (sistem PostgreSQL servisine dokunmaz).
- Kurulum adımları: [../README.md](../README.md). Fiziksel veritabanı dosyaları, parolalar ve gerçek kullanıcı kayıtları teslim paketinde yer almaz.
