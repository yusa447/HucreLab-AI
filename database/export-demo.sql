-- HücreLab AI V2.0.1 — Anonim Demo PostgreSQL Export Dosyası
-- Canlı V2 şeması (schema.sql + migrations 002..007) ile birebir uyumludur.
-- Gerçek kullanıcı verisi, e-posta, parola özeti, oturum, OAuth veya analiz geçmişi içermez.
-- Yerel admin / 1234 hesabı kurulumda (SEED_DEMO_ADMIN=true ile npm run db:setup) oluşturulur.
-- Boş bir test veritabanına yüklemek için (PGUSER / PGPORT backend/.env içindeki değerlerdir):
--   psql -h 127.0.0.1 -p <PGPORT> -U <PGUSER> -d hucrelab_ai_test -v ON_ERROR_STOP=1 -f database/export-demo.sql

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Kullanıcılar (profil fotoğrafı BYTEA + MIME + güncelleme tarihi dahil)
CREATE TABLE IF NOT EXISTS kullanicilar (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kullanici_adi text CHECK (kullanici_adi IS NULL OR (btrim(kullanici_adi) <> '' AND char_length(kullanici_adi) BETWEEN 3 AND 40)),
  eposta text CHECK (eposta IS NULL OR btrim(eposta) <> ''),
  eski_kullanici_adi text UNIQUE CHECK (eski_kullanici_adi IS NULL OR btrim(eski_kullanici_adi) <> ''),
  eposta_gecis_gerekli boolean NOT NULL DEFAULT false,
  parola_ozeti text,
  kullanici_turu text NOT NULL DEFAULT 'bagimsiz_kullanici'
    CHECK (kullanici_turu IN ('ogrenci', 'akademisyen', 'arastirmaci', 'laboratuvar_calisani', 'bagimsiz_kullanici')),
  kullanici_turu_tamamlandi boolean NOT NULL DEFAULT true,
  sistem_yetkisi text NOT NULL DEFAULT 'kullanici'
    CHECK (sistem_yetkisi IN ('kullanici', 'yonetici')),
  ad_soyad text NOT NULL DEFAULT '',
  profil_gorsel_url text NOT NULL DEFAULT 'assets/nabiz/nabiz-fallback.png',
  profil_fotografi_veri bytea,
  profil_fotografi_mime text CHECK (profil_fotografi_mime IS NULL OR profil_fotografi_mime IN ('image/webp', 'image/png', 'image/jpeg')),
  profil_fotografi_guncelleme timestamptz,
  aktif boolean NOT NULL DEFAULT true,
  olusturulma_tarihi timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kullanicilar_kimlik_check CHECK (kullanici_adi IS NOT NULL OR eposta IS NOT NULL OR eposta_gecis_gerekli = true)
);

CREATE UNIQUE INDEX IF NOT EXISTS kullanicilar_kullanici_adi_unique_idx
  ON kullanicilar (lower(kullanici_adi))
  WHERE kullanici_adi IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS kullanicilar_eposta_unique_idx
  ON kullanicilar (lower(eposta))
  WHERE eposta IS NOT NULL;

CREATE INDEX IF NOT EXISTS kullanicilar_yetki_idx
  ON kullanicilar (sistem_yetkisi, olusturulma_tarihi DESC);

