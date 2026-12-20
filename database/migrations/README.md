# Veritabanı Migration Dosyaları
- `002_v2_refinements.sql`: `kullanicilar` (`kullanici_adi`, `kullanici_turu_tamamlandi`) ve `hucre_analizleri` (`analiz_adi`, `arastirmaci_notlari`) güncellemeleri.
- `003_single_demo_admin.sql`: Yerel demo yönetici hesabını tek kanonik kayıtta birleştirme (idempotent).
- `004_dataset_source.sql`: `hucre_analizleri` tablosuna `veri_seti_kodu` ve `ornek_kimligi` sütunları.
- `005_user_avatar.sql`: `kullanicilar` profil fotoğrafı (`BYTEA`, MIME, güncelleme zamanı).
- `006_unique_provider_per_user.sql`: `bagli_hesaplar` kullanıcı+sağlayıcı benzersiz indeksi.
- `007_he_summary.sql`: `hucre_analizleri` tablosuna `he_ozeti jsonb` sütunu (CellViT canlı analiz özeti).
- `backend/scripts/setup-db.js` şema, tüm migration (`002..007`) ve `seed_demo_labs.sql` dosyalarını tek transaction içinde uygular.
