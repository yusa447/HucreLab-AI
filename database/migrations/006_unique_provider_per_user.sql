-- HücreLab AI V2 — Kullanıcı başına sağlayıcı başına tek bağlı hesap (atomik benzersizlik)
-- Eşzamanlı Google bağlama callback yarış durumunu veritabanı düzeyinde engeller.

CREATE UNIQUE INDEX IF NOT EXISTS bagli_hesaplar_kullanici_saglayici_unique_idx
  ON bagli_hesaplar (kullanici_id, saglayici);
