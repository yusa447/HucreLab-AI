-- HücreLab AI V2 — Kullanıcı profil fotoğrafı (BYTEA, en fazla 256x256, metadata temizlenmiş)
-- Geriye uyumludur; mevcut kullanıcı kayıtlarını ve varsayılan avatarları korur.

ALTER TABLE kullanicilar
  ADD COLUMN IF NOT EXISTS profil_fotografi_veri bytea,
  ADD COLUMN IF NOT EXISTS profil_fotografi_mime text
    CHECK (profil_fotografi_mime IS NULL OR profil_fotografi_mime IN ('image/webp', 'image/png', 'image/jpeg')),
  ADD COLUMN IF NOT EXISTS profil_fotografi_guncelleme timestamptz;
