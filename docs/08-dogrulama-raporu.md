# Doğrulama Raporu — 8 Aralık 2026

## 1. Windows + RTX 3050 Laptop GPU (4 GB VRAM) Gerçek Doğrulama Sonuçları
- **Donanım:** NVIDIA GeForce RTX 3050 Laptop GPU (4096 MiB VRAM), sürücü `591.86`.
- **Ortam:** Node.js `v24.20.0`, Python `3.11.9`, PyTorch `2.11.0+cu128`, torchvision `0.26.0+cu128`, Cellpose `4.2.1.1`.
- **Gerçek CUDA Inference (`ai_service/inference.py` → `frontend/assets/cell/example.webp`):**
  - Model: `cpdino-vitb`, SHA-256 doğrulaması: **BAŞARILI** (`3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F`, `343.599.997` bayt).
  - Cihaz: `cuda:0`, çözünürlük `704 × 520` px, tespit edilen hücre: **122**, süre: **2,100 sn**, kaplama: **%65,36**, ortalama hücre alanı: **1961,15 px²**.
  - Tepe CUDA bellek: **499,30 MiB allocated / 548,00 MiB reserved**.
- **Sözdizimi Kontrolleri:** 25/25 JS/MJS dosyası (`node --check`) ve 5/5 Python dosyası (`ast.parse`) **BAŞARILI**.
- **İzole Express HTTP ve Birim Testleri (Mock DB ile):**
  - `scrypt` parola hashleme + `timingSafeEqual` doğrulama, kayıt (`201`), `admin`/`1234` girişi (`200`), oturumsuz admin (`401`), normal kullanıcı → admin (`403`), çıkış sonrası erişim reddi (`401`) → **BAŞARILI**.
  - Google OAuth kimlik bilgileri yokken `503` (sahte giriş yok) → **BAŞARILI**.
  - Segmentasyon eşzamanlılık sınırı (`429`), boş dosya (`400`), >5 MB (`413`), model yanıt doğrulaması, DB kapalıyken `saved: false` geri dönüşü → **BAŞARILI**.
  - Eski hastane API uçlarının varsayılan kapalı olması (`404`), güvenlik başlıkları (`nosniff`, `no-referrer`), CORS reddi (`403`), Nabız çekimli PII engeli (`"ismimi Ayse olarak kaydet"` → `source: 'guard'`) → **BAŞARILI**.

## 2. İlk Doğrulamada Çalıştırılamayan ve Sonradan Tamamlanan Testler
- **İlk doğrulama aşamasında (PostgreSQL/Playwright/Gemini kurulumu öncesinde)** canlı PostgreSQL, Playwright E2E ve canlı Gemini API çağrıları çalıştırılamamıştı.
- **Sonraki Tamamlanan Canlı Doğrulamalar (8 Aralık 2026 — Yerel PostgreSQL 18 + RTX 3050 CUDA + Gerçek Chrome):**
  - **Canlı PostgreSQL 18 + Express + FastAPI CUDA + Frontend:** Tarihsel V1.0 doğrulamasında `KURULUM.bat` / `BASLAT.bat` / `KAPAT.bat` adlarıyla çalıştırılmış olup nihai ALMS teslim paketinde güncel başlatıcı adları `KURULUM.bat` / `BAŞLAT.bat` / `DURUM.bat` / `DURDUR.bat` şeklindedir. `admin`/`1234` gerçek oturumu, yeni hesap oluşturma, rol bazlı `401`/`403` yetki kontrolü, gerçek CUDA hücre segmentasyonu ve veritabanı kaydı doğrulandı.
  - **Gerçek Chrome Playwright E2E:** Aurora giriş/kayıt/admin kartları, sürüklenebilir Nabız (4 köşe + sabit sohbet paneli), parola odak göz kapatma animasyonu (`Arm L`/`Arm R`), 10 gerçek uygulama ekran görüntüsü (`docs/images/01-aurora-welcome.webp` – `10-mobile-view.webp`) ve mobil görünüm (`390×844`) `0` sayfa hatasıyla doğrulandı.
  - **Canlı Gemini Interactions API (`v1beta`) ve Yerel Yedek:** `source: gemini` canlı çok turlu yanıtlar, `429`/`503`/`timeout` model yedek zinciri, çıkışta konuşma sıfırlama, gizlilik/tıbbi filtreler ve API kesintisinde 20 senaryoluk yerel Türkçe yedek testleri doğrulandı.
