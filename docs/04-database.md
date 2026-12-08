# PostgreSQL Veritabanı
- `database/schema.sql`: Eski tabloları ve `cell_analyses` tablosunu korur.
- `database/migrations/001_auth_and_labs.sql`: `users`, `user_sessions`, `oauth_accounts`, `research_labs` tablolarını ve `cell_analyses` üzerindeki `mean_cell_area_px` ile `user_id` sütunlarını idempotent (`IF NOT EXISTS`) olarak ekler.
- `database/seed.sql` ve `database/seed_demo_labs.sql`: Mevcut kayıtları silmeden başlangıç ve kurmaca laboratuvar verilerini yükler.
- Yerel ders demosu için `admin` / `1234` hesabı yalnızca `SEED_DEMO_ADMIN=true` (`NODE_ENV != production`) ile `backend/scripts/setup-db.js` tarafından **tuzlu `scrypt` hash** ile oluşturulur; parola asla düz metin saklanmaz.
- `database/export-demo.sql` ve `database/export-restore.ps1`: Parola/oturum verisi içermeyen anonim SQL export ve boş `*_test` veritabanına restore işlemini sağlar.
- Tüm otomatik testler (`backend/.env.test.example`, `tests/test_api.py`, `backend/scripts/check*.js`) mevcut `hasta_sesi` veritabanına yazmayı önleyen güvenlik korumasına sahiptir.
