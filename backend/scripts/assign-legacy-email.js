// E-postası olmadan V1'den taşınan eski hesaplara gerçek e-posta atama aracı.
// Kullanım: node --env-file=.env scripts/assign-legacy-email.js <eski_kullanici_adi> <gercek_eposta>

import { pool } from '../src/db.js';

const [legacyUsername, rawEmail] = process.argv.slice(2);
const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

if (!legacyUsername || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Kullanım: node --env-file=.env scripts/assign-legacy-email.js <eski_kullanici_adi> <gercek_eposta>');
  process.exit(1);
}

try {
  const { rows } = await pool.query(
    `UPDATE kullanicilar
     SET eposta = $1, eposta_gecis_gerekli = false
     WHERE eski_kullanici_adi = $2 AND eposta IS NULL
     RETURNING id, eposta, sistem_yetkisi`,
    [email, legacyUsername.trim().toLowerCase()]
  );
  if (!rows[0]) {
    console.error('E-posta geçişi bekleyen eşleşen eski hesap bulunamadı.');
    process.exitCode = 1;
  } else {
    console.log('Gerçek e-posta atandı:', rows[0].eposta, '| yetki:', rows[0].sistem_yetkisi);
  }
} finally {
  await pool.end();
}
