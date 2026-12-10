import { buildCsvBlob, buildXlsxBlob, triggerBlobDownload } from './export-utils.js';

export function initCells(api, { getCurrentUser } = {}) {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
  const fmtPct = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const DONUT_CIRC = 2 * Math.PI * 54;
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const max = 5 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/tiff']);
  const ALLOWED_EXT_RE = /\.(png|jpe?g|webp|tiff?)$/i;

  let selected = null;
  let selectedFileName = '';
  let selectedDatasetId = '';
  let selectedSampleId = '';
  let selectedContextLabel = '';
  let previewUrl = null;
  let previewUrlIsObject = false;
  let outputDataUrl = null;
  let lastResult = null;
  let busy = false;
  let analysisSeq = 0;
  let donutRafId = null;
  let donutSnapFn = null;
  let isCellsRoute = false;
  let viewMode = 'side-by-side';
  let zoomLevel = 1;
  let maskOpacity = 100;

  const formatBytes = bytes => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const status = (text, error = false) => {
    const el = $('cells-status');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text;
    el.className = 'notice' + (error ? ' error' : '');
  };

  const setLoading = (active, text = 'CellposeDINO modeli görüntüyü işliyor…') => {
    const box = $('cells-loading');
    const txt = $('cells-loading-text');
    if (box) box.hidden = !active;
    if (txt && active) txt.textContent = text;
  };

  const sync = () => {
    $('cells-submit').disabled = busy || !selected;
    $('cells-file').disabled = busy;
    $('cells-sample').disabled = busy;
    if ($('cells-reset')) $('cells-reset').disabled = busy;
    if ($('cells-dropzone')) $('cells-dropzone').classList.toggle('is-disabled', busy);
  };

  const applyZoom = level => {
    zoomLevel = Math.max(0.5, Math.min(3, Math.round(level * 100) / 100));
    if ($('cells-zoom-label')) $('cells-zoom-label').textContent = `%${Math.round(zoomLevel * 100)}`;
    const viewport = $('cells-viewer-viewport');
    if (viewport) viewport.style.setProperty('--cells-zoom', String(zoomLevel));
  };

  const applyMaskOpacity = pct => {
    maskOpacity = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if ($('cells-opacity-label')) $('cells-opacity-label').textContent = `%${maskOpacity}`;
    if ($('cells-opacity-range')) $('cells-opacity-range').value = String(maskOpacity);
    const viewport = $('cells-viewer-viewport');
    if (viewport) viewport.style.setProperty('--mask-opacity', String(maskOpacity / 100));
  };

  const setCompareSplit = pct => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if ($('cells-compare-stage')) $('cells-compare-stage').style.setProperty('--split', `${clamped}%`);
    if ($('cells-compare-range')) $('cells-compare-range').value = String(clamped);
    if ($('cells-compare-pct')) $('cells-compare-pct').textContent = `%${clamped}`;
  };

  const applyViewMode = mode => {
    const hasResult = Boolean(outputDataUrl);
    viewMode = hasResult ? mode : 'side-by-side';
    document.querySelectorAll('.cells-mode-btn[data-view-mode]').forEach(btn => {
      const active = btn.dataset.viewMode === viewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const sideWrap = $('cells-images');
    const compareWrap = $('cells-compare-wrap');
    const singleWrap = $('cells-single-wrap');
    const singleOverlay = $('cells-single-overlay');

    if (!selected && !hasResult) {
      if (sideWrap) sideWrap.hidden = true;
      if (compareWrap) compareWrap.hidden = true;
      if (singleWrap) singleWrap.hidden = true;
      return;
    }

    if (viewMode === 'side-by-side') {
      if (sideWrap) sideWrap.hidden = false;
      if (compareWrap) compareWrap.hidden = true;
      if (singleWrap) singleWrap.hidden = true;
    } else if (viewMode === 'compare' && hasResult) {
      if (sideWrap) sideWrap.hidden = true;
      if (compareWrap) compareWrap.hidden = false;
      if (singleWrap) singleWrap.hidden = true;
    } else if (viewMode === 'original' && hasResult) {
      if (sideWrap) sideWrap.hidden = true;
      if (compareWrap) compareWrap.hidden = true;
      if (singleWrap) singleWrap.hidden = false;
      if (singleOverlay) singleOverlay.hidden = true;
    } else if (viewMode === 'segmentation' && hasResult) {
      if (sideWrap) sideWrap.hidden = true;
      if (compareWrap) compareWrap.hidden = true;
      if (singleWrap) singleWrap.hidden = false;
      if (singleOverlay) singleOverlay.hidden = false;
    }
  };

  const inputPreview = $('cells-input-preview');
  inputPreview.addEventListener('error', () => {
    if (!selected) return;
    inputPreview.hidden = true;
    if ($('cells-thumb-preview')) $('cells-thumb-preview').hidden = true;
    if ($('cells-output-underlay')) $('cells-output-underlay').hidden = true;
    if ($('cells-file-res')) $('cells-file-res').textContent = 'Önizleme desteklenmiyor (örn. TIFF)';
    status('Tarayıcınız bu dosya biçiminin (ör. TIFF) önizlemesini desteklemiyor; yine de Analiz Et ile PNG segmentasyon sonucunu görebilirsiniz.');
  });
  inputPreview.addEventListener('load', () => {
    inputPreview.hidden = false;
    if ($('cells-thumb-preview')) $('cells-thumb-preview').hidden = false;
    if ($('cells-output-underlay')) $('cells-output-underlay').hidden = false;
    if ($('cells-file-res') && inputPreview.naturalWidth > 0) {
      $('cells-file-res').textContent = `${inputPreview.naturalWidth} × ${inputPreview.naturalHeight} px`;
    }
  });

  function cancelDonutAnim(snap = false) {
    if (donutRafId !== null) {
      window.cancelAnimationFrame(donutRafId);
      donutRafId = null;
    }
    if (snap && typeof donutSnapFn === 'function') {
      donutSnapFn();
    }
    donutSnapFn = null;
  }

  function clearAreaChart() {
    cancelDonutAnim(false);
    if ($('cells-area-empty')) $('cells-area-empty').hidden = false;
    if ($('cells-area-body')) $('cells-area-body').hidden = true;
    const arc = $('cells-donut-arc');
    if (arc) {
      arc.setAttribute('stroke-dasharray', DONUT_CIRC.toFixed(3));
      arc.setAttribute('stroke-dashoffset', DONUT_CIRC.toFixed(3));
      arc.setAttribute('stroke-opacity', '0');
    }
    if ($('cells-donut-pct')) $('cells-donut-pct').textContent = '%0';
    if ($('cells-legend-fg')) $('cells-legend-fg').textContent = '%0';
    if ($('cells-legend-bg')) $('cells-legend-bg').textContent = '%100';
    if ($('cells-legend-count')) $('cells-legend-count').textContent = '0';
    if ($('cells-area-res')) $('cells-area-res').textContent = '—';
    if ($('cells-area-mean')) $('cells-area-mean').textContent = '—';
    if ($('cells-donut-svg')) {
      $('cells-donut-svg').setAttribute('aria-label', 'Görüntü alanı dağılımı: henüz analiz verisi yok.');
    }
  }

  function updateAreaChart(d) {
    cancelDonutAnim(false);
    const fgRaw = Number(d.foreground_percent);
    const fgPct = Number.isFinite(fgRaw) ? Math.max(0, Math.min(100, fgRaw)) : 0;
    const bgPct = Math.max(0, Math.min(100, Math.round((100 - fgPct) * 100) / 100));
    const cellCount = Number.isFinite(Number(d.cell_count)) ? Math.max(0, Math.round(Number(d.cell_count))) : 0;
    const width = Number.isFinite(Number(d.width)) ? Math.round(Number(d.width)) : 0;
    const height = Number.isFinite(Number(d.height)) ? Math.round(Number(d.height)) : 0;
    const meanArea = Number.isFinite(Number(d.mean_cell_area_px)) ? Number(d.mean_cell_area_px) : 0;

    if ($('cells-area-empty')) $('cells-area-empty').hidden = true;
    if ($('cells-area-body')) $('cells-area-body').hidden = false;
    if ($('cells-area-res')) $('cells-area-res').textContent = `${width} × ${height} px`;
    if ($('cells-area-mean')) $('cells-area-mean').textContent = `${fmt.format(meanArea)} px²`;

    const svg = $('cells-donut-svg');
    if (svg) {
      svg.setAttribute(
        'aria-label',
        `Görüntü alanı dağılımı: yüzde ${fmtPct.format(fgPct)} hücre alanı, yüzde ${fmtPct.format(bgPct)} arka plan, ${fmtInt.format(cellCount)} tahmin edilen hücre.`
      );
    }

    const arc = $('cells-donut-arc');
    const donutPctEl = $('cells-donut-pct');
    const legendFgEl = $('cells-legend-fg');
    const legendBgEl = $('cells-legend-bg');
    const legendCountEl = $('cells-legend-count');

    const renderFrame = (curFg, curCount) => {
      const curBg = Math.max(0, Math.min(100, Math.round((100 - curFg) * 100) / 100));
      if (arc) {
        const offset = DONUT_CIRC * (1 - curFg / 100);
        arc.setAttribute('stroke-dasharray', DONUT_CIRC.toFixed(3));
        arc.setAttribute('stroke-dashoffset', Math.max(0, offset).toFixed(3));
        arc.setAttribute('stroke-opacity', curFg > 0 ? '1' : '0');
      }
      if (donutPctEl) donutPctEl.textContent = `%${fmtPct.format(curFg)}`;
      if (legendFgEl) legendFgEl.textContent = `%${fmtPct.format(curFg)}`;
      if (legendBgEl) legendBgEl.textContent = `%${fmtPct.format(curBg)}`;
      if (legendCountEl) legendCountEl.textContent = fmtInt.format(Math.round(curCount));
    };

    const snapFinal = () => renderFrame(fgPct, cellCount);
    donutSnapFn = snapFinal;

    if (reducedMotionQuery.matches || document.hidden || !isCellsRoute) {
      snapFinal();
      donutSnapFn = null;
      return;
    }

    const durationMs = 480;
    const start = performance.now();
    const step = now => {
      if (reducedMotionQuery.matches || document.hidden || !isCellsRoute) {
        donutRafId = null;
        snapFinal();
        donutSnapFn = null;
        return;
      }
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      renderFrame(fgPct * eased, cellCount * eased);
      if (p < 1) {
        donutRafId = window.requestAnimationFrame(step);
      } else {
        donutRafId = null;
        snapFinal();
        donutSnapFn = null;
      }
    };
    donutRafId = window.requestAnimationFrame(step);
  }

  function clearOutputs() {
    clearAreaChart();
    outputDataUrl = null;
    lastResult = null;
    $('cells-result').hidden = true;
    $('cells-download')?.removeAttribute('href');
    $('cells-output-preview').removeAttribute('src');
    if ($('cells-output-underlay')) $('cells-output-underlay').removeAttribute('src');
    if ($('cells-compare-base')) $('cells-compare-base').removeAttribute('src');
    if ($('cells-compare-overlay')) $('cells-compare-overlay').removeAttribute('src');
    if ($('cells-single-base')) $('cells-single-base').removeAttribute('src');
    if ($('cells-single-overlay')) $('cells-single-overlay').removeAttribute('src');
    $('cells-output-preview').closest('figure').hidden = true;
    if ($('cells-viewer-toolbar')) $('cells-viewer-toolbar').hidden = true;
    applyZoom(1);
    applyMaskOpacity(100);
    setCompareSplit(50);
  }

  function resetAll({ force = false } = {}) {
    if (busy && !force) return;
    analysisSeq++;
    sampleLoadSeq++;
    pickerSeq++;
    if (sampleLoadAbort) {
      sampleLoadAbort.abort();
      sampleLoadAbort = null;
    }
    if (force) {
      busy = false;
      setLoading(false);
    }
    if ($('cells-dataset-picker')) $('cells-dataset-picker').hidden = true;
    $('cells-from-dataset')?.setAttribute('aria-expanded', 'false');
    if (previewUrl && previewUrlIsObject) {
      URL.revokeObjectURL(previewUrl);
    }
    previewUrl = null;
    previewUrlIsObject = false;
    selected = null;
    selectedFileName = '';
    selectedDatasetId = '';
    selectedSampleId = '';
    selectedContextLabel = '';
    if ($('cells-dataset-badge')) $('cells-dataset-badge').hidden = true;
    $('cells-file').value = '';
    if ($('cells-analysis-name')) $('cells-analysis-name').value = '';
    if ($('cells-researcher-notes')) $('cells-researcher-notes').value = '';
    inputPreview.removeAttribute('src');
    if ($('cells-thumb-preview')) $('cells-thumb-preview').removeAttribute('src');
    if ($('cells-file-info')) $('cells-file-info').hidden = true;
    if ($('cells-viewer-empty')) $('cells-viewer-empty').hidden = false;
    clearOutputs();
    applyViewMode('side-by-side');
    status('');
    sync();
  }

  function select(blob, explicitName = '', datasetInfo = null) {
    if (previewUrl && previewUrlIsObject) {
      URL.revokeObjectURL(previewUrl);
    }
    previewUrl = null;
    previewUrlIsObject = false;
    selected = null;
    selectedFileName = '';
    selectedDatasetId = '';
    selectedSampleId = '';
    selectedContextLabel = '';
    if ($('cells-dataset-badge')) $('cells-dataset-badge').hidden = true;
    clearOutputs();
    inputPreview.hidden = false;
    if (!blob) {
      if ($('cells-file-info')) $('cells-file-info').hidden = true;
      if ($('cells-viewer-empty')) $('cells-viewer-empty').hidden = false;
      applyViewMode('side-by-side');
      sync();
      return;
    }
    const name = explicitName || blob.name || 'mikroskop-goruntusu';
    const typeOk = blob.type ? ALLOWED_TYPES.has(blob.type) : ALLOWED_EXT_RE.test(name);
    if (!typeOk) {
      status('Yalnızca PNG, JPEG, WEBP veya tek kare TIFF dosyaları desteklenir.', true);
      sync();
      return;
    }
    if (!blob.size || blob.size > max) {
      status('Dosya boş veya 5 MB sınırını aşıyor.', true);
      sync();
      return;
    }

    selected = blob;
    selectedFileName = name;
    if (datasetInfo?.previewBlobUrl) {
      previewUrl = datasetInfo.previewBlobUrl;
      previewUrlIsObject = true;
    } else {
      previewUrl = URL.createObjectURL(blob);
      previewUrlIsObject = true;
    }
    if (datasetInfo) {
      selectedDatasetId = datasetInfo.datasetId || '';
      selectedSampleId = datasetInfo.sampleId || '';
      selectedContextLabel = datasetInfo.contextLabel || '';
      if ($('cells-dataset-badge') && selectedDatasetId) {
        $('cells-dataset-badge').textContent =
          `Veri Seti Kaynağı: ${selectedDatasetId.toUpperCase()} · ${selectedSampleId}` +
          (selectedContextLabel ? ` (${selectedContextLabel})` : '') +
          (datasetInfo.bitDepth === 16
            ? ' · Orijinal 16-bit TIFF gönderilir; temel baseline RGB dönüşümü 255 üstü değerleri kırpar (önizleme kontrast gerilerek gösterilir).'
            : '');
        $('cells-dataset-badge').hidden = false;
      }
    }
    inputPreview.src = previewUrl;
    if ($('cells-thumb-preview')) {
      $('cells-thumb-preview').hidden = false;
      $('cells-thumb-preview').src = previewUrl;
    }
    if ($('cells-file-name')) $('cells-file-name').textContent = name;
    if ($('cells-file-size')) $('cells-file-size').textContent = formatBytes(blob.size);
    if ($('cells-file-res')) $('cells-file-res').textContent = 'Çözünürlük okunuyor…';
    if ($('cells-file-info')) $('cells-file-info').hidden = false;
    if ($('cells-viewer-empty')) $('cells-viewer-empty').hidden = true;
    applyViewMode('side-by-side');
    status('Görüntü seçildi. İsterseniz analiz adı/notu ekleyip Analiz Et düğmesine basın.');
    sync();
  }

  async function request(path, options = {}) {
    let res;
    try {
      res = await fetch(api + '/cells' + path, {
        credentials: 'include',
        ...options,
        signal: AbortSignal.timeout(options.method === 'POST' ? 185000 : 10000),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new Error('İstek zaman aşımına uğradı. Model servisini ve donanım yükünü kontrol edip tekrar deneyin.');
      }
      throw new Error('API bağlantısı kurulamadı. Yerel Node.js sunucusunun çalıştığını kontrol edin.');
    }
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error('Sunucudan geçersiz yanıt alındı.');
    }
    if (!res.ok) throw new Error(body.error || 'İstek başarısız.');
    return body.data;
  }

  async function health() {
    try {
      const d = await request('/health');
      const hwLabel = d.gpu_name ? `${d.gpu_name}` : String(d.device || 'cpu').toUpperCase();
      $('cells-health').textContent = `Model servisi hazır · ${d.model} · ${hwLabel}`;
    } catch {
      $('cells-health').textContent = 'Model servisi çalışmıyor; kurulum belgesindeki Python servisini başlatın.';
    }
  }

  // Sürükle-bırak alanı
  const dropzone = $('cells-dropzone');
  if (dropzone) {
    ['dragenter', 'dragover'].forEach(ev => {
      dropzone.addEventListener(ev, e => {
        e.preventDefault();
        if (!busy) dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(ev => {
      dropzone.addEventListener(ev, () => dropzone.classList.remove('is-dragover'));
    });
    dropzone.addEventListener('drop', e => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      if (busy) return;
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        $('cells-file').value = '';
        select(file, file.name);
      }
    });
  }

  $('cells-file').addEventListener('change', e => {
    const file = e.target.files?.[0] || null;
    select(file, file?.name || '');
  });

  $('cells-sample').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    sync();
    try {
      const res = await fetch(new URL('./assets/cell/example.webp', import.meta.url));
      if (!res.ok) throw new Error();
      $('cells-file').value = '';
      select(await res.blob(), 'example.webp');
    } catch {
      status('Örnek görüntü yüklenemedi.', true);
    } finally {
      busy = false;
      sync();
    }
  });

  $('cells-reset')?.addEventListener('click', () => resetAll());

  // Görüntüleyici kontrolleri (mod, zoom, tam ekran, şeffaflık, karşılaştırma kaydırıcısı)
  document.querySelectorAll('.cells-mode-btn[data-view-mode]').forEach(btn => {
    btn.addEventListener('click', () => applyViewMode(btn.dataset.viewMode));
  });
  $('cells-zoom-in')?.addEventListener('click', () => applyZoom(zoomLevel + 0.25));
  $('cells-zoom-out')?.addEventListener('click', () => applyZoom(zoomLevel - 0.25));
  $('cells-zoom-reset')?.addEventListener('click', () => applyZoom(1));
  $('cells-fullscreen')?.addEventListener('click', () => {
    const card = $('cells-viewer-card');
    if (!card) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      card.requestFullscreen?.().catch(() => {});
    }
  });
  $('cells-opacity-range')?.addEventListener('input', e => applyMaskOpacity(e.target.value));
  $('cells-compare-range')?.addEventListener('input', e => setCompareSplit(e.target.value));

  const cmpStage = $('cells-compare-stage');
  if (cmpStage) {
    let dragging = false;
    const moveSplit = clientX => {
      const rect = cmpStage.getBoundingClientRect();
      if (!rect.width) return;
      setCompareSplit(((clientX - rect.left) / rect.width) * 100);
    };
    cmpStage.addEventListener('pointerdown', e => {
      dragging = true;
      cmpStage.setPointerCapture?.(e.pointerId);
      moveSplit(e.clientX);
    });
    cmpStage.addEventListener('pointermove', e => {
      if (dragging) moveSplit(e.clientX);
    });
    const stopDrag = e => {
      if (!dragging) return;
      dragging = false;
      if (cmpStage.hasPointerCapture?.(e.pointerId)) cmpStage.releasePointerCapture(e.pointerId);
    };
    cmpStage.addEventListener('pointerup', stopDrag);
    cmpStage.addEventListener('pointercancel', stopDrag);
  }

  // Analiz gönderimi (yinelenen istek engelli, sahte yüzde yok)
  $('cells-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || !selected) return;
    const seq = ++analysisSeq;
    busy = true;
    sync();
    clearOutputs();
    setLoading(true, 'CellposeDINO modeli görüntüyü işliyor…');
    status('Model analiz ediyor… İlk çalıştırmada model belleğe yüklenebilir.');
    try {
      const analysisName = ($('cells-analysis-name')?.value || '').trim();
      const researcherNotes = ($('cells-researcher-notes')?.value || '').trim();
      const headers = { 'Content-Type': 'application/octet-stream' };
      if (analysisName) headers['X-Analysis-Name'] = encodeURIComponent(analysisName);
      if (researcherNotes) headers['X-Researcher-Notes'] = encodeURIComponent(researcherNotes);
      if (selectedDatasetId) headers['X-Dataset-Id'] = encodeURIComponent(selectedDatasetId);
      if (selectedSampleId) headers['X-Sample-Id'] = encodeURIComponent(selectedSampleId);

      const d = await request('/segment', { method: 'POST', headers, body: selected });
      if (seq !== analysisSeq) return;
      const url = 'data:image/png;base64,' + d.overlay_png_base64;
      outputDataUrl = url;

      $('cells-output-preview').src = url;
      if ($('cells-output-underlay') && previewUrl) $('cells-output-underlay').src = previewUrl;
      if ($('cells-compare-stage') && d.width > 0 && d.height > 0) {
        $('cells-compare-stage').style.aspectRatio = `${d.width} / ${d.height}`;
      }
      if ($('cells-compare-base') && previewUrl) $('cells-compare-base').src = previewUrl;
      if ($('cells-compare-overlay')) $('cells-compare-overlay').src = url;
      if ($('cells-single-base') && previewUrl) $('cells-single-base').src = previewUrl;
      if ($('cells-single-overlay')) $('cells-single-overlay').src = url;

      $('cells-output-preview').closest('figure').hidden = false;
      if ($('cells-viewer-toolbar')) $('cells-viewer-toolbar').hidden = false;
      $('cells-download').href = url;

      $('cells-count').textContent = fmt.format(d.cell_count);
      $('cells-time').textContent = fmt.format(d.inference_seconds) + ' sn';
      $('cells-coverage').textContent = '%' + fmt.format(d.foreground_percent);
      $('cells-area').textContent = fmt.format(d.mean_cell_area_px) + ' px²';
      const ctxTag = selectedDatasetId === 'bbbc039v1' ? ' · Çekirdek Segmentasyonu (BBBC039v1)' : (selectedDatasetId ? ` · ${selectedDatasetId.toUpperCase()}` : '');
      $('cells-meta').textContent =
        (d.analiz_adi ? d.analiz_adi + ' · ' : '') + d.model + ' · ' + d.device + ' · ' + d.width + ' × ' + d.height + ' px' + ctxTag;
      $('cells-result').hidden = false;
      updateAreaChart(d);

      // Dışa aktarma için mevcut gerçek analiz kaydını bellekte tut (yeni API/DB isteği yapılmaz)
      lastResult = {
        id: d.id ?? null,
        analiz_adi: d.analiz_adi || analysisName || '',
        analiz_tarihi: d.created_at ? new Date(d.created_at).toLocaleString('tr-TR') : '',
        dosya_adi: selectedFileName || '',
        model: d.model,
        cihaz: d.device,
        hucre_sayisi: Number(d.cell_count),
        cikarim_suresi_sn: Number(d.inference_seconds),
        kaplama_orani_yuzde: Number(d.foreground_percent),
        ortalama_hucre_alani_px: Number(d.mean_cell_area_px),
        genislik: Number(d.width),
        yukseklik: Number(d.height),
        arastirmaci_notlari: d.arastirmaci_notlari || researcherNotes || '',
      };

      const baseSlug = d.id ? `hucrelab-analiz-${d.id}` : 'hucrelab-analiz';
      $('cells-download').download = `${baseSlug}.png`;

      applyMaskOpacity(100);
      applyZoom(1);
      applyViewMode('side-by-side');

      status(d.saved ? 'Analiz tamamlandı ve sayısal sonuç kaydedildi.' : 'Analiz tamamlandı; geçmişe kaydedilemedi. Veritabanını kontrol edin.');
      health();
    } catch (err) {
      if (seq !== analysisSeq) return;
      status(err.message || 'Analiz başarısız.', true);
    } finally {
      if (seq === analysisSeq) {
        busy = false;
        setLoading(false);
        sync();
      }
    }
  });

  // CSV ve XLSX dışa aktarma (mevcut sonuçtan üretir; modeli tekrar çalıştırmaz, DB'ye yazmaz)
  $('cells-export-csv')?.addEventListener('click', () => {
    if (!lastResult) return;
    const slug = lastResult.id ? `hucrelab-analiz-${lastResult.id}` : 'hucrelab-analiz';
    triggerBlobDownload(buildCsvBlob(lastResult), `${slug}.csv`);
  });

  $('cells-export-xlsx')?.addEventListener('click', () => {
    if (!lastResult) return;
    const slug = lastResult.id ? `hucrelab-analiz-${lastResult.id}` : 'hucrelab-analiz';
    triggerBlobDownload(buildXlsxBlob(lastResult), `${slug}.xlsx`);
  });

  let sampleLoadSeq = 0;
  let sampleLoadAbort = null;

  async function loadFromDatasetSample(sample) {
    if (busy || !sample?.originalUrl) return;
    const seq = ++sampleLoadSeq;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (sampleLoadAbort) sampleLoadAbort.abort();
    const ctrl = new AbortController();
    sampleLoadAbort = ctrl;
    const timeoutId = window.setTimeout(() => ctrl.abort(), 15000);
    busy = true;
    sync();
    status(`${sample.datasetId.toUpperCase()} örneği yükleniyor…`);
    try {
      const [origRes, prevRes] = await Promise.all([
        fetch(sample.originalUrl, { credentials: 'include', signal: ctrl.signal }),
        sample.previewUrl
          ? fetch(sample.previewUrl, { credentials: 'include', signal: ctrl.signal }).catch(() => null)
          : Promise.resolve(null),
      ]);
      const curUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
      if (seq !== sampleLoadSeq || (expectedUserId && curUserId !== expectedUserId)) return;
      if (!origRes.ok) throw new Error('Veri seti görüntüsü indirilemedi.');
      const origBlob = await origRes.blob();
      let previewBlobUrl = null;
      if (prevRes && prevRes.ok) {
        previewBlobUrl = URL.createObjectURL(await prevRes.blob());
      }
      const curUserAfter = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
      if (seq !== sampleLoadSeq || (expectedUserId && curUserAfter !== expectedUserId)) {
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        return;
      }
      $('cells-file').value = '';
      if ($('cells-analysis-name') && !$('cells-analysis-name').value.trim()) {
        $('cells-analysis-name').value = `${sample.datasetId.toUpperCase()} · ${sample.sampleId}`.slice(0, 120);
      }
      select(origBlob, sample.filename, {
        datasetId: sample.datasetId,
        sampleId: sample.sampleId,
        contextLabel: sample.contextLabel,
        bitDepth: sample.bitDepth,
        previewBlobUrl,
      });
      if ($('cells-dataset-picker')) $('cells-dataset-picker').hidden = true;
      $('cells-from-dataset')?.setAttribute('aria-expanded', 'false');
    } catch (err) {
      if (seq !== sampleLoadSeq || err?.name === 'AbortError') return;
      status(err.message || 'Veri seti görüntüsü yüklenemedi.', true);
    } finally {
      window.clearTimeout(timeoutId);
      if (sampleLoadAbort === ctrl) sampleLoadAbort = null;
      if (seq === sampleLoadSeq) {
        busy = false;
        sync();
      }
    }
  }

  // Hücre Analizi içi "Veri Setinden Seç" hızlı seçicisi
  const apiOrigin = new URL(api).origin;
  let pickerSamples = [];
  let pickerSeq = 0;
  async function populatePickerSamples(dsId) {
    const sel = $('cells-ds-sample-select');
    if (!sel) return;
    const seq = ++pickerSeq;
    sel.replaceChildren();
    const optLoad = document.createElement('option');
    optLoad.value = '';
    optLoad.textContent = 'Yükleniyor…';
    sel.append(optLoad);
    try {
      const res = await fetch(`${api}/datasets/${encodeURIComponent(dsId)}/samples?page=1&pageSize=24`, {
        credentials: 'include',
        signal: AbortSignal.timeout(10000),
      });
      if (seq !== pickerSeq) return;
      if (!res.ok) throw new Error('Örnek listesi alınamadı.');
      const body = await res.json();
      if (seq !== pickerSeq) return;
      pickerSamples = Array.isArray(body.data) ? body.data : [];
      sel.replaceChildren();
      for (const s of pickerSamples) {
        const opt = document.createElement('option');
        opt.value = s.sample_id;
        opt.textContent = `${s.filename} (${s.width}×${s.height}, ${s.bit_depth}-bit)`;
        sel.append(opt);
      }
      const total = Number(body.meta?.total || pickerSamples.length);
      if (total > pickerSamples.length) {
        const optMore = document.createElement('option');
        optMore.value = '';
        optMore.disabled = true;
        optMore.textContent = `— İlk ${pickerSamples.length} / ${total} örnek (tümü için Veri Setleri sayfası) —`;
        sel.append(optMore);
      }
    } catch {
      if (seq !== pickerSeq) return;
      sel.replaceChildren();
      const optErr = document.createElement('option');
      optErr.value = '';
      optErr.textContent = 'Örnekler yüklenemedi';
      sel.append(optErr);
    }
  }

  $('cells-from-dataset')?.addEventListener('click', () => {
    const box = $('cells-dataset-picker');
    if (!box) return;
    const willOpen = box.hidden;
    box.hidden = !willOpen;
    $('cells-from-dataset').setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      populatePickerSamples($('cells-ds-select')?.value || 'bbbc009v1');
    }
  });

  $('cells-ds-select')?.addEventListener('change', e => {
    populatePickerSamples(e.target.value || 'bbbc009v1');
  });

  $('cells-ds-load-btn')?.addEventListener('click', () => {
    const chosenId = $('cells-ds-sample-select')?.value;
    const found = pickerSamples.find(s => s.sample_id === chosenId);
    if (!found) return;
    loadFromDatasetSample({
      datasetId: found.dataset_id,
      sampleId: found.sample_id,
      filename: found.filename,
      contextLabel: found.context_label,
      bitDepth: found.bit_depth,
      originalUrl: apiOrigin + found.urls.original,
      previewUrl: apiOrigin + found.urls.preview,
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelDonutAnim(true);
  });

  return {
    onRoute(key) {
      isCellsRoute = key === 'cells';
      if (isCellsRoute) {
        health();
      } else {
        cancelDonutAnim(true);
      }
    },
    resetAll,
    loadFromDatasetSample,
  };
}
