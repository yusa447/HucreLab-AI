-- Numeric H&E summary only; old rows deliberately remain NULL.
ALTER TABLE hucre_analizleri ADD COLUMN IF NOT EXISTS he_ozeti jsonb
  CHECK (he_ozeti IS NULL OR jsonb_typeof(he_ozeti) = 'object');
