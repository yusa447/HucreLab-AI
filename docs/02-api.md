# HTTP API Sözleşmesi (HücreLab AI V2.0.1)

## Aktif Uçlar
| Yöntem | Express Endpoint | Yetki | Anlam |
|---|---|---|---|
| GET | `/api/health` | Herkese açık | PostgreSQL (`hucrelab_ai`) bağlantısı |
| GET | `/api/auth/config` | Herkese açık | Google OAuth durumu (`googleEnabled`) ve `kullanici_turu` listesi |
| GET | `/api/auth/me` | Herkese açık | Aktif oturum kullanıcı bilgisi (`user` veya `null`) |
| POST | `/api/auth/register` | Herkese açık (rate-limit) | `kullanici_adi` + `eposta` + `parola` + `kullanici_turu` kaydı (`sistem_yetkisi` daima `kullanici`, `scrypt` + `HttpOnly` çerez) |
| POST | `/api/auth/login` | Herkese açık (rate-limit) | Normal kullanıcılar için **kullanıcı adı veya e-posta** + şifre; admin girişi (`adminOnly: true`) için **kullanıcı adı** + şifre (e-posta zorunluluğu yok) |
| POST | `/api/auth/logout` | Herkese açık | `kullanici_oturumlari` kaydını siler, çerezi ve Nabız sohbet bağlamını temizler |
| PATCH | `/api/auth/profile` | Oturum (`401`) | `ad_soyad`, `kullanici_turu`, `profil_gorsel_url` güncelleme (`sistem_yetkisi` değiştirilemez; Google ilk girişte `kullanici_turu_tamamlandi=true` yapılır) |
| GET | `/api/auth/avatar` | Oturum (`401`) | Oturum sahibinin PostgreSQL `BYTEA` profil fotoğrafını (`X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`) döndürür |
| POST | `/api/auth/avatar` | Oturum (`401`) | JPG/JPEG/PNG/WEBP (≤5 MB) profil fotoğrafını sunucuda doğrulayıp metadata temizleyerek ≤256×256 px yeniden kodlar ve `kullanicilar` tablosuna kaydeder (SVG reddedilir) |
| DELETE | `/api/auth/avatar` | Oturum (`401`) | Oturum sahibinin özel profil fotoğrafını kaldırır (`?resetDefault=1` ile varsayılan Nabız avatarına döner) |
| GET | `/api/auth/google` | Herkese açık | Google OAuth 2.0 / OpenID Connect (PKCE + nonce) normal giriş yönlendirmesi (yapılandırılmadıysa `503`) |
| POST | `/api/auth/google/link/start` | Oturum (`401`, demo admin `403`, yapılandırılmadıysa `503`) | Mevcut şifreyle yakın zamanlı doğrulama sonrası oturum sahibine bağlı kısa ömürlü tek kullanımlık `state` + `nonce` + PKCE ile Google hesap bağlama başlatır |
| GET | `/api/auth/google/callback` | Herkese açık (`state` + `nonce` + oturum doğrulamalı) | Google ID Token RS256 imza/claim (`iss`, `aud`, `exp`, `nonce`, `sub`, `email_verified`) doğrulaması; normal giriş ile hesap bağlama akışını ayırır |
| GET | `/api/admin/overview` | Yalnızca `yonetici` (`401`/`403`) | Özet KPI’lar (`userCount`, `totalAnalyses`, `totalCells`, `avgInferenceSeconds`), gerçek kullanıcı dağılımları (`userTypeStats`, `roleStats`), model istatistikleri, bağlı veri seti özeti ve dinamik donanım/servis durumları |
| GET | `/api/admin/users` | Yalnızca `yonetici` (`401`/`403`) | Sunucu taraflı aramalı (`q`) ve sayfalı (`page`, `pageSize`) kayıtlı kullanıcı listesi (`has_password` ve `google_bagli` ile Giriş Yöntemi bilgisi; hassas parola/token içermez) |
| GET | `/api/admin/analyses` | Yalnızca `yonetici` (`401`/`403`) | Sunucu taraflı filtreli (`q`, `dataset`, `from`, `to`) ve sayfalı (`page`, `pageSize`) tüm analiz kayıtları |
| GET | `/api/labs/directory` | Oturum (`401`) | Normal kullanıcılar ve yöneticiler için salt okunur `arastirma_laboratuvarlari` kurmaca eğitim laboratuvarı listesi (metin, sayı, tarih, resim, adres, telefon) |
| GET | `/api/labs` | Yalnızca `yonetici` (`401`/`403`) | `arastirma_laboratuvarlari` kurmaca kayıtları (`adres` ve `telefon` korunur; Admin Paneli’nde yönetilir) |
| PATCH | `/api/labs/:id` | Yalnızca `yonetici` (`401`/`403`) | Kurmaca laboratuvar kaydı güncelleme (yalnızca yönetici yetkisiyle) |
| GET | `/api/cells/health` | Oturum (`401`) | Python CellposeDINO servis erişimi, dinamik donanım bilgisi (`gpu_name`, `vram_total_gb`, `vram_total_mib`, `execution_mode`, `cuda_available`, `cpu_name`, `cpu_cores`) ve model yüklenme durumu (`loaded`) |
| GET | `/api/cells/dashboard` | Oturum (`401`) | Yalnızca oturum açmış kullanıcının kendi analiz istatistikleri (`totalAnalyses`, `totalCells`, `avgInferenceSeconds`) ve son 5 analizi |
| GET | `/api/datasets` | Oturum (`401`) | `.local/datasets/manifest.json` üzerinden bağlı veri setleri (BBBC009v1, BBBC039v1) özeti, kart metadatası ve `experiments/evaluation/bbbc009v1/results.json` değerlendirme özeti (`per_image` dahil) |
| GET | `/api/datasets/:id/samples` | Oturum (`401`) | Veri seti örnek listesi (sayfalama `page`/`pageSize`, arama `q`, `split` filtresi) |
| GET | `/api/datasets/:id/samples/:sampleId/file` | Oturum (`401`) | Manifest izin listesi ve path traversal koruması üzerinden `kind=thumb\|ref_thumb\|preview\|ref_preview\|original\|reference` akışı (`download=1` destekli) |
| POST | `/api/cells/segment` | Oturum (`401`, rate-limit) | `application/octet-stream`, ≤5 MB tek 2D görüntü; isteğe bağlı URI-kodlu `X-Analysis-Name`, `X-Researcher-Notes`, `X-Dataset-Id`, `X-Sample-Id` başlıklarını `hucre_analizleri` tablosuna kaydeder |
| GET | `/api/cells/history/summary` | Oturum (`401`) | Yalnızca oturum sahibinin tüm geçmiş istatistikleri (`totalAnalyses`, `totalCells`, `avgInferenceSeconds`, `minInferenceSeconds`), model listesi ve gün bazlı analiz serisi (`range=7d\|30d\|all`) |
| GET | `/api/cells/history` | Oturum (`401`) | Yalnızca oturum sahibinin analiz kayıtları; Türkçe arama (`q`), tarih (`from`/`to`), `model`, `device` (`gpu`/`cpu`), sıralama (`sort`/`dir`) ve sayfalama (`page`/`pageSize` veya `exportAll=1`) destekler |
| GET | `/api/cells/history/:id` | Oturum (`401`, sahip `403`) | Kullanıcının yalnızca kendi tekil analiz kaydının tüm sayısal detaylarını döndürür |
| PATCH | `/api/cells/history/:id` | Oturum (`401`, sahip `403`) | Kullanıcının yalnızca **kendi** analiz kaydındaki `analiz_adi` (≤120) ve `arastirmaci_notlari` (≤1000) alanlarını günceller |
| GET/POST | `/api/assistant/status`, `/api/assistant/ask` | Oturum (`401`, rate-limit) | Nabız rehberi (Gemini Interactions + yerel FAQ/küçük sohbet yedeği; oturum izoleli son 10 mesaj) |
| POST | `/api/assistant/reset` | Herkese açık | Çıkışta konuşma bağlamını temizler |

## Kaldırılan V1 Eski Hastane Uçları
V1 hastane değerlendirme uçları (`/api/hospitals`, `/api/branches`, `/api/doctors`, `/api/visits`, `/api/doctors/:id/summary`, `/api/hospitals/:id/summary`) V2'de tamamen kaldırılmıştır (`404`).

## Hata ve Güvenlik Kuralları
- Misafir erişimi yoktur: tüm uygulama uçları (`/api/cells/*`, `/api/labs*`, `/api/auth/profile`, `/api/admin/*`) oturumsuz istekte `401` döndürür.
- CORS yalnızca `FRONTEND_ORIGIN` kaynağına (`Access-Control-Allow-Credentials: true`) izin verir; farklı Origin `403` alır.
- `X-Content-Type-Options: nosniff` ve `Referrer-Policy: no-referrer` başlıkları uygulanır.
- Geçersiz istek `400`, oturumsuz korunan uç `401`, yetkisiz rol `403`, >5 MB `413`, hız/kuyruk sınırı `429`, beklenmeyen sunucu hatası `500`, DB/AI/OOM hatası `503`.
