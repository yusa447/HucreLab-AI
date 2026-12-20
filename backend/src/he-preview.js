import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_HE_PREVIEW_DIR = path.resolve(PROJECT_ROOT, '.local', 'he-datasets', 'cmu');
const DEFAULT_HE_PANNUKE_DIR = path.resolve(PROJECT_ROOT, '.local', 'he-datasets', 'pannuke');
const DEFAULT_HE_MONUSEG_DIR = path.resolve(PROJECT_ROOT, '.local', 'he-datasets', 'monuseg');
const DEFAULT_CELLVIT_CACHE_DIR = path.resolve(PROJECT_ROOT, '.local', 'models', 'cellvit');
const DEFAULT_CACHE_DIR = path.resolve(PROJECT_ROOT, '.local', 'he-preview');
const SERVICES_CFG_PATH = path.resolve(PROJECT_ROOT, '.local', 'services.config.json');
const PATCH_WORKER_SCRIPT = path.resolve(PROJECT_ROOT, 'backend', 'scripts', 'run-cellvit-patch.py');
const VALIDATE_UPLOAD_SCRIPT = path.resolve(PROJECT_ROOT, 'backend', 'scripts', 'validate-he-upload.py');
const PREPARED_PNG_NAME = 'cmu-1-small-region-orig.png';
const PREPARE_COMMAND = 'python backend/scripts/convert-svs-preview.py';
const SAFE_PANNUKE_ID_RE = /^fold[1-3]_\d{5}$/;
const SAFE_SAMPLE_ID_RE = /^(?:fold[1-3]_\d{5}|monuseg_[A-Za-z0-9_-]+)$/;

