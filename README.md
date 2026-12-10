# HücreLab AI V2.0 — AI-Powered Cell Analysis Laboratory

[![Version](https://img.shields.io/badge/version-v2.0.0%20(develop%2Fv2)-2563eb?style=flat-square)](#v10-baseline-ve-planlanan-v20-yol-haritası)
[![CellposeDINO](https://img.shields.io/badge/Model-CellposeDINO%20ViT--B-2e7d6f?style=flat-square)](#cellposedino-model-mimarisi-ve-çalışma-mantığı)
[![PyTorch CUDA](https://img.shields.io/badge/PyTorch-2.11.0%2Bcu128-ee4c2c?style=flat-square&logo=pytorch&logoColor=white)](#kullanılan-teknolojiler)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)](#kullanılan-teknolojiler)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B%20%7C%20Express%205-339933?style=flat-square&logo=node.js&logoColor=white)](#kullanılan-teknolojiler)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169e1?style=flat-square&logo=postgresql&logoColor=white)](#postgresql-veritabanı-ve-ilişkiler)
[![Three.js](https://img.shields.io/badge/Three.js-0.170.0%20%7C%20WebGL-000000?style=flat-square&logo=three.js&logoColor=white)](#nabız-3d-dijital-asistan)
[![Gemini API](https://img.shields.io/badge/Gemini-Interactions%20API-4285f4?style=flat-square&logo=googlegemini&logoColor=white)](#opsiyonel-gemini-ve-google-oauth-yapılandırması)

> **Önemli Kapsam Uyarısı:** HücreLab AI V2.0 (V1.0.0 *Hasta Sesi* temelinden geliştirilmiştir), önceden eğitilmiş **CellposeDINO ViT-B (`cpdino-vitb`)** ağırlıklarının sıfırdan eğitilmeden ve değiştirilmeden web arayüzüne entegre edildiği bir **eğitim ve araştırma platformudur**. Hücre türü veya kanser sınıflandırması yapmaz; **tıbbi teşhis, tedavi veya klinik karar desteği sağlamaz.**

---

## Projenin Amacı ve Kapsamı

**HücreLab AI**, 2D mikroskop görüntülerindeki hücreleri yapay zekâ destekli örnek segmentasyonu (*instance segmentation*) ile ayrı ayrı işaretleyen, sayan, kaplama ve alan istatistiklerini hesaplayan full-stack bir web uygulamasıdır.

- **V1.0.0 Baseline (`main` / `v1.0.0`):** Upstream `MouseLand/cellpose` 4.2.1.1 ve `DINOv3 ViT-B` tabanlı orijinal `cpdino-vitb` ağırlıkları üzerinde çalışan ilk kararlı tam yığın web entegrasyonu.
- **V2.0 Platform (`develop/v2` — Güncel):** HücreLab AI kimliği, Türkçe PostgreSQL şeması (`hucrelab_ai`), oturum zorunluluğu, BBBC009v1 (5 görüntü) ve BBBC039v1 (200 görüntü) veri seti entegrasyonu, profil fotoğrafı ve Google OAuth hesap bağlama, CSV/XLSX dışa aktarma, kompakt Admin Paneli ve isteğe bağlı tek-origin güvenli internet erişimi (`127.0.0.1:8080` + izole `hucrelab_ai_public` + ngrok `--inspect=false`). Model ağırlıkları ve `inference.py` değiştirilmemiştir.
- **Gelecek Model Çalışmaları (Henüz Uygulanmadı):** TTA, LoRA/adapters, domain adaptation ve quantization gibi model eğitimi/iyileştirmeleri bu sürümde uygulanmamıştır.

---

## İçindekiler

- [Uygulamanın Temel Özellikleri](#uygulamanın-temel-özellikleri)
- [Gerçek Uygulama Ekran Görüntüleri](#gerçek-uygulama-ekran-görüntüleri)
- [CellposeDINO Model Mimarisi ve Çalışma Mantığı](#cellposedino-model-mimarisi-ve-çalışma-mantığı)
- [Modelin Neden Seçildiği](#modelin-neden-seçildiği)
- [Kullanılan Veri Setleri ve Örnek Görüntüler](#kullanılan-veri-setleri-ve-örnek-görüntüler)
- [Gerçek Deneysel Sonuçlar](#gerçek-deneysel-sonuçlar)
- [Sistem Mimarisi](#sistem-mimarisi)
- [Hücre Analizi İşlem Akışı](#hücre-analizi-işlem-akışı)
- [Nabız 3D Dijital Asistan](#nabız-3d-dijital-asistan)
- [Kullanılan Teknolojiler](#kullanılan-teknolojiler)
- [Klasör Yapısı](#klasör-yapısı)
- [Sistem Gereksinimleri](#sistem-gereksinimleri)
- [Windows Kurulum ve Başlatma](#windows-kurulum-ve-başlatma)
- [Opsiyonel Gemini ve Google OAuth Yapılandırması](#opsiyonel-gemini-ve-google-oauth-yapılandırması)
- [API Endpoint Özeti](#api-endpoint-özeti)
- [PostgreSQL Veritabanı ve İlişkiler](#postgresql-veritabanı-ve-ilişkiler)
- [Güvenlik, Yetkilendirme ve Gizlilik](#güvenlik-yetkilendirme-ve-gizlilik)
- [Gerçek Test Sonuçları ve Bilinen Sınırlamalar](#gerçek-test-sonuçları-ve-bilinen-sınırlamalar)
- [V1.0 Baseline ve Planlanan V2.0 Yol Haritası](#v10-baseline-ve-planlanan-v20-yol-haritası)
- [Akademik Proje Bilgileri](#akademik-proje-bilgileri)
- [Üçüncü Taraf Kaynaklar ve Lisanslar](#üçüncü-taraf-kaynaklar-ve-lisanslar)

---

## Uygulamanın Temel Özellikleri

- **Aurora Karşılama ve Cam Efektli Üyelik Akışı:** WebGL/Canvas tabanlı Aurora arka planı üzerinde kesintisiz geçiş yapan E-posta Girişi, Yeni Hesap Oluşturma, Admin Girişi ve opsiyonel Google OAuth kartları.
- **Gerçek CUDA/CPU Hücre Segmentasyonu:** Anonim 2D `PNG`, `JPEG`, `WEBP` veya tek kare `TIFF` (en az 32×32 px, en fazla 4 milyon piksel, maks 5 MB) yükleme veya hazır örnek görüntü seçme; renkli maske overlay, hücre sayısı, ortalama hücre alanı (px²), kaplama oranı (%) ve çıkarım süresi.
- **Kullanıcı Bazlı Analiz Geçmişi:** PostgreSQL'de tutulan son 30 sayısal analiz kaydı (ham görüntüler ve dosya adları kaydedilmez; oturumlu kullanıcı kendi kayıtlarını, admin tüm kayıtları görür).
- **Model Performansı Paneli:** Resmî örnek #9 üzerinde doğrulanmış CPU ve RTX 3050 baseline karşılaştırması ve SHA-256 ağırlık doğrulama bilgisi.
- **Hücre Galerisi ve Kurmaca Laboratuvar Yönetimi:** Örnek mikroskop görüntüleri, 2×2 analiz akışı, etkileşimli harita ve PostgreSQL destekli kurmaca laboratuvar kayıt güncelleme ekranı.
- **Hesabım ve Admin Paneli:** Tuzlu `scrypt` parola hashleme, `HttpOnly` sunucu oturumları, profil düzenleme ve yalnızca `admin` rolüne açık yönetim paneli (`401`/`403` korumalı).
- **Nabız 3D Dijital Asistan:** Sürüklenebilir 3D maskot, şifre girerken göz kapatma animasyonu, Gemini API + çoklu model yedek zinciri, oturum izoleli 10 mesajlık hafıza ve çevrimdışı yerel rehber.

---

## Gerçek Uygulama Ekran Görüntüleri

Aşağıdaki görseller gerçek Google Chrome ve çalışan yerel servisler (PostgreSQL + Express + FastAPI CUDA + Frontend) üzerinden sentetik demo verileriyle alınmıştır.

| Aurora Karşılama Ekranı | Cam Efektli Giriş Kartı |
| :---: | :---: |
| ![Aurora Karşılama](docs/images/01-aurora-welcome.webp) | ![Giriş Ekranı](docs/images/02-login.webp) |

| Hücre Analizi (Gerçek CUDA Segmentasyon Sonucu) | Model Performansı (V1.0 Baseline) |
| :---: | :---: |
| ![Segmentasyon Sonucu](docs/images/04-segmentation-result.webp) | ![Model Performansı](docs/images/06-model-performance.webp) |

| Admin Paneli | Nabız 3D Asistan ve Sohbet |
| :---: | :---: |
| ![Admin Paneli](docs/images/08-admin-dashboard.webp) | ![Nabız Sohbet](docs/images/09-nabiz-chat.webp) |

**Diğer Ekran Görüntüleri (`docs/images/`):**
[Hücre Analizi Giriş](docs/images/03-cell-analysis.webp) · [Analiz Geçmişi](docs/images/05-analysis-history.webp) · [Hücre Galerisi](docs/images/07-cell-gallery.webp) · [Mobil Görünüm (390×844)](docs/images/10-mobile-view.webp)

---

## CellposeDINO Model Mimarisi ve Çalışma Mantığı

Uygulama, upstream [MouseLand/cellpose](https://github.com/MouseLand/cellpose) (`4.2.1.1`) paketini doğrudan bağımlılık olarak kullanır; model kaynak kodu kopyalanmaz ve ağırlıklar değiştirilmez.

1. **Ön İşleme (`transforms.py`):** Yüklenen 2D görüntü doğrulanır, RGB uzayına dönüştürülür ve normalize edilir (3D, çok kareli TIFF ve ham çok kanallı float veriler bu web sürümünde desteklenmez).
2. **Omurga ve Akış Tahmini (`vit.py` — `CPDINO`):** Sabitlenmiş commit (`6876159a11b4df116f30f667f8c9888617df0751`) üzerinden gelen **DINOv3 ViT-B** kodlayıcı ve orijinal `cpdino-vitb` ağırlığı (`343.599.997` bayt, SHA-256 doğrulamalı) üzerinde `batch_size=1` ve `tile_size=384` (CUDA OOM hatasında `CELLPOSE_TILE_SIZE=256` ile yeniden başlatma desteği) ile hücre akış alanları ve olasılık haritası üretilir.
3. **Maske Oluşturma (`core.py` / `dynamics.py`):** Akış dinamikleriyle her hücreye benzersiz pozitif instance etiketi atanır; toplam hücre sayısı, ortalama hücre alanı (px²), kaplama oranı (%) ve renkli PNG overlay hesaplanır.

Ayrıntılar: [docs/03-model.md](docs/03-model.md) · [experiments/baseline/manifest.json](experiments/baseline/manifest.json)

---

## Modelin Neden Seçildiği

- **Genelleyici 2D Hücre Segmentasyonu:** Cellpose mimarisi, farklı mikroskopi kontrast ve yoğunluklarında üst üste binen hücreleri ayırmada yaygın kabul gören bir temel (baseline) sunar.
- **DINOv3 ViT-B Görsel Temsili:** Öz-denetimli (self-supervised) ViT-B omurgası, sıfırdan eğitim gerektirmeden güçlü sınır ve doku özellikleri çıkarır.
- **4 GB Laptop VRAM Uyumluluğu:** `batch=1` ve `tile=384` ayarlarıyla NVIDIA GeForce RTX 3050 Laptop GPU (4096 MiB VRAM) üzerinde `548 MiB` ayrılmış bellek ile kararlı çalışır; GPU olmayan cihazlarda CPU'ya düşebilir.

---

## Kullanılan Veri Setleri ve Örnek Görüntüler

- **Resmî Doğrulama Örneği (#9):** [Cellpose resmî örnek arşivi (`imgs_cyto3.npz`)](https://www.cellpose.org/static/data/imgs_cyto3.npz) içindeki `9` numaralı örnek (`520 × 704`, 3 kanallı float görüntü, `125` etiketli gerçek hücre).
- **Web Arayüzü Örnek Görseli:** `frontend/assets/cell/example.webp`, örnek #9'un RGB görsel önizlemesidir. Web yükleme demosu içindir; float NPZ verisiyle birebir aynı sayısal girdi değildir.
- **Veri Koşulları:** Cellpose eğitim verisi ve örnekleri **CC BY-NC** (ticari olmayan eğitim/araştırma) koşullarına tabidir. Ham `.npz` arşivleri ve 343 MB model ağırlığı depoya dahil edilmez. Ayrıntı: [data/samples/README.md](data/samples/README.md)

---

## Gerçek Deneysel Sonuçlar

Aşağıdaki metrikler `experiments/baseline/test_cellpose.py` ile **tek bir resmî örnek (#9, 520×704, gerçek 125 hücre)** üzerinde elde edilen gerçek JSON çıktılarından (`cpu-example9.json`, `rtx3050-example9.json`) alınmıştır. **Tüm bir veri seti performansı veya bağımsız klinik doğrulama değildir; ön eğitim veri sızıntısı dışlanmamıştır.**

| Metrik | CPU (Referans) | NVIDIA RTX 3050 Laptop (4 GB) | Açıklama |
| :--- | :---: | :---: | :--- |
| **Model / Sürüm** | `cpdino-vitb` / `4.2.1.1` | `cpdino-vitb` / `4.2.1.1` | Orijinal ağırlık (`modified_weights: false`) |
| **PyTorch Ortamı** | `2.15.0+cpu` | `2.11.0+cu128` (Sürücü `591.86`) | `batch=1`, `tile=384` |
| **Gerçek / Tahmin Hücre** | `125` / `123` (Hata: `2`) | `125` / `123` (Hata: `2`) | Mutlak sayım hatası `2` |
| **Foreground Dice** | `0.9596` (%95,96) | `0.9595` (%95,95) | Ön plan maske örtüşmesi |
| **Cellpose AP@0.50** | `0.9375` (%93,75) | `0.9375` (%93,75) | IoU ≥ 0.50 ortalama kesinlik |
| **Cellpose AP@0.75** | `0.5696` (%56,96) | `0.6000` (%60,00) | IoU ≥ 0.75 yüksek eşik |
| **Inference Süresi** | `12.046 sn` | `2.137 sn` | GPU ile ~5,6× hızlanma |
| **Tepe CUDA Belleği** | — | `255.52 MiB` alloc / `548.00 MiB` res. | 4096 MiB VRAM sınırının altında |

> **Web RGB Örnek Ölçümü (`docs/08-dogrulama-raporu.md`):** `ai_service/inference.py` üzerinden `frontend/assets/cell/example.webp` (`704 × 520` RGB) ile yapılan gerçek CUDA çalışmasında **122 hücre**, **2,100 sn**, **%65,36 kaplama**, **1961,15 px² ortalama alan** ve **499,30 MiB alloc / 548,00 MiB reserved** bellek ölçülmüştür. Yeni yüklenen etiketlenmemiş görsellerde Dice/AP hesaplanmaz.

---

## Sistem Mimarisi

```mermaid
flowchart LR
    U["Tarayıcı (Chrome / Mobil)"] -->|"HTTP :5500"| FE["Frontend (HTML/CSS/ES Modules + Three.js)"]
    FE -->|"REST + HttpOnly Cookie :3000"| BE["Backend API (Node.js 24 + Express 5)"]
    BE -->|"SQL (pg) :5432"| DB[("PostgreSQL 18")]
    BE -->|"HTTP octet-stream :8001 (localhost)"| AI["AI Servisi (FastAPI + Uvicorn)"]
    AI -->|"PyTorch CUDA/CPU"| CP["CellposeDINO (cpdino-vitb)"]
    BE -.->|"Opsiyonel HTTPS (PII Filtreli)"| GEM["Gemini Interactions API v1beta"]
    BE -.->|"Opsiyonel OAuth 2.0 PKCE"| GOO["Google OAuth"]
```

Ayrıntılar: [docs/01-mimari.md](docs/01-mimari.md) · [docs/10-entegrasyon.md](docs/10-entegrasyon.md)

---

## Hücre Analizi İşlem Akışı

```mermaid
sequenceDiagram
    participant K as Kullanıcı (Tarayıcı)
    participant E as Express API (:3000)
    participant A as FastAPI AI (:8001)
    participant P as PostgreSQL (:5432)

    K->>E: POST /api/cells/segment (2D görüntü ≤ 5 MB)
    E->>E: Boyut, MIME, hız sınırı ve eşzamanlılık kontrolü
    E->>A: POST /segment (localhost, tek işlem kilidi)
    A->>A: RGB dönüştürme + CellposeDINO (tile 384 / OOM 256)
    A-->>E: PNG overlay + hücre sayısı, alan, kaplama, süre
    E->>P: INSERT cell_analyses (yalnızca sayısal özet, görüntü yok)
    P-->>E: Kayıt ID
    E-->>K: JSON yanıt (overlay + metrikler + saved durumu)
```

---

## Nabız 3D Dijital Asistan

- **3D Model ve Render:** Yerel sabit sürüm **Three.js `0.170.0`** (`GLTFLoader`) ile `frontend/assets/nabiz/nabiz.glb` render edilir; WebGL desteklenmiyorsa `nabiz-fallback.png` devreye girer. Gizli sekmelerde ve `prefers-reduced-motion` modunda döngü durdurulur; adaptif DPR çözünürlüğü uygulanır.
- **Mevcut 12 Animasyon Klibi:** `Walk`, `Happy`, `Type`, `TypeStart`, `TypeEnd`, `TypeLoop`, `Wave`, `Think`, `Idle`, `LookLeft`, `LookRight`, `Sleep`.
- **Sürükleme ve Prosedürel Fizik:** Pointer Events + `requestAnimationFrame` ile ekranın her köşesine sürüklenebilir; sürükleme hızına bağlı yaylı eğilme (*roll/yaw/pitch*) uygular, konumunu `localStorage`'da saklar ve sabit `#nabiz-chat` penceresini etkilemez.
- **Şifre Gizliliği ("Şifrene Bakmıyorum"):** Parola alanlarına (`input[type="password"]`) odaklanıldığında `Arm L` ve `Arm R` kemikleri yumuşak geçişle gözleri kapatır, odaktan çıkınca iner, başarılı girişte `Happy` oynatır. Parola değerini asla okumaz veya iletmez.
- **Gemini API ve Model Yedek Zinciri:** Resmi `v1beta/interactions` ucu (`store: false`, `step_list`, `thinking_level: minimal`) üzerinden `gemini-3.5-flash-lite → gemini-3.5-flash → gemini-3.1-flash-lite` zinciriyle `429`/`503`/`timeout` toleransı ve toplam `18 sn` bütçe kontrolü sağlar.
- **Konuşma Hafızası ve Yerel Rehber:** Kullanıcı/oturum izoleli son 10 mesajlık geçici hafıza (çıkışta sıfırlanır), aktif sayfa farkındalığı, zorunlu PII/tıbbi teşhis filtresi ve API kesintisinde doğal küçük sohbet + Türkçe yazım hatası toleranslı yerel FAQ yedeği içerir.

---

## Kullanılan Teknolojiler

| Katman | Teknoloji / Sürüm | Görev |
| :--- | :--- | :--- |
| **Frontend** | HTML5, CSS3, Vanilla JS (ES Modules) | SPA yönlendirme, Aurora arka plan, analiz ve yönetim ekranları |
| **3D Grafik** | Three.js `0.170.0` (MIT, yerel) | Nabız 3D GLB maskotu, 12 klip, prosedürel eğilme ve göz kapatma |
| **Backend** | Node.js `24+`, Express `^5.1.0`, `pg ^8.16.0` | REST API, `scrypt` kimlik doğrulama, CORS, hız sınırı, AI/Gemini proxy |
| **Veritabanı** | PostgreSQL `18` | Üyelik, sunucu oturumları, analiz özetleri, kurmaca laboratuvarlar |
| **AI Servisi** | Python `3.11`, FastAPI, Uvicorn | `localhost:8001` segmentasyon servisi, eşzamanlılık ve OOM koruması |
| **Derin Öğrenme** | PyTorch `2.11.0+cu128`, Cellpose `4.2.1.1`, DINOv3 | `cpdino-vitb` hücre segmentasyonu (CUDA / CPU) |
| **Yapay Zekâ Sohbet** | Gemini Interactions API (`v1beta`) | Opsiyonel Nabız doğal dil asistanı + yerel FAQ yedeği |

---

## Klasör Yapısı

```text
Hasta_Sesi/
├── ai_service/           # FastAPI (:8001), CellposeDINO inference ve requirements.txt
├── backend/              # Express 5 (:3000), auth, admin, cells, assistant ve DB betikleri
├── config/               # services.config.example.json (taşınabilir yerel yapılandırma şablonu)
├── data/samples/         # Örnek görüntü kaynağı ve lisans notları
├── database/             # schema.sql, migrations/, seed*.sql, export-demo.sql, restore betikleri
├── docs/                 # Mimari, API, model, DB, güvenlik, doğrulama, ALMS ve ekran görüntüleri
├── experiments/baseline/ # Gerçek CPU/RTX 3050 JSON raporları, SHA-256 manifest, test_cellpose.py
├── frontend/             # HTML/CSS/JS, Aurora, Nabız (Three.js 0.170.0), örnek görsel
├── scripts/              # Windows PowerShell KURULUM, START, STATUS, STOP betikleri
├── tests/                # İzole test DB korumalı API ve tarayıcı testleri
├── KURULUM.bat / BASLAT_YEREL.bat / BASLAT_INTERNET.bat / DURDUR.bat / DURUM.bat  # Tek tıkla Windows kurulum ve servis yönetimi
├── KURULUM.md            # Ayrıntılı kurulum kılavuzu
└── THIRD_PARTY_NOTICES.md # Üçüncü taraf kütüphane, model ve varlık lisans notları
```

---

## Sistem Gereksinimleri

- **İşletim Sistemi:** Windows 10/11 (64-bit) — mevcut kurulum ve başlatma betikleri Windows PowerShell 5.1+ içindir.
- **Zorunlu Yazılımlar:** Node.js `24+`, Python `3.11`, PostgreSQL `16+` (test edilen: `18`), Git.
- **Donanım:** Minimum 8 GB RAM; GPU hızlandırması için CUDA destekli NVIDIA RTX ekran kartı (minimum 4 GB VRAM önerilir; GPU yoksa CPU üzerinde çalışır).
- **Disk:** Python CUDA ortamı + `cpdino-vitb` ağırlığı (~343 MB) için yaklaşık 6–8 GB boş alan.

---

## Windows Kurulum ve Başlatma

Ayrıntılı adımlar için [KURULUM.md](KURULUM.md) belgesine bakın. Proje kökündeki `.bat` dosyaları tüm kurulum ve servis yaşam döngüsünü yönetir:

1. **`KURULUM.bat`** (`scripts/KURULUM.ps1`): Node.js, Python, Git, PostgreSQL ve NVIDIA CUDA durumunu kontrol eder; eksik bağımlılıkları onayınızla kurar, `.local/services.config.json` ve `backend/.env` şablonunu hazırlar, yerel taşınabilir PostgreSQL kullanılıyorsa veritabanını otomatik başlatıp şemayı kurar (mevcut sistem PostgreSQL'i kullanılıyorsa `backend/.env` içindeki `DATABASE_URL` rol/parola bilgisinin güncellenmesi gerekir).
2. **`BASLAT_YEREL.bat`** (`scripts/START.ps1`): PostgreSQL (`5432`), Express (`3000`), FastAPI AI (`8001`) ve Frontend (`5500`) servislerini görünür konsol pencereleri açmadan arka planda başlatır, sağlık kontrollerini doğrular ve `http://127.0.0.1:5500/index.html` adresini tarayıcıda açar.
3. **`BASLAT_INTERNET.bat`** (`scripts/START_PUBLIC.ps1`): İsteğe bağlı internet (public) modu için PostgreSQL (`5432`), FastAPI AI (`8001`) ve tek-origin Public Gateway (`127.0.0.1:8080`, izole `hucrelab_ai_public`) başlatır; tüm sağlık/güvenlik kontrolleri geçerse ngrok HTTPS tünelini (`--inspect=false`) açar ([docs/12-public-erisim.md](docs/12-public-erisim.md)).
4. **`DURDUR.bat`** (`scripts/STOP.ps1`): Önce varsa ngrok tünelini, ardından yalnızca projeye ait çalışan servisleri güvenli şekilde durdurur.
5. **`DURUM.bat`** (`scripts/STATUS.ps1`): Tüm yerel servislerin, Public Gateway'in ve ngrok tünelinin canlı durumunu raporlar. Servis logları `.local/logs/` altında tutulur.

> **Yerel Ders Demosu Admin Girişi:** `backend/.env` içinde `SEED_DEMO_ADMIN=true` (`NODE_ENV != production`) etkinse `admin` / `1234` hesabı oluşturulur. İnternete açık ortamda bu seçenek kesinlikle kapatılmalıdır.

---

## Opsiyonel Gemini ve Google OAuth Yapılandırması

Her iki entegrasyon da isteğe bağlıdır; `backend/.env.example` şablonundan `backend/.env` dosyasına tanımlanır:

- **Gemini API (`GEMINI_API_KEY`, opsiyonel `GEMINI_MODEL`):** Tanımlıysa Nabız doğal dil yanıtları için Gemini Interactions API'yi kullanır (varsayılan hız sınırı: `10/dk`, `60/gün`). **Not:** Gemini API internet bağlantısı gerektirir ve ücretsiz katmanda model başına günlük/dakikalık kota (`HTTP 429`) veya geçici yoğunluk (`HTTP 503`) sınırlamaları oluşabilir; bu durumlarda sistem otomatik olarak yedek modele, ardından yerel rehbere geçer.
- **Google OAuth (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`):** PKCE akışı kaynak kodda uygulanmıştır; ancak gerçek Google Cloud kimlik bilgileriyle canlı uçtan uca oturum açma **bu geliştirme ortamında doğrulanmamıştır**. Kimlik bilgileri tanımlı değilse sistem sahte giriş üretmez ve `HTTP 503` döndürür.

---

## API Endpoint Özeti

| Yöntem | Endpoint | Yetki | Açıklama |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Herkese açık | PostgreSQL bağlantı kontrolü |
| `GET` | `/api/auth/config`, `/api/auth/me` | Herkese açık | OAuth durumu ve aktif oturum bilgisi |
| `POST` | `/api/auth/register`, `/login`, `/logout` | Herkese açık (rate-limit) | Üyelik kaydı, giriş (`scrypt`), çıkış |
| `PATCH` | `/api/auth/profile` | Oturum (`user`/`admin`) | Profil güncelleme |
| `GET` | `/api/auth/google`, `/google/callback` | Herkese açık | Opsiyonel Google OAuth 2.0 (PKCE) |
| `GET` | `/api/admin/overview` | Yalnızca `admin` | Kullanıcılar, tüm analizler, servis durumu |
| `GET/PATCH` | `/api/labs`, `/api/labs/:id` | Açık / Oturum | Kurmaca laboratuvar kayıtları |
| `GET/POST` | `/api/cells/health`, `/segment`, `/history` | Açık (rate-limit) | CellposeDINO segmentasyon ve son 30 kayıt |
| `GET/POST` | `/api/assistant/status`, `/ask`, `/reset` | Açık (rate-limit) | Nabız rehberi ve oturum bazlı sıfırlama |

Tam sözleşme: [docs/02-api.md](docs/02-api.md)

---

## PostgreSQL Veritabanı ve İlişkiler

- **`users`:** Kullanıcı kimliği, `scrypt` parola özeti, rol (`user`/`admin`) ve profil alanları.
- **`user_sessions`:** `users.id` ilişkili `HttpOnly` oturum kayıtları (veritabanında yalnızca SHA-256 token özeti saklanır).
- **`oauth_accounts`:** `users.id` ilişkili harici OAuth sağlayıcı bağlantıları.
- **`cell_analyses`:** Opsiyonel `user_id` ilişkili sayısal segmentasyon özetleri (hücre sayısı, boyut, ortalama alan, kaplama, süre — ham görüntü ve dosya adı tutulmaz).
- **`research_labs`:** Hücre Galerisi için kurmaca laboratuvar kayıtları.

Şema, migration ve anonim export/restore detayları: [docs/04-database.md](docs/04-database.md)

---

## Güvenlik, Yetkilendirme ve Gizlilik

- **Kimlik Doğrulama:** Tuzlu `scrypt` + `crypto.timingSafeEqual`; `HttpOnly; SameSite=Lax` oturum çerezi; rol tabanlı `401`/`403` denetimi.
- **CORS ve Başlıklar:** Yalnızca `FRONTEND_ORIGIN` kaynağına izin verilir; `X-Content-Type-Options: nosniff` ve `Referrer-Policy: no-referrer` uygulanır.
- **Sohbet Gizliliği:** Kural tabanlı PII/tıbbi teşhis/parola/token/base64-görüntü filtresi hem istemcide hem sunucuda Gemini öncesinde çalışır (kusursuz garanti vermez; kişisel/sağlık verisi paylaşılmamalıdır). Kullanıcılar arası sohbet hafızası izoledir ve çıkışta temizlenir.
- **Hizmet Koruması:** Segmentasyon ve asistan uçlarında hız sınırı (`429`) ve AI servisinde sınırlı eşzamanlılık uygulanır.

Ayrıntılar: [docs/07-kapsam-ve-guvenlik.md](docs/07-kapsam-ve-guvenlik.md)

---

## Gerçek Test Sonuçları ve Bilinen Sınırlamalar

- **Doğrulanan Testler:**
  - Gerçek NVIDIA RTX 3050 Laptop GPU üzerinde `cpdino-vitb` SHA-256 doğrulaması ve canlı CUDA segmentasyonu (`2,100 sn` — RGB örnek, `2,137 sn` — NPZ örnek #9).
  - Gerçek PostgreSQL + Express + FastAPI + Chrome Playwright uçtan uca testleri: Aurora giriş/kayıt/admin akışı, `admin`/`1234` oturum ve rol denetimi, sürüklenebilir Nabız (4 köşe), parola odak göz kapatma, canlı Gemini API (`source: gemini`) + API kesintisinde 20 senaryoluk yerel yedek ve çıkışta bağlam sıfırlama.
  - Bağımsız Codex CLI (`--sandbox read-only`) teknik güvenlik ve kod denetimleri.
- **Bilinen Sınırlamalar:**
  - `experiments/baseline/` metrikleri tek bir resmî örneğe (#9) aittir; bağımsız çoklu veri seti doğrulaması yapılmamıştır.
  - 3D hacim, çok kareli TIFF ve ham çok kanallı float görüntüler web arayüzünde desteklenmez.
  - Google OAuth canlı Google Cloud kimlik bilgileriyle uçtan uca test edilmemiştir.
  - Gemini ücretsiz katmanda model başına günlük/dakikalık kota (`429`) veya geçici yoğunluk (`503`) nedeniyle yerel rehber yedeğine düşebilir.
  - Nabız PII/tıbbi filtresi kural tabanlıdır ve kusursuz tespit garantisi vermez.

Ayrıntılı test kaydı: [docs/08-dogrulama-raporu.md](docs/08-dogrulama-raporu.md)

---

## V1.0 Baseline ve Planlanan V2.0 Yol Haritası

| Sürüm | Durum | Kapsam |
| :--- | :---: | :--- |
| **V1.0.0 Baseline** | **Tamamlandı (Mevcut)** | Orijinal `cpdino-vitb` web entegrasyonu, PostgreSQL üyelik/admin, CUDA/CPU segmentasyon, Aurora arayüzü, Nabız 3D + Gemini/yerel rehber, Windows tek tıkla kurulum |
| **V2.0 (Planlanan)** | **Planlandı (Henüz Yapılmadı)** | Veri/eğitim lisansı ve hasta/örnek bazlı bağımsız test ayrımı doğrulandıktan sonra TTA, LoRA/adapters, domain adaptation veya quantization deneyleri; AP@0.50/0.75, Dice, sayım hatası, latency ve VRAM kıyaslamaları |

---

## Akademik Proje Bilgileri

- **Geliştirici:** Yuşa Tekdemir
- **Üniversite:** İstanbul Topkapı Üniversitesi
- **Bölüm / Ders:** Bilgisayar Mühendisliği — Web Tasarımı Final Projesi
- **Sürüm:** `v1.0.0` (CellposeDINO Baseline)
- **Ek Ders Dokümantasyonu:** [docs/README.md](docs/README.md) · [30 ALMS Kriteri Kanıtları](docs/09-alms-kriterleri.md)

---

## Üçüncü Taraf Kaynaklar ve Lisanslar

- **Cellpose (`4.2.1.1`):** MouseLand — BSD-3-Clause ([github.com/MouseLand/cellpose](https://github.com/MouseLand/cellpose))
- **DINOv3:** Meta — özel Meta DINOv3 lisansı (`6876159a11b4df116f30f667f8c9888617df0751` commitindeki `LICENSE.md`)
- **`cpdino-vitb` Ağırlıkları & Örnek Veri (`imgs_cyto3.npz`):** [Hugging Face `mouseland/cellpose-sam`](https://huggingface.co/mouseland/cellpose-sam) / Cellpose eğitim verisi **CC BY-NC** (ticari olmayan araştırma/eğitim)
- **Three.js (`0.170.0`):** MIT License (`frontend/vendor/three/LICENSE`)
- **Diğer Kütüphaneler:** Express, `pg`, PyTorch, torchvision, FastAPI, Uvicorn, Pillow, NumPy ve Google Gemini API kendi upstream lisans/hizmet koşullarına tabidir.
- **3D Maskot Varlıkları (`nabiz.glb`, `nabiz-fallback.png`) ve Proje Lisansı:** Ayrıntılı kaynak ve doğrulama notları için [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasına bakın.
