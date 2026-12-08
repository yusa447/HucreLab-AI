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
  - **Canlı PostgreSQL 18 + Express + FastAPI CUDA + Frontend:** `KURULUM.bat` / `BASLAT.bat` / `KAPAT.bat` yaşam döngüsü, `admin`/`1234` gerçek oturumu, yeni hesap oluşturma, rol bazlı `401`/`403` yetki kontrolü, gerçek CUDA hücre segmentasyonu ve `cell_analyses` kaydı doğrulandı.
  - **Gerçek Chrome Playwright E2E:** Aurora giriş/kayıt/admin kartları, sürüklenebilir Nabız (4 köşe + sabit sohbet paneli), parola odak göz kapatma animasyonu (`Arm L`/`Arm R`), 10 gerçek uygulama ekran görüntüsü (`docs/images/01-aurora-welcome.webp` – `10-mobile-view.webp`) ve mobil görünüm (`390×844`) `0` sayfa hatasıyla doğrulandı.
  - **Canlı Gemini Interactions API (`v1beta`) ve Yerel Yedek:** `source: gemini` canlı çok turlu yanıtlar, `429`/`503`/`timeout` model yedek zinciri, çıkışta konuşma sıfırlama, gizlilik/tıbbi filtreler ve API kesintisinde 20 senaryoluk yerel Türkçe yedek testleri doğrulandı.
- **Hâlâ Çalıştırılmayan / Doğrulanmayan Testler:**
  - **Canlı Google OAuth 2.0:** Gerçek `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` tanımlı olmadığı için canlı Google hesabı ile uçtan uca giriş test edilmemiştir (kimlik bilgisi yokken `503` döndürdüğü doğrulandı).
  - **Çoklu Bağımsız Veri Seti Değerlendirmesi:** Baseline metrikleri yalnızca resmî örnek #9 içindir; V2.0 deneyleri henüz yapılmamıştır.
