// HücreLab AI V2.0 — Public Mod PostgreSQL Veritabanı (hucrelab_ai_public) ve Sınırlı Kullanıcı Kurulumu
// Mevcut hucrelab_ai ve hasta_sesi veritabanlarına kesinlikle dokunmaz; gerçek kullanıcı verisi kopyalamaz.
// Varsayılan admin/1234 hesabı public veritabanında OLUŞTURULMAZ.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const LOCAL_DIR = path.resolve(PROJECT_ROOT, '.local');
const PUBLIC_ENV_PATH = path.resolve(LOCAL_DIR, 'public.env');
const LOCAL_ENV_PATH = path.resolve(PROJECT_ROOT, 'backend', '.env');

const PUBLIC_DB = 'hucrelab_ai_public';
const PUBLIC_USER = 'hucrelab_public_app';
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || 'https://squash-thinly-cresting.ngrok-free.dev').replace(/\/$/, '');

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const existingPublicEnv = parseEnvFile(PUBLIC_ENV_PATH);
const localEnv = parseEnvFile(LOCAL_ENV_PATH);
const publicPassword = existingPublicEnv.PGPASSWORD && existingPublicEnv.PGPASSWORD.length >= 20
  ? existingPublicEnv.PGPASSWORD
  : crypto.randomBytes(24).toString('base64url');

function resolvePostgresAdminPassword() {
  if (process.env.PG_ADMIN_PASSWORD) return process.env.PG_ADMIN_PASSWORD;
  const candidates = [path.resolve(LOCAL_DIR, 'postgres-admin-password.txt')];
  const cfgPath = path.resolve(LOCAL_DIR, 'services.config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (typeof cfg.pgDataDir === 'string' && cfg.pgDataDir.trim()) {
        const dataDir = path.isAbsolute(cfg.pgDataDir) ? cfg.pgDataDir : path.resolve(PROJECT_ROOT, cfg.pgDataDir);
        candidates.push(path.resolve(dataDir, '..', 'postgres-admin-password.txt'));
      }
    } catch {}
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8').trim();
  }
  return '';
}

const adminUser = process.env.PG_ADMIN_USER || 'postgres';
const adminPassword = resolvePostgresAdminPassword();

const adminPool = new pg.Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  database: 'postgres',
  user: adminUser,
  password: adminPassword,
});

try {
  // 1. Sınırlı yetkili public rolü oluştur veya şifresini eşitle (NOSUPERUSER NOCREATEDB NOCREATEROLE)
  const roleRes = await adminPool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [PUBLIC_USER]);
  const escapedPw = publicPassword.replace(/'/g, "''");
  if (!roleRes.rows[0]) {
    await adminPool.query(
      `CREATE ROLE ${PUBLIC_USER} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${escapedPw}'`
    );
  } else {
    await adminPool.query(
      `ALTER ROLE ${PUBLIC_USER} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${escapedPw}'`
    );
  }

  // 2. hucrelab_ai_public veritabanını oluştur (mevcut hucrelab_ai / hasta_sesi korunur)
  const dbRes = await adminPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [PUBLIC_DB]);
  if (!dbRes.rows[0]) {
    await adminPool.query(`CREATE DATABASE ${PUBLIC_DB}`);
  }

  // 3. Public kullanıcının yerel veritabanlarına erişimini kapat (yerel uygulama rolünü koruyarak)
  const localAppRoleExists = await adminPool.query("SELECT 1 FROM pg_roles WHERE rolname = 'hasta_sesi'");
  for (const privateDb of ['hucrelab_ai', 'hasta_sesi', 'hucrelab_ai_test']) {
    const exists = await adminPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [privateDb]);
    if (exists.rows[0]) {
      await adminPool.query(`REVOKE ALL ON DATABASE ${privateDb} FROM PUBLIC`);
      await adminPool.query(`REVOKE ALL ON DATABASE ${privateDb} FROM ${PUBLIC_USER}`);
      if (localAppRoleExists.rows[0]) {
        await adminPool.query(`GRANT CONNECT ON DATABASE ${privateDb} TO hasta_sesi`);
      }
    }
  }
  await adminPool.query(`REVOKE ALL ON DATABASE ${PUBLIC_DB} FROM PUBLIC`);
  await adminPool.query(`GRANT CONNECT ON DATABASE ${PUBLIC_DB} TO ${PUBLIC_USER}`);
} finally {
  await adminPool.end();
}

