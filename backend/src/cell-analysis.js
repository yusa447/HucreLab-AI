import express from 'express';
import { pool } from './db.js';

const service = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
const MAX_IMAGE = 5 * 1024 * 1024;
const ALLOWED_MODELS = new Set(
  (process.env.ALLOWED_MODELS || 'cpdino-vitb')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
);
const MINUTE_MS = 60_000;

function createSegmentRateLimiter(rpm = Number(process.env.CELL_ANALYSIS_RPM_LIMIT ?? 10)) {
  const limit = Number.isInteger(rpm) && rpm > 0 ? rpm : 10;
  const buckets = new Map();
  return {
    limit,
    check(key, now = Date.now()) {
      const list = buckets.get(key) || [];
      while (list.length && list[0] <= now - MINUTE_MS) list.shift();
      if (list.length >= limit) {
        buckets.set(key, list);
        return false;
      }
      list.push(now);
      buckets.set(key, list);
      if (buckets.size > 500) {
        for (const [k, v] of buckets.entries()) {
          while (v.length && v[0] <= now - MINUTE_MS) v.shift();
          if (!v.length) buckets.delete(k);
        }
      }
      return true;
    },
  };
}

export function isValidModelResult(result) {
  if (!result || typeof result !== 'object') return false;
  if (typeof result.model !== 'string' || !ALLOWED_MODELS.has(result.model)) return false;
  if (typeof result.device !== 'string' || !result.device.trim() || result.device.length > 64) return false;
  if (!Number.isInteger(result.cell_count) || result.cell_count < 0) return false;
  if (!Number.isInteger(result.width) || result.width < 32 || result.width > 10000) return false;
  if (!Number.isInteger(result.height) || result.height < 32 || result.height > 10000) return false;
  if (!Number.isFinite(result.inference_seconds) || result.inference_seconds < 0) return false;
  if (!Number.isFinite(result.foreground_percent) || result.foreground_percent < 0 || result.foreground_percent > 100) return false;
  if (!Number.isFinite(result.mean_cell_area_px) || result.mean_cell_area_px < 0) return false;
  if (typeof result.overlay_png_base64 !== 'string' || !result.overlay_png_base64.length) return false;
  return true;
}

export function createCellRoutes({ db = pool, fetcher = fetch, maxInFlight = 2 } = {}) {
  const router = express.Router();
  const rateLimiter = createSegmentRateLimiter();
  let inFlight = 0;

  router.get('/health', async (_req, res) => {
    try {
      const r = await fetcher(service + '/health', { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error('unavailable');
      res.json({ data: await r.json() });
    } catch {
      res.status(503).json({ error: 'Python model servisi çalışmıyor.' });
    }
  });

  router.post('/segment', express.raw({ type: 'application/octet-stream', limit: MAX_IMAGE }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ error: 'Görüntü yükleyin.' });
    }
    const clientKey = req.ip || req.socket?.remoteAddress || 'local';
    if (!rateLimiter.check(clientKey)) {
      return res.status(429).json({ error: 'Çok fazla analiz isteği gönderdiniz. Lütfen bir dakika bekleyin.' });
    }
    if (inFlight >= maxInFlight) {
      return res.status(429).json({ error: 'Model servisi şu an yoğun. Mevcut analiz tamamlandıktan sonra tekrar deneyin.' });
    }

    inFlight++;
    let result;
    try {
      const response = await fetcher(service + '/segment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: req.body,
        signal: AbortSignal.timeout(180000),
      });
      let body;
      try {
        body = await response.json();
      } catch {
        return res.status(503).json({ error: 'Model servisi geçersiz yanıt döndürdü.' });
      }
      if (!response.ok) {
        const status = [400, 413, 429].includes(response.status) ? response.status : 503;
        return res.status(status).json({
          error: typeof body.detail === 'string' ? body.detail : 'Model servisi isteği tamamlayamadı.',
        });
      }
      if (!isValidModelResult(body)) {
        return res.status(503).json({ error: 'Model servisinden beklenmeyen sonuç biçimi alındı.' });
      }
      result = body;
    } catch {
      return res.status(503).json({ error: 'Model servisine ulaşılamadı veya analiz zaman aşımına uğradı.' });
    } finally {
      inFlight--;
    }

    // Yalnizca turetilmis anonim sayisal sonuclar kaydedilir; ham goruntu veya dosya adi saklanmaz.
    let saved = false;
    let id = null;
    const userId = req.user?.id ?? null;
    try {
      const { rows } = await db.query(
        `INSERT INTO cell_analyses
           (model, device, cell_count, width, height, inference_seconds, foreground_percent, mean_cell_area_px, user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          result.model,
          result.device,
          result.cell_count,
          result.width,
          result.height,
          result.inference_seconds,
          result.foreground_percent,
          result.mean_cell_area_px,
          userId,
        ]
      );
      saved = true;
      id = rows[0].id;
    } catch (error) {
      // Yalnizca anonim istekte ve 001 migration henuz uygulanmadiysa (42703) eski semaya dusulur.
      // Oturumlu kullanicinin analizi asla user_id olmadan anonim gecmise yazilmaz.
      if (error?.code === '42703' && !userId) {
        try {
          const { rows } = await db.query(
            'INSERT INTO cell_analyses (model,device,cell_count,width,height,inference_seconds,foreground_percent) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
            [result.model, result.device, result.cell_count, result.width, result.height, result.inference_seconds, result.foreground_percent]
          );
          saved = true;
          id = rows[0].id;
        } catch {
          console.warn('Analiz geçmişi kaydedilemedi.');
        }
      } else {
        console.warn('Analiz geçmişi kaydedilemedi.');
      }
    }
    res.json({ data: { ...result, saved, id } });
  });

  router.get('/history', async (req, res) => {
    try {
      const user = req.user || null;
      let query;
      let params;
      if (user?.role === 'admin') {
        query = `SELECT id, created_at, model, device, cell_count, width, height, inference_seconds, foreground_percent
                 FROM cell_analyses ORDER BY id DESC LIMIT 30`;
        params = [];
      } else if (user) {
        query = `SELECT id, created_at, model, device, cell_count, width, height, inference_seconds, foreground_percent
                 FROM cell_analyses WHERE user_id = $1 ORDER BY id DESC LIMIT 30`;
        params = [user.id];
      } else {
        query = `SELECT id, created_at, model, device, cell_count, width, height, inference_seconds, foreground_percent
                 FROM cell_analyses WHERE user_id IS NULL ORDER BY id DESC LIMIT 30`;
        params = [];
      }
      const { rows } = await db.query(query, params);
      res.json({ data: rows });
    } catch (error) {
      // Yalnizca 001 migration henuz uygulanmadiysa (undefined_column 42703) eski anonim tablo okunur.
      if (error?.code === '42703' && !req.user) {
        try {
          const { rows } = await db.query(
            'SELECT id,created_at,model,device,cell_count,width,height,inference_seconds,foreground_percent FROM cell_analyses ORDER BY id DESC LIMIT 30'
          );
          return res.json({ data: rows });
        } catch {}
      }
      res.status(503).json({ error: 'Analiz geçmişi için veritabanına ulaşılamıyor.' });
    }
  });

  return router;
}