-- 2. Sunucu taraflı kullanıcı oturumları (SHA-256 token özeti)
CREATE TABLE IF NOT EXISTS kullanici_oturumlari (
  oturum_ozeti text PRIMARY KEY,
  kullanici_id uuid NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
  son_gecerlilik_tarihi timestamptz NOT NULL,
  olusturulma_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kullanici_oturumlari_kullanici_idx
  ON kullanici_oturumlari (kullanici_id);

CREATE INDEX IF NOT EXISTS kullanici_oturumlari_son_gecerlilik_idx
  ON kullanici_oturumlari (son_gecerlilik_tarihi);

-- 3. Harici OAuth bağlı hesapları (Google OAuth 2.0 PKCE)
CREATE TABLE IF NOT EXISTS bagli_hesaplar (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  saglayici text NOT NULL CHECK (saglayici IN ('google')),
  saglayici_kullanici_id text NOT NULL,
  kullanici_id uuid NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
  eposta text,
  olusturulma_tarihi timestamptz NOT NULL DEFAULT now(),
  UNIQUE (saglayici, saglayici_kullanici_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS bagli_hesaplar_kullanici_saglayici_unique_idx
  ON bagli_hesaplar (kullanici_id, saglayici);

CREATE INDEX IF NOT EXISTS bagli_hesaplar_kullanici_idx
  ON bagli_hesaplar (kullanici_id);

-- 4. Hücre analiz kayıtları (veri_seti_kodu ve ornek_kimligi dahil; ham görüntü saklanmaz)
CREATE TABLE IF NOT EXISTS hucre_analizleri (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kullanici_id uuid REFERENCES kullanicilar(id) ON DELETE SET NULL,
  olusturulma_tarihi timestamptz NOT NULL DEFAULT now(),
  model_adi text NOT NULL CHECK (btrim(model_adi) <> ''),
  cihaz text NOT NULL CHECK (btrim(cihaz) <> ''),
  hucre_sayisi integer NOT NULL CHECK (hucre_sayisi >= 0),
  genislik integer NOT NULL CHECK (genislik > 0),
  yukseklik integer NOT NULL CHECK (yukseklik > 0),
  cikarim_suresi_sn double precision NOT NULL CHECK (cikarim_suresi_sn >= 0),
  on_plan_yuzdesi double precision NOT NULL CHECK (on_plan_yuzdesi BETWEEN 0 AND 100),
  ortalama_hucre_alani_px double precision CHECK (ortalama_hucre_alani_px >= 0),
  analiz_adi text NOT NULL DEFAULT '' CHECK (char_length(analiz_adi) <= 120),
  arastirmaci_notlari text NOT NULL DEFAULT '' CHECK (char_length(arastirmaci_notlari) <= 1000),
  veri_seti_kodu text NOT NULL DEFAULT '' CHECK (char_length(veri_seti_kodu) <= 40),
  ornek_kimligi text NOT NULL DEFAULT '' CHECK (char_length(ornek_kimligi) <= 120),
  he_ozeti jsonb CHECK (he_ozeti IS NULL OR jsonb_typeof(he_ozeti) = 'object')
);

CREATE INDEX IF NOT EXISTS hucre_analizleri_kullanici_idx
  ON hucre_analizleri (kullanici_id, id DESC);

CREATE INDEX IF NOT EXISTS hucre_analizleri_tarih_idx
  ON hucre_analizleri (olusturulma_tarihi DESC);

-- 5. Kurmaca eğitim laboratuvarları (ALMS 6 veri tipi: metin, sayı, tarih, resim, adres, telefon)
CREATE TABLE IF NOT EXISTS arastirma_laboratuvarlari (
  id integer PRIMARY KEY,
  ad text NOT NULL CHECK (btrim(ad) <> ''),
  ornek_sayisi integer NOT NULL DEFAULT 0 CHECK (ornek_sayisi >= 0),
  kurulus_tarihi date NOT NULL,
  gorsel_url text NOT NULL CHECK (btrim(gorsel_url) <> ''),
  adres text NOT NULL CHECK (btrim(adres) <> ''),
  telefon text NOT NULL CHECK (btrim(telefon) <> ''),
  aciklama text NOT NULL DEFAULT '',
  aktif boolean NOT NULL DEFAULT true
);

INSERT INTO arastirma_laboratuvarlari (id, ad, ornek_sayisi, kurulus_tarihi, gorsel_url, adres, telefon, aciklama)
VALUES
  (1, 'HücreLab Optik Mikroskopi Lab (Örnek)', 125, '2024-03-15', 'assets/cell/example.webp',
   'Örnek Kampüs, Biyomedikal Bina Kat:2, No:204, İstanbul', '0212 000 01 01',
   'CellposeDINO ViT-B temel segmentasyon ve hücre sayımı eğitim birimi.'),
  (2, 'Hücre Morfoloji Eğitim Birimi (Örnek)', 84, '2025-01-10', 'assets/cell/example.webp',
   'Örnek Teknoloji Yerleşkesi, Laboratuvar Blok B-12, Ankara', '0312 000 02 02',
   '2D mikroskop görüntüleri üzerinde piksel alanı ve kaplama oranı inceleme birimi.'),
  (3, 'Yapay Zekâ Görüntüleme Atölyesi (Örnek)', 42, '2025-09-01', 'assets/nabiz/nabiz-fallback.png',
   'Örnek Mühendislik Fakültesi, Araştırma Merkezi D-08, İzmir', '0232 000 03 03',
   'RTX 3050 4 GB VRAM üzerinde yerel derin öğrenme çıkarım (inference) test birimi.')
ON CONFLICT (id) DO NOTHING;

COMMIT;