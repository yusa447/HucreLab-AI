# Bilimsel Veri Setleri Kurulumu ve Kullanımı (HücreLab AI V2.0)

HücreLab AI V2.0, iki adet **CC0 1.0 Public Domain** lisanslı resmî Broad Bioimage Benchmark Collection (BBBC) mikroskopi veri setini yerel `.local/datasets/` dizini üzerinden sunar. Ham veri seti dosyaları Git deposuna dahil edilmez.

## 1. Bağlı Veri Setleri

| Veri Seti | Mikroskopi Yöntemi | Görüntü / Referans | Çözünürlük / Format | Lisans | Kaynak |
|---|---|---:|---|---|---|
| **BBBC009v1** | DIC (Differential Interference Contrast) — İnsan Kırmızı Kan Hücreleri | 5 / 5 | `800 × 600 px`, 8-bit TIFF · 1-bit ikili kontur TIFF | CC0 1.0 | https://bbbc.broadinstitute.org/BBBC009 |
| **BBBC039v1** | Floresan Mikroskopi (Hoechst DNA) — U2OS Hücre Çekirdekleri | 200 / 200 | `520 × 696 px`, 16-bit TIFF · PNG çekirdek maskesi (~23.000 çekirdek) | CC0 1.0 | https://bbbc.broadinstitute.org/BBBC039 |

- **BBBC009v1 Benchmark:** `experiments/evaluation/bbbc009v1/results.json` altında orijinal `cpdino-vitb` ile ölçülmüş bağımsız değerlendirme sonuçları korunur (Ort. Foreground Dice `0,9457`, Ort. IoU `0,8975`, Ort. GPU `1,156 sn`).
- **BBBC039v1 Ayrım Metadatası:** Resmî `training.txt` (`100`), `validation.txt` (`50`) ve `test.txt` (`50`) ayrımları yalnızca veri seti metadatası olarak gösterilir. Model bu veri seti üzerinde yeniden eğitilmemiştir; toplu performans metriği henüz ölçülmemiştir.

## 2. Tekrar Çalıştırılabilir Kurulum Betiği

```powershell
# Proje kökünden (mevcut Python CUDA/CPU sanal ortamıyla):
python scripts/setup-datasets.py
```

Betik idempotent olarak şunları yapar:
1. Mevcut `.local/datasets/BBBC009v1/` dosyalarını yeniden kullanır; eksikse indirip açar.
2. BBBC039v1 `images.zip`, `masks.zip` ve `metadata.zip` arşivlerini `.local/datasets/BBBC039v1/` altına indirir ve açar.
3. 205 görüntünün tamamı için birebir dosya eşleşmesini, çözünürlükleri ve formatları doğrular.
4. Orijinal TIFF dosyalarına **dokunmadan** tarayıcı önizlemesi için `.local/datasets/_previews/` ve hafif küçük resimler için `.local/datasets/_thumbs/` (maks. 360 px) üretir.
5. Express `/api/datasets` izin listesi olarak `.local/datasets/manifest.json` dosyasını oluşturur.

## 3. 16-bit TIFF Uyumluluk Notu (BBBC039v1)

- BBBC039v1 görüntüleri 16-bit TIFF (`mode='I;16'`, etkin 12-bit sensör aralığı `~117–4095`) biçimindedir.
- Mevcut `ai_service/inference.py` değiştirilmeden kullanıldığında Pillow `ImageOps.exif_transpose(image).convert("RGB")` dönüşümü `255` üzerindeki parlak çekirdek piksellerini `255`'e kırpar (`~%15–30` piksel doygunluğa ulaşır). Model servisi HTTP `200` ile çekirdek segmentasyonu üretmeye devam eder ancak üst dinamik aralık kırpılması nedeniyle 16-bit araştırma kalibrasyonu için ileride açık ve isteğe bağlı normalizasyon aşaması değerlendirilmelidir.
- Tarayıcı önizlemeleri kontrast gerilmiş PNG üzerinden gösterilirken, **Analiz Et** ve **İndir** işlemleri daima **orijinal TIFF** dosyasını kullanır.

## 4. Güvenlik ve Erişim Kuralları

- Tüm `/api/datasets/*` uçları oturum gerektirir (`401`).
- Dosya servisi yalnızca `.local/datasets/manifest.json` izin listesindeki kimliklere izin verir; path traversal (`..`, geçersiz kimlik, geçersiz `kind`) istekleri `400` / `404` ile reddedilir.
- Veri setinden başlatılan analizlerde `hucre_analizleri` tablosuna `veri_seti_kodu` ve `ornek_kimligi` kaydedilir (`database/migrations/004_dataset_source.sql`).
