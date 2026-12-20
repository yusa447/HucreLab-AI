# HücreLab AI

## Proje hakkında

HücreLab AI, İstanbul Topkapı Üniversitesi Bilgisayar Mühendisliği SWE307 Web Tasarımı dersi final projesi olarak geliştirilen, yapay zekâ destekli 2D hücre segmentasyonu ve H&E doku analiz platformudur. Araştırma ve eğitim ortamlarında mikroskop görüntülerini yerel olarak analiz etmek, sonuçları kullanıcıya özel veritabanı geçmişinde saklamak ve dışa aktarmak amacıyla tasarlanmıştır.

## Temel özellikler

- Hücre segmentasyonu ve sayımı.
- H&E doku analizi ve çekirdek sınıflandırması.
- Veri seti galerisi.
- Analiz geçmişi ve dışa aktarma (PNG, CSV, XLSX).
- Üyelik ve yönetici paneli.
- Nabız 3D asistanı.

## Kullanılan teknolojiler

HTML, CSS, JavaScript, Three.js, Node.js, Express, PostgreSQL, Python, FastAPI, PyTorch ve CUDA (NVIDIA GPU yoksa otomatik CPU modu desteklenir).

## Modeller ve veri kaynakları

| Bileşen | Kapsam | Kaynak |
| --- | --- | --- |
| CellposeDINO ViT-B (`cpdino-vitb`) | 2D hücre segmentasyonu | [Hugging Face](https://huggingface.co/mouseland/cellpose-sam) · [Cellpose](https://github.com/MouseLand/cellpose) · [DINOv3](https://github.com/facebookresearch/dinov3) |
| CellViT-256-x40-AMP (HIPT + PanNuke) | H&E çekirdek analizi | [Zenodo](https://zenodo.org/records/15094831/files/CellViT-256-x40-AMP.pth) · [CellViT-Inference](https://github.com/TIO-IKIM/CellViT-Inference) |
| BBBC009v1 | 5 örnek (DIC) | [Broad Institute BBBC009](https://bbbc.broadinstitute.org/BBBC009) |
| BBBC039v1 | 200 örnek (floresan) | [Broad Institute BBBC039](https://bbbc.broadinstitute.org/BBBC039) |
| PanNuke | 200 örnek (19 doku) | [Warwick PanNuke](https://warwick.ac.uk/fac/cross_fac/tia/data/pannuke/) · [Hugging Face](https://huggingface.co/datasets/csmp-hub/pannuke) |
| MoNuSeg 2018 | 33 geçerli örnek | [MoNuSeg Data](https://monuseg.grand-challenge.org/Data/) |
| CMU-1-Small-Region | 1 teknik önizleme | [OpenSlide Test Data](https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/CMU-1-Small-Region.svs) |

Hazır modeller yeniden eğitilmemiş; ağırlıkları değiştirilmeden yalnızca çıkarım (inference) amacıyla web uygulamasına entegre edilmiştir. 3D görüntüleme için MIT lisanslı Three.js kullanılır; Nabız 3D maskotu ve yardımcı görselleri Blender ile prosedürel olarak üretilmiş proje-özgü varlıklardır. Tüm üçüncü taraf lisans ve kaynak ayrıntıları için [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasına bakın.

## Kurulum ve çalıştırma

Ön koşullar: Windows 10/11 (64-bit), Node.js 24+, Python 3.11, Git ve PostgreSQL 17/18.

```bat
git clone https://github.com/yusa447/HucreLab-AI.git
cd HucreLab-AI
KURULUM.bat
BAŞLAT.bat
```

- `DURUM.bat`, PostgreSQL, Backend, FastAPI, Frontend, CUDA/CPU ve model ağırlıklarının anlık durumunu gösterir.
- `DURDUR.bat`, yalnızca bu proje tarafından başlatılan yerel servisleri ve izole PostgreSQL kümesini güvenli biçimde durdurur.

İlk kurulumda internet bağlantısı gerekir; gerekli bağımlılıklar, model ağırlıkları ve veri setleri otomatik olarak proje içindeki `.local/` klasörüne indirilip bütünlük kontrolüyle hazırlanır.

## Kapsam ve lisans

Bu proje yalnızca eğitim ve araştırma amaçlıdır; tıbbi teşhis veya klinik karar desteği sağlamaz. Yalnızca tek kare 2D görüntüler desteklenir. Google OAuth ve Gemini API anahtarları tanımlanmadığında ilgili dış servisler devre dışı kalır ve Nabız yerel rehber modunda çalışır. CMU-1-Small-Region için önceden hesaplanmış tam kesit GeoJSON dosyası olmadığında yalnızca orijinal kesit önizlenir. Farklı bir fiziksel Windows bilgisayarda sıfırdan kurulum doğrulaması henüz yapılmamıştır. Teknik ayrıntılar için [docs/](docs/) klasörüne ve üçüncü taraf lisans bilgileri için [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) dosyasına başvurun. Proje lisansı depo sahibi tarafından ayrıca belirlenecektir.

## Geliştirici

Yuşa Tekdemir — İstanbul Topkapı Üniversitesi, Bilgisayar Mühendisliği.