function resolveHePython() {
  if (process.env.HE_PYTHON_EXE && fs.existsSync(process.env.HE_PYTHON_EXE)) {
    return process.env.HE_PYTHON_EXE;
  }
  try {
    if (fs.existsSync(SERVICES_CFG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(SERVICES_CFG_PATH, 'utf8'));
      if (typeof cfg.aiPythonExe === 'string' && cfg.aiPythonExe.trim()) {
        const candidate = path.isAbsolute(cfg.aiPythonExe)
          ? cfg.aiPythonExe
          : path.resolve(PROJECT_ROOT, cfg.aiPythonExe);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {}
  const candidates = [
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cuda', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cpu', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cuda', 'bin', 'python'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cpu', 'bin', 'python'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

const SAMPLE_ID = 'CMU-1-Small-Region';
const EXPECTED_FILES = {
  svs: 'CMU-1-Small-Region.svs',
  geojson: path.join('cikti', 'CMU-1-Small-Region', 'cells.geojson'),
  referencePng: path.join('cikti', 'CMU-1-Small-Region', 'he-kontur-onizleme.png'),
  log: 'cellvit-test.log',
};

const CLASS_LABELS_TR = {
  Neoplastic: 'Neoplastik',
  Inflammatory: 'İnflamatuvar',
  Connective: 'Bağ dokusu',
  Dead: 'Ölü hücre',
  Epithelial: 'Epitel',
};

function readPngDimensions(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(24);
    const bytesRead = fs.readSync(fd, buf, 0, 24, 0);
    if (bytesRead < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
      return null;
    }
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function isReadableNonEmptyFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

const GEOJSON_INVALID_MSG = 'H&E kontur dosyası okunamadı veya geçersiz';

function isValidRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  const distinctPoints = new Set();
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const x = pt[0];
    const y = pt[1];
    if (typeof x !== 'number' || !Number.isFinite(x)) return false;
    if (typeof y !== 'number' || !Number.isFinite(y)) return false;
    distinctPoints.add(`${x},${y}`);
  }
  if (distinctPoints.size < 3) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) return false;

  let twiceArea = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    twiceArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(twiceArea) > 0;
}

function isValidPolygonCoords(poly) {
  if (!Array.isArray(poly) || poly.length === 0) return false;
  for (const ring of poly) {
    if (!isValidRing(ring)) return false;
  }
  return true;
}

function extractValidatedFeatures(geojsonData) {
  if (Array.isArray(geojsonData)) {
    return geojsonData;
  }
  if (
    geojsonData &&
    typeof geojsonData === 'object' &&
    geojsonData.type === 'FeatureCollection' &&
    Array.isArray(geojsonData.features)
  ) {
    return geojsonData.features;
  }
  throw new Error(GEOJSON_INVALID_MSG);
}

export function parseGeoJsonSummary(geojsonData) {
  const features = extractValidatedFeatures(geojsonData);

  const classMap = new Map();
  let totalNuclei = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function scanRing(ring) {
    for (const pt of ring) {
      const x = pt[0];
      const y = pt[1];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  for (const feature of features) {
    if (!feature || typeof feature !== 'object' || Array.isArray(feature)) {
      throw new Error(GEOJSON_INVALID_MSG);
    }
    if (feature.type !== 'Feature') {
      throw new Error(GEOJSON_INVALID_MSG);
    }

    const geom = feature.geometry;
    if (!geom || typeof geom !== 'object' || Array.isArray(geom)) {
      throw new Error(GEOJSON_INVALID_MSG);
    }

    const gtype = geom.type;
    const coords = geom.coordinates;
    if (!Array.isArray(coords)) {
      throw new Error(GEOJSON_INVALID_MSG);
    }

    let polyCount = 0;
    if (gtype === 'MultiPolygon') {
      if (coords.length === 0) {
        throw new Error(GEOJSON_INVALID_MSG);
      }
      // MultiPolygon: [ polygon1, polygon2, ... ] where each polygon is [ exteriorRing, ...holes ]
      for (const poly of coords) {
        if (!isValidPolygonCoords(poly)) {
          throw new Error(GEOJSON_INVALID_MSG);
        }
        for (const ring of poly) scanRing(ring);
      }
      polyCount = coords.length;
    } else if (gtype === 'Polygon') {
      if (!isValidPolygonCoords(coords)) {
        throw new Error(GEOJSON_INVALID_MSG);
      }
      polyCount = 1;
      for (const ring of coords) scanRing(ring);
    } else {
      throw new Error(GEOJSON_INVALID_MSG);
    }

    const cls = feature.properties?.classification || {};
    const name = String(cls.name || 'Unknown');
    const color = Array.isArray(cls.color) && cls.color.length === 3
      ? cls.color.map(v => Math.max(0, Math.min(255, Math.round(Number(v) || 0))))
      : [148, 163, 184];

    totalNuclei += polyCount;
    const existing = classMap.get(name);
    if (existing) {
      existing.count += polyCount;
    } else if (polyCount > 0) {
      classMap.set(name, {
        name,
        label_tr: CLASS_LABELS_TR[name] || name,
        color,
        color_css: `rgb(${color[0]}, ${color[1]}, ${color[2]})`,
        count: polyCount,
      });
    }
  }

  const classes = Array.from(classMap.values())
    .sort((a, b) => b.count - a.count)
    .map(item => ({
      ...item,
      share_pct: totalNuclei > 0 ? Number(((item.count / totalNuclei) * 100).toFixed(2)) : 0,
    }));

  return {
    feature_count: features.length,
    total_nuclei: totalNuclei,
    is_empty: totalNuclei === 0,
    classes,
    bbox: Number.isFinite(minX)
      ? { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY }
      : null,
  };
}

function parseLogMetadata(logPath) {
  const defaults = {
    environment: 'Yerel CellViT önizleme',
    model: 'HIPT',
    taxonomy: 'PanNuke',
    weights_file: 'CellViT-256-x40-AMP.pth',
    batch_size: 2,
    amp: true,
    detected_cells_in_log: null,
    gpu_memory_gb: null,
  };
  if (!fs.existsSync(logPath)) return defaults;
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    const memMatch = text.match(/GPU memory:\s*([0-9.]+)\s*GB/i);
    const detMatch = text.match(/Detected cells after cleaning:\s*(\d+)/i);
    const modelMatch = text.match(/Loading model:\s*([A-Za-z0-9_-]+)/i);
    return {
      ...defaults,
      model: modelMatch ? modelMatch[1] : defaults.model,
      gpu_memory_gb: memMatch ? Number(memMatch[1]) : null,
      detected_cells_in_log: detMatch ? Number(detMatch[1]) : null,
    };
  } catch {
    return defaults;
  }
}

function parseSimpleCsv(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const row = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = cols[j] !== undefined ? cols[j].trim() : '';
    }
    rows.push(row);
  }
  return rows;
}

function toNumberOrNull(v) {
  if (v === null || v === undefined || v === '' || v === 'hesaplanamadı') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function createHePreviewRoutes({
  previewDir = process.env.HE_PREVIEW_DIR || DEFAULT_HE_PREVIEW_DIR,
  pannukeDir = process.env.HE_PANNUKE_DIR || DEFAULT_HE_PANNUKE_DIR,
  monusegDir = process.env.HE_MONUSEG_DIR || DEFAULT_HE_MONUSEG_DIR,
  cellvitCacheDir = process.env.HE_CELLVIT_CACHE_DIR || DEFAULT_CELLVIT_CACHE_DIR,
  pythonExe = null,
  cacheDir = process.env.HE_PREVIEW_CACHE_DIR || DEFAULT_CACHE_DIR,
  requireAuthMiddleware = null,
  db = null,
} = {}) {
  const router = express.Router();
  const rootDir = path.resolve(previewDir);
  const pannukeRoot = path.resolve(pannukeDir);
  const monusegRoot = path.resolve(monusegDir);
  const cellvitCacheRoot = path.resolve(cellvitCacheDir);
  const cacheRoot = path.resolve(cacheDir);
  const uploadsRoot = path.resolve(cacheRoot, 'uploads');
  try {
    if (fs.existsSync(uploadsRoot)) {
      for (const entry of fs.readdirSync(uploadsRoot)) {
        if (entry.startsWith('job-')) {
          const orphan = path.resolve(uploadsRoot, entry);
          if (path.dirname(orphan) === uploadsRoot) {
            fs.rmSync(orphan, { recursive: true, force: true, maxRetries: 2, retryDelay: 30 });
          }
        }
      }
    }
  } catch {}
  const getPython = () => pythonExe || resolveHePython();
  async function saveLiveRun(req, result) {
    const validGpu = result.run_mode === 'live-gpu' && String(result.cuda_device).startsWith('cuda');
    const validCpu = result.run_mode === 'live-cpu' && String(result.cuda_device) === 'cpu';
    if ((!validGpu && !validCpu) || !Number.isFinite(result.inference_seconds)) throw new Error('Invalid live result');
    let saved;
    try { saved = await db.query(
      `INSERT INTO hucre_analizleri (kullanici_id, model_adi, cihaz, hucre_sayisi, genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi, veri_seti_kodu, ornek_kimligi, he_ozeti)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [req.user.id, result.model, result.device, result.classified_total, result.width, result.height, result.inference_seconds, result.foreground_percent, result.dataset_id, result.sample_id, JSON.stringify({class_counts:result.class_counts,classified_total:result.classified_total,background_pred_count:result.background_pred_count,coverage_source:"positive_instance_pixels/width/height*100"})]);
    } catch { const error = new Error('Usage record unavailable'); error.code = 'HE_USAGE_SAVE_FAILED'; throw error; }
    return { saved: true, id: saved.rows[0].id };
  }
  let cachedGeoJson = null;
  let activeGpuInference = false;

  const guard = typeof requireAuthMiddleware === 'function'
    ? requireAuthMiddleware
    : (_req, _res, next) => next();
  const liveGuard = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Canlı analiz için giriş yapın.' });
    if (!db) return res.status(503).json({ error: 'Canlı analiz kayıt servisi hazır değil.' });
    next();
  };

  function loadPanNukeCatalog(datasetId = 'pannuke') {
    if (!['pannuke', 'monuseg'].includes(datasetId)) return null;
    const datasetRoot = datasetId === 'monuseg' ? monusegRoot : pannukeRoot;
    const manifestPath = path.join(datasetRoot, 'manifest.json');
    const metricsCsvPath = path.join(datasetRoot, 'cikti-teknik-test', 'per_image_metrics.csv');
    const summaryJsonPath = path.join(datasetRoot, 'cikti-teknik-test', 'evaluation_summary.json');
    if (!isReadableNonEmptyFile(manifestPath)) {
      return null;
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const csvRows = isReadableNonEmptyFile(metricsCsvPath) ? parseSimpleCsv(fs.readFileSync(metricsCsvPath, 'utf8')) : [];
    const evalSummary = isReadableNonEmptyFile(summaryJsonPath) ? JSON.parse(fs.readFileSync(summaryJsonPath, 'utf8')) : {};

    const metricsById = new Map();
    for (const r of csvRows) {
      if (!r.image_id) continue;
      metricsById.set(r.image_id, {
        ref_count: toNumberOrNull(r.ref_count),
        pred_count: toNumberOrNull(r.pred_count),
        tp: toNumberOrNull(r.tp),
        fp: toNumberOrNull(r.fp),
        fn: toNumberOrNull(r.fn),
        precision: toNumberOrNull(r.precision),
        recall: toNumberOrNull(r.recall),
        f1: toNumberOrNull(r.f1),
        mean_matched_iou: toNumberOrNull(r.mean_matched_iou),
        matched_class_correct: toNumberOrNull(r.matched_class_correct),
        matched_class_accuracy: toNumberOrNull(r.matched_class_accuracy),
        end_to_end_correct_over_ref: toNumberOrNull(r.end_to_end_correct_over_ref),
      });
    }

    const samples = [];
    const allowedIds = new Set();
    for (const item of Array.isArray(manifest) ? manifest : []) {
      const sid = String(item?.id || '').trim();
      if (!SAFE_SAMPLE_ID_RE.test(sid)) continue;
      allowedIds.add(sid);
      const metrics = metricsById.get(sid) || null;
      samples.push({
        sample_id: sid,
        dataset_id: datasetId,
        original_sample_id: item.original_sample_id || sid,
        source: item.source || 'https://huggingface.co/datasets/csmp-hub/pannuke',
        source_revision: item.source_revision || null,
        label_type: datasetId === 'monuseg' ? 'Çekirdek konturu / kimlik maskesi (sınıf etiketi yok)' : 'Çekirdek kimlik + 5 sınıf maskesi',
        has_precomputed: isReadableNonEmptyFile(path.join(datasetRoot, 'cikti-teknik-test', 'web-contours', `${sid}.json`)),
        has_reference: isReadableNonEmptyFile(path.join(datasetRoot, 'samples', sid, 'inst_mask.png')),
        transform: item.transform || null,
        fold: Number(item.fold) || null,
        tissue: String(item.tissue || 'Belirtilmemiş'),
        width: Array.isArray(item.size) ? Number(item.size[0]) || 256 : 256,
        height: Array.isArray(item.size) ? Number(item.size[1]) || 256 : 256,
        metrics,
        urls: {
          image: `/api/he-preview/${datasetId}/samples/${encodeURIComponent(sid)}/image.png`,
          contours: `/api/he-preview/${datasetId}/samples/${encodeURIComponent(sid)}/contours`,
          reference: isReadableNonEmptyFile(path.join(datasetRoot, 'samples', sid, 'inst_mask.png')) ? `/api/he-preview/${datasetId}/samples/${encodeURIComponent(sid)}/reference.png` : null,
        },
      });
    }

    const det = evalSummary?.detection_totals || {};
    const cls = evalSummary?.classification_on_matched || {};
    const e2e = cls?.end_to_end_matched_and_correct_over_all_ref || {};
    const pilotSummary = {
      label: 'Önceden hesaplanmış teknik pilot',
      title: evalSummary?.title || '10 meme dokusu yamasında teknik pilot',
      disclaimer: evalSummary?.disclaimer || '',
      sample_count: csvRows.length,
      detection_f1: toNumberOrNull(det.f1),
      detection_precision: toNumberOrNull(det.precision),
      detection_recall: toNumberOrNull(det.recall),
      mean_matched_iou: toNumberOrNull(det.mean_matched_iou),
      total_ref_nuclei: toNumberOrNull(det.total_ref_nuclei),
      total_pred_nuclei: toNumberOrNull(det.total_pred_nuclei),
      end_to_end_correct: toNumberOrNull(e2e.numerator),
      end_to_end_total_ref: toNumberOrNull(e2e.denominator_all_ref),
      end_to_end_ratio: toNumberOrNull(e2e.ratio),
      missing_classes: Array.isArray(evalSummary?.class_mapping?.missing_classes_in_10_ref_samples)
        ? evalSummary.class_mapping.missing_classes_in_10_ref_samples
        : ['Dead', 'Epithelial'],
    };

    const bgPredCountById = new Map();
    const unknownLabels = evalSummary?.class_mapping?.unknown_or_background_nucleus_labels;
    if (Array.isArray(unknownLabels)) {
      for (const entry of unknownLabels) {
        if (entry?.side === 'prediction' && Number(entry?.raw_type) === 0 && entry?.image_id) {
          const prev = bgPredCountById.get(entry.image_id) || 0;
          bgPredCountById.set(entry.image_id, prev + 1);
        }
      }
    }

    return { samples, allowedIds, metricsById, bgPredCountById, pilotSummary: csvRows.length ? pilotSummary : null, root: datasetRoot };
  }

  function resolveArtifacts() {
    const svsPath = path.join(rootDir, EXPECTED_FILES.svs);
    const geojsonPath = path.join(rootDir, EXPECTED_FILES.geojson);
    const refPngPath = path.join(rootDir, EXPECTED_FILES.referencePng);
    const logPath = path.join(rootDir, EXPECTED_FILES.log);
    const origPngPath = path.join(cacheRoot, PREPARED_PNG_NAME);
    return { svsPath, geojsonPath, refPngPath, logPath, origPngPath };
  }

  function loadGeoJson(geojsonPath) {
    const stat = fs.statSync(geojsonPath);
    if (!cachedGeoJson || cachedGeoJson.mtimeMs !== stat.mtimeMs) {
      const rawText = fs.readFileSync(geojsonPath, 'utf8');
      const parsed = JSON.parse(rawText);
      cachedGeoJson = {
        mtimeMs: stat.mtimeMs,
        rawText,
        summary: parseGeoJsonSummary(parsed),
      };
    }
    return cachedGeoJson;
  }

  router.get('/metadata', guard, (_req, res) => {
    const { svsPath, geojsonPath, refPngPath, logPath, origPngPath } = resolveArtifacts();
    const hasOriginalPng = isReadableNonEmptyFile(origPngPath);
    const hasSvs = isReadableNonEmptyFile(svsPath);
    const hasGeoJson = isReadableNonEmptyFile(geojsonPath);
    if (!hasOriginalPng && !hasSvs) {
      return res.status(404).json({
        error: 'Yerel H&E önizleme dosyaları (.local/he-datasets/cmu veya .local/he-preview) bulunamadı. Canlı yama analizi için PanNuke, MoNuSeg 2018 veya kişisel 256×256 yükleme kullanabilirsiniz.',
      });
    }

    let geo = null;
    if (hasGeoJson) {
      try {
        geo = loadGeoJson(geojsonPath);
      } catch {
        return res.status(422).json({ error: GEOJSON_INVALID_MSG });
      }
    }
    const hasReferencePng = isReadableNonEmptyFile(refPngPath);
    const dims = (hasOriginalPng ? readPngDimensions(origPngPath) : null)
      || (hasReferencePng ? readPngDimensions(refPngPath) : null);

    const logMeta = hasGeoJson ? parseLogMetadata(logPath) : {
      environment: 'Orijinal kesit önizlemesi (tam kesit GeoJSON yok)',
      model: '—',
      taxonomy: '—',
      weights_file: null,
      batch_size: null,
      amp: false,
      detected_cells_in_log: null,
      gpu_memory_gb: null,
    };

    const segmentationNote = hasGeoJson
      ? null
      : 'Bu kurulumda CMU-1-Small-Region için önceden hesaplanmış tam kesit GeoJSON kontur dosyası bulunmamaktadır. Yalnızca orijinal H&E doku kesiti önizlenmektedir; sahte kontur veya tahmin üretilmez. Canlı çekirdek segmentasyonu için PanNuke, MoNuSeg 2018 veya 256×256 kişisel görüntü yükleyebilirsiniz.';

    res.set('Cache-Control', 'no-store');
    return res.json({
      data: {
        sample_id: SAMPLE_ID,
        sample_filename: EXPECTED_FILES.svs,
        sample_role: 'etiketsiz teknik demo',
        source_mode: 'local-read-only',
        live_inference: false,
        has_geojson: hasGeoJson,
        segmentation_status: hasGeoJson ? 'precomputed' : 'missing',
        segmentation_note: segmentationNote,
        width: dims?.width || 2220,
        height: dims?.height || 2967,
        has_original_png: hasOriginalPng,
        has_reference_png: hasReferencePng,
        prepare_command: PREPARE_COMMAND,
        run: logMeta,
        summary: geo ? geo.summary : null,
        urls: {
          original_image: hasOriginalPng ? '/api/he-preview/original.png' : null,
          geojson: hasGeoJson ? '/api/he-preview/geojson' : null,
          reference_image: hasReferencePng ? '/api/he-preview/reference.png' : null,
        },
        disclaimer: hasGeoJson
          ? 'Araştırma amaçlı model çıktısıdır. Hazır CellViT (HIPT + PanNuke) çıktısının yerel salt-okunur önizlemesidir; canlı çıkarım yapmaz ve tıbbi teşhis sağlamaz.'
          : 'Araştırma amaçlı teknik demo görüntüsüdür. Tam kesit segmentasyonu bu kurulumda mevcut değildir; yalnızca orijinal H&E kesit önizlenir ve tıbbi teşhis sağlamaz.',
      },
    });
  });

  router.get('/geojson', guard, (_req, res) => {
    const { geojsonPath } = resolveArtifacts();
    if (!fs.existsSync(geojsonPath)) {
      return res.status(404).json({ error: 'H&E cells.geojson dosyası bulunamadı.' });
    }
    let geo;
    try {
      geo = loadGeoJson(geojsonPath);
    } catch {
      return res.status(422).json({ error: GEOJSON_INVALID_MSG });
    }
    res.set('Content-Type', 'application/geo+json; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    return res.send(geo.rawText);
  });

  // Salt-okunur: HTTP isteği sırasında SVS -> PNG dönüşümü veya önbellek yazımı yapılmaz.
  router.get('/original.png', guard, (_req, res) => {
    const { origPngPath } = resolveArtifacts();
    if (!isReadableNonEmptyFile(origPngPath)) {
      return res.status(404).json({
        error:
          `Önceden hazırlanmış H&E PNG önizleme dosyası bulunamadı (${PREPARED_PNG_NAME}). ` +
          `HTTP isteği sırasında SVS dönüşümü yapılmaz; önce şu ön hazırlık komutunu çalıştırın: ${PREPARE_COMMAND}`,
      });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    return res.sendFile(origPngPath, { dotfiles: 'allow' });
  });

  router.get('/reference.png', guard, (_req, res) => {
    const { refPngPath } = resolveArtifacts();
    if (!isReadableNonEmptyFile(refPngPath)) {
      return res.status(404).json({ error: 'Referans kontur önizleme dosyası bulunamadı.' });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    return res.sendFile(refPngPath, { dotfiles: 'allow' });
  });

  router.get('/datasets', guard, (_req, res) => {
    const pn = loadPanNukeCatalog('pannuke');
    const mn = loadPanNukeCatalog('monuseg');
    const cmu = resolveArtifacts();
    const count = c => c?.samples.length || 0;
    const pnCount = count(pn);
    const mnCount = count(mn);
    const cmuReady = isReadableNonEmptyFile(cmu.origPngPath);
    const cmuGeoReady = isReadableNonEmptyFile(cmu.geojsonPath);
    return res.json({ data: [
      { id: 'pannuke', name: 'PanNuke', count: pnCount, label_type: 'Çekirdek kimlik maskesi + 5 sınıf maskesi',
        cover: pn?.samples[0]?.urls.image || null, official_source: 'https://warwick.ac.uk/fac/cross_fac/tia/data/pannuke/',
        download_source: 'https://huggingface.co/datasets/csmp-hub/pannuke', license: 'CC BY-NC-SA 4.0',
        note: pnCount > 0
          ? 'Hazır modelin eğitim kapsamı doğrulanmadı; bağımsız test iddiası yok. Kayıtlı pilot yalnızca özgün 10 örneğe aittir.'
          : 'Yerel PanNuke örnekleri henüz hazırlanmadı (KURULUM.bat ile indirilebilir).' },
      { id: 'cmu', name: 'CMU-1-Small-Region', count: cmuReady ? 1 : 0,
        label_type: 'Yer gerçeği etiketi yok · teknik demo', cover: cmuReady ? '/api/he-preview/original.png' : null,
        official_source: 'https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/', license: 'OpenSlide test arşivi',
        note: !cmuReady
          ? 'Yerel CMU-1-Small-Region dosyası hazır değil (indirme sunucusuna ulaşılamadı).'
          : cmuGeoReady
            ? 'Kayıtlı CellViT konturları referans etiket değildir; doğruluk hesaplanmaz.'
            : 'Orijinal CMU-1-Small-Region kesit önizlemesi hazır; önceden hesaplanmış tam kesit GeoJSON dosyası bu kurulumda bulunmadığından canlı yama analizi için PanNuke, MoNuSeg veya kişisel 256×256 yükleme kullanılır.' },
      { id: 'monuseg', name: 'MoNuSeg 2018', count: mnCount, label_type: 'XML çekirdek konturları → kimlik maskesi · sınıf etiketi yok',
        cover: mn?.samples[0]?.urls.image || null, official_source: 'https://monuseg.grand-challenge.org/Data/',
        license: 'CC BY-NC-SA 4.0',
        note: mnCount > 0
          ? 'Resmî eğitim paketinden aynı koordinatlarla kesilmiş yamalar; yalnızca tespit/segmentasyon karşılaştırması.'
          : 'Yerel MoNuSeg 2018 örnekleri henüz hazırlanmadı (KURULUM.bat ile indirilebilir).' },
    ] });
  });

  router.get('/status', guard, (_req, res) => {
    const modelPath = path.join(cellvitCacheRoot, 'CellViT-256-x40-AMP.pth');
    const pn = loadPanNukeCatalog('pannuke');
    const mn = loadPanNukeCatalog('monuseg');
    const cmu = resolveArtifacts();
    return res.json({
      data: {
        weights_ready: isReadableNonEmptyFile(modelPath),
        weights_file: 'CellViT-256-x40-AMP.pth',
        pannuke_count: pn?.samples.length || 0,
        monuseg_count: mn?.samples.length || 0,
        cmu_preview_ready: isReadableNonEmptyFile(cmu.origPngPath),
        busy: activeGpuInference,
      },
    });
  });

  // Yerel H&E katalogları; eski pilot metrikleri yalnızca özgün 10 örneğe aittir.
  router.get('/:datasetId/samples', guard, (req, res) => {
    let catalog;
    try {
      catalog = loadPanNukeCatalog(req.params.datasetId);
    } catch {
      return res.status(500).json({ error: 'H&E veri seti dosyaları okunamadı.' });
    }
    if (!catalog || !catalog.samples.length) {
      return res.status(404).json({
        error: 'Yerel H&E demo veri seti (.local/he-datasets) bulunamadı. KURULUM.bat dosyasını çalıştırarak demo görüntülerini hazırlayın.',
      });
    }
    const tissues = [...new Set(catalog.samples.map(s => s.tissue))].sort();
    const filtered = req.query.tissue ? catalog.samples.filter(s => s.tissue === req.query.tissue) : catalog.samples;
    const paginated = req.query.page !== undefined || req.query.pageSize !== undefined;
    const pageSize = Math.max(1, Math.min(48, Number.parseInt(req.query.pageSize, 10) || 12));
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number.parseInt(req.query.page, 10) || 1));
    res.set('Cache-Control', 'no-store');
    return res.json({
      data: {
        samples: paginated ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered,
        total: filtered.length,
        local_count: catalog.samples.length,
        tissues,
        page, page_size: pageSize, total_pages: totalPages,
        pilot_summary: catalog.pilotSummary,
      },
    });
  });

  router.get('/:datasetId/samples/:sampleId/image.png', guard, (req, res) => {
    const sampleId = String(req.params.sampleId || '').trim();
    if (!SAFE_SAMPLE_ID_RE.test(sampleId)) {
      return res.status(400).json({ error: `Geçersiz PanNuke örnek kimliği (${sampleId}).` });
    }
    let catalog;
    try {
      catalog = loadPanNukeCatalog(req.params.datasetId);
    } catch {
      return res.status(500).json({ error: `PanNuke örneği (${sampleId}) için katalog okunamadı.` });
    }
    if (!catalog || !catalog.allowedIds.has(sampleId)) {
      return res.status(404).json({ error: `PanNuke örneği (${sampleId}) bulunamadı; örnek yüklenemedi.` });
    }
    const imgPath = path.join(catalog.root, 'samples', sampleId, 'image.png');
    if (!isReadableNonEmptyFile(imgPath)) {
      return res.status(404).json({
        error: `PanNuke örneği (${sampleId}) için görüntü dosyası bulunamadı; örnek yüklenemedi.`,
      });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    return res.sendFile(imgPath, { dotfiles: 'allow' });
  });

  router.get('/:datasetId/samples/:sampleId/reference.png', guard, (req, res) => {
    const catalog = loadPanNukeCatalog(req.params.datasetId);
    const sampleId = String(req.params.sampleId || '');
    if (!SAFE_SAMPLE_ID_RE.test(sampleId) || !catalog?.allowedIds.has(sampleId)) return res.status(404).json({ error: 'Referans bulunamadı.' });
    const sampleRoot = path.join(catalog.root, 'samples', sampleId);
    const preview = path.join(sampleRoot, 'reference-preview.png');
    const reference = isReadableNonEmptyFile(preview) ? preview : path.join(sampleRoot, 'inst_mask.png');
    if (!isReadableNonEmptyFile(reference)) return res.status(404).json({ error: 'Referans bulunamadı.' });
    res.set('Cache-Control', 'no-store');
    return res.sendFile(reference, { dotfiles: 'allow' });
  });

  router.get('/:datasetId/samples/:sampleId/contours', guard, (req, res) => {
    const sampleId = String(req.params.sampleId || '').trim();
    if (!SAFE_SAMPLE_ID_RE.test(sampleId)) {
      return res.status(400).json({ error: `Geçersiz PanNuke örnek kimliği (${sampleId}).` });
    }
    let catalog;
    try {
      catalog = loadPanNukeCatalog(req.params.datasetId);
    } catch {
      return res.status(500).json({ error: `PanNuke örneği (${sampleId}) için katalog okunamadı.` });
    }
    if (!catalog || !catalog.allowedIds.has(sampleId)) {
      return res.status(404).json({ error: `PanNuke örneği (${sampleId}) bulunamadı; örnek yüklenemedi.` });
    }
    const contourPath = path.join(catalog.root, 'cikti-teknik-test', 'web-contours', `${sampleId}.json`);
    if (!isReadableNonEmptyFile(contourPath)) {
      return res.status(404).json({
        error: `PanNuke örneği (${sampleId}) için kontur dosyası bulunamadı; örnek yüklenemedi.`,
      });
    }
    let payload;
    try {
      payload = JSON.parse(fs.readFileSync(contourPath, 'utf8'));
      parseGeoJsonSummary(payload.reference_features);
      parseGeoJsonSummary(payload.prediction_features);
    } catch {
      return res.status(422).json({
        error: `PanNuke örneği (${sampleId}) için kontur dosyası okunamadı veya geçersiz.`,
      });
    }
    res.set('Cache-Control', 'no-store');
    return res.json({
      data: {
        ...payload,
        metrics: catalog.metricsById.get(sampleId) || null,
        background_pred_count: catalog.bgPredCountById.get(sampleId) || 0,
        pilot_summary: catalog.pilotSummary,
      },
    });
  });

  // Same local/auth guard and GPU lock as dataset inference; no uploaded name is stored/logged.
  router.post('/upload/analyze', guard, liveGuard, express.raw({ type: 'application/octet-stream', limit: '5mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Boş dosya veya geçersiz içerik türü.' });
    if (activeGpuInference) return res.status(429).json({ error: 'CellViT GPU analizi devam ediyor; tamamlanmasını bekleyin.' });
    activeGpuInference = true;
    const uploadsRoot = path.resolve(cacheRoot, 'uploads');
    let tempDir;
    try {
      fs.mkdirSync(uploadsRoot, { recursive: true });
      tempDir = fs.mkdtempSync(path.join(uploadsRoot, 'job-'));
      const sampleId = `upload_${randomUUID().replaceAll('-', '')}`;
      const input = path.join(tempDir, 'input.bin');
      const normalized = path.join(tempDir, 'samples', sampleId, 'image.png');
      fs.writeFileSync(input, req.body);
      const pyExe = getPython();
      try {
        await execFileAsync(pyExe, [VALIDATE_UPLOAD_SCRIPT, input, normalized], { timeout: 30000, maxBuffer: 16384, windowsHide: true });
      } catch (error) {
        let message = 'Dosya doğrulanamadı; PNG/JPEG/WEBP, tek kare, 256×256 piksel ve en fazla 5 MB kullanın.';
        try { message = JSON.parse(error.stdout).error || message; } catch {}
        return res.status(error.code === 2 ? 400 : 503).json({ error: message });
      }
      const workerEnv = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', CELLVIT_DEVICE: process.env.CELLVIT_DEVICE || 'auto', CELLVIT_CACHE: cellvitCacheRoot };
      console.log(`[H&E CellViT] ${new Date().toISOString()} Canlı çıkarım başlatıldı: sample=${sampleId} source=upload`);
      const { stdout } = await execFileAsync(pyExe, [PATCH_WORKER_SCRIPT, sampleId, tempDir, cellvitCacheRoot, 'upload'], { timeout: 180000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: workerEnv });
      const match = stdout.match(/___CELLVIT_JSON_START___([\s\S]*?)___CELLVIT_JSON_END___/);
      if (!match) throw new Error('Invalid worker output');
      const parsed = JSON.parse(match[1]);
      parseGeoJsonSummary(parsed.prediction_features);
      console.log(`[H&E CellViT] ${new Date().toISOString()} Tamamlandı: sample=${sampleId} mode=${parsed.run_mode} device=${parsed.cuda_device} classified=${parsed.classified_total}`);
      const usage = await saveLiveRun(req, parsed);
      const origPngBase64 = fs.readFileSync(normalized).toString('base64');
      res.set('Cache-Control', 'no-store');
      if (tempDir && path.dirname(path.resolve(tempDir)) === uploadsRoot) {
        try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
      }
      return res.json({ data: { ...parsed, usage, original_png_base64: origPngBase64,
        data_source: 'Kişisel doku görüntüsü · yerel geçici yükleme', tissue: 'Kullanıcı görüntüsü', pilot_summary: null } });
    } catch {
      return res.status(503).json({ error: 'CellViT yerel çıkarımı tamamlanamadı. Model ağırlıklarının (.local/models/cellvit) ve Python ortamının hazır olduğundan emin olun.' });
    } finally {
      try {
        if (tempDir && path.dirname(path.resolve(tempDir)) === uploadsRoot) fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } finally { activeGpuInference = false; }
    }
  });

  // Gerçek yerel CellViT (CUDA veya CPU) yama çıkarımı (tek aktif kilit ile)
  router.post('/:datasetId/analyze', guard, liveGuard, (req, res) => {
    const sampleId = String(req.body?.sampleId || '').trim();
    if (!SAFE_SAMPLE_ID_RE.test(sampleId)) {
      return res.status(400).json({ error: `Geçersiz örnek kimliği (${sampleId || 'boş'}).` });
    }
    let catalog;
    try {
      catalog = loadPanNukeCatalog(req.params.datasetId);
    } catch {
      return res.status(500).json({ error: `Örnek (${sampleId}) için katalog okunamadı.` });
    }
    if (!catalog || !catalog.allowedIds.has(sampleId)) {
      return res.status(404).json({ error: `Örnek (${sampleId}) bulunamadı; analiz başlatılamadı.` });
    }
    const imgPath = path.join(catalog.root, 'samples', sampleId, 'image.png');
    if (!isReadableNonEmptyFile(imgPath)) {
      return res.status(404).json({
        error: `Örnek (${sampleId}) için görüntü dosyası bulunamadı; analiz başlatılamadı.`,
      });
    }
    if (activeGpuInference) {
      return res.status(429).json({
        error: 'Zaten devam eden bir CellViT analizi var. Lütfen tamamlanmasını bekleyin.',
      });
    }

    activeGpuInference = true;
    const pyExe = getPython();
    const workerEnv = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', CELLVIT_DEVICE: process.env.CELLVIT_DEVICE || 'auto', CELLVIT_CACHE: cellvitCacheRoot };
    console.log(`[H&E CellViT] ${new Date().toISOString()} Canlı çıkarım başlatıldı: sample=${sampleId}`);

    execFile(
      pyExe,
      [PATCH_WORKER_SCRIPT, sampleId, catalog.root, cellvitCacheRoot, req.params.datasetId],
      { timeout: 180000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: workerEnv },
      async (err, stdout, stderr) => {
        activeGpuInference = false;
        if (err) {
          const detail = String(stderr || stdout || err.message || 'Bilinmeyen CellViT hatası')
            .trim()
            .split(/\r?\n/)
            .slice(-4)
            .join(' | ');
          console.error(`[H&E CellViT] Çıkarım başarısız: sample=${sampleId} -> ${detail}`);
          return res.status(503).json({
            error: `CellViT çıkarımı tamamlanamadı (${sampleId}). Model ağırlıklarının (.local/models/cellvit) ve Python ortamının hazır olduğundan emin olun.`,
          });
        }

        const outStr = String(stdout || '');
        const startMarker = '___CELLVIT_JSON_START___';
        const endMarker = '___CELLVIT_JSON_END___';
        const sIdx = outStr.indexOf(startMarker);
        const eIdx = outStr.indexOf(endMarker);
        if (sIdx < 0 || eIdx < 0 || eIdx <= sIdx) {
          console.error(`[H&E CellViT] Beklenmeyen çıktı biçimi: sample=${sampleId}`);
          return res.status(500).json({
            error: `CellViT çıkarım çıktısı ayrıştırılamadı (${sampleId}).`,
          });
        }

        try {
          const parsed = JSON.parse(outStr.slice(sIdx + startMarker.length, eIdx).trim());
          parseGeoJsonSummary(parsed.prediction_features);
          if (parsed.reference_features) {
            parseGeoJsonSummary(parsed.reference_features);
          }
          const sampleMeta = catalog.samples.find(s => s.sample_id === sampleId);
          console.log(
            `[H&E CellViT] ${new Date().toISOString()} Tamamlandı: sample=${sampleId} ` +
            `device=${parsed.cuda_device} gpu=${parsed.gpu_name} amp=${parsed.amp} ` +
            `input_batch=${parsed.input_batch_size} classified=${parsed.classified_total} ` +
            `bg=${parsed.background_pred_count} ref=${parsed.metrics?.ref_count ?? '-'} ` +
            `tp=${parsed.metrics?.tp ?? '-'} inf=${parsed.inference_seconds}s total=${parsed.total_seconds}s`
          );
          const usage = await saveLiveRun(req, parsed);
          res.set('Cache-Control', 'no-store');
          return res.json({
            data: {
              ...parsed, usage,
              tissue: sampleMeta?.tissue || 'Breast',
              dataset_id: req.params.datasetId,
              data_source: sampleMeta?.source || req.params.datasetId,
              original_sample_id: sampleMeta?.original_sample_id,
              transform: sampleMeta?.transform || null,
              pilot_summary: catalog.pilotSummary,
            },
          });
        } catch (parseErr) {
          if (parseErr.code === 'HE_USAGE_SAVE_FAILED') return res.status(503).json({ error: 'Canlı analiz kullanım kaydı tamamlanamadı.' });
          console.error(`[H&E CellViT] JSON/GeoJSON doğrulama hatası: sample=${sampleId}`, parseErr?.message);
          return res.status(500).json({
            error: `CellViT çıkarım sonucu doğrulanamadı (${sampleId}).`,
          });
        }
      }
    );
  });

  return router;
}
