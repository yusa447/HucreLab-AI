-- Migration 004: Hücre analizlerinde kaynak bilimsel veri seti ve örnek kimliği takibi (geriye uyumlu).
-- Mevcut kayıtlar korunur; varsayılan olarak boş metin atanır.

ALTER TABLE hucre_analizleri
  ADD COLUMN IF NOT EXISTS veri_seti_kodu text NOT NULL DEFAULT '' CHECK (char_length(veri_seti_kodu) <= 40);

ALTER TABLE hucre_analizleri
  ADD COLUMN IF NOT EXISTS ornek_kimligi text NOT NULL DEFAULT '' CHECK (char_length(ornek_kimligi) <= 120);
