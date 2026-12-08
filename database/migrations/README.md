# Veritabanı Migration Dosyaları
- `001_auth_and_labs.sql`: `users`, `user_sessions`, `oauth_accounts`, `research_labs` tablolarını ve `cell_analyses` üzerindeki `mean_cell_area_px` / `user_id` sütunlarını idempotent (`IF NOT EXISTS`) olarak ekler.
- `backend/scripts/setup-db.js` tüm şema, migration ve seed dosyalarını tek transaction içinde uygular; mevcut kayıtları korur.
