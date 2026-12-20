import {analysisType,analysisTypeSql} from './analysis-type.js';
import express from 'express';
import { pool } from './db.js';
import { requireAuth } from './auth.js';
import { verifyDatasetSampleUpload } from './datasets.js';

const service = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_ANALYSIS_NAME = 120;
const MAX_RESEARCHER_NOTES = 1000;
const ALLOWED_MODELS = new Set(
  (process.env.ALLOWED_MODELS || 'cpdino-vitb')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
);
const MINUTE_MS = 60_000;

function decodeSafeHeader(raw, maxLen) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    return decodeURIComponent(raw).trim().slice(0, maxLen);
  } catch {
    return raw.trim().slice(0, maxLen);
  }
}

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

  router.get('/health', requireAuth, async (_req, res) => {
    try {
      const r = await fetcher(service + '/health', { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error('unavailable');
      const body = await r.json();
      if (
        !body ||
        body.status !== 'ok' ||
        typeof body.model !== 'string' ||
        typeof body.loaded !== 'boolean' ||
        typeof body.device !== 'string'
      ) {
        return res.status(503).json({ error: 'Python model servisi geçersiz sağlık yanıtı döndürdü.' });
      }
      res.json({ data: body });
    } catch {
      res.status(503).json({ error: 'Python model servisi çalışmıyor.' });
    }
  });

  router.post(
    '/segment',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: MAX_IMAGE }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        return res.status(400).json({ error: 'Görüntü yükleyin.' });
      }
      const clientKey = `user:${req.user.id}`;
      if (!rateLimiter.check(clientKey)) {
        return res.status(429).json({ error: 'Çok fazla analiz isteği gönderdiniz. Lütfen bir dakika bekleyin.' });
      }
      if (inFlight >= maxInFlight) {
        return res.status(429).json({ error: 'Model servisi şu an yoğun. Mevcut analiz tamamlandıktan sonra tekrar deneyin.' });
      }

      const analizAdi = decodeSafeHeader(req.headers['x-analysis-name'], MAX_ANALYSIS_NAME);
      const arastirmaciNotlari = decodeSafeHeader(req.headers['x-researcher-notes'], MAX_RESEARCHER_NOTES);
      const rawDatasetId = decodeSafeHeader(req.headers['x-dataset-id'], 40);
      const rawSampleId = decodeSafeHeader(req.headers['x-sample-id'], 120);
      let veriSetiKodu = '';
      let ornekKimligi = '';
      if (rawDatasetId || rawSampleId) {
        const check = verifyDatasetSampleUpload(rawDatasetId, rawSampleId, req.body);
        if (!check.valid) {
          return res.status(400).json({ error: check.reason || 'Geçersiz veya doğrulanamayan veri seti örneği.' });
        }
        veriSetiKodu = check.datasetId;
        ornekKimligi = check.sampleId;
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

      // Yalnızca sayısal özetler ve isteğe bağlı analiz adı/notu kaydedilir; ham görüntü veya dosya adı saklanmaz.
      let saved = false;
      let id = null;
      let createdAt = null;
      try {
        const { rows } = await db.query(
          `INSERT INTO hucre_analizleri
             (kullanici_id, model_adi, cihaz, hucre_sayisi, genislik, yukseklik,
              cikarim_suresi_sn, on_plan_yuzdesi, ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari,
              veri_seti_kodu, ornek_kimligi)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, olusturulma_tarihi`,
          [
            req.user.id,
            result.model,
            result.device,
            result.cell_count,
            result.width,
            result.height,
            result.inference_seconds,
            result.foreground_percent,
            result.mean_cell_area_px,
            analizAdi,
            arastirmaciNotlari,
            veriSetiKodu,
            ornekKimligi,
          ]
        );
        saved = true;
        id = rows[0].id;
        createdAt = rows[0].olusturulma_tarihi;
      } catch {
        console.warn('Analiz geçmişi hucre_analizleri tablosuna kaydedilemedi.');
      }
      res.json({
        data: {
          ...result,
          analiz_adi: analizAdi,
          arastirmaci_notlari: arastirmaciNotlari,
          veri_seti_kodu: veriSetiKodu,
          ornek_kimligi: ornekKimligi,
          saved,
          id,
          created_at: createdAt,
        },
      });
    }
  );

  router.get('/dashboard', requireAuth, async (req, res) => {
    try {
      const [statsRes, recentRes] = await Promise.all([
        db.query(
          `SELECT count(*)::integer AS toplam_analiz,
                  coalesce(sum(hucre_sayisi), 0)::bigint AS toplam_hucre,
                  round(avg(cikarim_suresi_sn)::numeric, 3)::float8 AS ortalama_sure_sn
           FROM hucre_analizleri
           WHERE kullanici_id = $1`,
          [req.user.id]
        ),
        db.query(
          `SELECT id, olusturulma_tarihi, analiz_adi, arastirmaci_notlari, model_adi, cihaz,
                  hucre_sayisi, genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi
           FROM hucre_analizleri
           WHERE kullanici_id = $1
           ORDER BY id DESC
           LIMIT 5`,
          [req.user.id]
        ),
      ]);
      const st = statsRes.rows[0] || {};
      res.json({
        data: {
          totalAnalyses: Number(st.toplam_analiz || 0),
          totalCells: Number(st.toplam_hucre || 0),
          avgInferenceSeconds: st.ortalama_sure_sn === null || st.ortalama_sure_sn === undefined
            ? null
            : Number(st.ortalama_sure_sn),
          recentAnalyses: recentRes.rows,
        },
      });
    } catch {
      res.status(503).json({ error: 'Kullanıcı analiz özeti veritabanından okunamadı.' });
    }
  });

  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TR_FOLD_FROM = 'İIĞÜŞÖÇığüşöç';
  const TR_FOLD_TO = 'iigusocigusoc';

  function normalizeTrSearch(str) {
    return String(str || '')
      .trim()
      .slice(0, 120)
      .replace(/İ/g, 'i')
      .replace(/I/g, 'i')
      .replace(/ı/g, 'i')
      .replace(/Ğ/g, 'g')
      .replace(/ğ/g, 'g')
      .replace(/Ü/g, 'u')
      .replace(/ü/g, 'u')
      .replace(/Ş/g, 's')
      .replace(/ş/g, 's')
      .replace(/Ö/g, 'o')
      .replace(/ö/g, 'o')
      .replace(/Ç/g, 'c')
      .replace(/ç/g, 'c')
      .toLowerCase();
  }

  // Oturum sahibinin tüm geçmiş istatistikleri ve gün bazlı gerçek analiz sayıları.
  router.get('/history/summary', requireAuth, async (req, res) => {
    const type=analysisType(req.query?.type); if(!type)return res.status(400).json({error:'Geçersiz analiz türü.'});
    const typeClause='AND '+analysisTypeSql(type);
    const rawRange = String(req.query?.range || '30d').toLowerCase();
    const range = rawRange === '7d' || rawRange === 'all' ? rawRange : '30d';

    let rangeClause = '';
    if (range === '7d') {
      rangeClause = `AND (olusturulma_tarihi AT TIME ZONE 'Europe/Istanbul')::date >= ((now() AT TIME ZONE 'Europe/Istanbul')::date - 6)`;
    } else if (range === '30d') {
      rangeClause = `AND (olusturulma_tarihi AT TIME ZONE 'Europe/Istanbul')::date >= ((now() AT TIME ZONE 'Europe/Istanbul')::date - 29)`;
    }

    try {
      const [statsRes, modelsRes, dailyRes] = await Promise.all([
        db.query(
          `SELECT count(*)::integer AS toplam_analiz,
                  coalesce(sum(hucre_sayisi), 0)::bigint AS toplam_hucre,
                  round(avg(cikarim_suresi_sn)::numeric, 3)::float8 AS ortalama_sure_sn,
                  round(min(cikarim_suresi_sn)::numeric, 3)::float8 AS en_kisa_sure_sn
           FROM hucre_analizleri
           WHERE kullanici_id = $1 ${typeClause}`,
          [req.user.id]
        ),
        db.query(
          `SELECT DISTINCT model_adi
           FROM hucre_analizleri
           WHERE kullanici_id = $1 ${typeClause} AND model_adi IS NOT NULL AND btrim(model_adi) <> ''
           ORDER BY model_adi ASC`,
          [req.user.id]
        ),
        db.query(
          `SELECT to_char((olusturulma_tarihi AT TIME ZONE 'Europe/Istanbul')::date, 'YYYY-MM-DD') AS gun,
                  count(*)::integer AS adet
           FROM hucre_analizleri
           WHERE kullanici_id = $1 ${typeClause} ${rangeClause}
           GROUP BY 1
           ORDER BY 1 ASC`,
          [req.user.id]
        ),
      ]);

      const st = statsRes.rows[0] || {};
      res.json({
        data: {
          range,
          stats: {
            totalAnalyses: Number(st.toplam_analiz || 0),
            totalCells: Number(st.toplam_hucre || 0),
            avgInferenceSeconds: st.ortalama_sure_sn === null || st.ortalama_sure_sn === undefined
              ? null
              : Number(st.ortalama_sure_sn),
            minInferenceSeconds: st.en_kisa_sure_sn === null || st.en_kisa_sure_sn === undefined
              ? null
              : Number(st.en_kisa_sure_sn),
          },
          models: modelsRes.rows.map(r => r.model_adi),
          dailySeries: dailyRes.rows.map(r => ({ date: r.gun, count: Number(r.adet) })),
        },
      });
    } catch {
      res.status(503).json({ error: 'Analiz geçmişi özeti veritabanından okunamadı.' });
    }
  });

  // Yalnızca oturum sahibinin analiz kayıtları — güvenli sunucu taraflı arama, filtreleme, sıralama ve sayfalama.
  router.get('/history', requireAuth, async (req, res) => {
    try {
      const type=analysisType(req.query?.type); if(!type)return res.status(400).json({error:'Geçersiz analiz türü.'});
      const where = ['kullanici_id = $1', analysisTypeSql(type)];
      const params = [req.user.id];

      const qNorm = normalizeTrSearch(req.query?.q);
      if (qNorm) {
        const escaped = qNorm.replace(/[\\%_]/g, '\\$&');
        params.push(`%${escaped}%`);
        const p = `$${params.length}`;
        where.push(
          `(lower(translate(coalesce(analiz_adi, ''), '${TR_FOLD_FROM}', '${TR_FOLD_TO}')) LIKE ${p} ESCAPE '\\' ` +
          `OR lower(translate(coalesce(arastirmaci_notlari, ''), '${TR_FOLD_FROM}', '${TR_FOLD_TO}')) LIKE ${p} ESCAPE '\\')`
        );
      }

      const fromDate = typeof req.query?.from === 'string' ? req.query.from.trim() : '';
      if (fromDate) {
        if (!ISO_DATE_RE.test(fromDate)) {
          return res.status(400).json({ error: 'Geçersiz başlangıç tarihi biçimi (YYYY-AA-GG).' });
        }
        params.push(fromDate);
        where.push(`(olusturulma_tarihi AT TIME ZONE 'Europe/Istanbul')::date >= $${params.length}::date`);
      }

      const toDate = typeof req.query?.to === 'string' ? req.query.to.trim() : '';
      if (toDate) {
        if (!ISO_DATE_RE.test(toDate)) {
          return res.status(400).json({ error: 'Geçersiz bitiş tarihi biçimi (YYYY-AA-GG).' });
        }
        params.push(toDate);
        where.push(`(olusturulma_tarihi AT TIME ZONE 'Europe/Istanbul')::date <= $${params.length}::date`);
      }

      const modelFilter = typeof req.query?.model === 'string' ? req.query.model.trim() : '';
      if (modelFilter) {
        params.push(modelFilter);
        where.push(`model_adi = $${params.length}`);
      }

      const deviceFilter = typeof req.query?.device === 'string' ? req.query.device.trim().toLowerCase() : '';
      if (deviceFilter === 'gpu') {
        where.push(`(lower(cihaz) LIKE 'cuda%' OR (lower(model_adi) LIKE 'cellvit%' AND lower(cihaz) LIKE '%gpu%'))`);
      } else if (deviceFilter === 'cpu') {
        where.push(`lower(cihaz) = 'cpu'`);
      }

      const sortMap = {
        date: 'olusturulma_tarihi',
        cells: 'hucre_sayisi',
        time: 'cikarim_suresi_sn',
      };
      const sortKey = Object.hasOwn(sortMap, req.query?.sort) ? req.query.sort : 'date';
      const dirKey = String(req.query?.dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
      const orderExpr = `${sortMap[sortKey]} ${dirKey}, id ${dirKey}`;

      const exportAll = req.query?.exportAll === '1' || req.query?.exportAll === 'true';
      const rawPage = Number.parseInt(String(req.query?.page || '1'), 10);
      const rawPageSize = Number.parseInt(String(req.query?.pageSize || '10'), 10);
      const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
      const pageSize = exportAll
        ? 1000
        : (Number.isInteger(rawPageSize) && rawPageSize >= 1 ? Math.min(rawPageSize, 100) : 10);
      const offset = (page - 1) * pageSize;

      const whereSql = where.join(' AND ');
      const countRes = await db.query(`SELECT count(*)::integer AS total FROM hucre_analizleri WHERE ${whereSql}`, params);
      const total = Number(countRes.rows[0]?.total || 0);

      const listParams = [...params, pageSize, offset];
      const { rows } = await db.query(
        `SELECT id, kullanici_id, olusturulma_tarihi, model_adi, cihaz, hucre_sayisi,
                genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi,
                ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari, veri_seti_kodu, ornek_kimligi, he_ozeti
         FROM hucre_analizleri
         WHERE ${whereSql}
         ORDER BY ${orderExpr}
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      res.json({
        data: rows,
        meta: {
          total,
          page,
          pageSize,
          totalPages,
          exportAll,
        },
      });
    } catch {
      res.status(503).json({ error: 'Analiz geçmişine ulaşılamıyor. Veritabanını kontrol edin.' });
    }
  });

  // Tekil analiz detayı — yalnızca kayıt sahibi erişebilir.
  router.get('/history/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Geçersiz analiz kimliği.' });
    }
    try {
      const { rows } = await db.query(
        `SELECT id, kullanici_id, olusturulma_tarihi, model_adi, cihaz, hucre_sayisi,
                genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi,
                ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari, veri_seti_kodu, ornek_kimligi, he_ozeti
         FROM hucre_analizleri
         WHERE id = $1`,
        [id]
      );
      if (!rows[0]) {
        return res.status(404).json({ error: 'Analiz kaydı bulunamadı.' });
      }
      if (rows[0].kullanici_id !== req.user.id) {
        return res.status(403).json({ error: 'Yalnızca kendi analiz kayıtlarınızı görüntüleyebilirsiniz.' });
      }
      res.json({ data: rows[0] });
    } catch {
      res.status(503).json({ error: 'Analiz detayı veritabanından okunamadı.' });
    }
  });

  // Kullanıcılar yalnızca kendi analizlerinin adını ve araştırmacı notlarını güncelleyebilir.
  router.patch('/history/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Geçersiz analiz kimliği.' });
    }
    const rawName = req.body?.analiz_adi;
    const rawNotes = req.body?.arastirmaci_notlari;
    if (typeof rawName !== 'string' && typeof rawNotes !== 'string') {
      return res.status(400).json({ error: 'Güncellenecek analiz adı veya araştırmacı notu gönderin.' });
    }
    const analizAdi = typeof rawName === 'string' ? rawName.trim().slice(0, MAX_ANALYSIS_NAME) : undefined;
    const arastirmaciNotlari = typeof rawNotes === 'string' ? rawNotes.trim().slice(0, MAX_RESEARCHER_NOTES) : undefined;

    const existing = await db.query(
      'SELECT id, kullanici_id, analiz_adi, arastirmaci_notlari FROM hucre_analizleri WHERE id = $1',
      [id]
    );
    if (!existing.rows[0]) {
      return res.status(404).json({ error: 'Analiz kaydı bulunamadı.' });
    }
    if (existing.rows[0].kullanici_id !== req.user.id) {
      return res.status(403).json({ error: 'Yalnızca kendi analiz kayıtlarınızı düzenleyebilirsiniz.' });
    }

    const nextName = analizAdi !== undefined ? analizAdi : existing.rows[0].analiz_adi;
    const nextNotes = arastirmaciNotlari !== undefined ? arastirmaciNotlari : existing.rows[0].arastirmaci_notlari;
    const { rows } = await db.query(
      `UPDATE hucre_analizleri
       SET analiz_adi = $1, arastirmaci_notlari = $2
       WHERE id = $3 AND kullanici_id = $4
       RETURNING id, kullanici_id, olusturulma_tarihi, model_adi, cihaz, hucre_sayisi,
                 genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi,
                 ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari, he_ozeti`,
      [nextName, nextNotes, id, req.user.id]
    );
    res.json({ data: rows[0] });
  });

  return router;
}
