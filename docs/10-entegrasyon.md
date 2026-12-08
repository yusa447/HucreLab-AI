# Entegrasyon
- Browser (5500) → Express (3000) → FastAPI (8001) → CellposeDINO (`cpdino-vitb`, SHA-256 doğrulamalı).
- Express (3000) → PostgreSQL (5432): `cell_analyses` (sayısal özetler + opsiyonel `user_id`), `users`, `user_sessions`, `oauth_accounts`, `research_labs`. Eski hastane tabloları korunur ancak eski yazma/okuma uçları varsayılan olarak kapalıdır (`ENABLE_LEGACY_API=false`).
- Nabız → Express FAQ/Gemini: metin tabanlı site kullanımı; model görüntüsü Gemini'ye gönderilmez; varsayılan yerel FAQ aktiftir.
- Hata kodları: geçersiz dosya `400`, kimlik doğrulama yok `401`, yetkisiz rol `403`, boyut sınırı `413`, yoğunluk/hız sınırı `429`, beklenmeyen sunucu hatası `500`, DB/AI/OOM erişim hatası `503`.
- Ayrıntılar: [API sözleşmesi](02-api.md) · [Model servisi](03-model.md) · [Veritabanı](04-database.md).
