import express from 'express';
import { pool } from './db.js';
import { visitRoutes } from './visits.js';
import { createCellRoutes } from './cell-analysis.js';
import { assistantRoutes } from './assistant.js';
import { attachSession, createAuthRoutes } from './auth.js';
import { createAdminRoutes, createLabRoutes } from './admin.js';

export const app = express();
const origin = process.env.FRONTEND_ORIGIN;
if (!origin || new URL(origin).origin !== origin) {
  throw new Error('FRONTEND_ORIGIN geçerli ve tam bir kaynak adresi olmalı.');
}
const legacyApiEnabled = process.env.ENABLE_LEGACY_API === 'true';

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.vary('Origin');
  if (req.headers.origin) {
    if (req.headers.origin !== origin) {
      return res.status(403).json({ error: 'Bu kaynağa izin verilmiyor.' });
    }
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Credentials', 'true');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use(attachSession(pool));

function optionalId(value) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) {
    const error = new Error('Filtre kimliği pozitif tam sayı olmalı.');
    error.status = 400;
    throw error;
  }
  return Number(value);
}

app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', database: 'connected' });
});

if (legacyApiEnabled) {
  app.get('/api/hospitals', async (_req, res) => {
    const { rows } = await pool.query('SELECT id, name FROM hospitals ORDER BY id');
    res.json({ data: rows });
  });
  app.get('/api/branches', async (req, res) => {
    const hospitalId = optionalId(req.query.hospitalId);
    const { rows } = await pool.query(`
      SELECT b.id, b.name FROM branches b
      WHERE ($1::integer IS NULL OR EXISTS (
        SELECT 1 FROM hospital_branches hb WHERE hb.branch_id=b.id AND hb.hospital_id=$1
      )) ORDER BY b.id`, [hospitalId]);
    res.json({ data: rows });
  });
  app.get('/api/doctors', async (req, res) => {
    const hospitalId = optionalId(req.query.hospitalId);
    const branchId = optionalId(req.query.branchId);
    const { rows } = await pool.query(`
      SELECT id, name, hospital_id, branch_id FROM doctors
      WHERE ($1::integer IS NULL OR hospital_id=$1)
        AND ($2::integer IS NULL OR branch_id=$2) ORDER BY id`, [hospitalId, branchId]);
    res.json({ data: rows });
  });
}

app.use('/api/auth', createAuthRoutes());
app.use('/api/admin', createAdminRoutes());
app.use('/api/labs', createLabRoutes());
app.use('/api/cells', createCellRoutes());
if (legacyApiEnabled) {
  app.use('/api', visitRoutes);
}
app.use('/api/assistant', assistantRoutes);
app.use((_req, res) => res.status(404).json({ error: 'API yolu bulunamadı.' }));

function isDatabaseError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  return (
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code.startsWith('08') ||
    code.startsWith('57') ||
    code.startsWith('53') ||
    code.startsWith('28') ||
    code.startsWith('3D') ||
    code.startsWith('42')
  );
}

app.use((error, _req, res, _next) => {
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Dosya boyutu sınırı aşıldı.' });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Geçerli JSON gönderin.' });
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: error.message, fields: error.fields });
  }
  if (isDatabaseError(error)) {
    console.error('Veritabanı isteği başarısız:', error.code ?? 'DB_ERROR');
    return res.status(503).json({ error: 'Veritabanına ulaşılamıyor. Bağlantıyı kontrol edin.' });
  }
  console.error('Beklenmeyen sunucu hatası:', error?.name ?? 'Error', error?.code ?? '');
  return res.status(500).json({ error: 'Sunucu içi beklenmeyen bir hata oluştu.' });
});
