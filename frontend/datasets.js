import { triggerBlobDownload } from './export-utils.js';

export function initDatasets(apiBase, { getCurrentUser, onAnalyzeSample } = {}) {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const fmtPct = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSec = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const apiOrigin = new URL(apiBase).origin;

  let sessionGen = 0;
  let listSeq = 0;
  let activeDatasetId = 'bbbc009v1';
  let currentPage = 1;
  const pageSize = 12;
  let lastMeta = { total: 0, page: 1, pageSize, totalPages: 1 };
  let datasetsMeta = [];
  let searchTimer = null;

  // Kayan gerçek veri seti görselleri (ALMS #6 — Veri Setleri sayfasında)
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let sliderItems = [];
  let sliderIdx = 0;
  let sliderPaused = false;
  let sliderTimer = null;

  function stopSlider() {
    if (sliderTimer) {
      window.clearInterval(sliderTimer);
      sliderTimer = null;
    }
  }

  function showDatasetSlide(n) {
    const stage = $('ds-slider-stage');
    const captionEl = $('ds-img-caption');
    if (!stage || !sliderItems.length) return;
    sliderIdx = ((n % sliderItems.length) + sliderItems.length) % sliderItems.length;
    const slides = stage.querySelectorAll('.img-slide');
    slides.forEach((el, i) => {
      const active = i === sliderIdx;
      el.classList.toggle('is-active', active);
      el.hidden = !active;
    });
    if (captionEl) captionEl.textContent = sliderItems[sliderIdx].caption;
  }

  function startSlider() {
    stopSlider();
    if (sliderPaused || reducedMotion.matches || sliderItems.length < 2) return;
    sliderTimer = window.setInterval(() => showDatasetSlide(sliderIdx + 1), 4500);
  }

  function renderDatasetSlider(evalData) {
    const stage = $('ds-slider-stage');
    const captionEl = $('ds-img-caption');
    if (!stage) return;
    stage.replaceChildren();

    const perImage = Array.isArray(evalData?.bbbc009v1?.per_image) ? evalData.bbbc009v1.per_image : [];
    const fallbackImages = [
      { image: '48hr-001-DIC.tif', stem: '48hr-001-DIC', width: 800, height: 600, predicted_cell_count: null, foreground_dice: null },
      { image: '48hr-003-DIC.tif', stem: '48hr-003-DIC', width: 800, height: 600, predicted_cell_count: null, foreground_dice: null },
      { image: '6hr-001-DIC.tif', stem: '6hr-001-DIC', width: 800, height: 600, predicted_cell_count: null, foreground_dice: null },
      { image: '6hr-002-DIC.tif', stem: '6hr-002-DIC', width: 800, height: 600, predicted_cell_count: null, foreground_dice: null },
      { image: '6hr-007-DIC.tif', stem: '6hr-007-DIC', width: 800, height: 600, predicted_cell_count: null, foreground_dice: null },
    ];
    const items = perImage.length >= 5 ? perImage.slice(0, 5) : fallbackImages;
    const totalSlides = items.length * 2;
    sliderItems = [];

    items.forEach((row, idx) => {
      const sampleNo = idx + 1;
      const stem = row.stem || String(row.image || '').replace(/\.[^.]+$/, '');
      const dims = row.width && row.height ? `${row.width}×${row.height} px` : '800×600 px';
      const origSlideNo = idx * 2 + 1;
      const segSlideNo = idx * 2 + 2;

      sliderItems.push({
        url: `assets/cell/bbbc009v1/${encodeURIComponent(stem)}-orig.webp`,
        alt: `${row.image} — Orijinal Görüntü (BBBC009v1)`,
        kind: 'orig',
        badge: 'Orijinal Görüntü',
        filename: row.image,
        orderLabel: `Örnek ${sampleNo} / ${items.length} · Slayt ${origSlideNo} / ${totalSlides}`,
        caption: `${origSlideNo} / ${totalSlides} · Örnek ${sampleNo}/${items.length} · ${row.image} — Orijinal Görüntü (BBBC009v1 DIC · ${dims})`,
      });

      const countStr = row.predicted_cell_count !== null && row.predicted_cell_count !== undefined
        ? `${fmtInt.format(row.predicted_cell_count)} tahmin edilen hücre`
        : 'cpdino-vitb çıktısı';
      const diceStr = row.foreground_dice !== null && row.foreground_dice !== undefined
        ? ` · Dice %${fmtPct.format(Number(row.foreground_dice) * 100)}`
        : '';
      sliderItems.push({
        url: `assets/cell/bbbc009v1/${encodeURIComponent(stem)}-seg.webp`,
        alt: `${row.image} — CellposeDINO Segmentasyon Sonucu`,
        kind: 'seg',
        badge: 'Segmentasyon Sonucu',
        filename: row.image,
        orderLabel: `Örnek ${sampleNo} / ${items.length} · Slayt ${segSlideNo} / ${totalSlides}`,
        caption: `${segSlideNo} / ${totalSlides} · Örnek ${sampleNo}/${items.length} · ${row.image} — Segmentasyon Sonucu (CellposeDINO ViT-B · ${countStr}${diceStr})`,
      });
    });

    for (let i = 0; i < sliderItems.length; i++) {
      const item = sliderItems[i];
      const div = document.createElement('div');
      div.className = 'img-slide' + (i === 0 ? ' is-active' : '');
      div.hidden = i !== 0;

      const head = document.createElement('div');
      head.className = 'ds-slide-head';
      const badge = document.createElement('span');
      badge.className = 'ds-slide-badge' + (item.kind === 'seg' ? ' is-seg' : ' is-orig');
      badge.textContent = item.badge;
      const fname = document.createElement('strong');
      fname.className = 'ds-slide-filename';
      fname.textContent = item.filename;
      const order = document.createElement('span');
      order.className = 'ds-slide-order muted';
      order.textContent = item.orderLabel;
      head.append(badge, fname, order);

      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.alt;
      img.loading = i < 2 ? 'eager' : 'lazy';
      div.append(head, img);
      stage.append(div);
    }
    showDatasetSlide(0);
    startSlider();
  }

  function isSessionStale(gen, expectedUserId) {
    const curId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    return gen !== sessionGen || !expectedUserId || curId !== expectedUserId;
  }

  function fullUrl(path) {
    if (!path) return '';
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    return apiOrigin + path;
  }

  async function requestJson(path) {
    const res = await fetch(apiBase + path, {
      credentials: 'include',
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Veri seti isteği başarısız.');
    return body;
  }

  function formatBytes(b) {
    const n = Number(b || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function splitLabel(s) {
    if (s === 'train') return 'Resmî Train';
    if (s === 'validation') return 'Resmî Validation';
    if (s === 'test') return 'Resmî Test';
    if (s === 'evaluation') return 'Değerlendirme';
    return s || '—';
  }

  function openModal({ title, subtitle, imgUrl, note }) {
    const modal = $('ds-modal');
    if (!modal) return;
    if ($('ds-modal-title')) $('ds-modal-title').textContent = title;
    if ($('ds-modal-subtitle')) $('ds-modal-subtitle').textContent = subtitle;
    if ($('ds-modal-img')) {
      $('ds-modal-img').src = imgUrl;
      $('ds-modal-img').alt = title;
    }
    if ($('ds-modal-note')) $('ds-modal-note').textContent = note || '';
    modal.hidden = false;
    $('ds-modal-close')?.focus();
  }

  function closeModal() {
    const modal = $('ds-modal');
    if (!modal) return;
    modal.hidden = true;
    $('ds-modal-img')?.removeAttribute('src');
  }

  function renderDatasetCards() {
    const container = $('ds-overview-grid');
    if (!container) return;
    container.replaceChildren();

    for (const ds of datasetsMeta) {
      const card = document.createElement('article');
      card.className = 'panel ds-overview-card' + (activeDatasetId === ds.id ? ' is-selected' : '');

      const media = document.createElement('div');
      media.className = 'ds-overview-media';
      if (ds.cover_thumb_url) {
        const img = document.createElement('img');
        img.src = fullUrl(ds.cover_thumb_url);
        img.alt = `${ds.short_name} önizleme görüntüsü`;
        img.loading = 'lazy';
        media.append(img);
      }
      const modPill = document.createElement('span');
      modPill.className = 'home-explore-pill';
      modPill.textContent = ds.microscopy;
      media.append(modPill);

      const body = document.createElement('div');
      body.className = 'ds-overview-body';

      const ey = document.createElement('p');
      ey.className = 'eyebrow';
      ey.textContent = `${ds.short_name} · ${ds.license}`;

      const h3 = document.createElement('h2');
      h3.textContent = ds.name;

      const desc = document.createElement('p');
      desc.className = 'ds-overview-desc';
      desc.textContent = ds.description;

      const metaList = document.createElement('div');
      metaList.className = 'ds-meta-chips';
      const chips = [
        `${fmtInt.format(ds.image_count)} görüntü`,
        `${fmtInt.format(ds.reference_count)} referans`,
        ds.resolution,
        ds.target_type,
      ];
      if (ds.splits && Object.keys(ds.splits).length > 1) {
        const splitText = Object.entries(ds.splits)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' / ');
        chips.push(`Resmî ayrım (${splitText})`);
      }
      for (const c of chips) {
        const sp = document.createElement('span');
        sp.className = 'ds-chip';
        sp.textContent = c;
        metaList.append(sp);
      }

      const benchBox = document.createElement('p');
      benchBox.className = 'ds-bench-note';
      if (ds.benchmark?.measured) {
        benchBox.textContent =
          `Doğrulanmış Bağımsız Değerlendirme (cpdino-vitb): Ort. Dice ${ds.benchmark.mean_foreground_dice} · ` +
          `Ort. IoU ${ds.benchmark.mean_foreground_iou} · Ort. GPU ${ds.benchmark.mean_gpu_inference_seconds} sn.`;
      } else {
        benchBox.textContent = ds.benchmark?.note || 'Bu veri seti için toplu performans metriği ölçülmemiştir.';
      }

      const actions = document.createElement('div');
      actions.className = 'ds-card-actions';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = activeDatasetId === ds.id ? '' : 'secondary';
      openBtn.textContent = activeDatasetId === ds.id ? 'Seçili Veri Seti' : 'Galeriyi Aç';
      openBtn.addEventListener('click', () => {
        activeDatasetId = ds.id;
        if ($('ds-filter-dataset')) $('ds-filter-dataset').value = ds.id;
        if ($('ds-filter-split')) $('ds-filter-split').value = '';
        currentPage = 1;
        renderDatasetCards();
        loadSamples();
        $('ds-gallery-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });

      const srcLink = document.createElement('a');
      srcLink.className = 'btn-link secondary-link';
      srcLink.href = ds.source_url;
      srcLink.target = '_blank';
      srcLink.rel = 'noopener noreferrer';
      srcLink.textContent = 'Resmî Kaynak ↗';

      actions.append(openBtn, srcLink);
      body.append(ey, h3, desc, metaList, benchBox, actions);
      card.append(media, body);
      container.append(card);
    }
  }

  function renderSamples(items, meta) {
    lastMeta = meta;
    const grid = $('ds-samples-grid');
    const emptyEl = $('ds-samples-empty');
    const statusEl = $('ds-gallery-status');
    const pageInfo = $('ds-page-info');
    const prevBtn = $('ds-page-prev');
    const nextBtn = $('ds-page-next');

    if (grid) grid.replaceChildren();
    if (statusEl) {
      statusEl.textContent = meta.total
        ? `Toplam ${fmtInt.format(meta.total)} görüntü · Sayfa ${meta.page} / ${meta.totalPages}`
        : 'Filtreye uygun veri seti görüntüsü bulunamadı.';
    }
    if (pageInfo) {
      pageInfo.textContent = `Sayfa ${meta.page} / ${meta.totalPages} (${fmtInt.format(meta.total)} görüntü)`;
    }
    if (prevBtn) prevBtn.disabled = meta.page <= 1;
    if (nextBtn) nextBtn.disabled = meta.page >= meta.totalPages;

    if (!items.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    const dsLookup = new Map(datasetsMeta.map(d => [d.id, d]));

    for (const s of items) {
      const ds = dsLookup.get(s.dataset_id);
      const card = document.createElement('article');
      card.className = 'ds-sample-card';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'ds-sample-thumb-wrap';
      const img = document.createElement('img');
      img.src = fullUrl(s.urls.thumb);
      img.alt = `${s.filename} (${s.context_label})`;
      img.loading = 'lazy';
      img.decoding = 'async';
      thumbWrap.append(img);

      const badge = document.createElement('span');
      badge.className = 'ds-sample-badge';
      badge.textContent = `${s.dataset_id.toUpperCase()} · ${splitLabel(s.split)}`;
      thumbWrap.append(badge);

      const info = document.createElement('div');
      info.className = 'ds-sample-info';

      const fname = document.createElement('strong');
      fname.className = 'ds-sample-name';
      fname.title = s.filename;
      fname.textContent = s.filename;

      const specs = document.createElement('p');
      specs.className = 'ds-sample-specs';
      specs.textContent = `${s.width} × ${s.height} px · ${s.bit_depth}-bit · ${formatBytes(s.bytes)}`;

      const srcP = document.createElement('p');
      srcP.className = 'ds-sample-source';
      srcP.textContent = `${s.context_label} · ${ds?.license || 'CC0 1.0'}`;

      const btns = document.createElement('div');
      btns.className = 'ds-sample-actions';

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'secondary ds-mini-btn';
      viewBtn.textContent = 'Görüntüyü İncele';
      viewBtn.addEventListener('click', () => {
        openModal({
          title: `${s.filename} — Orijinal Görüntü Önizlemesi`,
          subtitle: `${ds?.name || s.dataset_id} · ${s.width} × ${s.height} px · ${s.bit_depth}-bit (${s.mode}) · ${splitLabel(s.split)}`,
          imgUrl: fullUrl(s.urls.preview),
          note: s.bit_depth === 16
            ? 'Önizleme için 16-bit floresan görüntü kontrast gerilerek PNG’ye dönüştürülmüştür; "Analiz Et" ve "İndir" orijinal 16-bit TIFF dosyasını kullanır.'
            : `Kaynak: ${ds?.citation || 'Broad Bioimage Benchmark Collection'} (${ds?.license || 'CC0 1.0'}).`,
        });
      });

      const refBtn = document.createElement('button');
      refBtn.type = 'button';
      refBtn.className = 'secondary ds-mini-btn';
      refBtn.textContent = 'Referansı Gör';
      refBtn.addEventListener('click', () => {
        openModal({
          title: `${s.ref_filename} — Referans Etiket`,
          subtitle: `${ds?.reference_format || 'Referans'} · ${s.width} × ${s.height} px`,
          imgUrl: fullUrl(s.urls.ref_preview),
          note: s.dataset_id === 'bbbc009v1'
            ? 'BBBC009v1 referansı 1-bit el çizimi ikili kontur TIFF dosyasıdır (mavi dolgu + sarı kontur önizlemesi).'
            : 'BBBC039v1 referansı çekirdek örnek (instance) kodlu PNG maskesidir; görsel inceleme için renklendirilmiştir.',
        });
      });

      const analyzeBtn = document.createElement('button');
      analyzeBtn.type = 'button';
      analyzeBtn.className = 'ds-mini-btn';
      analyzeBtn.textContent = 'Analiz Et';
      analyzeBtn.addEventListener('click', () => {
        if (typeof onAnalyzeSample === 'function') {
          onAnalyzeSample({
            datasetId: s.dataset_id,
            sampleId: s.sample_id,
            filename: s.filename,
            contextLabel: s.context_label,
            bitDepth: s.bit_depth,
            originalUrl: fullUrl(s.urls.original),
            previewUrl: fullUrl(s.urls.preview),
          });
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'secondary ds-mini-btn';
      dlBtn.textContent = 'İndir';
      dlBtn.addEventListener('click', async () => {
        const origText = dlBtn.textContent;
        dlBtn.disabled = true;
        dlBtn.textContent = 'İndiriliyor…';
        try {
          const res = await fetch(fullUrl(s.urls.download), {
            credentials: 'include',
            signal: AbortSignal.timeout(20000),
          });
          if (!res.ok) throw new Error('Dosya indirilemedi.');
          const blob = await res.blob();
          triggerBlobDownload(blob, s.filename);
        } catch (err) {
          if ($('ds-gallery-status')) {
            $('ds-gallery-status').textContent = err.message || 'Dosya indirilemedi.';
          }
        } finally {
          dlBtn.disabled = false;
          dlBtn.textContent = origText;
        }
      });

      btns.append(viewBtn, refBtn, analyzeBtn, dlBtn);
      info.append(fname, specs, srcP, btns);
      card.append(thumbWrap, info);
      grid.append(card);
    }
  }

  function renderEvaluationSummary(evalData) {
    const b = evalData?.bbbc009v1;
    if (!b) {
      if ($('ds-perf-model')) $('ds-perf-model').textContent = 'Kayıt bulunamadı';
      if ($('ds-perf-images')) $('ds-perf-images').textContent = '—';
      if ($('ds-perf-dice')) $('ds-perf-dice').textContent = '—';
      if ($('ds-perf-iou')) $('ds-perf-iou').textContent = '—';
      if ($('ds-perf-gpu-time')) $('ds-perf-gpu-time').textContent = '—';
      return;
    }
    const hasNum = v => v !== null && v !== undefined && Number.isFinite(Number(v));
    if ($('ds-perf-model')) $('ds-perf-model').textContent = b.model_label || b.model_name || 'Ölçüm yok';
    if ($('ds-perf-images')) $('ds-perf-images').textContent = hasNum(b.image_count) ? fmtInt.format(Number(b.image_count)) : 'Ölçüm yok';
    if ($('ds-perf-dice')) $('ds-perf-dice').textContent = hasNum(b.mean_foreground_dice) ? `%${fmtPct.format(Number(b.mean_foreground_dice) * 100)}` : 'Ölçüm yok';
    if ($('ds-perf-iou')) $('ds-perf-iou').textContent = hasNum(b.mean_foreground_iou) ? `%${fmtPct.format(Number(b.mean_foreground_iou) * 100)}` : 'Ölçüm yok';
    if ($('ds-perf-gpu-time')) $('ds-perf-gpu-time').textContent = hasNum(b.mean_gpu_inference_seconds) ? `${fmtSec.format(Number(b.mean_gpu_inference_seconds))} saniye` : 'Ölçüm yok';
    if ($('ds-perf-condition')) {
      const countText = hasNum(b.image_count) ? `${fmtInt.format(Number(b.image_count))} adet ` : '';
      $('ds-perf-condition').textContent =
        `Önceden eğitilmiş, ağırlıkları değiştirilmemiş ${b.model_label || 'CellposeDINO ViT-B'} (${b.model_name || 'cpdino-vitb'}) modelinin ` +
        `${b.dataset_name || 'BBBC009v1'} veri setindeki ${countText}${b.resolution || '800×600'} DIC kırmızı kan hücresi görüntüsü üzerinde ` +
        `${b.device_label || 'GPU'} ile gerçekleştirilen doğrulanmış bağımsız değerlendirme sonuçlarıdır.`;
    }
  }

  async function loadOverview({ scrollTarget = null } = {}) {
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;
    try {
      const res = await requestJson('/datasets');
      if (isSessionStale(gen, expectedUserId)) return;
      const d = res.data;
      const sum = d.summary || {};
      if ($('ds-kpi-datasets')) $('ds-kpi-datasets').textContent = fmtInt.format(sum.dataset_count || 0);
      if ($('ds-kpi-images')) $('ds-kpi-images').textContent = fmtInt.format(sum.image_count || 0);
      if ($('ds-kpi-refs')) $('ds-kpi-refs').textContent = fmtInt.format(sum.reference_count || 0);
      if ($('ds-kpi-modalities')) $('ds-kpi-modalities').textContent = fmtInt.format(sum.microscopy_count || 0);
      renderEvaluationSummary(d.evaluation);
      renderDatasetSlider(d.evaluation);

      datasetsMeta = Array.isArray(d.datasets) ? d.datasets : [];
      if (!d.ready || !datasetsMeta.length) {
        if ($('ds-gallery-status')) {
          $('ds-gallery-status').textContent = 'Veri setleri henüz kurulmamış. scripts/setup-datasets.py betiğini çalıştırın.';
        }
        if (scrollTarget && $(scrollTarget) && !isSessionStale(gen, expectedUserId)) {
          $(scrollTarget).scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      renderDatasetCards();
      await loadSamples();
      if (scrollTarget && $(scrollTarget) && !isSessionStale(gen, expectedUserId)) {
        $(scrollTarget).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (err) {
      if (isSessionStale(gen, expectedUserId)) return;
      if ($('ds-gallery-status')) $('ds-gallery-status').textContent = err.message || 'Veri setleri yüklenemedi.';
    }
  }

  async function loadSamples() {
    const seq = ++listSeq;
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;

    const dsId = ($('ds-filter-dataset')?.value || activeDatasetId || 'bbbc009v1').trim();
    const q = ($('ds-search')?.value || '').trim();
    const split = ($('ds-filter-split')?.value || '').trim();
    const params = new URLSearchParams({
      page: String(currentPage),
      pageSize: String(pageSize),
    });
    if (q) params.set('q', q);
    if (split) params.set('split', split);

    if ($('ds-gallery-status')) $('ds-gallery-status').textContent = 'Veri seti görüntüleri yükleniyor…';
    try {
      const res = await requestJson(`/datasets/${encodeURIComponent(dsId)}/samples?${params.toString()}`);
      if (seq !== listSeq || isSessionStale(gen, expectedUserId)) return;
      renderSamples(Array.isArray(res.data) ? res.data : [], res.meta || { total: 0, page: 1, pageSize, totalPages: 1 });
    } catch (err) {
      if (seq !== listSeq || isSessionStale(gen, expectedUserId)) return;
      if ($('ds-gallery-status')) $('ds-gallery-status').textContent = err.message || 'Görüntüler yüklenemedi.';
    }
  }

  function reset() {
    sessionGen++;
    listSeq++;
    stopSlider();
    sliderItems = [];
    sliderIdx = 0;
    sliderPaused = false;
    if ($('ds-img-toggle')) {
      $('ds-img-toggle').textContent = 'Durdur';
      $('ds-img-toggle').setAttribute('aria-pressed', 'false');
    }
    $('ds-slider-stage')?.replaceChildren();
    if ($('ds-img-caption')) $('ds-img-caption').textContent = '';
    if (searchTimer) {
      window.clearTimeout(searchTimer);
      searchTimer = null;
    }
    activeDatasetId = 'bbbc009v1';
    currentPage = 1;
    datasetsMeta = [];
    closeModal();
    $('ds-overview-grid')?.replaceChildren();
    $('ds-samples-grid')?.replaceChildren();
    if ($('ds-search')) $('ds-search').value = '';
    if ($('ds-filter-dataset')) $('ds-filter-dataset').value = 'bbbc009v1';
    if ($('ds-filter-split')) $('ds-filter-split').value = '';
    if ($('ds-tech-results')) $('ds-tech-results').open = false;
    for (const id of ['ds-perf-model', 'ds-perf-images', 'ds-perf-dice', 'ds-perf-iou', 'ds-perf-gpu-time']) {
      if ($(id)) $(id).textContent = '—';
    }
  }

  // Olay dinleyicileri
  $('ds-filter-dataset')?.addEventListener('change', e => {
    activeDatasetId = e.target.value || 'all';
    currentPage = 1;
    renderDatasetCards();
    loadSamples();
  });

  $('ds-filter-split')?.addEventListener('change', () => {
    currentPage = 1;
    loadSamples();
  });

  $('ds-search')?.addEventListener('input', () => {
    if (searchTimer) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      currentPage = 1;
      loadSamples();
    }, 220);
  });

  $('ds-page-prev')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      loadSamples();
    }
  });

  $('ds-page-next')?.addEventListener('click', () => {
    if (currentPage < lastMeta.totalPages) {
      currentPage++;
      loadSamples();
    }
  });

  $('ds-img-prev')?.addEventListener('click', () => {
    showDatasetSlide(sliderIdx - 1);
    startSlider();
  });

  $('ds-img-next')?.addEventListener('click', () => {
    showDatasetSlide(sliderIdx + 1);
    startSlider();
  });

  $('ds-img-toggle')?.addEventListener('click', () => {
    sliderPaused = !sliderPaused;
    const btn = $('ds-img-toggle');
    if (btn) {
      btn.textContent = sliderPaused ? 'Devam Et' : 'Durdur';
      btn.setAttribute('aria-pressed', String(sliderPaused));
    }
    if (sliderPaused) stopSlider();
    else startSlider();
  });

  $('ds-jump-perf')?.addEventListener('click', () => {
    $('ds-model-performance')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('ds-modal-close')?.addEventListener('click', closeModal);
  $('ds-modal')?.addEventListener('click', e => {
    if (e.target === $('ds-modal')) closeModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('ds-modal') && !$('ds-modal').hidden) {
      closeModal();
    }
  });

  return {
    onRoute(key, { scrollTarget = null } = {}) {
      if (key === 'datasets') {
        loadOverview({ scrollTarget });
      } else {
        stopSlider();
      }
    },
    reset,
  };
}