// 4. V2 şemasını, migration'ları ve yalnızca kurmaca eğitim laboratuvarlarını hucrelab_ai_public'e uygula
const pubAdminPool = new pg.Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  database: PUBLIC_DB,
  user: adminUser,
  password: adminPassword,
});

const client = await pubAdminPool.connect();
try {
  await client.query('BEGIN');
  const sqlFiles = [
    '../../database/schema.sql',
    '../../database/migrations/002_v2_refinements.sql',
    '../../database/migrations/004_dataset_source.sql',
    '../../database/migrations/005_user_avatar.sql',
    '../../database/migrations/006_unique_provider_per_user.sql',
    '../../database/migrations/007_he_summary.sql',
    '../../database/seed_demo_labs.sql',
  ];
  for (const rel of sqlFiles) {
    await client.query(await readFile(new URL(rel, import.meta.url), 'utf8'));
  }

  // Sınırlı yetkiler: DDL yok, yalnızca 5 V2 tablosunda CRUD + sequence kullanımı
  await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${PUBLIC_USER}`);
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
       kullanicilar, kullanici_oturumlari, bagli_hesaplar, hucre_analizleri, arastirma_laboratuvarlari
     TO ${PUBLIC_USER}`
  );
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${PUBLIC_USER}`);
  await client.query('COMMIT');
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally {
  client.release();
  await pubAdminPool.end();
}

// 5. .local/public.env dosyasını gizli bilgileri ekrana yazdırmadan oluştur/güncelle
fs.mkdirSync(LOCAL_DIR, { recursive: true });
const geminiKey = existingPublicEnv.GEMINI_API_KEY || localEnv.GEMINI_API_KEY || '';
const googleClientId = existingPublicEnv.GOOGLE_CLIENT_ID || localEnv.GOOGLE_CLIENT_ID || '';
const googleClientSecret = existingPublicEnv.GOOGLE_CLIENT_SECRET || localEnv.GOOGLE_CLIENT_SECRET || '';

const envLines = [
  '# HücreLab AI V2.0 — Public Mod Yerel Yapılandırması (Git dışında tutulur)',
  'NODE_ENV=production',
  'PUBLIC_MODE=true',
  'PUBLIC_PORT=8080',
  `FRONTEND_ORIGIN=${PUBLIC_ORIGIN}`,
  'SEED_DEMO_ADMIN=false',
  '',
  '# Public mod için izole ve sınırlı yetkili PostgreSQL bağlantısı',
  `PGHOST=${process.env.PGHOST || '127.0.0.1'}`,
  `PGPORT=${process.env.PGPORT || '5432'}`,
  `PGDATABASE=${PUBLIC_DB}`,
  `PGUSER=${PUBLIC_USER}`,
  `PGPASSWORD=${publicPassword}`,
  '',
  '# Yerel FastAPI / CellposeDINO servisi (yalnızca loopback)',
  `AI_SERVICE_URL=${localEnv.AI_SERVICE_URL || 'http://127.0.0.1:8001'}`,
  'ALLOWED_MODELS=cpdino-vitb',
  '',
  '# Public Google OAuth (Google Cloud Console ayarları sonrası aktif olur)',
  `GOOGLE_CLIENT_ID=${googleClientId}`,
  `GOOGLE_CLIENT_SECRET=${googleClientSecret}`,
  `GOOGLE_REDIRECT_URI=${PUBLIC_ORIGIN}/api/auth/google/callback`,
  '',
  '# Gemini API (yalnızca backend) ve public kullanım sınırları',
  `GEMINI_API_KEY=${geminiKey}`,
  'GEMINI_MODEL=gemini-2.5-flash',
  'ASSISTANT_PER_MINUTE=6',
  'ASSISTANT_PER_DAY=30',
  'ASSISTANT_GLOBAL_PER_MINUTE=20',
  'ASSISTANT_GLOBAL_PER_DAY=150',
];
fs.writeFileSync(PUBLIC_ENV_PATH, envLines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });

// 6. Sınırlı kullanıcının bağlantısını ve izole erişimini doğrula
const verifyPool = new pg.Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  database: PUBLIC_DB,
  user: PUBLIC_USER,
  password: publicPassword,
});
try {
  const { rows } = await verifyPool.query('SELECT count(*)::int AS labs FROM arastirma_laboratuvarlari');
  const { rows: uRows } = await verifyPool.query('SELECT count(*)::int AS users FROM kullanicilar');
  console.log(`PUBLIC_DB_READY db=${PUBLIC_DB} role=${PUBLIC_USER} labs=${rows[0].labs} users=${uRows[0].users}`);
} finally {
  await verifyPool.end();
}
