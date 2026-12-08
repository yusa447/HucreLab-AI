# Kapsam ve Güvenlik
- Araştırma/öğretim prototipidir; kanser teşhisi, hücre türü sınıflandırması veya tedavi önerisi yapmaz.
- Yüklenen mikroskop görüntüleri diske veya veritabanına kaydedilmez; yalnızca sayısal özetler (`cell_analyses`) saklanır.
- Parolalar sunucuda tuzlu `scrypt` özetiyle saklanır ve `crypto.timingSafeEqual` ile doğrulanır; oturum belirteçleri `HttpOnly; SameSite=Lax` çerezde taşınır ve DB'de SHA-256 özetiyle tutulur.
- Yerel ders demosu `admin` / `1234` hesabı yalnızca açıkça etkinleştirilen yerel ortamda (`SEED_DEMO_ADMIN=true`) oluşturulur; internete açık ortamda kesinlikle kapatılmalıdır.
- Google OAuth 2.0 kimlik bilgileri yoksa sahte giriş yapılmaz (`503`).
- `POST /api/cells/segment` ve `POST /segment` hız sınırı (`429`) ve sınırlı eşzamanlılık (1 aktif + en fazla 1 bekleyen) ile korunur.
- Nabız PII/tıbbi filtresi kural tabanlıdır ve kusursuz garanti sunmaz; kullanıcılar kişisel veya sağlık verisi paylaşmamalıdır. Görseller Gemini'ye gönderilmez.
