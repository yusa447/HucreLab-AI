import { buildTableCsvBlob, buildTableXlsxBlob, triggerBlobDownload } from './export-utils.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const GEOJSON_INVALID_MSG = 'H&E kontur dosyası okunamadı veya geçersiz';
export const GEOJSON_EMPTY_MSG = 'Gösterilecek çekirdek konturu yok';

const ALL_FIVE_CLASSES = [
  { name: 'Neoplastic', labelTr: 'Neoplastik', color: [255, 0, 0] },
  { name: 'Inflammatory', labelTr: 'İnflamatuvar', color: [34, 221, 77] },
  { name: 'Connective', labelTr: 'Bağ dokusu', color: [35, 92, 236] },
  { name: 'Dead', labelTr: 'Ölü hücre', color: [254, 255, 0] },
  { name: 'Epithelial', labelTr: 'Epitel', color: [255, 159, 68] },
];

const CLASS_LABELS_TR = Object.fromEntries(ALL_FIVE_CLASSES.map(c => [c.name, c.labelTr]));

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

export function summarizeHeGeoJson(geojsonData) {
  const features = extractValidatedFeatures(geojsonData);

  const classMap = new Map();
  let totalNuclei = 0;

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
    const polygons = [];
    if (gtype === 'MultiPolygon') {
      if (coords.length === 0) {
        throw new Error(GEOJSON_INVALID_MSG);
      }
      for (const poly of coords) {
        if (!isValidPolygonCoords(poly)) {
          throw new Error(GEOJSON_INVALID_MSG);
        }
        polygons.push(poly);
      }
      polyCount = polygons.length;
    } else if (gtype === 'Polygon') {
      if (!isValidPolygonCoords(coords)) {
        throw new Error(GEOJSON_INVALID_MSG);
      }
      polyCount = 1;
      polygons.push(coords);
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
      existing.polygons.push(...polygons);
    } else if (polyCount > 0) {
      classMap.set(name, {
        name,
        labelTr: CLASS_LABELS_TR[name] || name,
        color,
        colorCss: `rgb(${color[0]}, ${color[1]}, ${color[2]})`,
        fillCss: `rgba(${color[0]}, ${color[1]}, ${color[2]}, 0.28)`,
        count: polyCount,
        polygons,
      });
    }
  }

  const classes = Array.from(classMap.values())
    .sort((a, b) => b.count - a.count)
    .map(item => ({
      ...item,
      sharePct: totalNuclei > 0 ? (item.count / totalNuclei) * 100 : 0,
    }));

  return {
    featureCount: features.length,
    totalNuclei,
    isEmpty: totalNuclei === 0,
    classes,
  };
}

function buildFiveClassRows(summary) {
  if (summary?.classes.some(c => c.name === 'Nucleus')) return summary.classes.map(c => ({ ...c, labelTr: 'Çekirdek (sınıf etiketi yok)' }));
  const total = summary?.totalNuclei || 0;
  const byName = new Map((summary?.classes || []).map(c => [c.name, c]));
  return ALL_FIVE_CLASSES.map(def => {
    const found = byName.get(def.name);
    const count = found ? found.count : 0;
    const sharePct = total > 0 ? (count / total) * 100 : 0;
    return {
      name: def.name,
      labelTr: def.labelTr,
      color: found ? found.color : def.color,
      colorCss: `rgb(${def.color[0]}, ${def.color[1]}, ${def.color[2]})`,
      count,
      sharePct,
    };
  });
}

function buildSvgPathData(polygons) {
  const parts = [];
  for (const poly of polygons) {
    if (!Array.isArray(poly)) continue;
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 2) continue;
      let seg = '';
      for (let i = 0; i < ring.length; i++) {
        const pt = ring[i];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = Number(pt[0]);
        const y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        seg += (i === 0 ? `M${x} ${y}` : `L${x} ${y}`);
      }
      if (seg) parts.push(seg + 'Z');
    }
  }
  return parts.join('');
}

export function buildHeExportTableData(result) {
    if (!result || !result.predictionSummary) return null;
    const summary = result.predictionSummary;
    const fiveRows = buildFiveClassRows(summary);
    const m = result.metrics;

    const headers = [
      'Örnek Kimliği',
      'Veri Kaynağı',
      'Model',
      'Koşu Türü',
      'Çıkarım Süresi (sn)',
      'Sınıf',
      'Adet',
      'Pay (%)',
      'Payda (Sınıflandırılmış Toplam)',
      'Referans Çekirdek',
      'Tahmini Çekirdek (Ham)',
      'Eşleşen (TP)',
      'Eşleşmeyen Tahmin (FP)',
      'Kaçırılan Çekirdek (FN)',
      'Tespit F1 (%)',
      'Ort. Eşleşen IoU',
      'Eşleşen Sınıf Doğruluğu (%)',
      'Piksel Dice',
      'Piksel IoU',
    ];

    const infVal = result.inferenceSeconds !== null && result.inferenceSeconds !== undefined
      ? Number(result.inferenceSeconds)
      : null;

    const makeRow = (clsLabel, countVal, shareVal, includeRefCols) => [
      { type: 'str', value: result.sampleId },
      { type: 'str', value: result.dataSource },
      { type: 'str', value: result.model },
      { type: 'str', value: result.runModeLabel },
      infVal !== null ? { type: 'num', value: infVal } : { type: 'str', value: '—' },
      { type: 'str', value: clsLabel },
      { type: 'num', value: Number(countVal) },
      shareVal !== null ? (summary.totalNuclei ? { type: 'num', value: Number(shareVal.toFixed(2)) } : { type: 'str', value: '—' }) : { type: 'str', value: 'Payda dışı' },
      shareVal !== null ? { type: 'num', value: summary.totalNuclei } : { type: 'str', value: '' },
      includeRefCols && m?.ref_count != null ? { type: 'num', value: Number(m.ref_count) } : { type: 'str', value: '' },
      includeRefCols && m?.pred_count != null ? { type: 'num', value: Number(m.pred_count) } : { type: 'str', value: '' },
      includeRefCols && m?.tp != null ? { type: 'num', value: Number(m.tp) } : { type: 'str', value: '' },
      includeRefCols && m?.fp != null ? { type: 'num', value: Number(m.fp) } : { type: 'str', value: '' },
      includeRefCols && m?.fn != null ? { type: 'num', value: Number(m.fn) } : { type: 'str', value: '' },
      includeRefCols && m?.f1 != null ? { type: 'num', value: Number((Number(m.f1) * 100).toFixed(2)) } : { type: 'str', value: '' },
      includeRefCols && m?.mean_matched_iou != null ? { type: 'num', value: Number(Number(m.mean_matched_iou).toFixed(4)) } : { type: 'str', value: '' },
      includeRefCols && m?.matched_class_accuracy != null ? { type: 'num', value: Number((Number(m.matched_class_accuracy) * 100).toFixed(2)) } : { type: 'str', value: '' },
      includeRefCols && m?.foreground_dice != null ? { type: 'num', value: m.foreground_dice } : { type: 'str', value: '' },
      includeRefCols && m?.foreground_iou != null ? { type: 'num', value: m.foreground_iou } : { type: 'str', value: '' },
    ];

    const rows = fiveRows.map((r, idx) => makeRow(`${r.name} (${r.labelTr})`, r.count, r.sharePct, idx === 0));
    if (result.backgroundPredCount > 0) {
      rows.push(makeRow('Arka plan / Sınıfsız Tahmin', result.backgroundPredCount, null, false));
    }
    return { headers, rows };
  }


