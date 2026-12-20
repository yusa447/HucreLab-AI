import { TISSUE_DATASETS, tissueSample, pageTissueSamples } from './tissue-gallery.js';
import { triggerBlobDownload } from './export-utils.js';

export function initDatasets(apiBase, { getCurrentUser, onAnalyzeSample } = {}) {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const fmtPct = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSec = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const apiOrigin = new URL(apiBase).origin;

  let sessionGen = 0;
  let routeActive = false;
  let listSeq = 0;
  let activeDatasetId = 'bbbc009v1';
  let currentPage = 1;
  const pageSize = 12;
  let lastMeta = { total: 0, page: 1, pageSize, totalPages: 1 };
  let datasetsMeta = [];
  let cachedEvaluation = null, heDatasets = [], pilot = null;
  let searchTimer = null;

  let stripRequest = 0;
  async function loadFilmstrip() {
    const seq = ++stripRequest, gen = sessionGen;
    const cells = ['48hr-001-DIC','48hr-003-DIC','6hr-001-DIC','6hr-002-DIC','6hr-007-DIC'].map(name => ({name:'BBBC · '+name,src:'assets/cell/bbbc009v1/'+name+'-orig.webp'}));
    const responses = await Promise.allSettled(['pannuke','monuseg'].map(id=>requestJson('/he-preview/'+id+'/samples?pageSize=4')));
    if (gen !== sessionGen || seq !== stripRequest || !routeActive) return;
    const tissues = responses.filter(r=>r.status==='fulfilled').flatMap(r=>r.value.data.samples).map(s=>({name:s.dataset_id+' · '+s.sample_id,src:fullUrl(s.urls.image)}));
    const track = $('ds-filmstrip-track'); if (!track) return; track.replaceChildren();
    for (let copy=0; copy<2; copy++) {
      const group=document.createElement('div'); group.className='ds-filmstrip-group';
      if(copy) group.setAttribute('aria-hidden','true');
      for(const slide of [...cells,...tissues]) {
        const card=document.createElement('div'); card.className='ds-filmstrip-item';
        const img=document.createElement('img'); img.crossOrigin='use-credentials'; img.src=slide.src; img.alt=copy?'':slide.name; img.width=56; img.height=56;
        const label=document.createElement('span'); label.textContent=slide.name; card.append(img,label); group.append(card);
      }
      track.append(group);
    }
    track.style.animationPlayState = routeActive ? 'running' : 'paused';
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

  async function loadHeCards() {
    const gen = sessionGen;
    const container = $('ds-he-overview-grid');
    if (!container) return;
    try {
      const payload = await requestJson('/he-preview/datasets');
      if (gen !== sessionGen) return;
      heDatasets = payload.data; updateCollectionOptions(datasetsMeta, heDatasets);
      renderPerformance();
      container.replaceChildren();
      for (const ds of payload.data) {
        const card = document.createElement('article');
        card.className = 'panel ds-overview-card';
        const media = document.createElement('div');
        media.className = 'ds-overview-media';
        if (ds.cover) {
          const img = document.createElement('img');
          img.src = fullUrl(ds.cover);
          img.crossOrigin = 'use-credentials';
          img.alt = `${ds.name} gerçek yerel örneği`;
          img.loading = 'lazy';
          media.append(img);
        }
        const body = document.createElement('div');
        body.className = 'ds-overview-body';
        const eyebrow = document.createElement('p'); eyebrow.className = 'eyebrow'; eyebrow.textContent = `H&E · ${ds.license}`;
        const title = document.createElement('h2'); title.textContent = ds.name;
        const chips = document.createElement('div'); chips.className = 'ds-meta-chips';
        for (const value of [`${ds.count} yerel örnek`, ds.label_type]) {
          const chip = document.createElement('span'); chip.className = 'ds-chip'; chip.textContent = value; chips.append(chip);
        }
        const note = document.createElement('p'); note.className = 'ds-bench-note'; note.textContent = ds.id === 'pannuke' ? 'Çekirdek tespiti ve sınıflandırma örnekleri.' : ds.id === 'monuseg' ? 'Çekirdek tespiti ve segmentasyon örnekleri.' : 'Etiketsiz teknik demo kesiti.';
        const actions = document.createElement('div'); actions.className = 'ds-card-actions';
        const gallery = document.createElement('a'); gallery.href = '#ds-gallery-section'; gallery.className = 'btn-link ds-gallery-link'; gallery.textContent = 'Galeriyi Aç';
        gallery.addEventListener('click', e => {
          e.preventDefault();
          activeDatasetId = ds.id; currentPage = 1; if ($('ds-filter-dataset')) $('ds-filter-dataset').value = ds.id; if ($('ds-filter-split')) $('ds-filter-split').value = ''; if ($('ds-search')) $('ds-search').value = ''; loadSamples(); $('ds-gallery-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        actions.append(gallery);
        for (const [label, href] of [['Resmî Kaynak ↗', ds.official_source], ['Dosya Kaynağı · Hugging Face ↗', ds.download_source]]) {
          if (!href) continue;
          const link = document.createElement('a'); link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
          link.className = 'btn-link secondary-link'; link.textContent = label; actions.append(link);
        }
        body.append(eyebrow, title, chips, note, actions);
        card.append(media, body); container.append(card);
      }
      if ($('ds-he-status')) $('ds-he-status').textContent = '';
    } catch (error) {
      if (gen === sessionGen && $('ds-he-status')) $('ds-he-status').textContent = `Yerel H&E kataloğu yüklenemedi: ${error.message}`;
    }
  }

  function renderSamples(items, meta) {
    lastMeta = meta; currentPage = meta.page;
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
      img.crossOrigin = 'use-credentials';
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
      specs.textContent = s.is_he ? `${s.width} × ${s.height} px · RGB · H&E` : `${s.width} × ${s.height} px · ${s.bit_depth}-bit · ${formatBytes(s.bytes)}`;

      const srcP = document.createElement('p');
      srcP.className = 'ds-sample-source';
      srcP.textContent = `${s.context_label} · ${ds?.license || s.license || 'CC0 1.0'}`;

      const btns = document.createElement('div');
      btns.className = 'ds-sample-actions';

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'secondary ds-mini-btn ds-gallery-inspect';
      viewBtn.textContent = 'Görüntüyü İncele';
      viewBtn.addEventListener('click', () => {
        openModal({
          title: `${s.filename} — Orijinal Görüntü Önizlemesi`,
          subtitle: `${ds?.name || s.dataset_id} · ${s.width} × ${s.height} px · ${s.bit_depth}-bit (${s.mode}) · ${splitLabel(s.split)}`,
          imgUrl: fullUrl(s.urls.preview),
          note: s.bit_depth === 16
            ? 'Önizleme için 16-bit floresan görüntü kontrast gerilerek PNG’ye dönüştürülmüştür; "Analiz Et" ve "İndir" orijinal 16-bit TIFF dosyasını kullanır.'
            : `Kaynak: ${ds?.citation || s.source || 'Broad Bioimage Benchmark Collection'} (${ds?.license || s.license || 'CC0 1.0'}).`,
        });
      });

      const analyzeBtn = document.createElement('button');
      analyzeBtn.type = 'button';
      analyzeBtn.className = 'ds-mini-btn';
      analyzeBtn.textContent = s.dataset_id === 'cmu' ? 'Önizlemeyi Aç' : 'Analiz Et';
      analyzeBtn.addEventListener('click', () => {
        if (s.is_he) { document.dispatchEvent(new CustomEvent('he-open-sample', { detail: s })); return; }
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

      btns.append(viewBtn, analyzeBtn, dlBtn);
      info.append(fname, specs, srcP, btns);
      card.append(thumbWrap, info);
      grid.append(card);
    }
  }

  function updateCollectionOptions(cells, tissues) {
    const select=$('ds-filter-dataset'); if(!select)return;
    for(const option of select.options) {
      const ds=[...cells,...tissues].find(d=>(d.id||d.dataset_id)===option.value);
      const names={bbbc009v1:'BBBC009v1',bbbc039v1:'BBBC039v1',pannuke:'PanNuke',monuseg:'MoNuSeg',cmu:'CMU-1-Small-Region'};
      if(names[option.value]) option.textContent=names[option.value]+' ('+(ds?.count ?? ds?.image_count ?? '—')+')';
    }
  }
  function renderPerformance() {
    const he=$('ds-performance-model')?.value==='cellvit';
    const set=(id,value)=>{if($(id))$(id).textContent=value;};
    const pct=value=>value==null?'Kayıtlı değil':'%'+fmtPct.format(value*100);
    if($('ds-cellpose-tech'))$('ds-cellpose-tech').hidden=he;
    if($('ds-cellvit-tech'))$('ds-cellvit-tech').hidden=!he;
    const labels=he?['Kullanılan Model','Ölçülen Görüntü','Çekirdek Tespiti F1','Eşleşen Maskelerin Ortalama IoU’su','Bulunan ve Doğru Sınıflandırılan Çekirdek']:['Kullanılan Model','Test Edilen Görüntü','Ortalama Dice','Ortalama IoU','Ort. GPU Çıkarım Süresi'];
    ['model','images','score','overlap','final'].forEach((key,i)=>set('ds-perf-label-'+key,labels[i]));
    if($('ds-perf-metrics'))$('ds-perf-metrics').setAttribute('aria-label',he?'CellViT PanNuke teknik pilot metrikleri':'BBBC009v1 değerlendirme metrikleri');
    set('ds-perf-eyebrow',he?'PANNUKE · KAYITLI TEKNİK PİLOT':'BBBC009V1 BAĞIMSIZ DEĞERLENDİRME · GERÇEK DENEY SONUÇLARI');
    set('ds-tech-summary',he?'Teknik Test Sonuçları — CellViT PanNuke Pilotu':'Teknik Test Sonuçları — Cellpose Örnek #9 (Sabit CPU / GPU Referans Testi)');
    if(!he){
      set('ds-perf-note','Bu sonuçlar yalnızca BBBC009v1 (5 DIC görüntü) bağımsız deneyine aittir; canlı donanım durumundan ayrıdır. BBBC039v1 (200 floresan çekirdek) için toplu performans metriği ölçülmemiştir; klinik teşhis iddiası yapılmaz.');
      renderEvaluationSummary(cachedEvaluation);return;
    }
    set('ds-perf-model','CellViT-256-x40-AMP');
    set('ds-perf-images',pilot?pilot.sample_count+' PanNuke pilot örneği':'Kayıtlı değil');
    set('ds-perf-dice',pct(pilot?.detection_f1));
    set('ds-perf-iou',pct(pilot?.mean_matched_iou));
    set('ds-perf-gpu-time',pilot?.end_to_end_correct!=null&&pilot?.end_to_end_total_ref!=null?pilot.end_to_end_correct+'/'+pilot.end_to_end_total_ref+' ('+pct(pilot.end_to_end_ratio)+')':'Kayıtlı değil');
    set('ds-perf-condition','Hazır CellViT-256-x40-AMP modelinin kayıtlı PanNuke teknik pilotudur. Ölçülen pilot örnekleri, bağlı yerel kataloğun tamamını temsil etmez.');
    set('ds-perf-note',pilot?.disclaimer||'Teknik pilot kaydı yüklenemedi; bağımsız test veya klinik başarı iddiası değildir.');
    const lines=[];
    if(pilot)lines.push(pilot.title, 'Ölçülen görüntü: '+pilot.sample_count+' PanNuke pilot örneği',
      'Referans çekirdek: '+pilot.total_ref_nuclei+' · Tahmin çekirdek: '+pilot.total_pred_nuclei,
      'Tespit hassasiyeti: '+pct(pilot.detection_precision)+' · Duyarlılık: '+pct(pilot.detection_recall),
      'Eşleşen maskelerin ortalama IoU’su: '+pct(pilot.mean_matched_iou),
      'Bulunan ve doğru sınıflandırılan çekirdek: '+pilot.end_to_end_correct+'/'+pilot.end_to_end_total_ref+' ('+pct(pilot.end_to_end_ratio)+')');
    lines.push('Bağlı veri setleri (ölçülen pilot görüntü sayısından ayrı):');
    for(const ds of heDatasets)lines.push(ds.id==='pannuke'?'PanNuke: '+ds.count+' örnek':ds.id==='monuseg'?'MoNuSeg: '+ds.count+' örnek · Toplu ölçüm yok':ds.id==='cmu'?'CMU: '+ds.count+' kesit · Etiketsiz teknik örnek':ds.name+': '+ds.count+' örnek');
    if($('ds-he-performance-data'))$('ds-he-performance-data').replaceChildren(...lines.map(line=>{const p=document.createElement('p');p.textContent=line;return p;}));
  }
  async function loadPilot() {
    const gen=sessionGen;try { const data=await requestJson('/he-preview/pannuke/samples?page=1&pageSize=1');if(gen!==sessionGen)return;pilot=data.data.pilot_summary;renderPerformance();}catch{if(gen===sessionGen&&$('ds-he-performance-data'))$('ds-he-performance-data').textContent='Yerel teknik pilot kaydı yüklenemedi.';}
  }
  $('ds-performance-model')?.addEventListener('change',renderPerformance);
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
      cachedEvaluation = d.evaluation;
      renderPerformance();
      updateCollectionOptions(d.datasets || [], heDatasets);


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

    if ($('ds-filter-split')) $('ds-filter-split').disabled = TISSUE_DATASETS.has(dsId);
    $('ds-samples-grid')?.replaceChildren();
    if ($('ds-gallery-status')) $('ds-gallery-status').textContent = 'Veri seti görüntüleri yükleniyor…';
    try {
      let res;
      if (TISSUE_DATASETS.has(dsId)) {
        let samples;
        if (dsId === 'cmu') {
          const m = (await requestJson('/he-preview/metadata')).data;
          samples = [{ sample_id: m.sample_id, dataset_id: 'cmu', original_sample_id: m.sample_filename, width: m.width, height: m.height, tissue: 'Etiketsiz teknik demo', has_reference: false, source: 'OpenSlide Aperio', urls: { image: m.urls.original_image } }];
        } else samples = (await requestJson('/he-preview/' + dsId + '/samples')).data.samples;
        res = pageTissueSamples(samples.map(tissueSample), { query: q, page: currentPage, pageSize });
      } else res = await requestJson(`/datasets/${encodeURIComponent(dsId)}/samples?${params.toString()}`);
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
    routeActive = false; stripRequest++; $('ds-filmstrip-track')?.replaceChildren();
    if (searchTimer) {
      window.clearTimeout(searchTimer);
      searchTimer = null;
    }
    activeDatasetId = 'bbbc009v1';
    currentPage = 1;
    datasetsMeta = []; cachedEvaluation=null; heDatasets=[]; pilot=null;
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
      routeActive = key === 'datasets';
      if (key === 'datasets') {
        loadOverview({ scrollTarget });
        loadHeCards();
        loadFilmstrip();
        loadPilot();
      } else {
        stripRequest++; if ($('ds-filmstrip-track')) $('ds-filmstrip-track').style.animationPlayState = 'paused';
      }
    },
    reset,
  };
}
