import { readFile } from 'node:fs/promises';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(826420)');
  const sqlFiles = [
    '../../database/schema.sql',
    '../../database/migrations/002_v2_refinements.sql',
    '../../database/migrations/003_single_demo_admin.sql',
    '../../database/migrations/004_dataset_source.sql',
    '../../database/migrations/005_user_avatar.sql',
    '../../database/migrations/006_unique_provider_per_user.sql',
    '../../database/migrations/007_he_summary.sql',
    '../../database/seed_demo_labs.sql',
  ];
  for (const rel of sqlFiles) {
    await client.query(await readFile(new URL(rel, import.meta.url), 'utf8'));
  }

  // Yalnızca açıkça etkinleştirilen yerel ders/demo ortamında (PUBLIC_MODE ve production dışında) tek admin/1234 hesabı sağlanır.
  if (process.env.PUBLIC_MODE !== 'true' && process.env.SEED_DEMO_ADMIN === 'true' && process.env.NODE_ENV !== 'production') {
    const adminUser = (process.env.DEMO_ADMIN_USERNAME || 'admin').trim().toLowerCase();
    const adminEmail = (process.env.DEMO_ADMIN_EMAIL || 'admin@hucrelab.local').trim().toLowerCase();
    const adminPassword = process.env.DEMO_ADMIN_PASSWORD || '1234';
    const adminHash = hashPassword(adminPassword);

    const existing = await client.query(
      `SELECT id FROM kullanicilar
       WHERE sistem_yetkisi = 'yonetici'
         AND (eposta IS NULL OR lower(eposta) IN ($2, 'admin@hucrelab.local', 'admin@hastasesi.local'))
         AND (
           lower(coalesce(kullanici_adi, '')) IN ($1, 'admin')
           OR lower(coalesce(eposta, '')) IN ($2, 'admin@hucrelab.local', 'admin@hastasesi.local')
         )
       ORDER BY olusturulma_tarihi ASC
       LIMIT 1`,
      [adminUser, adminEmail]
    );

    if (existing.rows[0]) {
      await client.query(
        `UPDATE kullanicilar
         SET kullanici_adi = $1,
             eposta = $2,
             eposta_gecis_gerekli = false,
             parola_ozeti = $3,
             kullanici_turu_tamamlandi = true,
             sistem_yetkisi = 'yonetici',
             aktif = true
         WHERE id = $4`,
        [adminUser, adminEmail, adminHash, existing.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO kullanicilar
           (kullanici_adi, eposta, eposta_gecis_gerekli, parola_ozeti, kullanici_turu, kullanici_turu_tamamlandi,
            sistem_yetkisi, ad_soyad, profil_gorsel_url, aktif)
         VALUES ($1, $2, false, $3, 'akademisyen', true, 'yonetici', 'Yerel Demo Yöneticisi',
                 'assets/nabiz/nabiz-fallback.png', true)`,
        [adminUser, adminEmail, adminHash]
      );
    }
  }

  await client.query('COMMIT');
  console.log('HücreLab AI V2 şeması, migration ve örnek laboratuvar verileri hazır. Mevcut kayıtlar korundu.');
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Veritabanı hazırlanamadı:', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