export function initHePreview(apiBase, { getCurrentUser } = {}) {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const fmtPct = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtPct2 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSec = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const apiOrigin = new URL(apiBase).origin;

  let loaded = false;
  let loading = false;
  let analyzing = false;
  let gpuBusy = false; // Survives logout/reset until the non-cancellable worker completes.
  let sessionGen = 0;
  let activeImageObjectUrl = null;
  let activeThumbObjectUrl = null;

  let activeSourceMode = 'cmu'; // 'cmu' | 'pannuke'
  let selectedPanNukeSample = null; // { sample_id, tissue, width, height, metrics, urls }
  let activePanNukeView = 'prediction'; // 'original' | 'reference' | 'prediction'
  let activeResult = null; // Current completed analysis/precomputed result for display & exports

  let pannukeCatalog = null;
  let pickerDataset = 'pannuke';
  let pickerPage = 1;
  const pickerPageSize = 8;
  let pannukeCatalogLoading = false;
  let activeCatalogController = null;
  let activeSampleController = null;

  let imgWidth = 2220;
  let imgHeight = 2967;
  let contoursVisible = true;
  let fillEnabled = false;
  let contourOpacity = 0.9;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let panStartX = 0;
  let panStartY = 0;

  const classVisibility = new Map();
  const pathByClass = new Map();

  function fullUrl(p) {
    if (!p) return '';
    if (p.startsWith('http://') || p.startsWith('https://')) return p;
    return apiOrigin + p;
  }

  function applyTransform() {
    const surface = $('he-stage-surface');
    if (surface) {
      surface.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    }
    const label = $('he-zoom-label');
    if (label) {
      label.textContent = `%${Math.round(zoom * 100)}`;
    }
  }

  function setZoom(nextZoom, { resetPan = false } = {}) {
    zoom = Math.max(0.5, Math.min(8, Number(nextZoom) || 1));
    if (resetPan || zoom <= 1) {
      panX = 0;
      panY = 0;
    }
    applyTransform();
  }

  function syncContourAppearance() {
    const svg = $('he-contour-svg');
    const isOriginalOnly = activeSourceMode === 'pannuke' && (!activeResult || activePanNukeView === 'original');
    const effectivelyVisible = contoursVisible && !isOriginalOnly;
    if (svg) {
      svg.style.display = effectivelyVisible ? '' : 'none';
      if (effectivelyVisible) {
        svg.removeAttribute('hidden');
      } else {
        svg.setAttribute('hidden', '');
      }
      svg.style.opacity = String(contourOpacity);
    }
    const toggleBtn = $('he-toggle-contours');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', String(contoursVisible));
      toggleBtn.textContent = contoursVisible ? 'Konturları Gizle' : 'Konturları Göster';
      toggleBtn.classList.toggle('is-active', contoursVisible);
    }
    const fillBtn = $('he-toggle-fill');
    if (fillBtn) {
      fillBtn.setAttribute('aria-pressed', String(fillEnabled));
      fillBtn.classList.toggle('is-active', fillEnabled);
    }
    for (const [clsName, pathEl] of pathByClass.entries()) {
      const visible = classVisibility.get(clsName) !== false;
      pathEl.style.display = visible ? '' : 'none';
      pathEl.setAttribute('fill', fillEnabled ? (pathEl.dataset.fillCss || 'none') : 'none');
    }
  }

  function renderContoursSvg(summary) {
    const svg = $('he-contour-svg');
    if (!svg) return;
    svg.setAttribute('viewBox', `0 0 ${imgWidth} ${imgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.replaceChildren();
    pathByClass.clear();

    for (const cls of summary.classes) {
      if (!classVisibility.has(cls.name)) {
        classVisibility.set(cls.name, true);
      }
      const d = buildSvgPathData(cls.polygons);
      const pathEl = document.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', d);
      pathEl.setAttribute('fill', fillEnabled ? cls.fillCss : 'none');
      pathEl.setAttribute('fill-rule', 'evenodd');
      pathEl.setAttribute('stroke', cls.colorCss);
      pathEl.setAttribute('stroke-width', imgWidth <= 512 ? '0.65' : '1.2');
      pathEl.setAttribute('stroke-linejoin', 'round');
      pathEl.setAttribute('stroke-linecap', 'round');
      pathEl.dataset.className = cls.name;
      pathEl.dataset.fillCss = cls.fillCss;
      svg.appendChild(pathEl);
      pathByClass.set(cls.name, pathEl);
    }
    syncContourAppearance();
  }

  function renderLegendAndDistribution(summary, { backgroundPredCount = 0 } = {}) {
    const totalEl = $('he-dist-total');
    if (totalEl) totalEl.textContent = fmtInt.format(summary.totalNuclei);

    const legendEl = $('he-class-legend');
    const distEl = $('he-dist-list');
    const tbody = $('he-dist-table-body');
    if (legendEl) legendEl.replaceChildren();
    if (distEl) distEl.replaceChildren();
    if (tbody) tbody.replaceChildren();

    const fiveRows = buildFiveClassRows(summary);
    const presentSet = new Set(summary.classes.map(c => c.name));

    for (const row of fiveRows) {
      const isVisible = classVisibility.get(row.name) !== false;

      if (legendEl && presentSet.has(row.name)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'he-legend-chip' + (isVisible ? ' is-on' : ' is-off');
        btn.setAttribute('aria-pressed', String(isVisible));
        btn.dataset.className = row.name;

        const swatch = document.createElement('span');
        swatch.className = 'he-legend-swatch';
        swatch.style.backgroundColor = row.colorCss;
        swatch.setAttribute('aria-hidden', 'true');

        const nameSpan = document.createElement('span');
        nameSpan.className = 'he-legend-name';
        nameSpan.textContent = `${row.name} (${row.labelTr})`;

        const countSpan = document.createElement('strong');
        countSpan.className = 'he-legend-count';
        countSpan.textContent = fmtInt.format(row.count);

        btn.append(swatch, nameSpan, countSpan);
        btn.addEventListener('click', () => {
          const next = !(classVisibility.get(row.name) !== false);
          classVisibility.set(row.name, next);
          btn.setAttribute('aria-pressed', String(next));
          btn.classList.toggle('is-on', next);
          btn.classList.toggle('is-off', !next);
          syncContourAppearance();
        });
        legendEl.append(btn);
      }

      if (distEl) {
        const li = document.createElement('li');
        li.className = 'he-dist-row';

        const left = document.createElement('span');
        left.className = 'he-dist-label';
        const dot = document.createElement('span');
        dot.className = 'he-legend-swatch';
        dot.style.backgroundColor = row.colorCss;
        dot.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = `${row.name} · ${row.labelTr}`;
        left.append(dot, txt);

        const track = document.createElement('div');
        track.className = 'he-dist-bar-track';
        const fill = document.createElement('div');
        fill.className = 'he-dist-bar-fill';
        fill.style.width = row.count > 0 ? `${row.sharePct}%` : '0%';
        fill.style.backgroundColor = row.colorCss;
        track.append(fill);

        const count = document.createElement('strong'); count.className = 'he-dist-count'; count.textContent = fmtInt.format(row.count);
        const fraction = document.createElement('span'); fraction.className = 'he-dist-share'; fraction.textContent = row.count + '/' + summary.totalNuclei;
        const share = document.createElement('span'); share.className = 'he-dist-share'; share.textContent = summary.totalNuclei ? '%' + row.sharePct.toLocaleString('tr-TR',{minimumFractionDigits:1,maximumFractionDigits:2}) : '—';
        li.append(left, track, count, fraction, share);
        distEl.append(li);
      }

      if (tbody) {
        const tr = document.createElement('tr');
        const tdName = document.createElement('td');
        const sw = document.createElement('span');
        sw.className = 'he-legend-swatch';
        sw.style.backgroundColor = row.colorCss;
        sw.style.marginRight = '8px';
        sw.style.verticalAlign = 'middle';
        tdName.append(sw, document.createTextNode(`${row.name} (${row.labelTr})`));

        const tdCount = document.createElement('td');
        tdCount.textContent = fmtInt.format(row.count);

        const tdShare = document.createElement('td');
        tdShare.textContent = `${summary.totalNuclei ? '%' + fmtPct.format(row.sharePct) : '—'} (${row.count}/${summary.totalNuclei})`;

        tr.append(tdName, tdCount, tdShare);
        tbody.append(tr);
      }
    }

    const bgRow = $('he-dist-bg-row');
    if (bgRow) {
      const bg = Number(backgroundPredCount) || 0;
      bgRow.hidden = bg <= 0;
      if ($('he-dist-bg-count')) $('he-dist-bg-count').textContent = fmtInt.format(bg);
    }

    const distSection = $('he-dist-section');
    if (distSection) distSection.hidden = false;
  }

  function hidePredictionSummary() {
    const card = $('he-pred-summary-card');
    if (card) card.hidden = true;
    if ($('he-pred-total')) $('he-pred-total').textContent = '—';
    if ($('he-pred-top-class')) $('he-pred-top-class').textContent = '—';
    if ($('he-pred-neoplastic')) $('he-pred-neoplastic').textContent = '—';
  }

  function renderPredictionSummary(summary) {
    const card = $('he-pred-summary-card');
    if (!summary || summary.isEmpty || !summary.totalNuclei) {
      hidePredictionSummary();
      return;
    }
    const total = summary.totalNuclei;
    const top = summary.classes[0];
    const neo = summary.classes.find(c => c.name === 'Neoplastic');
    const neoCount = neo ? neo.count : 0;
    const neoSharePct = (neoCount / total) * 100;

    if ($('he-pred-total')) $('he-pred-total').textContent = fmtInt.format(total);
    if ($('he-pred-top-class')) {
      $('he-pred-top-class').textContent = top
        ? `${top.name} (${top.labelTr}) · ${fmtInt.format(top.count)} (%${fmtPct.format(top.sharePct)})`
        : '—';
    }
    if ($('he-pred-neoplastic')) {
      $('he-pred-neoplastic').textContent =
        `${fmtInt.format(neoCount)} / ${fmtInt.format(total)} (%${fmtPct.format(neoSharePct)})`;
    }
    if (card) card.hidden = false;
  }

  function renderKpiSummary({ summary, inferenceSeconds, runModeLabel }) {
    const card = $('he-result-metrics-card');
    if (!card || !summary) return;
    const total = summary.totalNuclei || 0;
    const neo = summary.classes.find(c => c.name === 'Neoplastic');
    const neoShare = total > 0 ? ((neo ? neo.count : 0) / total) * 100 : 0;

    if ($('he-kpi-total')) $('he-kpi-total').textContent = fmtInt.format(total);
    if ($('he-kpi-time')) {
      $('he-kpi-time').textContent = (inferenceSeconds !== null && inferenceSeconds !== undefined && Number.isFinite(Number(inferenceSeconds)))
        ? `${fmtSec.format(Number(inferenceSeconds))} sn`
        : '—';
    }
    if ($('he-kpi-mode')) $('he-kpi-mode').textContent = runModeLabel || '—';
    if ($('he-kpi-neo')) $('he-kpi-neo').textContent = total ? `%${fmtPct.format(neoShare)}` : '—';
    card.hidden = false;
  }

  function setStatus(text, isError = false) {
    const el = $('he-status');
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'notice';
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.className = isError ? 'notice error' : 'notice';
  }

  function setLoadingUi(isBusy, text = 'CellViT modeli görüntüyü analiz ediyor…') {
    for (const id of ['he-picker-dataset', 'he-picker-tissue', 'he-picker-sample', 'he-picker-load']) {
      if ($(id)) $(id).disabled = isBusy || gpuBusy || (id === 'he-picker-load' && !$('he-picker-sample')?.value);
    }
    if ($('he-file')) $('he-file').disabled = isBusy || gpuBusy;
    $('he-dropzone')?.setAttribute('aria-disabled', String(isBusy || gpuBusy));
    if ($('he-reset-btn')) $('he-reset-btn').disabled = analyzing;
    const el = $('he-loading');
    if (el) el.hidden = !isBusy;
    if ($('he-loading-text')) $('he-loading-text').textContent = text;
    if ($('he-analyze-btn')) {
      $('he-analyze-btn').disabled = isBusy || gpuBusy || !selectedPanNukeSample || activeSourceMode !== 'pannuke';
    }
    if ($('he-load-precomputed-btn')) {
      $('he-load-precomputed-btn').disabled = isBusy || !selectedPanNukeSample?.has_precomputed || activeSourceMode !== 'pannuke';
    }
  }

  function revokeActiveImageUrl() {
    if (activeImageObjectUrl) {
      URL.revokeObjectURL(activeImageObjectUrl);
      activeImageObjectUrl = null;
    }
  }

  function revokeActiveThumbUrl() {
    if (activeThumbObjectUrl) {
      URL.revokeObjectURL(activeThumbObjectUrl);
      activeThumbObjectUrl = null;
    }
  }

  function loadImageBlobIntoElement(imgEl, blob) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(blob);
      const cleanup = () => {
        imgEl.onload = null;
        imgEl.onerror = null;
      };
      imgEl.onload = () => {
        cleanup();
        if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          resolve({ objectUrl, width: imgEl.naturalWidth, height: imgEl.naturalHeight });
        } else {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('H&E orijinal PNG görüntüsü geçersiz boyut döndürdü (dosya bozuk olabilir).'));
        }
      };
      imgEl.onerror = () => {
        cleanup();
        URL.revokeObjectURL(objectUrl);
        reject(new Error('H&E orijinal PNG görüntüsü çözülemedi (dosya bozuk veya eksik olabilir).'));
      };
      imgEl.src = objectUrl;
    });
  }

  function updateDistributionContext(mode) {
    const heading = $('he-dist-heading');
    const totalLabel = $('he-dist-total-label');
    const note = $('he-dist-note');
    if (mode === 'pannuke-reference') {
      if ($('he-dist-eyebrow')) $('he-dist-eyebrow').textContent = activeResult?.datasetId === 'monuseg' ? 'REFERANS ÇEKİRDEKLER · SINIF ETİKETİ YOK' : 'REFERANS SINIF DAĞILIMI';
      if (heading) heading.textContent = 'Referans çekirdek dağılımı';
      if (totalLabel) totalLabel.textContent = 'Toplam referans çekirdek konturu';
      if (note) {
        note.textContent =
          activeResult?.datasetId === 'monuseg' ? 'MoNuSeg yalnızca çekirdek kimlik/kontur etiketi içerir; referans sınıf doğruluğu hesaplanmaz. Görüntü ve XML maskesi aynı koordinatlarda kırpılmıştır.' : 'Paylar sınıflandırılmış referans çekirdekler üzerinden hesaplanır (inst_mask / type_mask).' ;
      }
      return;
    }
    if (mode === 'pannuke-prediction') {
      if ($('he-dist-eyebrow')) $('he-dist-eyebrow').textContent = '5 SINIF TAHMİN DAĞILIMI';
      if (heading) heading.textContent = 'Tahmini çekirdek dağılımı';
      if (totalLabel) totalLabel.textContent = 'Toplam sınıflandırılmış çekirdek';
      if (note) {
        note.textContent =
          'Paylar, o sınıfın adedinin toplam sınıflandırılmış çekirdek sayısına bölünmesiyle hesaplanır; yüzdeler çekirdek sınıf dağılımını gösterir. Arka plan/sınıfsız tahminler varsa payda dışında ayrı satırda belirtilir.';
      }
      return;
    }
    if (heading) heading.textContent = 'Tahmini çekirdek dağılımı';
    if (totalLabel) totalLabel.textContent = 'Toplam sınıflandırılmış çekirdek';
    if (note) {
      note.textContent =
        'Sayılar doğrudan cells.geojson içindeki her bir MultiPolygon çekirdek poligonundan hesaplanır. Payda tüm sınıflandırılmış çekirdeklerdir; yer gerçeği etiketi bulunmadığından doğruluk metriği hesaplanmamıştır.';
    }
  }

  function hidePanNukeResultCard() {
    const card = $('he-pannuke-result-card');
    if (card) card.hidden = true;
    for (const id of ['he-pn-sample-id', 'he-pn-ref-count', 'he-pn-pred-count', 'he-pn-tp', 'he-pn-fp', 'he-pn-fn', 'he-pn-f1-iou', 'he-pn-cls-acc', 'he-pn-pilot-f1', 'he-pn-pilot-e2e']) {
      if ($(id)) $(id).textContent = '—';
    }
    const contourNote = $('he-pn-contour-note');
    if (contourNote) {
      contourNote.hidden = true;
      contourNote.textContent = '';
    }
  }

  function clearResultPanels() {
    activeResult = null;
    if ($('he-result-metrics-card')) $('he-result-metrics-card').hidden = true;
    if ($('he-export-card')) $('he-export-card').hidden = true;
    if ($('he-dist-section')) $('he-dist-section').hidden = true;
    hidePredictionSummary();
    hidePanNukeResultCard();
    $('he-contour-svg')?.replaceChildren();
    $('he-class-legend')?.replaceChildren();
    $('he-dist-list')?.replaceChildren();
    $('he-dist-table-body')?.replaceChildren();
    if ($('he-dist-total')) $('he-dist-total').textContent = '—';
  }

  function renderPanNukeResultCard(sampleId, tissue, metrics, pilotSummary, { drawnPredCount = null, backgroundPredCount = 0, runMode = 'precomputed' } = {}) {
    const card = $('he-pannuke-result-card');
    if (!card || !metrics) {
      hidePanNukeResultCard();
      return;
    }
    if ($('he-pilot-box')) $('he-pilot-box').hidden = !pilotSummary;
    if ($('he-pn-pixel-metrics')) $('he-pn-pixel-metrics').textContent = metrics.foreground_dice != null
      ? '%' + fmtPct2.format(metrics.foreground_dice * 100) + ' / %' + fmtPct2.format(metrics.foreground_iou * 100) : '—';
    const fmtNum = v => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? fmtInt.format(Number(v)) : '—');
    if ($('he-pn-result-eyebrow')) {
      $('he-pn-result-eyebrow').textContent = runMode === 'live-gpu'
        ? 'YENİ CANLI GPU KOŞUSU · REFERANSLA KARŞILAŞTIRMA'
        : runMode === 'live-cpu'
          ? 'YENİ CANLI CPU KOŞUSU · REFERANSLA KARŞILAŞTIRMA'
          : 'ÖNCEDEN HESAPLANMIŞ TEKNİK PİLOT · SEÇİLİ ÖRNEK';
    }
    if ($('he-pn-sample-id')) $('he-pn-sample-id').textContent = `${sampleId} (${tissue || 'Breast'} · 256×256)`;
    if ($('he-pn-ref-count')) $('he-pn-ref-count').textContent = fmtNum(metrics.ref_count);
    if ($('he-pn-pred-count')) $('he-pn-pred-count').textContent = fmtNum(metrics.pred_count);
    if ($('he-pn-tp')) $('he-pn-tp').textContent = fmtNum(metrics.tp);
    if ($('he-pn-fp')) $('he-pn-fp').textContent = fmtNum(metrics.fp);
    if ($('he-pn-fn')) $('he-pn-fn').textContent = fmtNum(metrics.fn);
    if ($('he-pn-f1-iou')) {
      const f1Str = metrics.f1 !== null && metrics.f1 !== undefined ? `%${fmtPct2.format(Number(metrics.f1) * 100)}` : '—';
      const iouStr = metrics.mean_matched_iou !== null && metrics.mean_matched_iou !== undefined ? Number(metrics.mean_matched_iou).toFixed(4) : '—';
      $('he-pn-f1-iou').textContent = `${f1Str} / ${iouStr}`;
    }
    if ($('he-pn-cls-acc')) {
      $('he-pn-cls-acc').textContent = metrics.matched_class_accuracy !== null && metrics.matched_class_accuracy !== undefined
        ? `${fmtNum(metrics.matched_class_correct)}/${fmtNum(metrics.tp)} (%${fmtPct2.format(Number(metrics.matched_class_accuracy) * 100)})`
        : '—';
    }

    const contourNote = $('he-pn-contour-note');
    if (contourNote) {
      const totalPred = Number(metrics.pred_count);
      const drawn = Number(drawnPredCount);
      const bgCount = Number(backgroundPredCount) || 0;
      const diff = totalPred - drawn;
      if (Number.isFinite(totalPred) && Number.isFinite(drawn) && diff > 0) {
        if (bgCount > 0 && diff === bgCount) {
          contourNote.textContent =
            `Not: ${sampleId} için ${fmtInt.format(totalPred)} ham tahminden ${fmtInt.format(bgCount)} tanesi model tarafından arka plan (sınıf 0) olarak etiketlenmiştir; sınıf dağılımının paydasına alınmaz. Görüntüleyicide ${fmtInt.format(drawn)} sınıflı çekirdek konturu çizilir.`;
        } else {
          contourNote.textContent =
            `Not: ${sampleId} için toplam ${fmtInt.format(totalPred)} tahmin kaydı bulunmakta, görüntüleyicide ${fmtInt.format(drawn)} çekirdek konturu çizilmektedir.`;
        }
        contourNote.hidden = false;
      } else {
        contourNote.hidden = true;
        contourNote.textContent = '';
      }
    }

    if ($('he-pn-pilot-f1')) {
      $('he-pn-pilot-f1').textContent = pilotSummary?.detection_f1 !== null && pilotSummary?.detection_f1 !== undefined
        ? `%${fmtPct2.format(Number(pilotSummary.detection_f1) * 100)}`
        : '—';
    }
    if ($('he-pn-pilot-e2e')) {
      const ok = pilotSummary?.end_to_end_correct;
      const den = pilotSummary?.end_to_end_total_ref;
      const ratio = pilotSummary?.end_to_end_ratio;
      $('he-pn-pilot-e2e').textContent = (ok !== null && ok !== undefined && den)
        ? `${fmtInt.format(ok)}/${fmtInt.format(den)} (%${fmtPct2.format(Number(ratio) * 100)})`
        : '—';
    }
    card.hidden = false;
  }

  function syncPanNukeModeButtons() {
    const tabs = $('he-pannuke-mode-tabs');
    const showTabs = activeSourceMode === 'pannuke' && Boolean(activeResult);
    if (tabs) tabs.hidden = !showTabs;

    const refBtn = document.querySelector('#he-pannuke-mode-tabs button[data-he-view="reference"]');
    if (refBtn) {
      refBtn.hidden = !(activeResult && activeResult.referenceSummary);
    }

    document.querySelectorAll('#he-pannuke-mode-tabs button[data-he-view]').forEach(btn => {
      const active = btn.dataset.heView === activePanNukeView;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function applyPanNukeView(viewKey) {
    if (activeSourceMode !== 'pannuke' || !activeResult) return;
    activePanNukeView = ['original', 'prediction'].includes(viewKey) ? viewKey : 'prediction';
    if (activePanNukeView === 'reference' && !activeResult.referenceSummary) {
      activePanNukeView = 'prediction';
    }
    syncPanNukeModeButtons();

    if (activePanNukeView === 'original') {
      updateDistributionContext('pannuke-prediction');
      renderLegendAndDistribution(activeResult.predictionSummary, {
        backgroundPredCount: activeResult.backgroundPredCount,
      });
      syncContourAppearance();
      return;
    }

    const isRef = activePanNukeView === 'reference';
    const activeSummary = isRef ? activeResult.referenceSummary : activeResult.predictionSummary;

    updateDistributionContext(isRef ? 'pannuke-reference' : 'pannuke-prediction');
    contoursVisible = true;
    classVisibility.clear();
    renderContoursSvg(activeSummary);
    renderLegendAndDistribution(activeSummary, {
      backgroundPredCount: isRef ? 0 : activeResult.backgroundPredCount,
    });
    renderPredictionSummary(activeResult.predictionSummary);
  }

  function setPickerOpen(open) {
    const picker = $('he-dataset-picker');
    const btn = $('he-from-dataset');
    if (picker) picker.hidden = !open;
    if (btn) btn.setAttribute('aria-expanded', String(Boolean(open)));
  }

  function renderSelectedInfo({ id, dims, source, thumbUrl }) {
    const box = $('he-selected-info');
    if (!box) return;
    if ($('he-selected-id')) $('he-selected-id').textContent = id || '—';
    if ($('he-selected-dims')) $('he-selected-dims').textContent = dims || '—';
    if ($('he-selected-source')) $('he-selected-source').textContent = source || '—';
    const thumb = $('he-selected-thumb');
    if (thumb && thumbUrl) {
      thumb.src = thumbUrl;
    }
    box.hidden = false;
  }

  function renderPanNukeGrid(samples) {
    const select = $('he-picker-sample');
    if (!select) return;
    if (pannukeCatalogLoading || pannukeCatalog?.datasetId !== pickerDataset) {
      select.replaceChildren(); select.disabled = true;
      if ($('he-picker-load')) $('he-picker-load').disabled = true;
      return;
    }
    select.disabled = analyzing || gpuBusy;
    const previous = select.value;
    const tissue = $('he-picker-tissue')?.value || '';
    const filtered = samples.filter(s => !tissue || s.tissue === tissue);
    select.replaceChildren(...filtered.map(s => new Option(s.sample_id + ' · ' + s.tissue, s.sample_id)));
    if (filtered.some(s => s.sample_id === previous)) select.value = previous;
    if ($('he-picker-load')) $('he-picker-load').disabled = !filtered.length || analyzing || gpuBusy;
  }

  async function ensurePanNukeCatalog() {
    if (pannukeCatalog?.datasetId === pickerDataset) {
      renderPanNukeGrid(pannukeCatalog.samples);
      if ($('he-picker-status')) {
        $('he-picker-status').textContent = `${pannukeCatalog.samples.length} doğrulanmış yerel ${pickerDataset} örneği.`;
      }
      return pannukeCatalog;
    }
    if (pannukeCatalogLoading) return null;
    const catalogGen = sessionGen;
    const requestedDataset = pickerDataset;
    if (activeCatalogController) activeCatalogController.abort();
    const controller = new AbortController();
    activeCatalogController = controller;
    const timeoutSig = AbortSignal.timeout(15000);
    const signal = AbortSignal.any([controller.signal, timeoutSig]);

    pannukeCatalogLoading = true;
    $('he-picker-sample')?.replaceChildren();
    if ($('he-picker-tissue')) $('he-picker-tissue').disabled = true;
    if ($('he-picker-sample')) $('he-picker-sample').disabled = true;
    if ($('he-picker-load')) $('he-picker-load').disabled = true;
    if ($('he-picker-status')) $('he-picker-status').textContent = 'PanNuke örnekleri yükleniyor…';
    try {
      const res = await fetch(`${apiBase}/he-preview/${requestedDataset}/samples`, {
        credentials: 'include',
        signal,
      });
      if (catalogGen !== sessionGen || controller.signal.aborted) return null;
      const body = await res.json().catch(() => ({}));
      if (catalogGen !== sessionGen || controller.signal.aborted) return null;
      if (!res.ok) {
        throw new Error(body.error || 'PanNuke örnek listesi yüklenemedi.');
      }
      if (requestedDataset !== pickerDataset) return null;
      pannukeCatalog = { ...body.data, datasetId: requestedDataset };
      pannukeCatalogLoading = false;
      const tissueFilter = $('he-picker-tissue');
      if (tissueFilter) {
        tissueFilter.replaceChildren(new Option('Tüm dokular', ''));
        for (const tissue of body.data.tissues || []) tissueFilter.add(new Option(tissue.replaceAll('_', ' '), tissue));
        if ($('he-picker-tissue-label')) $('he-picker-tissue-label').hidden = !(body.data.tissues?.length > 1);
      }
      renderPanNukeGrid(pannukeCatalog.samples || []);
      if ($('he-picker-status')) {
        $('he-picker-status').textContent = `${pannukeCatalog.samples.length} doğrulanmış yerel ${requestedDataset} örneği.`;
      }
      return pannukeCatalog;
    } catch (err) {
      if (catalogGen !== sessionGen || controller.signal.aborted) return null;
      if ($('he-picker-status')) {
        $('he-picker-status').textContent = (timeoutSig.aborted || err?.name === 'TimeoutError')
          ? 'PanNuke örnek listesi yüklenirken zaman aşımına uğradı.'
          : (err.message || 'PanNuke örnek listesi yüklenemedi.');
      }
      return null;
    } finally {
      if (activeCatalogController === controller) {
        activeCatalogController = null; pannukeCatalogLoading = false;
        if ($('he-picker-tissue')) $('he-picker-tissue').disabled = analyzing || gpuBusy;
      }
    }
  }

  // Örnek seçildiğinde yalnızca orijinal görüntüyü göster, önceki sonuç ve indirmeleri temizle
  async function selectPanNukeSample(sample) {
    if (!sample?.sample_id) return;
    if (analyzing) return;
    if (activeSampleController) activeSampleController.abort();
    const controller = new AbortController();
    activeSampleController = controller;
    const timeoutSig = AbortSignal.timeout(15000);
    const signal = AbortSignal.any([controller.signal, timeoutSig]);

    const gen = ++sessionGen;
    const sampleId = sample.sample_id;
    activeSourceMode = 'pannuke';
    selectedPanNukeSample = sample;
    clearResultPanels();
    syncPanNukeModeButtons();
    // Yeni örneğin resmi çözülmeden önce eski resimle analiz başlatılmasın.
    if ($('he-workspace')) $('he-workspace').hidden = true;
    if ($('he-selected-info')) $('he-selected-info').hidden = true;
    setLoadingUi(true, `PanNuke örneği (${sampleId}) yükleniyor…`);
    setStatus(`PanNuke örneği (${sampleId}) yükleniyor…`);

    try {
      const imgRes = sample.localFile ? { ok: true, blob: async () => sample.localFile } : await fetch(fullUrl(sample.urls.image), { credentials: 'include', signal });
      if (gen !== sessionGen || controller.signal.aborted) return;
      if (!imgRes.ok) {
        const imgErr = await imgRes.json().catch(() => ({}));
        throw new Error(imgErr.error || `PanNuke örneği (${sampleId}) görüntüsü yüklenemedi.`);
      }
      const imgBlob = await imgRes.blob();
      if (gen !== sessionGen || controller.signal.aborted) return;

      const baseImg = $('he-base-img');
      if (!baseImg) throw new Error('H&E görüntü öğesi bulunamadı.');

      revokeActiveImageUrl();
      const loadedImg = await loadImageBlobIntoElement(baseImg, imgBlob);
      if (gen !== sessionGen || controller.signal.aborted) {
        URL.revokeObjectURL(loadedImg.objectUrl);
        return;
      }
      activeImageObjectUrl = loadedImg.objectUrl;

      revokeActiveThumbUrl();
      activeThumbObjectUrl = URL.createObjectURL(imgBlob);

      if (sample.localFile && (loadedImg.width !== 256 || loadedImg.height !== 256)) throw new Error('Kişisel doku görüntüsü tam 256×256 piksel olmalıdır.');
      imgWidth = loadedImg.width || sample.width || 256;
      imgHeight = loadedImg.height || sample.height || 256;
      baseImg.width = imgWidth;
      baseImg.height = imgHeight;
      baseImg.alt = `${sampleId} (${sample.tissue}) orijinal H&E yaması`;

      const surface = $('he-stage-surface');
      if (surface) { surface.style.aspectRatio = `${imgWidth} / ${imgHeight}`; surface.classList.add('is-patch'); }

      renderSelectedInfo({
        id: sample.localFile ? sample.localFile.name : `${sampleId} (${sample.tissue})`,
        dims: `${imgWidth} × ${imgHeight} px · ${sample.localFile ? (sample.localFile.size / 1024).toFixed(1) + ' KB' : 'PNG'}`,
        source: `${sample.dataset_id} · Özgün kimlik: ${sample.original_sample_id || sampleId}`,
        thumbUrl: activeThumbObjectUrl,
      });

      if ($('he-meta-sample')) $('he-meta-sample').textContent = `${sampleId} (${sample.tissue} · ${imgWidth} × ${imgHeight} px)`;
      if ($('he-meta-role')) $('he-meta-role').textContent = 'Analiz bekleniyor — “Doku Analiz Et” düğmesine basın';

      if ($('he-viewer-empty')) $('he-viewer-empty').hidden = true;
      if ($('he-workspace')) $('he-workspace').hidden = false;
      setZoom(1, { resetPan: true });
      syncContourAppearance();
      if (pannukeCatalog?.samples) renderPanNukeGrid(pannukeCatalog.samples);

      setLoadingUi(false);
      setStatus(`${sampleId} seçildi. Canlı CellViT çıkarımı için “Doku Analiz Et” düğmesine basın.`);
    } catch (err) {
      if (gen !== sessionGen || controller.signal.aborted) return;
      selectedPanNukeSample = null;
      setLoadingUi(false);
      let errMsg;
      if (sample.localFile) { errMsg = err.message || 'Doku görüntüsü çözülemedi.'; } else if (timeoutSig.aborted || err?.name === 'TimeoutError') {
        errMsg = `PanNuke örneği (${sampleId}) yüklenirken zaman aşımına uğradı; örnek yüklenemedi.`;
      } else if (err?.message && String(err.message).includes(sampleId)) {
        errMsg = err.message;
      } else {
        errMsg = `PanNuke örneği (${sampleId}) yüklenemedi (ağ veya bağlantı hatası).`;
      }
      setStatus(errMsg, true);
    } finally {
      if (activeSampleController === controller) activeSampleController = null;
    }
  }

  // Gerçek yerel CellViT (CUDA veya CPU) yama çıkarımı
  async function runLiveAnalysis() {
    if (!selectedPanNukeSample || activeSourceMode !== 'pannuke' || analyzing || gpuBusy || activeSampleController) return;
    const sampleId = selectedPanNukeSample.sample_id;
    const gen = ++sessionGen;
    analyzing = true;
    gpuBusy = true;
    clearResultPanels();
    syncPanNukeModeButtons();
    setLoadingUi(true, `CellViT modeli ile ${sampleId} analiz ediliyor…`);
    setStatus('');

    try {
      const localFile = selectedPanNukeSample.localFile;
      const res = await fetch(`${apiBase}/he-preview/${localFile ? 'upload' : selectedPanNukeSample.dataset_id || 'pannuke'}/analyze`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': localFile ? 'application/octet-stream' : 'application/json' },
        body: localFile || JSON.stringify({ sampleId }),
        signal: AbortSignal.timeout(185000),
      });
      const body = await res.json().catch(() => ({}));
      if (gen !== sessionGen) return;
      if (!res.ok) {
        throw new Error(body.error || `CellViT analizi başarısız (${sampleId}).`);
      }

      const d = body.data;
      if (d.original_png_base64) {
        const bytes = Uint8Array.from(atob(d.original_png_base64), c => c.charCodeAt(0));
        const normalized = await loadImageBlobIntoElement($('he-base-img'), new Blob([bytes], { type: 'image/png' }));
        if (gen !== sessionGen) { URL.revokeObjectURL(normalized.objectUrl); return; }
        revokeActiveImageUrl(); activeImageObjectUrl = normalized.objectUrl;
        if ($('he-meta-sample')) $('he-meta-sample').textContent = d.sample_id + ' · ' + localFile.name;
      }
      const predictionSummary = summarizeHeGeoJson(d.prediction_features);
      const referenceSummary = d.reference_features ? summarizeHeGeoJson(d.reference_features) : null;
      const liveRunMode = d.run_mode === 'live-cpu' ? 'live-cpu' : 'live-gpu';
      const isCpuRun = liveRunMode === 'live-cpu';

      activeResult = {
        sampleId: d.sample_id || sampleId,
        datasetId: d.dataset_id || 'pannuke',
        tissue: d.tissue || selectedPanNukeSample.tissue || 'Breast',
        dataSource: d.data_source || 'csmp-hub/pannuke (yerel klasör)',
        model: d.model || 'CellViT-256-x40-AMP (HIPT + PanNuke)',
        device: d.device || (isCpuRun ? 'Windows · CPU' : 'Windows · CUDA AMP'),
        runMode: liveRunMode,
        runModeLabel: isCpuRun ? 'Canlı CellViT CPU' : 'Canlı CellViT GPU',
        inferenceSeconds: d.inference_seconds,
        totalSeconds: d.total_seconds,
        width: d.width || imgWidth,
        height: d.height || imgHeight,
        predictionSummary,
        referenceSummary,
        backgroundPredCount: Number(d.background_pred_count) || 0,
        metrics: d.metrics || null,
        pilotSummary: d.pilot_summary || null,
      };

      if ($('he-meta-model')) $('he-meta-model').textContent = activeResult.model;
      if ($('he-meta-env')) $('he-meta-env').textContent = activeResult.device;
      if ($('he-meta-role')) {
        $('he-meta-role').textContent = `Canlı ${isCpuRun ? 'CPU' : 'GPU'} çıkarımı (${fmtSec.format(Number(d.inference_seconds))} sn çıkarım)`;
      }

      renderKpiSummary({
        summary: predictionSummary,
        inferenceSeconds: d.inference_seconds,
        runModeLabel: isCpuRun ? 'Canlı CPU' : 'Canlı GPU',
      });
      renderPanNukeResultCard(sampleId, activeResult.tissue, d.metrics, d.pilot_summary, {
        drawnPredCount: predictionSummary.totalNuclei,
        backgroundPredCount: activeResult.backgroundPredCount,
        runMode: liveRunMode,
      });
      applyPanNukeView('prediction');
      if ($('he-export-card')) $('he-export-card').hidden = false;
      setStatus(`${sampleId} için canlı CellViT ${isCpuRun ? 'CPU' : 'GPU'} analizi tamamlandı (${fmtSec.format(Number(d.inference_seconds))} sn).`);
    } catch (err) {
      if (gen !== sessionGen) return;
      clearResultPanels();
      setStatus(err.message || `CellViT analizi başarısız (${sampleId}).`, true);
    } finally {
      gpuBusy = false;
      if (gen === sessionGen) analyzing = false;
      setLoadingUi(false);
    }
  }

  // Kaydedilmiş önceden hesaplanmış pilot sonucunu yükle (GPU çalıştırmadan)
  async function loadPrecomputedPanNukeResult() {
    if (!selectedPanNukeSample || activeSourceMode !== 'pannuke' || analyzing || activeSampleController) return;
    const sampleId = selectedPanNukeSample.sample_id;
    const gen = ++sessionGen;
    setLoadingUi(true, `${sampleId} için önceden hesaplanmış sonuç yükleniyor…`);
    setStatus('');

    try {
      const res = await fetch(fullUrl(selectedPanNukeSample.urls.contours), {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json().catch(() => ({}));
      if (gen !== sessionGen) return;
      if (!res.ok) {
        throw new Error(body.error || `PanNuke örneği (${sampleId}) için önceden hesaplanmış sonuç yüklenemedi.`);
      }

      const payload = body.data;
      const predictionSummary = summarizeHeGeoJson(payload.prediction_features);
      const referenceSummary = payload.reference_features ? summarizeHeGeoJson(payload.reference_features) : null;

      activeResult = {
        sampleId,
        tissue: payload.tissue || selectedPanNukeSample.tissue || 'Breast',
        dataSource: 'csmp-hub/pannuke (önceden hesaplanmış teknik pilot)',
        model: 'CellViT-256-x40-AMP (HIPT + PanNuke)',
        device: 'Kayıtlı teknik pilot koşusu',
        runMode: 'precomputed',
        runModeLabel: 'Önceden Hesaplanmış',
        inferenceSeconds: null,
        width: payload.width || imgWidth,
        height: payload.height || imgHeight,
        predictionSummary,
        referenceSummary,
        backgroundPredCount: Number(payload.background_pred_count) || 0,
        metrics: payload.metrics || null,
        pilotSummary: payload.pilot_summary || null,
      };

      if ($('he-meta-role')) $('he-meta-role').textContent = 'Önceden hesaplanmış teknik pilot sonucu';

      renderKpiSummary({
        summary: predictionSummary,
        inferenceSeconds: null,
        runModeLabel: 'Önceden Hesaplanmış',
      });
      renderPanNukeResultCard(sampleId, activeResult.tissue, payload.metrics, payload.pilot_summary, {
        drawnPredCount: predictionSummary.totalNuclei,
        backgroundPredCount: activeResult.backgroundPredCount,
        runMode: 'precomputed',
      });
      applyPanNukeView('prediction');
      if ($('he-export-card')) $('he-export-card').hidden = false;
      setStatus(`${sampleId} için önceden hesaplanmış teknik pilot sonucu yüklendi.`);
    } catch (err) {
      if (gen !== sessionGen) return;
      clearResultPanels();
      setStatus(err.message || `Önceden hesaplanmış sonuç yüklenemedi (${sampleId}).`, true);
    } finally {
      setLoadingUi(false);
    }
  }

  // CMU-1-Small-Region önceden hesaplanmış önizleme yüklemesi
  async function loadCmuPreview() {
    if (analyzing) return;
    if (activeSampleController) {
      activeSampleController.abort();
      activeSampleController = null;
    }
    const gen = ++sessionGen;
    loading = true;
    activeSourceMode = 'cmu';
    selectedPanNukeSample = null;
    clearResultPanels();
    syncPanNukeModeButtons();
    setLoadingUi(false);
    if ($('he-workspace')) $('he-workspace').hidden = true;
    setStatus('Yerel CellViT çıktısı ve orijinal CMU-1-Small-Region kesiti yükleniyor…');

    try {
      const metaRes = await fetch(`${apiBase}/he-preview/metadata`, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });

      const metaJson = await metaRes.json().catch(() => ({}));
      if (!metaRes.ok) throw new Error(metaJson.error || 'H&E önizleme metadatası yüklenemedi.');
      if (gen !== sessionGen) return;

      const meta = metaJson.data || {};
      let summary = null;
      const shouldFetchGeoJson = Boolean(meta.has_geojson && meta.urls?.geojson);

      if (shouldFetchGeoJson) {
        const geoRes = await fetch(fullUrl(meta.urls.geojson), {
          credentials: 'include',
          signal: AbortSignal.timeout(20000),
        });
        if (!geoRes.ok) {
          const geoErr = await geoRes.json().catch(() => ({}));
          throw new Error(geoErr.error || GEOJSON_INVALID_MSG);
        }

        let geoData;
        try {
          geoData = await geoRes.json();
        } catch {
          throw new Error(GEOJSON_INVALID_MSG);
        }
        if (gen !== sessionGen) return;

        summary = summarizeHeGeoJson(geoData);
        if (summary.isEmpty) {
          summary = null;
        }
      }

      if (!meta.urls?.original_image && !summary) {
        clearResultPanels();
        setStatus(meta.segmentation_note || 'CMU-1-Small-Region orijinal PNG görüntüsü hazır değil.', false);
        return;
      }

      const imageUrl = fullUrl(meta.urls?.original_image || '/api/he-preview/original.png');
      const imgRes = await fetch(imageUrl, { credentials: 'include', signal: AbortSignal.timeout(25000) });
      if (!imgRes.ok) {
        const imgErr = await imgRes.json().catch(() => ({}));
        throw new Error(imgErr.error || `H&E orijinal PNG görüntüsü yüklenemedi (HTTP ${imgRes.status}).`);
      }

      const imgBlob = await imgRes.blob();
      if (gen !== sessionGen) return;

      const baseImg = $('he-base-img');
      if (!baseImg) throw new Error('H&E görüntü öğesi bulunamadı.');

      revokeActiveImageUrl();
      const loadedImg = await loadImageBlobIntoElement(baseImg, imgBlob);
      if (gen !== sessionGen) {
        URL.revokeObjectURL(loadedImg.objectUrl);
        return;
      }
      activeImageObjectUrl = loadedImg.objectUrl;

      revokeActiveThumbUrl();
      activeThumbObjectUrl = URL.createObjectURL(imgBlob);

      imgWidth = loadedImg.width || Number(meta.width) || 2220;
      imgHeight = loadedImg.height || Number(meta.height) || 2967;
      baseImg.width = imgWidth;
      baseImg.height = imgHeight;
      baseImg.alt = 'CMU-1-Small-Region orijinal H&E doku kesiti';

      const surface = $('he-stage-surface');
      if (surface) { surface.style.aspectRatio = `${imgWidth} / ${imgHeight}`; surface.classList.remove('is-patch'); }

      const hasPrecomputedSummary = Boolean(summary && !summary.isEmpty);
      activeResult = {
        sampleId: meta.sample_id || 'CMU-1-Small-Region',
        tissue: 'Etiketsiz teknik demo',
        dataSource: 'OpenSlide Aperio (CMU-1-Small-Region.svs)',
        model: hasPrecomputedSummary ? 'CellViT-256-x40-AMP (HIPT + PanNuke)' : 'Tam kesit segmentasyonu yok',
        device: hasPrecomputedSummary
          ? `${meta.run?.environment || 'Kayıtlı önizleme'} · batch_size=${meta.run?.batch_size ?? 2} · AMP`
          : 'Salt okunur orijinal kesit önizlemesi',
        runMode: hasPrecomputedSummary ? 'precomputed' : 'original-only',
        runModeLabel: hasPrecomputedSummary ? 'Önceden Hesaplanmış' : 'Sadece Orijinal Kesit',
        inferenceSeconds: null,
        width: imgWidth,
        height: imgHeight,
        hasGeoJson: hasPrecomputedSummary,
        predictionSummary: hasPrecomputedSummary ? summary : null,
        referenceSummary: null,
        backgroundPredCount: 0,
        metrics: null,
        pilotSummary: null,
      };

      renderSelectedInfo({
        id: meta.sample_filename || 'CMU-1-Small-Region.svs',
        dims: `${imgWidth} × ${imgHeight} px`,
        source: hasPrecomputedSummary
          ? 'OpenSlide Aperio · etiketsiz teknik demo'
          : 'OpenSlide Aperio · orijinal kesit (GeoJSON yok)',
        thumbUrl: activeThumbObjectUrl,
      });

      if ($('he-meta-sample')) $('he-meta-sample').textContent = `${meta.sample_filename || 'CMU-1-Small-Region.svs'} (${imgWidth} × ${imgHeight} px)`;
      if ($('he-meta-model')) $('he-meta-model').textContent = activeResult.model;
      if ($('he-meta-env')) $('he-meta-env').textContent = activeResult.device;
      if ($('he-meta-role')) {
        $('he-meta-role').textContent = hasPrecomputedSummary
          ? 'Etiketsiz teknik demo (önceden hesaplanmış yerel dosya)'
          : 'Etiketsiz teknik önizleme (tam kesit GeoJSON mevcut değil)';
      }

      if (hasPrecomputedSummary) {
        updateDistributionContext('cmu');
        contoursVisible = true;
        classVisibility.clear();
        renderContoursSvg(summary);
        renderLegendAndDistribution(summary, { backgroundPredCount: 0 });
        renderPredictionSummary(summary);
        renderKpiSummary({
          summary,
          inferenceSeconds: null,
          runModeLabel: 'Önceden Hesaplanmış',
        });
        if ($('he-export-card')) $('he-export-card').hidden = false;
        setStatus('');
      } else {
        const svg = $('he-contour-svg');
        if (svg) svg.replaceChildren();
        pathByClass.clear();
        classVisibility.clear();
        contoursVisible = false;
        if ($('he-dist-section')) $('he-dist-section').hidden = true;
        hidePredictionSummary();
        if ($('he-result-metrics-card')) $('he-result-metrics-card').hidden = true;
        if ($('he-export-card')) $('he-export-card').hidden = true;
        setStatus(
          meta.segmentation_note ||
            'Orijinal CMU-1-Small-Region kesit önizlemesi yüklendi. Önceden hesaplanmış tam kesit GeoJSON konturu bu kurulumda bulunmadığından segmentasyon katmanı gösterilmemektedir; sahte kontur üretilmez.',
          false
        );
      }

      if ($('he-viewer-empty')) $('he-viewer-empty').hidden = true;
      if ($('he-workspace')) $('he-workspace').hidden = false;
      loaded = true;
      setZoom(1, { resetPan: true });
    } catch (err) {
      if (gen !== sessionGen) return;
      loaded = false;
      clearResultPanels();
      if ($('he-workspace')) $('he-workspace').hidden = true;
      setStatus(err.message || 'H&E önizleme verileri yüklenemedi.', true);
    } finally {
      loading = false;
    }
  }

  // --- Dışa Aktarma Yardımcıları (Mevcut sonucu kullanır, modeli yeniden çalıştırmaz) ---

  function exportHePng() {
    if (!activeResult || !activeResult.predictionSummary) return;
    const baseImg = $('he-base-img');
    if (!baseImg || !baseImg.complete || !baseImg.naturalWidth) return;

    const canvasW = 1040;
    const canvasH = 600;
    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Header
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 20px Segoe UI, sans-serif';
    ctx.fillText(`HücreLab AI · H&E Doku Analizi (${activeResult.sampleId})`, 24, 34);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Segoe UI, sans-serif';
    const timeLabel = activeResult.inferenceSeconds != null
      ? `Çıkarım: ${fmtSec.format(Number(activeResult.inferenceSeconds))} sn`
      : 'Çıkarım: —';
    ctx.fillText(`${activeResult.model} · ${activeResult.runModeLabel} · ${timeLabel}`, 24, 56);

    // Left image panel (fit image preserving aspect ratio)
    const boxX = 24;
    const boxY = 74;
    const boxW = 490;
    const boxH = 490;
    ctx.fillStyle = '#020617';
    ctx.fillRect(boxX, boxY, boxW, boxH);

    const scale = Math.min(boxW / baseImg.naturalWidth, boxH / baseImg.naturalHeight);
    const drawW = baseImg.naturalWidth * scale;
    const drawH = baseImg.naturalHeight * scale;
    const drawX = boxX + (boxW - drawW) / 2;
    const drawY = boxY + (boxH - drawH) / 2;

    ctx.drawImage(baseImg, drawX, drawY, drawW, drawH);

    // Draw prediction contours directly onto canvas in exact image pixel coordinates
    const predSummary = activeResult.predictionSummary;
    ctx.save();
    ctx.translate(drawX, drawY);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.65;
    for (const cls of predSummary.classes) {
      ctx.strokeStyle = cls.colorCss;
      ctx.beginPath();
      for (const poly of cls.polygons) {
        for (const ring of poly) {
          if (!ring || ring.length < 3) continue;
          ctx.moveTo(ring[0][0], ring[0][1]);
          for (let i = 1; i < ring.length; i++) {
            ctx.lineTo(ring[i][0], ring[i][1]);
          }
          ctx.closePath();
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // Right panel: legend & horizontal class distribution chart
    const rx = 540;
    let ry = 94;
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px Segoe UI, sans-serif';
    ctx.fillText('Tahmini Çekirdek Sınıf Dağılımı', rx, ry);
    ry += 22;
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '13px Segoe UI, sans-serif';
    ctx.fillText(`Toplam sınıflandırılmış çekirdek: ${fmtInt.format(predSummary.totalNuclei)}`, rx, ry);
    ry += 28;

    const fiveRows = buildFiveClassRows(predSummary);
    const barMaxW = 460;
    for (const row of fiveRows) {
      // Color dot + label + count/pct
      ctx.fillStyle = row.colorCss;
      ctx.beginPath();
      ctx.arc(rx + 6, ry - 4, 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '13px Segoe UI, sans-serif';
      ctx.fillText(`${row.name} (${row.labelTr})`, rx + 20, ry);

      const valTxt = `${fmtInt.format(row.count)}/${predSummary.totalNuclei} (${predSummary.totalNuclei ? '%' + fmtPct.format(row.sharePct) : '—'})`;
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px Segoe UI, sans-serif';
      ctx.fillText(valTxt, rx + 340, ry);

      ry += 10;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(rx, ry, barMaxW, 12);
      if (row.count > 0) {
        ctx.fillStyle = row.colorCss;
        ctx.fillRect(rx, ry, Math.max(6, (row.sharePct / 100) * barMaxW), 12);
      }
      ry += 34;
    }

    if (activeResult.backgroundPredCount > 0) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '12.5px Segoe UI, sans-serif';
      ctx.fillText(`Arka plan / sınıfsız tahmin (payda dışı): ${fmtInt.format(activeResult.backgroundPredCount)}`, rx, ry);
      ry += 24;
    }

    if (activeResult.metrics) {
      const m = activeResult.metrics;
      ry += 8;
      ctx.fillStyle = '#93c5fd';
      ctx.font = 'bold 13px Segoe UI, sans-serif';
      ctx.fillText('Referansla Karşılaştırma (Seçili Örnek)', rx, ry);
      ry += 20;
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '12.5px Segoe UI, sans-serif';
      ctx.fillText(`Ref: ${m.ref_count} · Tahmin: ${m.pred_count} · TP: ${m.tp} · FP: ${m.fp} · FN: ${m.fn}`, rx, ry);
      ry += 18;
      const f1s = m.f1 != null ? `%${fmtPct2.format(Number(m.f1) * 100)}` : '—';
      const ious = m.mean_matched_iou != null ? Number(m.mean_matched_iou).toFixed(4) : '—';
      ctx.fillText(`Tespit F1: ${f1s} · Ort. Eşleşen IoU: ${ious}`, rx, ry);
      if (m.foreground_dice != null) ctx.fillText(`Piksel Dice: ${m.foreground_dice.toFixed(4)} · IoU: ${m.foreground_iou.toFixed(4)}`, rx, ry + 18);
    }

    ctx.fillStyle = '#64748b';
    ctx.font = '11px Segoe UI, sans-serif';
    ctx.fillText('Araştırma amaçlı model çıktısıdır; tıbbi teşhis sağlamaz.', 24, canvasH - 14);

    const filename = `he-analiz-${activeResult.sampleId}.png`;
    canvas.toBlob(blob => {
      if (blob) {
        triggerBlobDownload(blob, filename);
      }
    }, 'image/png');
  }

  function exportHeCsv() {
    const tbl = buildHeExportTableData(activeResult);
    if (!tbl) return;
    const blob = buildTableCsvBlob(tbl.headers, tbl.rows);
    triggerBlobDownload(blob, `he-analiz-${activeResult.sampleId}.csv`);
  }

  function exportHeXlsx() {
    const tbl = buildHeExportTableData(activeResult);
    if (!tbl) return;
    const blob = buildTableXlsxBlob(
      'HE_Doku_Analizi',
      tbl.headers,
      tbl.rows,
      [16, 30, 28, 18, 18, 26, 12, 12, 16, 18, 12, 18, 18, 14, 16, 22]
    );
    triggerBlobDownload(blob, `he-analiz-${activeResult.sampleId}.xlsx`);
  }

  function resetAll({ force = false } = {}) {
    if (analyzing && !force) return;
    if (activeCatalogController) {
      activeCatalogController.abort();
      activeCatalogController = null;
    }
    if (activeSampleController) {
      activeSampleController.abort();
      activeSampleController = null;
    }
    sessionGen++;
    loaded = false;
    loading = false;
    analyzing = false;
    pannukeCatalogLoading = false;
    activeSourceMode = 'pannuke';
    selectedPanNukeSample = null;
    activePanNukeView = 'prediction';
    clearResultPanels();
    setPickerOpen(false);
    syncPanNukeModeButtons();
    updateDistributionContext('pannuke-prediction');
    revokeActiveImageUrl();
    revokeActiveThumbUrl();
    contoursVisible = true;
    fillEnabled = false;
    contourOpacity = 0.9;
    classVisibility.clear();
    pathByClass.clear();
    setZoom(1, { resetPan: true });
    if ($('he-selected-info')) $('he-selected-info').hidden = true;
    if ($('he-workspace')) $('he-workspace').hidden = true;
    if ($('he-viewer-empty')) $('he-viewer-empty').hidden = false;
    if ($('he-opacity-range')) $('he-opacity-range').value = '90';
    if ($('he-opacity-label')) $('he-opacity-label').textContent = '%90';
    if ($('he-file')) $('he-file').value = '';
    $('he-base-img')?.removeAttribute('src');
    setLoadingUi(false);
    setStatus('');
  }

  function reset() {
    resetAll({ force: true });
    pannukeCatalog = null;
    $('he-picker-sample')?.replaceChildren();
    if ($('he-picker-load')) $('he-picker-load').disabled = true;
  }

  function openPicker(datasetId = pickerDataset) {
    if (datasetId !== pickerDataset) {
      activeCatalogController?.abort(); pannukeCatalogLoading = false; pickerDataset = datasetId; pickerPage = 1;
      if ($('he-picker-dataset')) $('he-picker-dataset').value = datasetId;
    }
    setPickerOpen(true);
    ensurePanNukeCatalog();
  }

  async function selectLocalFile(file) {
    if (analyzing || gpuBusy) return;
    resetAll();
    if (!file || !file.size || file.size > 5 * 1024 * 1024 || !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setStatus('Tek bir PNG/JPEG/WEBP dosyası seçin; en fazla 5 MB ve tam 256×256 piksel.', true); return;
    }
    await selectPanNukeSample({ sample_id: 'kişisel-yükleme', dataset_id: 'upload', localFile: file, tissue: 'Kullanıcı görüntüsü', has_precomputed: false });
  }
  $('he-file')?.addEventListener('change', e => { const file = e.target.files?.[0]; if (file) selectLocalFile(file); });
  const dropzone = $('he-dropzone');
  dropzone?.addEventListener('click', () => { if (!analyzing && !gpuBusy) $('he-file')?.click(); });
  dropzone?.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!analyzing && !gpuBusy) $('he-file')?.click(); } });
  for (const event of ['dragover', 'dragenter']) dropzone?.addEventListener(event, e => { e.preventDefault(); if (!analyzing && !gpuBusy) dropzone.classList.add('is-dragover'); });
  for (const event of ['dragleave', 'drop']) dropzone?.addEventListener(event, e => { e.preventDefault(); dropzone.classList.remove('is-dragover'); });
  dropzone?.addEventListener('drop', e => { if (e.dataTransfer?.files.length === 1) selectLocalFile(e.dataTransfer.files[0]); else if (!analyzing && !gpuBusy) { resetAll(); setStatus('Bir seferde tek dosya seçin.', true); } });

  // Olay dinleyicileri
  $('he-sample-quick')?.addEventListener('click', async () => {
    if (pickerDataset !== 'pannuke') { activeCatalogController?.abort(); pannukeCatalogLoading = false; pickerDataset = 'pannuke'; pickerPage = 1; if ($('he-picker-dataset')) $('he-picker-dataset').value = 'pannuke'; }
    const catalog = await ensurePanNukeCatalog();
    const first = catalog?.samples?.[0];
    if (first) {
      setPickerOpen(false);
      await selectPanNukeSample(first);
    }
  });

  $('he-from-dataset')?.addEventListener('click', () => {
    const picker = $('he-dataset-picker');
    const willOpen = picker ? picker.hidden : true;
    setPickerOpen(willOpen);
    if (willOpen) ensurePanNukeCatalog();
  });

  $('he-picker-dataset')?.addEventListener('change', e => openPicker(e.target.value));
  $('he-picker-tissue')?.addEventListener('change', () => { pickerPage = 1; renderPanNukeGrid(pannukeCatalog?.samples || []); });
  $('he-page-prev')?.addEventListener('click', () => { pickerPage--; renderPanNukeGrid(pannukeCatalog?.samples || []); });
  $('he-page-next')?.addEventListener('click', () => { pickerPage++; renderPanNukeGrid(pannukeCatalog?.samples || []); });
  $('he-picker-close')?.addEventListener('click', () => setPickerOpen(false));
  $('he-back-cmu')?.addEventListener('click', () => {
    setPickerOpen(false);
    loadCmuPreview();
  });
  $('he-analyze-btn')?.addEventListener('click', () => runLiveAnalysis());
  $('he-picker-load')?.addEventListener('click', () => {
    if (analyzing || gpuBusy || pannukeCatalogLoading || pannukeCatalog?.datasetId !== pickerDataset) return;
    const sample = pannukeCatalog?.samples.find(s => s.sample_id === $('he-picker-sample')?.value);
    if (sample) { selectPanNukeSample(sample); setPickerOpen(false); }
  });
  $('he-reset-btn')?.addEventListener('click', () => resetAll());

  $('he-export-png')?.addEventListener('click', () => exportHePng());
  $('he-export-csv')?.addEventListener('click', () => exportHeCsv());
  $('he-export-xlsx')?.addEventListener('click', () => exportHeXlsx());

  document.querySelectorAll('#he-pannuke-mode-tabs button[data-he-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      applyPanNukeView(btn.dataset.heView);
    });
  });

  $('he-toggle-contours')?.addEventListener('click', () => {
    contoursVisible = !contoursVisible;
    syncContourAppearance();
  });

  $('he-toggle-fill')?.addEventListener('click', () => {
    fillEnabled = !fillEnabled;
    syncContourAppearance();
  });

  $('he-opacity-range')?.addEventListener('input', e => {
    const parsed = Number(e.target.value);
    const val = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 90;
    contourOpacity = val / 100;
    if ($('he-opacity-label')) $('he-opacity-label').textContent = `%${val}`;
    syncContourAppearance();
  });

  $('he-zoom-in')?.addEventListener('click', () => setZoom(zoom + 0.5));
  $('he-zoom-out')?.addEventListener('click', () => setZoom(zoom - 0.5));
  $('he-zoom-reset')?.addEventListener('click', () => setZoom(1, { resetPan: true }));

  const viewport = $('he-viewport');
  if (viewport) {
    viewport.addEventListener('wheel', e => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom(zoom + delta);
    }, { passive: false });

    viewport.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      panStartX = panX;
      panStartY = panY;
      viewport.classList.add('is-dragging');
      viewport.setPointerCapture?.(e.pointerId);
    });

    viewport.addEventListener('pointermove', e => {
      if (!dragging) return;
      panX = panStartX + (e.clientX - dragStartX);
      panY = panStartY + (e.clientY - dragStartY);
      applyTransform();
    });

    const endDrag = () => {
      dragging = false;
      viewport.classList.remove('is-dragging');
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
  }

  return {
    onRoute(key) {
      if (key === 'he-preview') {
        const user = typeof getCurrentUser === 'function' ? getCurrentUser() : { id: 1 };
        if (user && !loaded && !loading && !selectedPanNukeSample) {
          loadCmuPreview();
        }
      }
    },
    openSample: selectPanNukeSample,
    openPicker,
    openCmu: loadCmuPreview,
    reset,
  };
}
