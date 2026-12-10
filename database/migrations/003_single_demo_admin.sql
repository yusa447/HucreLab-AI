-- Migration 003: Yerel demo admin hesaplarını tek kanonik hesapta birleştirir (idempotent).
-- - Analiz kayıtları (hucre_analizleri) ve bağlı hesaplar (bagli_hesaplar) kaybolmadan ana admin hesabına bağlanır.
-- - Çiftlenmiş eski demo admin hesaplarının oturumları (kullanici_oturumlari) iptal edilir ve eski hesap kaldırılır.
-- - Normal kullanıcılara ve diğer yönetici hesaplarına dokunulmaz.

DO $$
DECLARE
  v_primary_id uuid;
  v_dup_ids uuid[];
BEGIN
  -- Kanonik yerel demo admin hesabını seç (yalnızca demo e-postalı/e-postasız kayıtlar; kişisel e-postalı gerçek yöneticilere dokunulmaz).
  SELECT k.id INTO v_primary_id
  FROM kullanicilar k
  WHERE k.sistem_yetkisi = 'yonetici'
    AND (k.eposta IS NULL OR lower(k.eposta) IN ('admin@hucrelab.local', 'admin@hastasesi.local'))
    AND (
      lower(coalesce(k.kullanici_adi, '')) = 'admin'
      OR lower(coalesce(k.eski_kullanici_adi, '')) = 'admin'
      OR lower(coalesce(k.eposta, '')) IN ('admin@hucrelab.local', 'admin@hastasesi.local')
    )
  ORDER BY
    (SELECT count(*) FROM hucre_analizleri h WHERE h.kullanici_id = k.id) DESC,
    k.olusturulma_tarihi ASC
  LIMIT 1;

  IF v_primary_id IS NULL THEN
    RETURN;
  END IF;

  SELECT array_agg(k.id) INTO v_dup_ids
  FROM kullanicilar k
  WHERE k.id <> v_primary_id
    AND k.sistem_yetkisi = 'yonetici'
    AND (k.eposta IS NULL OR lower(k.eposta) IN ('admin@hucrelab.local', 'admin@hastasesi.local'))
    AND (
      lower(coalesce(k.kullanici_adi, '')) = 'admin'
      OR lower(coalesce(k.eski_kullanici_adi, '')) = 'admin'
      OR lower(coalesce(k.eposta, '')) IN ('admin@hucrelab.local', 'admin@hastasesi.local')
    );

  IF v_dup_ids IS NOT NULL AND array_length(v_dup_ids, 1) > 0 THEN
    -- 1. Analiz kayıtlarını ana admin hesabına aktar (hiçbir analiz kaybolmaz).
    UPDATE hucre_analizleri
    SET kullanici_id = v_primary_id
    WHERE kullanici_id = ANY(v_dup_ids);

    -- 2. Bağlı hesapları (varsa) çakışma olmadan ana admin hesabına aktar.
    UPDATE bagli_hesaplar
    SET kullanici_id = v_primary_id
    WHERE kullanici_id = ANY(v_dup_ids);

    -- 3. Eski demo admin hesaplarının tüm oturumlarını iptal et.
    DELETE FROM kullanici_oturumlari
    WHERE kullanici_id = ANY(v_dup_ids);

    -- 4. Çiftlenmiş eski demo admin kayıtlarını kaldır (yönetici yetkisi ve e-posta çakışması kalmaz).
    DELETE FROM kullanicilar
    WHERE id = ANY(v_dup_ids);
  END IF;

  -- 5. Tek kanonik admin hesabını standart alanlara hizala.
  UPDATE kullanicilar
  SET kullanici_adi = 'admin',
      eposta = 'admin@hucrelab.local',
      eposta_gecis_gerekli = false,
      kullanici_turu_tamamlandi = true,
      sistem_yetkisi = 'yonetici',
      aktif = true
  WHERE id = v_primary_id
    AND NOT EXISTS (
      SELECT 1 FROM kullanicilar k2
      WHERE k2.id <> v_primary_id
        AND (
          lower(coalesce(k2.kullanici_adi, '')) = 'admin'
          OR lower(coalesce(k2.eposta, '')) = 'admin@hucrelab.local'
        )
    );
END $$;