- **Hâlâ Çalıştırılmayan / Doğrulanmayan Testler:**
  - **Canlı Google OAuth 2.0 (Giriş ve Hesap Bağlama):** Gerçek `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` yerel `.env` dosyasında yapılandırılmadığı için canlı Google sunucularıyla gerçek OAuth giriş ve hesap bağlama akışları henüz test edilmemiştir. Kimlik bilgisi yokken `/api/auth/google` ve `/api/auth/google/link/start` uçlarının `503` döndürdüğü, sahte bağlantı kurulmadığı ve izole test veritabanında (`hucrelab_ai_test`) **simüle edilmiş mock JWKS + gerçek 2048-bit RS256 imzalı ID Token** ile imza, `iss`/`aud`/`exp`/`nonce`/`sub`/`email_verified`, `already_used`, `session_mismatch`, yanlış şifre (`401`) ve demo admin engeli (`403`) senaryolarının geçtiği doğrulanmıştır.
  - **BBBC039v1 16-bit TIFF Ön İşleme Sınırlaması:** `ai_service/inference.py` dosyası ve `cpdino-vitb` ağırlıkları V1.0 baseline bütünlüğü için değiştirilmemiştir. Mevcut çıkarım hattı yüklenen 16-bit TIFF görüntüleri Pillow `Image.convert("RGB")` ile 8-bit RGB’ye çevirdiğinden `255` üzeri sensör yoğunlukları kırpılmaktadır (ayrıntılar: `docs/11-veri-setleri.md`). BBBC039v1 (200 floresan çekirdek görüntüsü) için toplu değerlendirme metriği henüz ölçülmemiştir.

## 3. HücreLab AI V2.0 (`develop/v2`) Doğrulama Özeti
- **Türkçe PostgreSQL Şeması (`hucrelab_ai`) ve İzole Test (`hucrelab_ai_test`):** Eski 7 hastane tablosu V2 şeması dışında bırakıldı; `kullanicilar`, `kullanici_oturumlari`, `bagli_hesaplar`, `hucre_analizleri` ve `arastirma_laboratuvarlari` tabloları + `002`–`006` migration’ları izole `hucrelab_ai_test` üzerinde `backend/scripts/check.js` (`HUCRELAB_V2_BACKEND_CHECK_ALL_PASS`) ile doğrulandı.
- **Bağımsız BBBC009v1 Değerlendirmesi:** 5 adet `800×600` DIC kırmızı kan hücresi görüntüsü üzerinde değiştirilmemiş `cpdino-vitb` (RTX 3050 CUDA) ile ortalama Foreground Dice **%94,57**, IoU **%89,75**, ortalama GPU çıkarım süresi **1,156 sn** ölçüldü (`experiments/evaluation/bbbc009v1/results.json`).
- **Gerçek Chrome E2E (`1440×900` ve `390×844`):** 5/6 öğeli sol menü, Ana Sayfa canlı KPI/donanım durumu, sağ bilgi paneli (`#home-info-aside`), iki laboratuvar formu (`#user-lab-form` + `#lab-info-form`), `xx-large`/`xx-small` harici CSS, açılır platform rehberi (ALMS 2×2, responsive `<map>/<area>`, `iframe`), Hücre Analizi (gerçek CUDA ve CPU fallback), Analiz Geçmişi (dinamik `strong`/`em`/`u`/alta hizalama), Veri Setleri (10 slayt BBBC009v1 carousel, ticker, `&nbsp;`), Hesabım ve 4 sekmeli Admin Paneli (`0 px` taşma, `0` sayfa hatası; yeniden üretilebilir betik: `tests/test_chrome_v201.mjs` → `FULL_CHROME_CDP_V201_PASS`; temel masaüstü akışı: `tests/test_browser.py`).
