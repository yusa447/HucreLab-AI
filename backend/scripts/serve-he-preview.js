import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHePreviewRoutes } from '../src/he-preview.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const FRONTEND_DIR = path.join(PROJECT_ROOT, 'frontend');

const port = Number(process.env.HE_PREVIEW_PORT || 5599);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('HE_PREVIEW_PORT geçersiz.');
}

const app = express();
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Yalnızca salt-okunur yerel H&E önizleme API'si (sahte oturum veya sahte veri seti ucu yok)
app.use('/api/he-preview', createHePreviewRoutes());

// Kök istekte doğrudan DB-siz bağımsız H&E test sayfasını sun
app.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(FRONTEND_DIR, 'he-preview-standalone.html'));
});

app.use(express.static(FRONTEND_DIR, {
  index: false,
  dotfiles: 'ignore',
  etag: false,
  setHeaders(res) {
    res.set('Cache-Control', 'no-cache');
  },
}));

app.use('/api', (_req, res) => res.status(404).json({ error: 'API yolu bulunamadı.' }));

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`HücreLab AI Bağımsız H&E Önizleme (DB-siz, salt-okunur): http://127.0.0.1:${port}/`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
