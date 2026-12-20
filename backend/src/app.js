import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { pool } from './db.js';
import { createCellRoutes } from './cell-analysis.js';
import { assistantRoutes } from './assistant.js';
import { attachSession, createAuthRoutes, requireAuth } from './auth.js';
import { createAdminRoutes, createLabRoutes } from './admin.js';
import { createDatasetRoutes } from './datasets.js';
import { createHePreviewRoutes } from './he-preview.js';

const SAFE_STATIC_MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.glb', 'model/gltf-binary'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
]);

const STATE_CHANGING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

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

function createStaticFrontendMiddleware(frontendDir) {
  const realRoot = fs.realpathSync(path.resolve(frontendDir));
  const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;

  return (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ error: 'Bu kaynak için bu HTTP yöntemi desteklenmiyor.' });
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path || '/');
    } catch {
      return res.status(400).type('text/plain; charset=utf-8').send('Geçersiz istek yolu.');
    }

    if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    const normalizedRel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const segments = normalizedRel.split('/');
    if (segments.some(seg => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    const ext = path.extname(normalizedRel).toLowerCase();
    const mime = SAFE_STATIC_MIME.get(ext);
    if (!mime) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    const candidate = path.resolve(realRoot, normalizedRel);
    if (!candidate.startsWith(rootPrefix)) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    let realFile;
    try {
      realFile = fs.realpathSync(candidate);
    } catch {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }
    if (!realFile.startsWith(rootPrefix)) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    let stat;
    try {
      stat = fs.statSync(realFile);
    } catch {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }
    if (!stat.isFile()) {
      return res.status(404).type('text/plain; charset=utf-8').send('Bulunamadı.');
    }

    res.set('Content-Type', mime);
    res.set('Cache-Control', ext === '.html' ? 'no-cache' : 'public, max-age=300');
    return res.sendFile(realFile);
  };
}

export function createApp({ serveFrontendDir = null, sessionDb = pool } = {}) {
  const instance = express();
  const origin = process.env.FRONTEND_ORIGIN;
  if (!origin || new URL(origin).origin !== origin) {
    throw new Error('FRONTEND_ORIGIN geçerli ve tam bir kaynak adresi olmalı.');
  }

  const isPublicMode = process.env.PUBLIC_MODE === 'true';
  const publicPort = String(Number(process.env.PUBLIC_PORT || 8080));
  const localGatewayHosts = new Set([`127.0.0.1:${publicPort}`, `localhost:${publicPort}`]);
  const localGatewayOrigins = new Set([`http://127.0.0.1:${publicPort}`, `http://localhost:${publicPort}`]);

  function isOriginAllowedForRequest(req, candidateOrigin) {
    if (!candidateOrigin) return false;
    if (candidateOrigin === origin) return true;
    // Public gateway'e doğrudan yerel loopback (127.0.0.1:8080) üzerinden yapılan test/erişimler için
    // yalnızca Host başlığı da loopback ise loopback origin'e izin ver.
    if (isPublicMode && localGatewayOrigins.has(candidateOrigin)) {
      const host = String(req.headers.host || '').trim().toLowerCase();
      return localGatewayHosts.has(host);
    }
    return false;
  }

  // Yalnızca yerel loopback proxy'den (ör. yerel ngrok ajanı) gelen X-Forwarded-* başlıklarına güven.
  instance.set('trust proxy', 'loopback');
  instance.disable('x-powered-by');

  instance.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isPublicMode && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    res.vary('Origin');
    if (req.headers.origin) {
      if (!isOriginAllowedForRequest(req, req.headers.origin)) {
        return res.status(403).json({ error: 'Bu kaynağa izin verilmiyor.' });
      }
      res.set('Access-Control-Allow-Origin', req.headers.origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, X-Analysis-Name, X-Researcher-Notes, X-Dataset-Id, X-Sample-Id');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);

    // Public modda durum değiştiren API istekleri için Origin/Referer CSRF doğrulaması
    if (isPublicMode && req.path.startsWith('/api/') && STATE_CHANGING_METHODS.has(req.method)) {
      const reqOrigin = req.headers.origin;
      const reqReferer = req.headers.referer;
      if (reqOrigin) {
        if (!isOriginAllowedForRequest(req, reqOrigin)) {
          return res.status(403).json({ error: 'Geçersiz istek kaynağı.' });
        }
      } else if (reqReferer) {
        let refOrigin = '';
        try {
          refOrigin = new URL(reqReferer).origin;
        } catch {
          refOrigin = '';
        }
        if (!isOriginAllowedForRequest(req, refOrigin)) {
          return res.status(403).json({ error: 'Geçersiz yönlendirici kaynağı.' });
        }
      } else if (typeof req.headers.cookie === 'string' && req.headers.cookie.includes('hs_session=')) {
        return res.status(403).json({ error: 'Oturumlu işlem için geçerli kaynak başlığı gereklidir.' });
      }
    }

    next();
  });

  instance.use(express.json({ limit: '16kb' }));
  instance.use(attachSession(sessionDb));

  instance.get('/runtime-config.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    return res.send('window.__HUCRELAB_CONFIG__ = Object.freeze({ apiBase: "" });\n');
  });

  instance.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      database: 'connected',
      app: 'HücreLab AI V2.0.1',
      mode: isPublicMode ? 'public' : 'local',
    });
  });

  instance.use('/api/auth', createAuthRoutes());
  instance.use('/api/admin', createAdminRoutes());
  instance.use('/api/labs', createLabRoutes());
  instance.use('/api/cells', createCellRoutes());
  instance.use('/api/datasets', createDatasetRoutes());
  if (!isPublicMode) {
    instance.use('/api/he-preview', createHePreviewRoutes({ requireAuthMiddleware: requireAuth, db: pool }));
  }
  instance.use('/api/assistant', assistantRoutes);

  if (serveFrontendDir) {
    instance.use(createStaticFrontendMiddleware(serveFrontendDir));
  }

  instance.use('/api', (_req, res) => res.status(404).json({ error: 'API yolu bulunamadı.' }));
  instance.use((_req, res) => res.status(404).json({ error: 'Kaynak bulunamadı.' }));

  instance.use((error, _req, res, _next) => {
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

  return instance;
}

export const app = createApp();
