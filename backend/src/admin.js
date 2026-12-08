import express from 'express';
import { pool } from './db.js';
import { requireAdmin, requireAuth } from './auth.js';

const aiServiceUrl = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');

export function createAdminRoutes({ db = pool, fetcher = fetch } = {}) {
  const router = express.Router();

  router.get('/overview', requireAuth, requireAdmin, async (_req, res) => {
    const [usersRes, analysesRes, statsRes, modelStatsRes] = await Promise.all([
      db.query(
        `SELECT id, username, email, role, full_name, is_active, created_at
         FROM users ORDER BY created_at DESC LIMIT 100`
      ),
      db.query(
        `SELECT c.id, c.created_at, c.model, c.device, c.cell_count, c.width, c.height,
                c.inference_seconds, c.foreground_percent, u.username
         FROM cell_analyses c
         LEFT JOIN users u ON u.id = c.user_id
         ORDER BY c.id DESC LIMIT 50`
      ),
      db.query(
        `SELECT count(*)::integer AS total_analyses,
                coalesce(sum(cell_count), 0)::bigint AS total_cells
         FROM cell_analyses`
      ),
      db.query(
        `SELECT model, device,
                count(*)::integer AS run_count,
                coalesce(sum(cell_count), 0)::bigint AS total_cells,
                round(avg(inference_seconds)::numeric, 3)::float8 AS avg_seconds
         FROM cell_analyses
         GROUP BY model, device
         ORDER BY run_count DESC`
      ),
    ]);

    let aiHealth = { status: 'offline', device: null, loaded: false };
    try {
      const r = await fetcher(aiServiceUrl + '/health', { signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const body = await r.json();
        aiHealth = { status: 'ok', device: body.device || null, loaded: Boolean(body.loaded), model: body.model || null };
      }
    } catch {
      aiHealth = { status: 'offline', device: null, loaded: false };
    }

    res.json({
      data: {
        users: usersRes.rows,
        userCount: usersRes.rows.length,
        analyses: analysesRes.rows,
        summary: {
          totalAnalyses: Number(statsRes.rows[0]?.total_analyses || 0),
          totalCells: Number(statsRes.rows[0]?.total_cells || 0),
        },
        modelStats: modelStatsRes.rows,
        services: {
          backend: 'ok',
          database: 'connected',
          ai: aiHealth,
        },
      },
    });
  });

  return router;
}

export function createLabRoutes({ db = pool } = {}) {
  const router = express.Router();

  router.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT id, name, sample_count, to_char(established_date, 'YYYY-MM-DD') AS established_date,
              image_url, address, phone, description
       FROM research_labs WHERE is_active = true ORDER BY id`
    );
    res.json({ data: rows });
  });

  router.patch('/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Geçersiz laboratuvar kimliği.' });
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const sampleCount = Number(req.body?.sample_count);
    const establishedDate = typeof req.body?.established_date === 'string' ? req.body.established_date.trim() : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 200) : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 30) : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 300) : '';

    if (!name || !address || !phone || !Number.isInteger(sampleCount) || sampleCount < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(establishedDate)) {
      return res.status(400).json({ error: 'Laboratuvar adı, örnek sayısı, kuruluş tarihi, adres ve telefon geçerli olmalıdır.' });
    }

    const { rows } = await db.query(
      `UPDATE research_labs
       SET name = $1, sample_count = $2, established_date = $3, address = $4, phone = $5, description = $6
       WHERE id = $7
       RETURNING id, name, sample_count, to_char(established_date, 'YYYY-MM-DD') AS established_date,
                 image_url, address, phone, description`,
      [name, sampleCount, establishedDate, address, phone, description, id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Laboratuvar bulunamadı.' });
    res.json({ data: rows[0] });
  });

  return router;
}
