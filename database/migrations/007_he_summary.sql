-- Migration 007: H&E CellViT canlı analiz özet verisi (geriye uyumlu)
-- Mevcut kayıtlar korunur; CellposeDINO kayıtları için NULL kalır.

ALTER TABLE hucre_analizleri
  ADD COLUMN IF NOT EXISTS he_ozeti jsonb
  CHECK (he_ozeti IS NULL OR jsonb_typeof(he_ozeti) = 'object');
