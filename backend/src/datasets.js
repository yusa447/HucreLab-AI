import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireAuth } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_DATASETS_ROOT = path.resolve(PROJECT_ROOT, '.local', 'datasets');
const BBBC009_RESULTS_PATH = path.resolve(PROJECT_ROOT, 'experiments', 'evaluation', 'bbbc009v1', 'results.json');

const SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,120}$/;
const FILE_KINDS = {
  thumb: { field: 'thumb_rel', mime: 'image/png' },
  ref_thumb: { field: 'ref_thumb_rel', mime: 'image/png' },
  preview: { field: 'preview_rel', mime: 'image/png' },
  ref_preview: { field: 'ref_preview_rel', mime: 'image/png' },
  original: { field: 'image_rel', mime: null },
  reference: { field: 'ref_rel', mime: null },
};

function mimeForExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function safeResolveWithin(rootDir, relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0')) return null;
  const resolvedRoot = path.resolve(rootDir);
  const fullPath = path.resolve(resolvedRoot, relPath);
  const rel = path.relative(resolvedRoot, fullPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  try {
    if (!fs.existsSync(fullPath)) return null;
    const realRoot = fs.realpathSync(resolvedRoot);
    const realFull = fs.realpathSync(fullPath);
    const realRel = path.relative(realRoot, realFull);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) return null;
    return realFull;
  } catch {
    return null;
  }
}

export function verifyDatasetSampleUpload(datasetId, sampleId, uploadedBuffer, datasetsRoot = process.env.DATASETS_ROOT || DEFAULT_DATASETS_ROOT) {
  const ds = String(datasetId || '').trim().toLowerCase();
  const sid = String(sampleId || '').trim();
  if (!SAFE_ID_RE.test(ds) || !SAFE_ID_RE.test(sid) || !Buffer.isBuffer(uploadedBuffer)) {
    return { valid: false, reason: 'Geçersiz veri seti veya örnek kimliği.' };
  }
  const rootDir = path.resolve(datasetsRoot);
  const m = loadManifest(rootDir);
  if (!m) {
    return { valid: false, reason: 'Veri seti manifesti bulunamadı.' };
  }
  const sample = m.sampleMap.get(`${ds}::${sid}`);
  if (!sample) {
    return { valid: false, reason: 'Belirtilen veri seti örneği manifestte bulunamadı.' };
  }
  const fullPath = safeResolveWithin(rootDir, sample.image_rel);
  if (!fullPath) {
    return { valid: false, reason: 'Veri seti dosyasına ulaşılamadı.' };
  }
  const diskBuf = fs.readFileSync(fullPath);
  if (diskBuf.length !== uploadedBuffer.length) {
    return { valid: false, reason: 'Gönderilen görüntü veri seti örneğiyle eşleşmiyor.' };
  }
  const hDisk = crypto.createHash('sha256').update(diskBuf).digest('hex');
  const hUp = crypto.createHash('sha256').update(uploadedBuffer).digest('hex');
  if (hDisk !== hUp) {
    return { valid: false, reason: 'Gönderilen görüntü veri seti örneğiyle eşleşmiyor.' };
  }
  return { valid: true, datasetId: sample.dataset_id, sampleId: sample.sample_id };
}

function loadManifest(datasetsRoot) {
  const manifestPath = path.join(datasetsRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return null;
  }
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const data = JSON.parse(raw);
  const datasetsById = new Map();
  for (const ds of data.datasets || []) {
    datasetsById.set(ds.id, ds);
  }
  const sampleMap = new Map();
  for (const s of data.samples || []) {
    sampleMap.set(`${s.dataset_id}::${s.sample_id}`, s);
  }
  return {
    mtimeMs: fs.statSync(manifestPath).mtimeMs,
    data,
    datasetsById,
    sampleMap,
  };
}

