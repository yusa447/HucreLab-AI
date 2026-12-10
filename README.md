# HücreLab AI — Yapay Zekâ Destekli Hücre Analiz Laboratuvarı

[![Sürüm](https://img.shields.io/badge/sürüm-v2.0.0-2563eb?style=flat-square)](#sürüm-geçmişi)
[![Model](https://img.shields.io/badge/Model-CellposeDINO%20ViT--B-2e7d6f?style=flat-square)](#model-ve-deneyler)
[![Python](https://img.shields.io/badge/Python-3.11-3776ab?style=flat-square&logo=python&logoColor=white)](#teknoloji-yığını)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js&logoColor=white)](#teknoloji-yığını)
[![FastAPI](https://img.shields.io/badge/FastAPI-AI%20Service-009688?style=flat-square)](#sistem-mimarisi)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169e1?style=flat-square)](#sistem-mimarisi)
[![PyTorch](https://img.shields.io/badge/PyTorch-CUDA%20%2F%20CPU-ee4c2c?style=flat-square)](#model-ve-deneyler)

**HücreLab AI**, 2 boyutlu mikroskop görüntülerindeki hücreleri örnek segmentasyonu (*instance segmentation*) ile ayıran, sayan ve sayısal analiz sonuçlarını sunan bir full-stack eğitim ve araştırma platformudur. Önceden eğitilmiş **CellposeDINO ViT-B (`cpdino-vitb`)** modeli, bir web arayüzü ve yerel CUDA/CPU çıkarım servisi üzerinden kullanılır.

*AI-powered microscopy image segmentation and cell counting platform with a GPU inference service, scientific datasets, user accounts and optional HTTPS access.*

> **Kapsam:** Model ağırlıkları değiştirilmemiş ve yeniden eğitim yapılmamıştır. Uygulama hücre türü veya kanser sınıflandırması yapmaz; klinik teşhis, tedavi ya da karar desteği sağlamaz. Yalnızca anonim eğitim ve araştırma görüntüleri kullanılmalıdır.

## Öne çıkan özellikler

- **Hücre analizi:** Görüntü yükleme veya veri setinden örnek seçme, renkli segmentasyon, hücre sayısı, ortalama piksel alanı, kaplama oranı ve çıkarım süresi.
- **Bilimsel veri setleri:** BBBC009v1 ve BBBC039v1 için örnek galerisi, önizleme, orijinal görüntü ve referans dosyaları, eşleştirilmiş orijinal/segmentasyon slaytları.
- **Analiz geçmişi:** Kişisel istatistikler, tarih ve veri seti filtreleri, araştırmacı notları, CSV/XLSX dışa aktarma.
- **Üyelik:** Kullanıcı adı/e-posta ile giriş, Google OAuth 2.0 ve hesap bağlama, profil fotoğrafı yükleme.
- **Admin paneli:** Gerçek kullanıcı/analiz istatistikleri, kullanıcı dağılımı grafikleri, servis durumları ve kurmaca laboratuvar yönetimi.
- **Nabız:** Three.js tabanlı 3D maskot, Gemini API destekli uygulama rehberi ve çevrimdışı FAQ yedeği.
- **İki çalışma modu:** Yerel kullanım veya ayrı bir veritabanıyla isteğe bağlı ngrok HTTPS yayını. Windows BAT başlatıcıları ve mobil uyumlu arayüz.

## Uygulama ekranları

| Admin paneli | Veri setleri |
| :---: | :---: |
| ![Admin paneli](docs/images/v2-admin-desktop.png) | ![Bilimsel veri setleri](docs/images/v2-datasets-desktop.png) |

| Hesabım – masaüstü | Hesabım – mobil |
| :---: | :---: |
| ![Profil yönetimi](docs/images/v2-account-desktop.png) | <img src="docs/images/v2-account-mobile.png" alt="Mobil profil ekranı" width="250"> |

Diğer görseller: [ekran görüntüleri](docs/images/). V1'e ait eski ekran görüntüleri de arşiv amacıyla korunur.

## Sistem mimarisi

```mermaid
flowchart LR
    U["Tarayıcı"] -->|"Yerel :5500"| FE["Frontend"]
    FE -->|"REST :3000"| BE["Express API"]
    V["Uzak tarayıcı"] -->|"HTTPS"| NG["ngrok"]
    NG -->|"127.0.0.1:8080"| GW["Public Gateway / Express"]
    BE --> DB[("hucrelab_ai")]
    GW --> PDB[("hucrelab_ai_public")]
    BE --> AI["FastAPI :8001"]
    GW --> AI
    AI --> ML["CellposeDINO · CUDA/CPU"]
    BE -.-> APIs["Google OAuth / Gemini API"]
    GW -.-> APIs
```

Yerel ve internet modları alternatif olarak çalışır. PostgreSQL (5432) ve FastAPI (8001) doğrudan internete açılmaz. Public modda statik frontend ve API aynı origin üzerinden sunulur; yerel kullanıcı ve analiz kayıtları public veritabanına kopyalanmaz.

### Hücre analizi akışı

1. Oturum açan kullanıcı anonim bir 2D görüntü yükler veya veri setinden seçer.
2. Express dosya, boyut, yetki ve hız sınırı kontrollerini uygular.
3. FastAPI görüntüyü işler; CellposeDINO modelini ilk segmentasyon isteğinde belleğe yükler.
4. Model hücrelere ait maskeleri ve sayısal özetleri üretir.
5. PostgreSQL'e oturum sahibine ait analiz özeti kaydedilir. Yüklenen mikroskop görüntüsü kalıcı olarak saklanmaz.

Ayrıntılar: [Sistem mimarisi](docs/01-mimari.md) · [HTTP API](docs/02-api.md) · [Public erişim](docs/12-public-erisim.md)

## Model ve deneyler

Model: upstream [MouseLand/cellpose](https://github.com/MouseLand/cellpose) 4.2.1.1, DINOv3 ViT-B omurgası ve orijinal `cpdino-vitb` ağırlıkları (~343 MB, SHA-256 doğrulamalı). Model yerel NVIDIA RTX 3050 Laptop GPU (4 GB VRAM) üzerinde PyTorch CUDA ile çalıştırılmıştır. Varsayılan `batch_size=1`, `tile_size=384`; CPU alternatifi mevcuttur.

### Resmî veri setleri

| Veri seti | Görüntü / referans | Format | İçerik |
| --- | ---: | --- | --- |
| [BBBC009v1](https://bbbc.broadinstitute.org/BBBC009) | 5 / 5 | 800×600, 8-bit TIFF | DIC kırmızı kan hücreleri |
| [BBBC039v1](https://bbbc.broadinstitute.org/BBBC039) | 200 / 200 | 520×696, 16-bit TIFF | Floresan U2OS hücre çekirdekleri |

Her iki veri seti CC0 1.0 lisanslıdır. Ham veri depoya dahil edilmez; kurulum: [Veri setleri kılavuzu](docs/11-veri-setleri.md).

### BBBC009v1 değerlendirmesi

| Metrik (5 görüntü, RTX 3050 CUDA) | Ölçülen sonuç |
| --- | ---: |
| Ortalama Foreground Dice | **%94,57** |
| Ortalama Foreground IoU | **%89,75** |
| Ortalama GPU çıkarım süresi | **1,156 sn** |
| Toplam tahmin edilen hücre | 225 |
| Tepe ayrılmış CUDA belleği | 244,81 MiB |

Sonuçlar: [JSON deney kaydı](experiments/evaluation/bbbc009v1/results.json). Referanslar ikili kontur olduğu için instance AP ve gerçek hücre sayım hatası raporlanmamıştır. BBBC039v1 için toplu performans ölçümü yapılmamıştır. Ön eğitim verisiyle olası örtüşme dışlanmamıştır.

### Cellpose resmî örnek #9 — V1 referans testi

| Metrik | CPU | RTX 3050 Laptop GPU |
| --- | ---: | ---: |
| Gerçek / tahmin edilen hücre | 125 / 123 | 125 / 123 |
| Foreground Dice | 0,9596 | 0,9595 |
| AP@0.50 | 0,9375 | 0,9375 |
| AP@0.75 | 0,5696 | 0,6000 |
| Çıkarım süresi | 12,046 sn | 2,137 sn |

Bu sonuçlar tek bir örneğe aittir; genel doğruluk veya klinik doğrulama anlamına gelmez. Web RGB örnek görüntüsü NPZ girdisiyle aynı sayısal veri değildir. [V1 deney kayıtları](experiments/baseline/) · [Model ayrıntıları](docs/03-model.md).

## Teknoloji yığını

| Katman | Teknolojiler |
| --- | --- |
| Frontend | HTML5, CSS3, Vanilla JavaScript (ES Modules), Three.js 0.170.0 |
| Backend | Node.js 24+, Express 5, PostgreSQL `pg` sürücüsü |
| Veritabanı | PostgreSQL 18, SQL migration, Türkçe ASCII şema |
| AI servisi | Python 3.11, FastAPI, Uvicorn, Pillow, NumPy |
| Segmentasyon | PyTorch 2.11.0+cu128, Cellpose 4.2.1.1, DINOv3 |
| Kimlik doğrulama | scrypt, HttpOnly oturum çerezleri, Google OAuth/OIDC (PKCE) |
| Asistan | Gemini Interactions API, yerel FAQ yedeği |
| İnternet erişimi | ngrok HTTPS, isteğe bağlı same-origin Public Gateway |
| Test | Node.js backend kontrolleri, Python/Chrome Playwright E2E |

## Windows kurulumu ve çalıştırma

**Gereksinimler:** Windows 10/11 (64-bit), Git, Node.js 24+, Python 3.11, PostgreSQL 16+ (test edilen 18), model ve Python ortamı için disk alanı. CUDA için NVIDIA GPU ve uyumlu sürücü gerekir; CPU alternatifi vardır.

```powershell
git clone https://github.com/yusa447/HucreLab-AI.git
cd HucreLab-AI
.\KURULUM.bat
.\BASLAT_YEREL.bat
```

Depo özel olduğu için klonlama yetkisi gerekir. Kurulum öncesinde [KURULUM.md](KURULUM.md) ve [veri seti kılavuzu](docs/11-veri-setleri.md) okunmalıdır. Eksik bağımlılıklar ve model ağırlıkları yerel olarak hazırlanır; gerçek kimlik bilgileri paylaşılmaz. Başka temiz bir Windows bilgisayarında sıfırdan kurulum henüz canlı test edilmemiştir.

| Dosya | İşlev |
| --- | --- |
| `KURULUM.bat` | Yerel bağımlılık ve yapılandırma hazırlığı |
| `BASLAT_YEREL.bat` | Yerel servisleri başlatır; http://127.0.0.1:5500/index.html |
| `BASLAT_INTERNET.bat` | Yapılandırılmış public modu ve ngrok tünelini başlatır |
| `DURUM.bat` | Servis ve tünel durumunu kontrol eder |
| `DURDUR.bat` | Önce tüneli, sonra proje servislerini durdurur |

### İsteğe bağlı internet erişimi

Önce [public mod kılavuzu](docs/12-public-erisim.md) ile ngrok ve ayrı public veritabanı hazırlanır. `BASLAT_INTERNET.bat` sağlık ve güvenlik kontrolleri geçmeden tüneli başlatmaz. Site yalnızca sunucu bilgisayarı ve servisler çalıştığı sürece erişilebilirdir. Ücretsiz ngrok katmanında ilk ziyaret onayı görülebilir.

### İsteğe bağlı API entegrasyonları

| Ayar | Yerel mod | Public mod |
| --- | --- | --- |
| Yapılandırma | `backend/.env` | `.local/public.env` |
| Şablon | `backend/.env.example` | `backend/.env.public.example` |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Public HTTPS origin ve callback |
| Gemini | `GEMINI_API_KEY`, isteğe bağlı model ayarı | Aynı değişkenler, daha sıkı hız/kota sınırları |

Gerçek anahtarları, OAuth JSON dosyalarını, ngrok yapılandırmasını ve veritabanı parolalarını Git'e dahil etmeyin. API entegrasyonları ayarlanmadığında sahte giriş yapılmaz; Nabız yerel rehberle çalışabilir.

## PostgreSQL ve güvenlik

| Tablo | İşlev |
| --- | --- |
| `kullanicilar` | Üyelik, rol ve profil bilgileri |
| `kullanici_oturumlari` | Hash'lenmiş oturum anahtarları ve geçerlilik |
| `bagli_hesaplar` | Google sağlayıcı bağlantıları |
| `hucre_analizleri` | Kullanıcıya ait sayısal analiz özetleri |
| `arastirma_laboratuvarlari` | Kurmaca eğitim kayıtları |

- Yerel `hucrelab_ai` ve ayrı public `hucrelab_ai_public`; public uygulama sınırlı yetkili `hucrelab_public_app` rolüyle bağlanır.
- Oturum ve rol denetimi, scrypt, HTTPS'te Secure/HttpOnly çerezler, kısıtlı CORS, CSRF koruması ve OAuth state/nonce/PKCE.
- Dosya yükleme doğrulaması, profil görsellerinin yeniden kodlanması, hız sınırları ve tek eşzamanlı GPU çıkarım kilidi.
- Public modda demo admin hesabı devre dışıdır. Ngrok trafik incelemesi kapalıdır. Gizli dosyalar web üzerinden sunulmaz.
- Güvenlik tedbirleri mutlak güvenlik garantisi değildir; gerçek kişisel sağlık verisi yüklenmemelidir.

[Veritabanı](docs/04-database.md) · [Güvenlik kapsamı](docs/07-kapsam-ve-guvenlik.md)

## Klasör yapısı

```text
HucreLab-AI/
├── frontend/              # Web arayüzü, Nabız ve görsel varlıklar
├── backend/               # Express API, public gateway ve DB betikleri
├── ai_service/            # FastAPI ve mevcut CellposeDINO inference
├── database/              # Şema, migration ve örnek seed/restore
├── experiments/           # V1 baseline ve BBBC009v1 değerlendirmesi
├── data/samples/          # Örnek görüntü ve lisans notları
├── config/                # Taşınabilir yapılandırma şablonları
├── scripts/               # PowerShell servis ve veri seti kurulumu
├── tests/                 # Backend ve tarayıcı testleri
├── docs/                  # Teknik belgeler ve ekran görüntüleri
├── KURULUM.bat
├── BASLAT_YEREL.bat
├── BASLAT_INTERNET.bat
├── DURUM.bat
└── DURDUR.bat
```

## Doğrulama ve sınırlamalar

10 Aralık 2026 tarihli final doğrulama raporuna göre:

| Test | Sonuç |
| --- | --- |
| İzole backend / DB regresyonu | `HUCRELAB_V2_BACKEND_CHECK_ALL_PASS` |
| Chrome masaüstü ve mobil E2E | `BROWSER E2E PASS` |
| Public Gateway güvenlik ve CUDA | `PUBLIC_GATEWAY_SECURITY_AND_E2E_ALL_PASS` |
| Gerçek Gemini API | `source=gemini` |
| Google OAuth | Yapılandırma ve birim testleri geçti; kullanıcı telefonundan giriş yaptı |
| Canlı ngrok / farklı mobil ağ | Kullanıcı tarafından doğrulandı |
| BAT başlatma/durdurma | İki soğuk başlangıç döngüsü doğrulandı |
| Başka temiz Windows makinesinde kurulum | Canlı test edilmedi |

Codex CLI final denetiminde raporlanan 5 orta ve 3 düşük bulgu giderilip ilgili testler tekrar çalıştırıldı; yüksek riskli bulgu raporlanmadı. Bu, bağımsız üretim güvenlik sertifikası değildir.

**Bilinen sınırlar:** 16-bit TIFF yüksek dinamik aralığında RGB dönüşümü parlak pikselleri kırpabilir; 3D ve çok kareli TIFF desteklenmez. Gemini ve ngrok hizmet kotalarına tabidir. Model eğitimi, klinik doğrulama ve BBBC039v1 toplu benchmark bu sürümde yapılmamıştır.

[Doğrulama raporu](docs/08-dogrulama-raporu.md) · [Veri seti sınırlamaları](docs/11-veri-setleri.md)

## Sürüm geçmişi

| Sürüm | Dal / etiket | Açıklama |
| --- | --- | --- |
| V1.0.0 | `v1.0.0` | Hasta Sesi temelinden geliştirilen CellposeDINO web baseline |
| V2.0.0 | `main` (kararlı), `develop/v2` (geliştirme) / `v2.0.0` | HücreLab AI; bilimsel veri setleri, üyelik, yönetim, gerçek analiz geçmişi ve public erişim |

Final uygulama commit'i: `2077afe`. README güncellemesi yalnızca dokümantasyondur. V1 kodu ve sürüm etiketleri korunur. TTA, LoRA, domain adaptation ve quantization gibi model geliştirmeleri gelecekte değerlendirilebilir; mevcut sürümde uygulanmamıştır.

## Akademik proje

**Geliştirici:** Yuşa Tekdemir  
**Üniversite:** İstanbul Topkapı Üniversitesi  
**Bölüm / Ders:** Bilgisayar Mühendisliği — Web Tasarımı Final Projesi

[Ders belgeleri](docs/README.md) · [ALMS kriterleri](docs/09-alms-kriterleri.md) · [Üçüncü taraf kaynaklar ve lisanslar](THIRD_PARTY_NOTICES.md)

Cellpose (BSD-3-Clause), DINOv3 (Meta lisansı), Three.js (MIT), model ağırlıkları ve örnek veriler kendi kaynak/lisans koşullarına tabidir. Cellpose örnek ve eğitim verileri için ticari olmayan kullanım koşullarını kontrol edin; BBBC veri setleri CC0 1.0 lisanslıdır.
