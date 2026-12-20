# HücreLab AI

2 boyutlu (2D) mikroskop görüntülerinde **CellposeDINO ViT-B (`cpdino-vitb`)** ile hücre segmentasyonu ve sayımı yapan, **CellViT-256-x40-AMP (HIPT + PanNuke)** ile H&E doku yaması analizi sunan akademik araştırma ve eğitim platformu.

> **Kapsam Notu:** Bu uygulama yalnızca eğitim ve araştırma amaçlıdır. Klinik teşhis, kanser sınıflandırması veya tıbbi karar desteği sağlamaz. Yalnızca anonim görüntüler kullanılmalıdır.

## Ön Koşullar (Windows)

- Windows 10/11 (64-bit) ve internet bağlantısı (ilk kurulum indirmeleri için)
- **Node.js 24+** (Express API ve yerel frontend sunucusu)
- **Python 3.11** (`py -3.11`, Windows CellposeDINO AI servisi)
- **Git** (`dinov3` Python bağımlılığı için)
- **PostgreSQL 16+** (test edilen: 18)
- **NVIDIA GPU + uyumlu sürücü** (CUDA; GPU yoksa CellposeDINO otomatik CPU modunda çalışır)
- **CellViT (H&E Doku Analizi) için:** **WSL2 + Ubuntu** (`python3-venv`) ve WSL2 CUDA desteği

## Kurulum ve Çalıştırma

```powershell
git clone https://github.com/yusa447/HucreLab-AI.git
cd HucreLab-AI
.\KURULUM.bat
.\BASLAT.bat
```

1. **`KURULUM.bat`**
   - Sistem gereksinimlerini denetler; `.local/services.config.json` ve `backend/.env` yapılandırmasını (`backend/.env.example` şablonundan) hazırlar.
   - `backend` paketlerini (`npm ci`) ve PostgreSQL şemasını/migration'larını (`npm run db:setup`) uygular.
   - **CellposeDINO Windows Python ortamını** (`ai_service/.venv-cuda` veya `.venv-cpu`) proje içinde kurar/doğrular.
   - **CellViT WSL/Ubuntu Python ortamını** (`ai_service/setup-cellvit-wsl.sh` ile `$HOME/.venvs/hucrelab-cellvit`) ayrı olarak kurar/doğrular. WSL, Ubuntu, `python3-venv` veya WSL CUDA eksikse açıkça bildirir; ağırlık doğrulanmamışsa CellViT'i hazır saymaz.
   - Model ağırlıklarını ve izinli veri setlerini proje içindeki `.local/` dizinine indirip doğrular (geçerli dosyalar tekrar indirilmez).

2. **`BASLAT.bat`**
   - PostgreSQL bağlantısını kontrol eder; Express API (`127.0.0.1:3000`), FastAPI AI (`127.0.0.1:8001`) ve Frontend sunucusunu (`127.0.0.1:5500`) başlatır.
   - Hazır olduğunda tarayıcıda açılacak adres: **`http://127.0.0.1:5500/index.html`**

Yardımcı betikler: `DURUM.bat` (servis durumu), `DURDUR.bat` (servisleri güvenli kapatma), `BASLAT_YEREL.bat` (`BASLAT.bat` tarafından çağrılan yerel başlatıcı).

## Otomatik İndirilen Model ve Veri Kaynakları

| Bileşen | Kaynak | Proje İçi Konum | Not / Lisans |
| --- | --- | --- | --- |
| `cpdino-vitb` | Hugging Face (`mouseland/cellpose-sam`) | `.local/models/cellpose/cpdino-vitb` | SHA-256 doğrulamalı (~344 MB) |
| `CellViT-256-x40-AMP.pth` | Zenodo (`15094831`) | `.local/models/cellvit/CellViT-256-x40-AMP.pth` | SHA-256 doğrulamalı (~179 MB) |
| BBBC009v1 (5) / BBBC039v1 (200) | Broad Institute | `.local/datasets/` | CC0 1.0 |
| PanNuke (200 yama, 19 doku) | Hugging Face (`csmp-hub/pannuke`, fold1) | `.local/he-datasets/pannuke/` | CC BY-NC-SA 4.0 (kayıtlı pilot 10 meme yamasına aittir) |
| MoNuSeg 2018 (33 yama) | Resmî eğitim arşivi (Google Drive) | `.local/he-datasets/monuseg/` | CC BY-NC-SA 4.0, MD5 doğrulamalı |
| CMU-1-Small-Region (1 kesit) | OpenSlide Aperio test arşivi | `.local/he-datasets/cmu/` | Erişilebilirse indirilir; erişilemezse arayüz PanNuke örneğiyle açılır |

- **Google OAuth 2.0** ve **Gemini API** isteğe bağlıdır; kendi anahtarlarınızı `backend/.env` içine yazmadığınız sürece devre dışı kalır (Nabız yerel rehberle çalışır).
- **`admin / 1234` demo hesabı** varsayılan olarak **oluşturulmaz**. Yalnızca yerel ALMS demo kurulumunda açıkça onaylandığında (`E` yanıtı veya `KURULUM.bat -EnableDemoAdmin` / `SEED_DEMO_ADMIN=true`) oluşturulur. Üretim veya internet ortamında etkinleştirmeyin.
- Anonim şema ve 3 kurmaca laboratuvar kaydı için: `database/export-demo.sql`.

Üçüncü taraf lisans bildirimleri: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
