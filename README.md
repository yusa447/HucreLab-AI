# HücreLab AI

2 boyutlu (2D) mikroskop görüntülerinde **CellposeDINO ViT-B (`cpdino-vitb`)** ile hücre segmentasyonu ve sayımı yapan, **CellViT-256-x40-AMP (HIPT + PanNuke)** ile H&E doku yaması analizi sunan akademik araştırma ve eğitim platformu.

> **Kapsam Notu:** Bu uygulama yalnızca eğitim ve araştırma amaçlıdır. Klinik teşhis, kanser sınıflandırması veya tıbbi karar desteği sağlamaz. Yalnızca anonim görüntüler kullanılmalıdır.

## Ön Koşullar (Windows)

- Windows 10/11 (64-bit)
- **Node.js 24+** (Express API ve yerel frontend sunucusu)
- **Python 3.11** (`py -3.11`, Windows CellposeDINO AI servisi)
- **Git** (`dinov3` Python bağımlılığı için)
- **PostgreSQL 16+** (test edilen: 18)
- İsteğe bağlı (önerilen): **NVIDIA RTX GPU + uyumlu sürücü** (CUDA; GPU yoksa CellposeDINO otomatik CPU fallback ile çalışır)
- H&E Doku Analizi (CellViT) için: **WSL2 + Ubuntu** ve `python3-venv` (eksikse `KURULUM.bat` açıkça uyarır ve CellposeDINO kurulumunu engellemez)

## Kurulum ve Çalıştırma (2 Adım)

1. **`KURULUM.bat`** dosyasını çalıştırın.
   - Sistem gereksinimlerini kontrol eder, `.local/services.config.json` ve `backend/.env` yapılandırmasını (`backend/.env.example` şablonundan) hazırlar.
   - `backend` bağımlılıklarını (`npm ci`) ve PostgreSQL şemasını/migration'larını (`npm run db:setup`) uygular.
   - **CellposeDINO Windows Python ortamını** (`ai_service/.venv-cuda` veya `.venv-cpu`) proje içinde hazırlar/doğrular (dış kullanıcı klasörlerine bağımlı değildir).
   - `cpdino-vitb` model ağırlığını (~344 MB, SHA-256 doğrulamalı) kontrol eder; yoksa indirme kaynağını belirterek kurmayı önerir.
   - **CellViT WSL/Ubuntu Python ortamını** (`ai_service/setup-cellvit-wsl.sh` ile `$HOME/.venvs/hucrelab-cellvit` veya mevcut uyumlu WSL ortamı) ayrı olarak hazırlar/doğrular ve sonucunu `.local/services.config.json` içine yazar.
   - İsteğe bağlı BBBC009v1/BBBC039v1 veri setlerinin ve H&E örnek klasörlerinin durumunu raporlar.

2. **`BASLAT.bat`** dosyasını çalıştırın.
   - PostgreSQL bağlantısını kontrol eder; Express API (`127.0.0.1:3000`), FastAPI AI servisi (`127.0.0.1:8001`) ve Frontend sunucusunu (`127.0.0.1:5500`) başlatır.
   - Hazır olduğunda tarayıcıda açılacak adres: **`http://127.0.0.1:5500/index.html`**

Yardımcı betikler: `DURUM.bat` (servis durumu), `DURDUR.bat` (proje servislerini güvenli kapatma), `BASLAT_YEREL.bat` (`BASLAT.bat` tarafından çağrılan yerel başlatıcı).

## Veritabanı ve Anonim Demo Export

- `database/schema.sql`, `database/migrations/002..007` ve `database/seed_demo_labs.sql` şemayı ve kurmaca laboratuvar kayıtlarını oluşturur.
- `database/export-demo.sql` kişisel veri içermeyen anonim şema ve örnek laboratuvar export'udur.
- Yerel ders demosu için `backend/.env` içinde `SEED_DEMO_ADMIN=true` seçilirse `npm run db:setup` sırasında `admin / 1234` hesabı oluşturulur (üretim/internet ortamında etkinleştirmeyin).

## İsteğe Bağlı Veri Setleri ve Entegrasyonlar

- **BBBC009v1 / BBBC039v1 (CC0 1.0):** `scripts/setup-datasets.py` ile indirilebilir.
- **H&E Doku Veri Setleri:** `HucreLab-PanNuke-Teknik-Test` (200 galeri / 19 doku; kayıtlı teknik pilot 10 meme yaması), `HucreLab-MoNuSeg` (33 yama) ve `HucreLab-CellViT-Histoloji-Test` (1 etiketsiz CMU kesiti + `CellViT-256-x40-AMP.pth` önbelleği) proje üst klasöründe yer alıyorsa otomatik algılanır.
- **Google OAuth ve Gemini API:** İsteğe bağlıdır; `backend/.env.example` şablonundan yapılandırılır. Yapılandırılmadığında Nabız yerel rehber modunda çalışır.

Lisanslar ve üçüncü taraf bildirimleri için [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasına bakın.
