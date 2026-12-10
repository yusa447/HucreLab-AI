-- Migration 002: HücreLab AI V2.0 Aşama 1 düzeltmeleri
-- - kullanicilar: kullanici_adi ve kullanici_turu_tamamlandi ekler; telefon, adres, dogum_tarihi sütunlarını kaldırır.
-- - Mevcut hesaplar, parola özetleri ve analiz kayıtları korunur; arastirma_laboratuvarlari tablosuna dokunulmaz.
-- - hucre_analizleri: analiz_adi ve arastirmaci_notlari sütunlarını ekler.

ALTER TABLE kullanicilar
  ADD COLUMN IF NOT EXISTS kullanici_adi text CHECK (kullanici_adi IS NULL OR (btrim(kullanici_adi) <> '' AND char_length(kullanici_adi) BETWEEN 3 AND 40));

ALTER TABLE kullanicilar
  ADD COLUMN IF NOT EXISTS kullanici_turu_tamamlandi boolean NOT NULL DEFAULT true;

-- Mevcut yönetici hesabının kullanici_adi alanını güvenle doldur (en fazla tek satır, çakışma olmadan).
UPDATE kullanicilar
SET kullanici_adi = 'admin'
WHERE id = (
  SELECT id FROM kullanicilar
  WHERE kullanici_adi IS NULL
    AND sistem_yetkisi = 'yonetici'
    AND lower(coalesce(eski_kullanici_adi, eposta, '')) IN ('admin', 'admin@hucrelab.local', 'admin@hastasesi.local')
  ORDER BY olusturulma_tarihi ASC
  LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM kullanicilar k2 WHERE lower(k2.kullanici_adi) = 'admin');

UPDATE kullanicilar
SET kullanici_adi = lower(eski_kullanici_adi)
WHERE kullanici_adi IS NULL
  AND eski_kullanici_adi IS NOT NULL
  AND char_length(btrim(eski_kullanici_adi)) BETWEEN 3 AND 40
  AND NOT EXISTS (SELECT 1 FROM kullanicilar k2 WHERE lower(k2.kullanici_adi) = lower(kullanicilar.eski_kullanici_adi));

CREATE UNIQUE INDEX IF NOT EXISTS kullanicilar_kullanici_adi_unique_idx
  ON kullanicilar (lower(kullanici_adi))
  WHERE kullanici_adi IS NOT NULL;

-- Admin girişinde e-posta zorunluluğunu kaldırmak için eski eposta CHECK kısıtını güncelle (idempotent).
ALTER TABLE kullanicilar DROP CONSTRAINT IF EXISTS kullanicilar_check;
ALTER TABLE kullanicilar DROP CONSTRAINT IF EXISTS kullanicilar_kimlik_check;
ALTER TABLE kullanicilar
  ADD CONSTRAINT kullanicilar_kimlik_check
  CHECK (kullanici_adi IS NOT NULL OR eposta IS NOT NULL OR eposta_gecis_gerekli = true);

-- Telefon, adres ve doğum tarihi sütunlarını yalnızca kullanicilar tablosundan kaldır (arastirma_laboratuvarlari korunur).
ALTER TABLE kullanicilar
  DROP COLUMN IF EXISTS telefon,
  DROP COLUMN IF EXISTS adres,
  DROP COLUMN IF EXISTS dogum_tarihi;

-- hucre_analizleri tablosuna analiz_adi ve arastirmaci_notlari sütunlarını ekle.
ALTER TABLE hucre_analizleri
  ADD COLUMN IF NOT EXISTS analiz_adi text NOT NULL DEFAULT '' CHECK (char_length(analiz_adi) <= 120);

ALTER TABLE hucre_analizleri
  ADD COLUMN IF NOT EXISTS arastirmaci_notlari text NOT NULL DEFAULT '' CHECK (char_length(arastirmaci_notlari) <= 1000);
