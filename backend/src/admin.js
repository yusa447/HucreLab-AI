import {analysisType,analysisTypeSql} from './analysis-type.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { requireAdmin, requireAuth } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_DATASETS_MANIFEST = path.resolve(PROJECT_ROOT, '.local', 'datasets', 'manifest.json');
const aiServiceUrl = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');

function readDatasetSummary() {
  const manifestPath = process.env.DATASETS_ROOT
    ? path.resolve(process.env.DATASETS_ROOT, 'manifest.json')
    : DEFAULT_DATASETS_MANIFEST;
  if (!fs.existsSync(manifestPath)) {
    return { ready: false, dataset_count: 0, image_count: 0, reference_count: 0, microscopy_count: 0, names: [] };
  }
  try {
    const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sum = data.summary || {};
    return {
      ready: true,
      dataset_count: Number(sum.dataset_count || 0),
      image_count: Number(sum.image_count || 0),
      reference_count: Number(sum.reference_count || 0),
      microscopy_count: Number(sum.microscopy_count || 0),
      names: (data.datasets || []).map(d => `${d.short_name} (${d.image_count})`),
    };
  } catch {
    return { ready: false, dataset_count: 0, image_count: 0, reference_count: 0, microscopy_count: 0, names: [] };
  }
}

export function createAdminRoutes({ db = pool, fetcher = fetch } = {}) {
  const router = express.Router();

  router.get('/overview', requireAuth, requireAdmin, async (_req, res) => {
    const [usersRes, userCountRes, analysesRes, statsRes, modelStatsRes, userTypeStatsRes, roleStatsRes] = await Promise.all([
      db.query(
        `SELECT id, kullanici_adi, eposta, eski_kullanici_adi, eposta_gecis_gerekli, kullanici_turu,
                sistem_yetkisi, ad_soyad, aktif, olusturulma_tarihi
         FROM kullanicilar ORDER BY olusturulma_tarihi DESC LIMIT 100`
      ),
      db.query('SELECT count(*)::integer AS toplam_kullanici FROM kullanicilar'),
      db.query(
        `SELECT h.id, h.olusturulma_tarihi, h.model_adi, h.cihaz, h.hucre_sayisi, h.genislik, h.yukseklik,
                h.cikarim_suresi_sn, h.on_plan_yuzdesi, h.analiz_adi, h.arastirmaci_notlari,
                h.veri_seti_kodu, h.ornek_kimligi, h.he_ozeti,
                k.kullanici_adi, k.eposta
         FROM hucre_analizleri h
         LEFT JOIN kullanicilar k ON k.id = h.kullanici_id
         ORDER BY h.id DESC LIMIT 200`
      ),
      db.query(
        `SELECT count(*)::integer AS toplam_analiz,
                coalesce(sum(hucre_sayisi), 0)::bigint AS toplam_hucre,
                CASE WHEN count(*) > 0 THEN round(avg(cikarim_suresi_sn)::numeric, 3)::float8 ELSE NULL END AS ortalama_sn
         FROM hucre_analizleri`
      ),
      db.query(
        `SELECT model_adi, cihaz,
                count(*)::integer AS calisma_sayisi,
                coalesce(sum(hucre_sayisi), 0)::bigint AS toplam_hucre,
                round(avg(cikarim_suresi_sn)::numeric, 3)::float8 AS ortalama_sn
         FROM hucre_analizleri
         GROUP BY model_adi, cihaz
         ORDER BY calisma_sayisi DESC`
      ),
      db.query(
        `SELECT kullanici_turu, count(*)::integer AS sayi
         FROM kullanicilar
         GROUP BY kullanici_turu
         ORDER BY sayi DESC, kullanici_turu ASC`
      ),
      db.query(
        `SELECT sistem_yetkisi, count(*)::integer AS sayi
         FROM kullanicilar
         GROUP BY sistem_yetkisi
         ORDER BY sayi DESC, sistem_yetkisi ASC`
      ),
    ]);

    let aiHealth = {
      status: 'offline',
      device: null,
      loaded: false,
      model: null,
      gpu_name: null,
      vram_total_gb: null,
      execution_mode: null,
      cuda_available: false,
      cpu_name: null,
      cpu_cores: null,
    };
    try {
      const r = await fetcher(aiServiceUrl + '/health', { signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const body = await r.json();
        aiHealth = {
          status: 'ok',
          device: body.device || null,
          loaded: Boolean(body.loaded),
          model: body.model || null,
          gpu_name: body.gpu_name || null,
          vram_total_gb: body.vram_total_gb ?? null,
          execution_mode: body.execution_mode || null,
          cuda_available: Boolean(body.cuda_available),
          cpu_name: body.cpu_name || null,
          cpu_cores: body.cpu_cores ?? null,
        };
      }
    } catch {
      // aiHealth offline olarak kalır
    }

    res.json({
      data: {
        users: usersRes.rows,
        userCount: Number(userCountRes.rows[0]?.toplam_kullanici || 0),
        analyses: analysesRes.rows,
        summary: {
          totalAnalyses: Number(statsRes.rows[0]?.toplam_analiz || 0),
          totalCells: Number(statsRes.rows[0]?.toplam_hucre || 0),
          avgInferenceSeconds: statsRes.rows[0]?.ortalama_sn ?? null,
        },
        modelStats: modelStatsRes.rows,
        userTypeStats: userTypeStatsRes.rows,
        roleStats: roleStatsRes.rows,
        datasets: readDatasetSummary(),
        services: {
          backend: 'ok',
          database: 'connected',
          ai: aiHealth,
        },
      },
    });
  });

  // Sunucu taraflı aramalı ve sayfalı kullanıcı listesi (100 sınırı olmadan tüm kayıtlar)
  router.get('/users', requireAuth, requireAdmin, async (req, res) => {
    const q = String(req.query?.q || '').trim();
    const rawPage = Number.parseInt(String(req.query?.page || '1'), 10);
    const rawSize = Number.parseInt(String(req.query?.pageSize || '10'), 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, 50) : 10;

    const params = [];
    const where = [];
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      where.push(`(coalesce(kullanici_adi, '') ILIKE $${idx} OR coalesce(eski_kullanici_adi, '') ILIKE $${idx} OR coalesce(eposta, '') ILIKE $${idx} OR coalesce(ad_soyad, '') ILIKE $${idx})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await db.query(`SELECT count(*)::integer AS total FROM kullanicilar ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rowsRes = await db.query(
      `SELECT k.id, k.kullanici_adi, k.eposta, k.eski_kullanici_adi, k.kullanici_turu, k.sistem_yetkisi,
              k.ad_soyad, k.aktif, k.olusturulma_tarihi,
              (k.parola_ozeti IS NOT NULL) AS has_password,
              EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google') AS google_bagli
       FROM kullanicilar k ${whereSql}
       ORDER BY k.olusturulma_tarihi DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    );
    res.json({ data: rowsRes.rows, meta: { total, page: safePage, pageSize, totalPages } });
  });

  // Sunucu taraflı filtreli ve sayfalı analiz kayıtları (200 sınırı olmadan tüm kayıtlar)
  router.get('/analyses', requireAuth, requireAdmin, async (req, res) => {
    const type=analysisType(req.query?.type); if(!type)return res.status(400).json({error:'Geçersiz analiz türü.'});
    const q = String(req.query?.q || '').trim();
    const dataset = String(req.query?.dataset || '').trim().toLowerCase();
    const fromDate = String(req.query?.from || '').trim();
    const toDate = String(req.query?.to || '').trim();
    const rawPage = Number.parseInt(String(req.query?.page || '1'), 10);
    const rawSize = Number.parseInt(String(req.query?.pageSize || '15'), 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, 50) : 15;

    const params = [];
    const where = [analysisTypeSql(type,'h.')];
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      where.push(`(coalesce(k.kullanici_adi, '') ILIKE $${idx} OR coalesce(k.eposta, '') ILIKE $${idx} OR coalesce(h.analiz_adi, '') ILIKE $${idx})`);
    }
    if (dataset === 'custom') {
      where.push(`coalesce(h.veri_seti_kodu, '') IN ('', 'upload')`);
    } else if (dataset) {
      params.push(dataset);
      where.push(`lower(coalesce(h.veri_seti_kodu, '')) = $${params.length}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      params.push(fromDate);
      where.push(`h.olusturulma_tarihi >= ($${params.length}::date)`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      params.push(toDate);
      where.push(`h.olusturulma_tarihi < (($${params.length}::date) + interval '1 day')`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await db.query(
      `SELECT count(*)::integer AS total FROM hucre_analizleri h LEFT JOIN kullanicilar k ON k.id = h.kullanici_id ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rowsRes = await db.query(
      `SELECT h.id, h.olusturulma_tarihi, h.model_adi, h.cihaz, h.hucre_sayisi, h.genislik, h.yukseklik,
              h.cikarim_suresi_sn, h.on_plan_yuzdesi, h.analiz_adi, h.arastirmaci_notlari,
              h.veri_seti_kodu, h.ornek_kimligi, h.he_ozeti,
              k.kullanici_adi, k.eposta
       FROM hucre_analizleri h
       LEFT JOIN kullanicilar k ON k.id = h.kullanici_id
       ${whereSql}
       ORDER BY h.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    );
    res.json({ data: rowsRes.rows, meta: { total, page: safePage, pageSize, totalPages } });
  });

  return router;
}

export function createLabRoutes({ db = pool } = {}) {
  const router = express.Router();

  // Normal oturum açmış kullanıcılar için salt okunur kurmaca eğitim laboratuvarı rehberi
  // (Yalnızca izinli alanlar döndürülür; güncelleme yalnızca yöneticiye açıktır.)
  router.get('/directory', requireAuth, async (_req, res) => {
    const { rows } = await db.query(
      `SELECT id, ad, ornek_sayisi, to_char(kurulus_tarihi, 'YYYY-MM-DD') AS kurulus_tarihi,
              gorsel_url, adres, telefon, aciklama
       FROM arastirma_laboratuvarlari WHERE aktif = true ORDER BY id`
    );
    res.json({ data: rows });
  });

  // V2: Kurmaca araştırma laboratuvarı yönetimi yalnızca yönetici yetkisine açıktır.
  router.get('/', requireAuth, requireAdmin, async (_req, res) => {
    const { rows } = await db.query(
      `SELECT id, ad, ornek_sayisi, to_char(kurulus_tarihi, 'YYYY-MM-DD') AS kurulus_tarihi,
              gorsel_url, adres, telefon, aciklama
       FROM arastirma_laboratuvarlari WHERE aktif = true ORDER BY id`
    );
    res.json({ data: rows });
  });

  router.patch('/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Geçersiz laboratuvar kimliği.' });
    }
    const ad = typeof req.body?.ad === 'string' ? req.body.ad.trim().slice(0, 120) : '';
    const ornekSayisi = Number(req.body?.ornek_sayisi);
    const kurulusTarihi = typeof req.body?.kurulus_tarihi === 'string' ? req.body.kurulus_tarihi.trim() : '';
    const adres = typeof req.body?.adres === 'string' ? req.body.adres.trim().slice(0, 200) : '';
    const telefon = typeof req.body?.telefon === 'string' ? req.body.telefon.trim().slice(0, 30) : '';
    const aciklama = typeof req.body?.aciklama === 'string' ? req.body.aciklama.trim().slice(0, 300) : '';

    if (!ad || !adres || !telefon || !Number.isInteger(ornekSayisi) || ornekSayisi < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(kurulusTarihi)) {
      return res.status(400).json({ error: 'Laboratuvar adı, örnek sayısı, kuruluş tarihi, adres ve telefon geçerli olmalıdır.' });
    }

    const { rows } = await db.query(
      `UPDATE arastirma_laboratuvarlari
       SET ad = $1, ornek_sayisi = $2, kurulus_tarihi = $3, adres = $4, telefon = $5, aciklama = $6
       WHERE id = $7
       RETURNING id, ad, ornek_sayisi, to_char(kurulus_tarihi, 'YYYY-MM-DD') AS kurulus_tarihi,
                 gorsel_url, adres, telefon, aciklama`,
      [ad, ornekSayisi, kurulusTarihi, adres, telefon, aciklama, id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Laboratuvar bulunamadı.' });
    res.json({ data: rows[0] });
  });

  return router;
}
