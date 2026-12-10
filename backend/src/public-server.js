import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');
const frontendDir = path.join(projectRoot, 'frontend');

function assertPublicSecurityConfig() {
  if (process.env.PUBLIC_MODE !== 'true') {
    throw new Error('PUBLIC_MODE=true olmadan public gateway başlatılamaz.');
  }
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('Public gateway için NODE_ENV=production zorunludur.');
  }
  if (process.env.SEED_DEMO_ADMIN === 'true') {
    throw new Error('Public ortamda SEED_DEMO_ADMIN=true kullanılamaz.');
  }
  const pgDb = (process.env.PGDATABASE || '').trim();
  if (pgDb !== 'hucrelab_ai_public') {
    throw new Error('Public gateway yalnızca izole hucrelab_ai_public veritabanı ile başlatılabilir.');
  }
  const pgUser = (process.env.PGUSER || '').trim().toLowerCase();
  if (!pgUser || pgUser === 'postgres' || pgUser === 'hasta_sesi') {
    throw new Error('Public gateway için sınırlı yetkili ayrı bir PostgreSQL kullanıcısı zorunludur.');
  }
  const origin = (process.env.FRONTEND_ORIGIN || '').trim();
  if (!origin.startsWith('https://')) {
    throw new Error('Public gateway için FRONTEND_ORIGIN geçerli bir https:// adresi olmalıdır.');
  }
  if (!fs.existsSync(path.join(frontendDir, 'index.html'))) {
    throw new Error('Frontend dizini bulunamadı.');
  }
}

async function assertRuntimeDatabaseRole() {
  const { rows } = await pool.query(
    `SELECT current_database() AS db,
            current_user AS usr,
            r.rolsuper,
            r.rolcreatedb,
            r.rolcreaterole,
            r.rolbypassrls,
            EXISTS (
              SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid
            ) AS has_role_memberships,
            CASE
              WHEN EXISTS (SELECT 1 FROM pg_database WHERE datname = 'hucrelab_ai')
              THEN has_database_privilege(current_user, 'hucrelab_ai', 'CONNECT')
              ELSE false
            END AS can_connect_private_db
     FROM pg_roles r
     WHERE r.rolname = current_user`
  );
  const row = rows[0];
  if (!row) {
    throw new Error('Çalışma anı PostgreSQL rolü doğrulanamadı.');
  }
  if (row.db !== 'hucrelab_ai_public') {
    throw new Error(`Beklenmeyen veritabanı bağlantısı: ${row.db}`);
  }
  if (row.rolsuper || row.rolcreatedb || row.rolcreaterole || row.rolbypassrls || row.has_role_memberships) {
    throw new Error('Public gateway geniş yetkili veya başka rollere üye bir PostgreSQL rolü ile başlatılamaz.');
  }
  if (row.can_connect_private_db) {
    throw new Error('Public PostgreSQL rolü yerel hucrelab_ai veritabanına erişebiliyor; izolasyon sağlanmadan başlatılamaz.');
  }
}

async function start() {
  assertPublicSecurityConfig();
  await assertRuntimeDatabaseRole();

  const port = Number(process.env.PUBLIC_PORT || 8080);
  const host = '127.0.0.1';
  const publicApp = createApp({ serveFrontendDir: frontendDir });

  const server = publicApp.listen(port, host, () => {
    console.log(`HücreLab AI Public Gateway dinleniyor: http://${host}:${port} (db=${process.env.PGDATABASE})`);
  });

  server.on('error', err => {
    console.error('Public gateway başlatma hatası:', err?.code || err?.message || 'UNKNOWN');
    process.exit(1);
  });

  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch(err => {
  console.error('Public gateway güvenlik doğrulaması başarısız:', err?.message || 'UNKNOWN');
  process.exit(1);
});
