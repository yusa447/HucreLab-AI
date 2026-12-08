import { readFile } from 'node:fs/promises';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(826410)');
  const sqlFiles = [
    '../../database/schema.sql',
    '../../database/migrations/001_auth_and_labs.sql',
    '../../database/seed.sql',
    '../../database/seed_demo_labs.sql',
  ];
  for (const rel of sqlFiles) {
    await client.query(await readFile(new URL(rel, import.meta.url), 'utf8'));
  }

  // Yalnizca acikca etkinlestirilen yerel ders/demo ortaminda (production disinda) admin/1234 olusturulur.
  if (process.env.SEED_DEMO_ADMIN === 'true' && process.env.NODE_ENV !== 'production') {
    const adminHash = hashPassword('1234');
    await client.query(
      `INSERT INTO users (username, email, password_hash, role, full_name, phone, address, birth_date, avatar_url)
       VALUES ('admin', 'admin@hastasesi.local', $1, 'admin', 'Yerel Demo Yöneticisi',
               '0212 000 00 00', 'Örnek Kampüs, Yönetim Ofisi Kat:1, İstanbul', '1995-01-01',
               'assets/nabiz/nabiz-fallback.png')
       ON CONFLICT (username) DO NOTHING`,
      [adminHash]
    );
  }

  await client.query('COMMIT');
  console.log('Şema, migration ve örnek veriler hazır. Mevcut kayıtlar korundu.');
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Veritabanı hazırlanamadı:', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