export function createDatasetRoutes({ datasetsRoot = process.env.DATASETS_ROOT || DEFAULT_DATASETS_ROOT } = {}) {
  const router = express.Router();
  const rootDir = path.resolve(datasetsRoot);
  let cached = null;
  let cachedBbbc009Eval = null;

  function getBbbc009Evaluation() {
    if (!fs.existsSync(BBBC009_RESULTS_PATH)) {
      cachedBbbc009Eval = null;
      return null;
    }
    try {
      const stat = fs.statSync(BBBC009_RESULTS_PATH);
      if (!cachedBbbc009Eval || cachedBbbc009Eval.mtimeMs !== stat.mtimeMs) {
        const raw = JSON.parse(fs.readFileSync(BBBC009_RESULTS_PATH, 'utf8'));
        const numOrNull = v => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
        cachedBbbc009Eval = {
          mtimeMs: stat.mtimeMs,
          data: {
            dataset_name: raw.dataset?.name || 'BBBC009v1',
            resolution: raw.dataset?.resolution || '800x600',
            image_count: numOrNull(raw.dataset?.image_count),
            model_name: raw.model?.name || 'cpdino-vitb',
            model_label: 'CellposeDINO ViT-B',
            device_label: raw.model?.gpu_name || raw.model?.device || 'GPU',
            mean_foreground_dice: numOrNull(raw.summary?.mean_foreground_dice),
            mean_foreground_iou: numOrNull(raw.summary?.mean_foreground_iou),
            mean_gpu_inference_seconds: numOrNull(raw.summary?.mean_gpu_inference_seconds),
            total_predicted_cells: numOrNull(raw.summary?.total_predicted_cells),
            note: raw.dataset?.instance_metrics_note || '',
            per_image: Array.isArray(raw.per_image)
              ? raw.per_image.map(r => ({
                  image: r.image,
                  stem: String(r.image || '').replace(/\.[^.]+$/, ''),
                  width: numOrNull(r.width),
                  height: numOrNull(r.height),
                  predicted_cell_count: numOrNull(r.predicted_cell_count),
                  foreground_dice: numOrNull(r.foreground_dice),
                  gpu_inference_seconds: numOrNull(r.gpu_inference_seconds),
                }))
              : [],
          },
        };
      }
      return cachedBbbc009Eval.data;
    } catch {
      return null;
    }
  }

  function getManifest() {
    const manifestPath = path.join(rootDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      cached = null;
      return null;
    }
    const stat = fs.statSync(manifestPath);
    if (!cached || cached.mtimeMs !== stat.mtimeMs) {
      cached = loadManifest(rootDir);
    }
    return cached;
  }

  function toPublicSample(s) {
    const base = `/api/datasets/${encodeURIComponent(s.dataset_id)}/samples/${encodeURIComponent(s.sample_id)}/file`;
    return {
      dataset_id: s.dataset_id,
      sample_id: s.sample_id,
      filename: s.filename,
      ref_filename: s.ref_filename,
      width: s.width,
      height: s.height,
      mode: s.mode,
      bit_depth: s.bit_depth,
      ref_mode: s.ref_mode,
      bytes: s.bytes,
      ref_bytes: s.ref_bytes,
      split: s.split,
      context_label: s.context_label,
      urls: {
        thumb: `${base}?kind=thumb`,
        ref_thumb: `${base}?kind=ref_thumb`,
        preview: `${base}?kind=preview`,
        ref_preview: `${base}?kind=ref_preview`,
        original: `${base}?kind=original`,
        reference: `${base}?kind=reference`,
        download: `${base}?kind=original&download=1`,
        download_ref: `${base}?kind=reference&download=1`,
      },
    };
  }

  // Veri seti özeti ve listesi
  router.get('/', requireAuth, (_req, res) => {
    const m = getManifest();
    const evaluation = {
      bbbc009v1: getBbbc009Evaluation(),
    };
    if (!m) {
      return res.json({
        data: {
          ready: false,
          summary: { dataset_count: 0, image_count: 0, reference_count: 0, microscopy_count: 0, modalities: [] },
          datasets: [],
          evaluation,
        },
      });
    }
    const datasets = (m.data.datasets || []).map(ds => ({
      ...ds,
      cover_thumb_url: ds.cover_sample_id
        ? `/api/datasets/${encodeURIComponent(ds.id)}/samples/${encodeURIComponent(ds.cover_sample_id)}/file?kind=thumb`
        : null,
    }));
    res.json({
      data: {
        ready: true,
        summary: m.data.summary,
        datasets,
        evaluation,
      },
    });
  });

  // Veri seti örnek listesi (sayfalama, arama ve split filtresi)
  router.get('/:datasetId/samples', requireAuth, (req, res) => {
    const datasetId = String(req.params.datasetId || '').trim().toLowerCase();
    if (datasetId !== 'all' && !SAFE_ID_RE.test(datasetId)) {
      return res.status(400).json({ error: 'Geçersiz veri seti kimliği.' });
    }
    const m = getManifest();
    if (!m) {
      return res.status(503).json({ error: 'Veri seti manifesti hazır değil. scripts/setup-datasets.py betiğini çalıştırın.' });
    }
    if (datasetId !== 'all' && !m.datasetsById.has(datasetId)) {
      return res.status(404).json({ error: 'Veri seti bulunamadı.' });
    }

    const q = String(req.query?.q || '').trim().toLowerCase();
    const split = String(req.query?.split || '').trim().toLowerCase();
    const rawPage = Number.parseInt(String(req.query?.page || '1'), 10);
    const rawPageSize = Number.parseInt(String(req.query?.pageSize || '12'), 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isInteger(rawPageSize) && rawPageSize >= 1 ? Math.min(rawPageSize, 48) : 12;

    let filtered = m.data.samples || [];
    if (datasetId !== 'all') {
      filtered = filtered.filter(s => s.dataset_id === datasetId);
    }
    if (split) {
      filtered = filtered.filter(s => String(s.split || '').toLowerCase() === split);
    }
    if (q) {
      filtered = filtered.filter(s =>
        s.filename.toLowerCase().includes(q) ||
        s.sample_id.toLowerCase().includes(q) ||
        String(s.context_label || '').toLowerCase().includes(q)
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map(toPublicSample);

    res.json({
      data: items,
      meta: {
        dataset: datasetId === 'all' ? null : m.datasetsById.get(datasetId),
        total,
        page: safePage,
        pageSize,
        totalPages,
      },
    });
  });

  // Manifest izin listesi üzerinden güvenli dosya akışı (path traversal korumalı)
  router.get('/:datasetId/samples/:sampleId/file', requireAuth, (req, res) => {
    const datasetId = String(req.params.datasetId || '').trim().toLowerCase();
    const sampleId = String(req.params.sampleId || '').trim();
    const kind = String(req.query?.kind || 'thumb').trim().toLowerCase();

    if (!SAFE_ID_RE.test(datasetId) || !SAFE_ID_RE.test(sampleId) || !Object.hasOwn(FILE_KINDS, kind)) {
      return res.status(400).json({ error: 'Geçersiz veri seti veya dosya parametresi.' });
    }
    const m = getManifest();
    if (!m) {
      return res.status(503).json({ error: 'Veri seti manifesti bulunamadı.' });
    }
    const sample = m.sampleMap.get(`${datasetId}::${sampleId}`);
    if (!sample) {
      return res.status(404).json({ error: 'Veri seti örneği bulunamadı.' });
    }

    const spec = FILE_KINDS[kind];
    const relPath = sample[spec.field];
    const fullPath = safeResolveWithin(rootDir, relPath);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'İstenen veri seti dosyası bulunamadı.' });
    }

    const contentType = spec.mime || mimeForExt(fullPath);
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'private, max-age=3600');
    if (req.query?.download === '1') {
      const downloadName = kind === 'reference' ? sample.ref_filename : sample.filename;
      res.set('Content-Disposition', `attachment; filename="${downloadName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
    }
    res.sendFile(fullPath, { dotfiles: 'allow' });
  });

  return router;
}
