# HTTP API Sözleşmesi

## Aktif Uçlar
| Yöntem | Express Endpoint | Yetki | Anlam |
|---|---|---|---|
| GET | `/api/health` | Herkese açık | PostgreSQL bağlantısı |
| GET | `/api/auth/config` | Herkese açık | Google OAuth yapılandırma durumu (`googleEnabled`) |
| GET | `/api/auth/me` | Herkese açık | Aktif oturum kullanıcı bilgisi (`user` veya `null`) |
| POST | `/api/auth/register` | Herkese açık (rate-limit) | Yeni kullanıcı kaydı (`scrypt` hash + `HttpOnly` çerez) |
| POST | `/api/auth/login` | Herkese açık (rate-limit) | Kullanıcı adı/e-posta + parola girişi (`adminOnly` destekli) |
| POST | `/api/auth/logout` | Herkese açık | Sunucu oturumunu siler ve çerezi temizler |
| PATCH | `/api/auth/profile` | Oturum (`user`/`admin`) | Profil güncelleme (ad, telefon, adres, doğum tarihi, görsel) |
| GET | `/api/auth/google` | Herkese açık | Google OAuth 2.0 (PKCE) yönlendirmesi (yapılandırılmadıysa `503`) |
| GET | `/api/auth/google/callback` | Herkese açık | Google OAuth geri dönüşü ve oturum oluşturma |
| GET | `/api/admin/overview` | Yalnızca `admin` (`401`/`403`) | Kullanıcı listesi, analiz kayıtları, model istatistikleri, servis durumları |
| GET | `/api/labs` | Herkese açık | Kurmaca araştırma laboratuvarları (metin, sayı, tarih, resim, adres, telefon) |
| PATCH | `/api/labs/:id` | Oturum (`user`/`admin`) | Kurmaca laboratuvar kaydı güncelleme |
| GET | `/api/cells/health` | Herkese açık | Python model erişimi, cihaz, tile, yoğunluk |
| POST | `/api/cells/segment` | Herkese açık (rate-limit + eşzamanlılık sınırı) | `application/octet-stream`, ≤5 MB tek 2D görüntü |
| GET | `/api/cells/history` | Herkese açık (oturumluysa kullanıcıya özel; admin tümünü görür) | Son 30 sayısal analiz kaydı |
| GET/POST | `/api/assistant/status`, `/api/assistant/ask`, `/api/assistant/reset` | Herkese açık (rate-limit) | Nabız rehberi (Gemini Interactions + yerel FAQ/küçük sohbet yedeği; kullanıcı/oturum bazlı son 10 mesaj geçici bağlamı, çıkışta sıfırlanır) |

## Devre Dışı Eski Uçlar (`ENABLE_LEGACY_API=false`)
Eski hastane değerlendirme uçları (`/api/hospitals`, `/api/branches`, `/api/doctors`, `/api/visits`, `/api/doctors/:id/summary`, `/api/hospitals/:id/summary`) kaynakta geriye uyumluluk için tutulur ancak varsayılan olarak kapalıdır (`404`).

## Hata ve Güvenlik Kuralları
- CORS yalnızca `FRONTEND_ORIGIN` kaynağına (`Access-Control-Allow-Credentials: true`) izin verir; farklı Origin `403` alır.
- `X-Content-Type-Options: nosniff` ve `Referrer-Policy: no-referrer` başlıkları uygulanır.
- Geçersiz istek `400`, oturumsuz korunan uç `401`, yetkisiz rol `403`, >5 MB `413`, hız/kuyruk sınırı `429`, beklenmeyen sunucu hatası `500`, DB/AI/OOM hatası `503`.
