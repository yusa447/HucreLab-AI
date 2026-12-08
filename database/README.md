# Veritabanı Teslimi (`database/`)
- `schema.sql`: Temel şema (mevcut tablolar ve `cell_analyses`).
- `migrations/001_auth_and_labs.sql`: Gerçek üyelik (`users`), sunucu oturumu (`user_sessions`), Google OAuth (`oauth_accounts`), kurmaca araştırma laboratuvarları (`research_labs`) ve kullanıcı bazlı `cell_analyses` ilişkisi.
- `seed.sql` & `seed_demo_labs.sql`: Idempotent örnek veriler (mevcut kayıtları silmez/güncellemez).
- `export-demo.sql` & `export-restore.ps1`: Parola/oturum içermeyen anonim PostgreSQL export ve boş `*_test` veritabanına restore betiği.
- `local-postgres.ps1`: Taşınabilir yerel Windows PostgreSQL yönetim betiği.
- Kurulum adımları: [../KURULUM.md](../KURULUM.md). Veritabanı veri dosyaları, parolalar ve gerçek hasta kayıtları bu pakette yer almaz.
