# Üçüncü Taraf Bileşenler ve Varlık Kaynakları

> **Proje Lisansı Notu:** Bu deponun kendi kaynak kodu ve proje-özgü özgün varlıkları için proje lisansı (ör. MIT / Apache-2.0 / Tüm Hakları Saklıdır) proje sahibi (Yuşa Tekdemir) tarafından daha sonra belirlenecektir; bu belgede proje sahibinin adına bir lisans atanmamıştır.

## Proje-Özgü Özgün Varlıklar (First-Party)
- **`frontend/assets/nabiz/nabiz.glb` (`1,66 MB`) ve `frontend/assets/nabiz/nabiz-fallback.png` (`172 KB`)**:
  - **Kaynak / Üretim Kanıtı:** Hasta Sesi projesi için Blender (`Khronos glTF Blender I/O v4.3.47` / Blender Cycles, `nabiz_3d_v04/nabiz.blend`, `2026-12-07`) ile prosedürel geometri ve malzeme düğümlerinden (`Nabiz_ROOT`, `Mint heart head`, `Belly ECG`, `Laptop ECG`, `Pine green • body`, `Jade pulse`) sıfırdan üretilmiş proje-özgü 3D maskot ve önizleme görselidir.
  - **Üçüncü Taraf İçerik Kontrolü:** GLB dosyası içinde harici doku/görsel (`images: []`) veya üçüncü taraf model telif kaydı bulunmaz; 12 gömülü animasyon klibi (`Walk`, `Happy`, `Type`, `TypeStart`, `TypeEnd`, `TypeLoop`, `Wave`, `Think`, `Idle`, `LookLeft`, `LookRight`, `Sleep`) proje kapsamına özeldir.
  - **Hak ve Paylaşım Durumu:** Üçüncü taraf yeniden dağıtım engeli içermez; depo sahibinin (Yuşa Tekdemir) kendi proje lisans politikasına tabidir.

## Üçüncü Taraf Model, Veri, API ve Kütüphaneler
- **Cellpose (`4.2.1.1`)** (MouseLand — **BSD-3-Clause** kaynak kodu): https://github.com/MouseLand/cellpose
- **DINOv3** (Meta — özel **Meta DINOv3 Lisansı**, sabitlenen commit `6876159a11b4df116f30f667f8c9888617df0751` içindeki `LICENSE.md` dosyasına tabidir): https://github.com/facebookresearch/dinov3
- **Model Ağırlıkları (`cpdino-vitb`)**: https://huggingface.co/mouseland/cellpose-sam — Depoya dahil edilmez, ilk çalıştırmada indirilir. Hugging Face deposu BSD-3-Clause gösterirken, Cellpose belgeleri eğitim verisinin **CC BY-NC** (ticari olmayan eğitim/araştırma) koşullarına tabi olduğunu belirtir. SHA-256 doğrulama özeti `experiments/baseline/manifest.json` içinde kayıtlıdır.
- **Cellpose Resmî Örnek Verisi (`frontend/assets/cell/example.webp`)**: https://www.cellpose.org/static/data/imgs_cyto3.npz (#9 numaralı örneğin RGB önizlemesi; MouseLand / Cellpose, ticari olmayan eğitim ve araştırma amaçlı **CC BY-NC** koşullarına tabidir).
- **BBBC009v1 — Human Red Blood Cells (DIC)**: https://bbbc.broadinstitute.org/BBBC009 — **CC0 1.0 Public Domain Dedication** (Görüntüler: Jeffrey Skerker / Roger Wiegand; Referans konturlar: Tom Morgan / Anne Carpenter; Atıf: *Ljosa et al., Nature Methods, 2012*). Ham veri dosyaları Git deposuna dahil edilmez; `scripts/setup-datasets.py` ile yerel `.local/datasets/BBBC009v1/` altına indirilir.
- **BBBC039v1 — Nuclei of U2OS Cells (Fluorescence, Hoechst)**: https://bbbc.broadinstitute.org/BBBC039 — **CC0 1.0 Public Domain Dedication** (200 adet 16-bit floresan mikroskop görüntüsü, 200 PNG çekirdek maskesi ve resmî train/validation/test metadata listesi; Atıf: *Caicedo et al., Cytometry Part A, 2019* · Broad Bioimage Benchmark Collection). Ham veri dosyaları Git deposuna dahil edilmez; `scripts/setup-datasets.py` ile yerel `.local/datasets/BBBC039v1/` altına indirilir.
- **Three.js (`0.170.0`)**: **MIT License** (`frontend/vendor/three/LICENSE` — `three.module.min.js`, `GLTFLoader.js`, `BufferGeometryUtils.js`).
- **Google Gemini Interactions API**: Opsiyonel sunucu taraflı harici API entegrasyonu; Google Gemini API Hizmet Koşullarına tabidir.
- **Backend ve AI Bağımlılıkları**: Express (`^5.1.0`, MIT), `pg` (`^8.16.0`, MIT), PyTorch & torchvision (BSD-3-Clause), FastAPI (MIT), Uvicorn (BSD-3-Clause), Pillow (MIT-CMU), NumPy (BSD-3-Clause).
