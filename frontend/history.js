import { triggerBlobDownload } from './export-utils.js';

import { analysisMetrics, isTissueRecord } from './analysis-record.js';

import {datasetSample,renderClassTable,recordExportBlob} from './record-table.js';

const DONUT_CIRC = 2 * Math.PI * 54;
const MISSING_LABEL = 'Kayıtlı değil';

export function initHistory(api, { getCurrentUser } = {}) {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const fmtDec = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
  const fmtPct = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

  let sessionGen = 0;
  let filterGen = 0;
  const currentType=()=>$('hist-type')?.value || 'all';
  let summarySeq = 0;
  let tableSeq = 0;
  let detailSeq = 0;
  let activeRange = '30d';
  let currentPage = 1;
  const pageSize = 10;
  let lastMeta = { total: 0, page: 1, pageSize, totalPages: 1 };
  let currentRows = [];
  const selectedMap = new Map(); // id -> row object (persists across pages)
  let searchDebounce = null;

  function isSessionStale(gen, expectedUserId) {
    const currentId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    return gen !== sessionGen || !expectedUserId || currentId !== expectedUserId;
  }

  async function request(path, options = {}) {
    let res;
    try {
      res = await fetch(api + '/cells' + path, {
        credentials: 'include',
        ...options,
        signal: AbortSignal.timeout(10000),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new Error('İstek zaman aşımına uğradı. Lütfen tekrar deneyin.');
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
    return body;
  }

  function formatDateTr(val) {
    if (!val) return MISSING_LABEL;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? MISSING_LABEL : d.toLocaleString('tr-TR');
  }

  function formatOptionalNum(val, suffix = '', formatter = fmtDec) {
    if (val === null || val === undefined || val === '') return MISSING_LABEL;
    const n = Number(val);
    if (!Number.isFinite(n)) return MISSING_LABEL;
    return `${formatter.format(n)}${suffix}`;
  }

  function formatResolution(r) {
    const w = Number(r?.genislik);
    const h = Number(r?.yukseklik);
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      return `${w} × ${h} px`;
    }
    return MISSING_LABEL;
  }

  function buildFilterQuery({ exportAll = false, pageOverride = null } = {}) {
    const params = new URLSearchParams({type:currentType()});
    const q = ($('hist-search')?.value || '').trim();
    const from = ($('hist-from')?.value || '').trim();
    const to = ($('hist-to')?.value || '').trim();
    const model = ($('hist-model')?.value || '').trim();
    const device = ($('hist-device')?.value || '').trim();
    const sort = ($('hist-sort')?.value || 'date').trim();
    const dir = ($('hist-dir')?.value || 'desc').trim();

    if (q) params.set('q', q);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (model) params.set('model', model);
    if (device) params.set('device', device);
    params.set('sort', sort);
    params.set('dir', dir);
    if (exportAll) {
      params.set('exportAll', '1');
      params.set('page', String(pageOverride || 1));
    } else {
      params.set('page', String(pageOverride || currentPage));
      params.set('pageSize', String(pageSize));
    }
    return params.toString();
  }

  function updateSelectionToolbar() {
    const count = selectedMap.size;
    const compareBtn = $('hist-compare-btn');
    const expSelCsv = $('hist-export-sel-csv');
    const expSelXlsx = $('hist-export-sel-xlsx');
    const selLabel = $('hist-selection-label');

    if (compareBtn) {
      compareBtn.disabled = count !== 2;
      compareBtn.title = count === 2 ? 'Seçilen 2 analizi yan yana karşılaştır' : 'Karşılaştırmak için tam olarak 2 kayıt seçin';
    }
    if (expSelCsv) expSelCsv.disabled = count === 0;
    if (expSelXlsx) expSelXlsx.disabled = count === 0;
    if (selLabel) {
      selLabel.textContent = count === 0
        ? 'Karşılaştırmak için 2 analiz seçin'
        : `${count} kayıt seçildi${count === 2 ? ' · Karşılaştırmaya hazır' : ''}`;
    }
    if (count !== 2 && $('hist-compare-panel')) {
      $('hist-compare-panel').hidden = true;
    }
  }

  // --- SVG Çubuk Grafik (Günlere göre gerçek analiz sayıları) ---
  function renderDailyChart(series, range) {
    const emptyEl = $('hist-chart-empty');
    const wrapEl = $('hist-chart-wrap');
    const svgEl = $('hist-bar-svg');
    if (!emptyEl || !wrapEl || !svgEl) return;

    svgEl.replaceChildren();
    if (!Array.isArray(series) || !series.length) {
      wrapEl.hidden = true;
      emptyEl.hidden = false;
      svgEl.setAttribute('aria-label', 'Seçilen zaman aralığında analiz kaydı bulunmuyor.');
      return;
    }

    emptyEl.hidden = true;
    wrapEl.hidden = false;

    const svgNs = 'http://www.w3.org/2000/svg';
    const padL = 36;
    const padR = 16;
    const padT = 22;
    const padB = 42;
    const n = series.length;
    const W = Math.max(760, padL + padR + n * 12);
    const H = 210;
    svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxVal = Math.max(1, ...series.map(d => d.count));
    const slotW = plotW / n;
    const barW = Math.max(4, Math.min(44, slotW * 0.68));

    // Yatay kılavuz çizgisi (0 ve max)
    for (const frac of [0, 0.5, 1]) {
      const y = padT + plotH * (1 - frac);
      const line = document.createElementNS(svgNs, 'line');
      line.setAttribute('x1', String(padL));
      line.setAttribute('x2', String(W - padR));
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('y2', y.toFixed(1));
      line.setAttribute('stroke', '#dbe6f5');
      line.setAttribute('stroke-width', '1');
      svgEl.append(line);

      const yLbl = document.createElementNS(svgNs, 'text');
      yLbl.setAttribute('x', String(padL - 8));
      yLbl.setAttribute('y', String(y + 4));
      yLbl.setAttribute('text-anchor', 'end');
      yLbl.setAttribute('font-size', '11');
      yLbl.setAttribute('fill', '#5b6f8c');
      yLbl.textContent = String(Math.round(maxVal * frac));
      svgEl.append(yLbl);
    }

    const labelStep = Math.max(1, Math.ceil(n / 8));
    series.forEach((item, idx) => {
      const barH = Math.max(3, (item.count / maxVal) * plotH);
      const x = padL + idx * slotW + (slotW - barW) / 2;
      const y = padT + plotH - barH;

      const rect = document.createElementNS(svgNs, 'rect');
      rect.setAttribute('class', 'hist-bar-rect');
      rect.setAttribute('x', x.toFixed(1));
      rect.setAttribute('y', y.toFixed(1));
      rect.setAttribute('width', barW.toFixed(1));
      rect.setAttribute('height', barH.toFixed(1));
      rect.setAttribute('rx', '5');
      rect.setAttribute('fill', '#2563EB');

      const title = document.createElementNS(svgNs, 'title');
      title.textContent = `${item.date}: ${item.count} analiz`;
      rect.append(title);
      svgEl.append(rect);

      if (n <= 15) {
        const valText = document.createElementNS(svgNs, 'text');
        valText.setAttribute('x', (x + barW / 2).toFixed(1));
        valText.setAttribute('y', (y - 6).toFixed(1));
        valText.setAttribute('text-anchor', 'middle');
        valText.setAttribute('font-size', '11');
        valText.setAttribute('font-weight', '700');
        valText.setAttribute('fill', '#0f2145');
        valText.textContent = String(item.count);
        svgEl.append(valText);
      }

      if (idx % labelStep === 0 || idx === n - 1) {
        const xLbl = document.createElementNS(svgNs, 'text');
        xLbl.setAttribute('x', (x + barW / 2).toFixed(1));
        xLbl.setAttribute('y', String(H - 14));
        xLbl.setAttribute('text-anchor', 'middle');
        xLbl.setAttribute('font-size', '11');
        xLbl.setAttribute('fill', '#4b5e7a');
        xLbl.textContent = item.date.slice(5); // MM-DD
        svgEl.append(xLbl);
      }
    });

    const totalInRange = series.reduce((acc, s) => acc + s.count, 0);
    const rangeName = range === '7d' ? 'son 7 gün' : (range === 'all' ? 'tüm zamanlar' : 'son 30 gün');
    svgEl.setAttribute(
      'aria-label',
      `Günlere göre analiz grafiği (${rangeName}): ${series.length} farklı günde toplam ${totalInRange} analiz.`
    );
  }

  function renderSummary(data) {
    if($('hist-kpi-cells-label'))$('hist-kpi-cells-label').textContent=currentType()==='tissue'?'Toplam Tahmini Çekirdek':currentType()==='cell'?'Toplam Tahmin Edilen Hücre':'Toplam Tahmin Edilen Hücre / Çekirdek';
    const st = data.stats || {};
    if ($('hist-kpi-total')) $('hist-kpi-total').textContent = fmtInt.format(st.totalAnalyses || 0);
    if ($('hist-kpi-cells')) $('hist-kpi-cells').textContent = fmtInt.format(st.totalCells || 0);
    if ($('hist-kpi-avg')) {
      $('hist-kpi-avg').textContent = st.avgInferenceSeconds === null || st.avgInferenceSeconds === undefined
        ? '—'
        : `${fmtDec.format(st.avgInferenceSeconds)} sn`;
    }
    if ($('hist-kpi-min')) {
      $('hist-kpi-min').textContent = st.minInferenceSeconds === null || st.minInferenceSeconds === undefined
        ? '—'
        : `${fmtDec.format(st.minInferenceSeconds)} sn`;
    }

    // Model filtre seçeneklerini koruyarak güncelle
    const modelSel = $('hist-model');
    if (modelSel && Array.isArray(data.models)) {
      const prevVal = modelSel.value;
      modelSel.replaceChildren();
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tüm Modeller';
      modelSel.append(allOpt);
      for (const m of data.models) {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = m;
        modelSel.append(opt);
      }
      if (data.models.includes(prevVal)) {
        modelSel.value = prevVal;
      }
    }

    renderDailyChart(data.dailySeries || [], data.range || activeRange);
  }

  // --- Detay Paneli ---
  function closeDetail() {
    if ($('hist-detail-panel')) $('hist-detail-panel').hidden = true;
  }

  async function openDetail(id) {
    const panel = $('hist-detail-panel');
    const body = $('hist-detail-body');
    if (!panel || !body) return;
    const seq = ++detailSeq;
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    body.replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'muted';
    loading.textContent = 'Analiz detayları yükleniyor…';
    body.append(loading);
    panel.hidden = false;

    try {
      const res = await request('/history/' + id);
      if (seq !== detailSeq || isSessionStale(gen, expectedUserId)) return;
      const r = res.data;
      body.replaceChildren();

      const items = [
        ['Analiz ID', `#${r.id}`],
        ['Analiz Tarihi', formatDateTr(r.olusturulma_tarihi)],
        ['Analiz Adı', r.analiz_adi || MISSING_LABEL],
        ['Veri Seti / Örnek',datasetSample(r)],
        ...analysisMetrics(r,{includeClasses:false}),
        ['Araştırmacı Notları', r.arastirmaci_notlari || MISSING_LABEL],
      ];

      const dl = document.createElement('dl');
      dl.className = 'hist-detail-grid';
      for (const [label, val] of items) {
        const box = document.createElement('div');
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = val;
        box.append(dt, dd);
        dl.append(box);
      }
      body.append(dl); renderClassTable(body,r);
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      if (seq !== detailSeq || isSessionStale(gen, expectedUserId)) return;
      body.replaceChildren();
      const errP = document.createElement('p');
      errP.className = 'notice error';
      errP.textContent = err.message || 'Analiz detayı yüklenemedi.';
      body.append(errP);
    }
  }

  // --- Yan Yana 2 Analiz Karşılaştırma Paneli (SVG Donut Grafik ile) ---
  function buildMiniDonut(fgPercent, tissue = false) {
    if (fgPercent === null || fgPercent === undefined || !Number.isFinite(Number(fgPercent))) {
      const na = document.createElement('div');
      na.className = 'hist-cmp-na';
      na.textContent = `Kaplama oranı: ${MISSING_LABEL}`;
      return na;
    }
    const fg = Math.max(0, Math.min(100, Number(fgPercent)));
    const bg = Math.max(0, Math.min(100, Math.round((100 - fg) * 100) / 100));
    const offset = DONUT_CIRC * (1 - fg / 100);
    const svgNs = 'http://www.w3.org/2000/svg';

    const row = document.createElement('div');
    row.className = 'cells-donut-row';

    const wrap = document.createElement('div');
    wrap.className = 'cells-donut-wrap hist-cmp-donut';

    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('class', 'cells-donut-svg');
    svg.setAttribute('viewBox', '0 0 140 140');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${tissue ? 'Çekirdek' : 'Hücre'} alanı yüzde ${fmtPct.format(fg)}, arka plan yüzde ${fmtPct.format(bg)}`);

    const cBg = document.createElementNS(svgNs, 'circle');
    cBg.setAttribute('cx', '70');
    cBg.setAttribute('cy', '70');
    cBg.setAttribute('r', '54');
    cBg.setAttribute('fill', 'none');
    cBg.setAttribute('stroke', '#CBD5E1');
    cBg.setAttribute('stroke-width', '16');

    const cFg = document.createElementNS(svgNs, 'circle');
    cFg.setAttribute('cx', '70');
    cFg.setAttribute('cy', '70');
    cFg.setAttribute('r', '54');
    cFg.setAttribute('fill', 'none');
    cFg.setAttribute('stroke', '#2563EB');
    cFg.setAttribute('stroke-width', '16');
    cFg.setAttribute('stroke-dasharray', DONUT_CIRC.toFixed(3));
    cFg.setAttribute('stroke-dashoffset', Math.max(0, offset).toFixed(3));
    cFg.setAttribute('stroke-opacity', fg > 0 ? '1' : '0');
    cFg.setAttribute('transform', 'rotate(-90 70 70)');

    svg.append(cBg, cFg);

    const center = document.createElement('div');
    center.className = 'cells-donut-center';
    center.setAttribute('aria-hidden', 'true');
    const pctStrong = document.createElement('strong');
    pctStrong.textContent = `%${fmtPct.format(fg)}`;
    const subSpan = document.createElement('span');
    subSpan.textContent = tissue ? 'Çekirdek alanı' : 'Hücre alanı';
    center.append(pctStrong, subSpan);

    wrap.append(svg, center);

    const legend = document.createElement('ul');
    legend.className = 'cells-area-legend';
    for (const [cls, lbl, val] of [
      ['is-cell', tissue ? 'Çekirdek alanı' : 'Hücre alanı', `%${fmtPct.format(fg)}`],
      ['is-bg', 'Arka plan', `%${fmtPct.format(bg)}`],
    ]) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = `cells-legend-dot ${cls}`;
      dot.setAttribute('aria-hidden', 'true');
      const sp = document.createElement('span');
      sp.textContent = lbl;
      const st = document.createElement('strong');
      st.textContent = val;
      li.append(dot, sp, st);
      legend.append(li);
    }

    row.append(wrap, legend);
    return row;
  }

  function openCompare() {
    if (selectedMap.size !== 2) return;
    const [a, b] = Array.from(selectedMap.values());
    const panel = $('hist-compare-panel');
    const grid = $('hist-compare-grid');
    if (!panel || !grid) return;

    grid.replaceChildren();
    for (const r of [a, b]) {
      const card = document.createElement('article');
      card.className = 'hist-cmp-card';

      const head = document.createElement('div');
      head.className = 'hist-cmp-head';
      const title = document.createElement('h3');
      title.textContent = r.analiz_adi || `Analiz #${r.id}`;
      const dateSpan = document.createElement('span');
      dateSpan.className = 'muted';
      dateSpan.textContent = `#${r.id} · ${formatDateTr(r.olusturulma_tarihi)}`;
      head.append(title, dateSpan);

      const donut = buildMiniDonut(r.on_plan_yuzdesi, isTissueRecord(r));

      const metrics = [
        ...analysisMetrics(r),
      ];

      const dl = document.createElement('dl');
      dl.className = 'hist-cmp-metrics';
      for (const [k, v] of metrics) {
        const rowDiv = document.createElement('div');
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = v;
        rowDiv.append(dt, dd);
        dl.append(rowDiv);
      }

      card.append(head, donut, dl);
      grid.append(card);
    }

    panel.hidden = false;
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // --- Düzenleme Formu ---
  function closeHistoryEdit() {
    const form = $('history-edit-form');
    if (form) form.hidden = true;
  }

  function openHistoryEdit(row) {
    const form = $('history-edit-form');
    if (!form) return;
    $('history-edit-id').value = String(row.id);
    $('history-edit-name').value = row.analiz_adi || '';
    $('history-edit-notes').value = row.arastirmaci_notlari || '';
    form.hidden = false;
    $('history-edit-name').focus();
  }

  function renderTypeHeaders() {
    const head=$('hist-table-head');if(!head)return;
    const tissue=currentType()==='tissue';
    const labels=['Seç','Tarih','Analiz Adı',tissue?'Veri Seti / Örnek':'Araştırmacı Notları','Model','Cihaz',tissue?'Tahmini Çekirdek':currentType()==='all'?'Hücre / Çekirdek':'Hücre',...(tissue?['Çekirdek Kaplama Oranı']:[]),'Çıkarım Süresi','İşlem'];
    head.replaceChildren(...labels.map(label=>{const th=document.createElement('th');th.textContent=label;return th;}));
  }
  function invalidateFilters() {filterGen++;detailSeq++;closeDetail();}
  $('hist-type')?.addEventListener('change',()=>{invalidateFilters();selectedMap.clear();updateSelectionToolbar();currentRows=[];currentPage=1;if($('hist-model'))$('hist-model').value='';renderTypeHeaders();$('history-rows')?.replaceChildren();refreshAll();});
  // --- Tablo ve Sayfalama ---
  function renderTable(rows, meta) {
    currentRows = rows;
    renderTypeHeaders();
    lastMeta = meta;
    const tbody = $('history-rows');
    const statusEl = $('history-status');
    const emptyEl = $('hist-table-empty');
    const wrapEl = $('hist-table-wrap');
    const pageInfo = $('hist-page-info');
    const prevBtn = $('hist-page-prev');
    const nextBtn = $('hist-page-next');
    const expAllCsv = $('hist-export-all-csv');
    const expAllXlsx = $('hist-export-all-xlsx');

    if (tbody) tbody.replaceChildren();
    const hasRows = rows.length > 0;
    if (wrapEl) wrapEl.hidden = !hasRows;
    if (emptyEl) emptyEl.hidden = hasRows;
    if (expAllCsv) expAllCsv.disabled = meta.total === 0;
    if (expAllXlsx) expAllXlsx.disabled = meta.total === 0;

    if (statusEl) {
      statusEl.textContent = meta.total
        ? `Toplam ${fmtInt.format(meta.total)} eşleşen kayıt · Sayfa ${meta.page} / ${meta.totalPages}`
        : 'Filtreye uygun analiz kaydı bulunamadı.';
    }
    if (pageInfo) {
      pageInfo.textContent = `Sayfa ${meta.page} / ${meta.totalPages} (${fmtInt.format(meta.total)} kayıt)`;
    }
    if (prevBtn) prevBtn.disabled = meta.page <= 1;
    if (nextBtn) nextBtn.disabled = meta.page >= meta.totalPages;

    for (const r of rows) {
      // Seçili haritadaki satır bilgisini güncel tut
      if (selectedMap.has(r.id)) {
        selectedMap.set(r.id, r);
      }

      const tr = document.createElement('tr');

      // 1. Checkbox sütunu
      const chkTd = document.createElement('td');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'hist-row-check';
      chk.checked = selectedMap.has(r.id);
      chk.setAttribute('aria-label', `Analiz #${r.id} seç`);
      chk.addEventListener('change', () => {
        if (chk.checked) {
          selectedMap.set(r.id, r);
        } else {
          selectedMap.delete(r.id);
        }
        updateSelectionToolbar();
      });
      chkTd.append(chk);
      tr.append(chkTd);

      const cells = [
        { text: formatDateTr(r.olusturulma_tarihi) },
        { text: r.analiz_adi || '—', strong: Boolean(r.analiz_adi) },
        { text: currentType()==='tissue'?datasetSample(r):(r.arastirmaci_notlari || '—') },
        { text: r.model_adi, strong: true },
        { text: r.cihaz, italic: true },
        { text: fmtInt.format(r.hucre_sayisi), strong: true },
        ...(currentType()==='tissue'?[{text:r.on_plan_yuzdesi==null?'Kayıtlı değil':'%'+fmtPct.format(r.on_plan_yuzdesi)}]:[]),
        { text: `${fmtDec.format(r.cikarim_suresi_sn)} sn`, underline: true },
      ];
      for (const c of cells) {
        const td = document.createElement('td');
        if (c.strong) {
          const s = document.createElement('strong');
          s.textContent = c.text;
          td.append(s);
        } else if (c.italic) {
          const em = document.createElement('em');
          em.textContent = c.text;
          td.append(em);
        } else if (c.underline) {
          const u = document.createElement('u');
          u.textContent = c.text;
          td.append(u);
        } else {
          td.textContent = c.text;
        }
        tr.append(td);
      }

      // İşlem sütunu: Detay + Düzenle
      const actionTd = document.createElement('td');
      actionTd.className = 'hist-action-cell';

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'secondary hist-row-btn';
      detailBtn.textContent = 'Detay';
      detailBtn.addEventListener('click', () => openDetail(r.id));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'secondary hist-row-btn';
      editBtn.textContent = 'Düzenle';
      editBtn.addEventListener('click', () => openHistoryEdit(r));

      actionTd.append(detailBtn, editBtn);
      tr.append(actionTd);
      tbody.append(tr);
    }

    updateSelectionToolbar();
  }

  async function loadSummary() {
    const seq = ++summarySeq;
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;
    try {
      const res = await request(`/history/summary?range=${encodeURIComponent(activeRange)}&type=${currentType()}`);
      if (seq !== summarySeq || isSessionStale(gen, expectedUserId)) return;
      renderSummary(res.data);
    } catch {
      if (seq !== summarySeq || isSessionStale(gen, expectedUserId)) return;
      if ($('hist-kpi-total')) $('hist-kpi-total').textContent = '—';
      if ($('hist-kpi-cells')) $('hist-kpi-cells').textContent = '—';
      if ($('hist-kpi-avg')) $('hist-kpi-avg').textContent = '—';
      if ($('hist-kpi-min')) $('hist-kpi-min').textContent = '—';
    }
  }

  async function loadTable() {
    const seq = ++tableSeq;
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;
    closeHistoryEdit();
    if ($('history-status')) $('history-status').textContent = 'Analizler yükleniyor…';
    try {
      const qs = buildFilterQuery({ exportAll: false });
      const res = await request(`/history?${qs}`);
      if (seq !== tableSeq || isSessionStale(gen, expectedUserId)) return;
      const rows = Array.isArray(res.data) ? res.data : [];
      const meta = res.meta || { total: rows.length, page: 1, pageSize, totalPages: 1 };
      renderTable(rows, meta);
    } catch (err) {
      if (seq !== tableSeq || isSessionStale(gen, expectedUserId)) return;
      if ($('history-rows')) $('history-rows').replaceChildren();
      if ($('history-status')) $('history-status').textContent = err.message || 'Geçmiş yüklenemedi.';
    }
  }

  async function refreshAll() {
    await Promise.all([loadSummary(), loadTable()]);
  }

  async function refreshTableOnly() {
    await loadTable();
  }

  function reset() {
    sessionGen++; filterGen++; if($('hist-type'))$('hist-type').value='all';
    summarySeq++;
    tableSeq++;
    detailSeq++;
    if (searchDebounce) {
      window.clearTimeout(searchDebounce);
      searchDebounce = null;
    }
    activeRange = '30d';
    currentPage = 1;
    currentRows = [];
    selectedMap.clear();
    if ($('hist-search')) $('hist-search').value = '';
    if ($('hist-from')) $('hist-from').value = '';
    if ($('hist-to')) $('hist-to').value = '';
    if ($('hist-model')) $('hist-model').value = '';
    if ($('hist-device')) $('hist-device').value = '';
    if ($('hist-sort')) $('hist-sort').value = 'date';
    if ($('hist-dir')) $('hist-dir').value = 'desc';
    if ($('history-edit-id')) $('history-edit-id').value = '';
    if ($('history-edit-name')) $('history-edit-name').value = '';
    if ($('history-edit-notes')) $('history-edit-notes').value = '';
    if ($('hist-detail-body')) $('hist-detail-body').replaceChildren();
    if ($('hist-compare-grid')) $('hist-compare-grid').replaceChildren();
    if ($('history-rows')) $('history-rows').replaceChildren();
    if ($('hist-bar-svg')) $('hist-bar-svg').replaceChildren();
    if ($('hist-kpi-total')) $('hist-kpi-total').textContent = '—';
    if ($('hist-kpi-cells')) $('hist-kpi-cells').textContent = '—';
    if ($('hist-kpi-avg')) $('hist-kpi-avg').textContent = '—';
    if ($('hist-kpi-min')) $('hist-kpi-min').textContent = '—';
    closeHistoryEdit();
    closeDetail();
    if ($('hist-compare-panel')) $('hist-compare-panel').hidden = true;
    updateSelectionToolbar();
  }

  // --- Olay Dinleyicileri ---
  document.querySelectorAll('.hist-range-btn[data-range]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeRange = btn.dataset.range || '30d';
      document.querySelectorAll('.hist-range-btn[data-range]').forEach(b => {
        const active = b.dataset.range === activeRange;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      loadSummary();
    });
  });

  $('hist-search')?.addEventListener('input', () => {
    invalidateFilters();
    if (searchDebounce) window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(() => {
      currentPage = 1;
      refreshTableOnly();
    }, 220);
  });

  for (const id of ['hist-from', 'hist-to', 'hist-model', 'hist-device', 'hist-sort', 'hist-dir']) {
    $(id)?.addEventListener('change', () => {
      invalidateFilters(); currentPage = 1;
      refreshTableOnly();
    });
  }

  $('hist-clear-filters')?.addEventListener('click', () => {
    invalidateFilters();selectedMap.clear();updateSelectionToolbar();if($('hist-type'))$('hist-type').value='all';
    if ($('hist-search')) $('hist-search').value = '';
    if ($('hist-from')) $('hist-from').value = '';
    if ($('hist-to')) $('hist-to').value = '';
    if ($('hist-model')) $('hist-model').value = '';
    if ($('hist-device')) $('hist-device').value = '';
    if ($('hist-sort')) $('hist-sort').value = 'date';
    if ($('hist-dir')) $('hist-dir').value = 'desc';
    currentPage = 1;
    refreshAll();
  });

  $('history-refresh')?.addEventListener('click', () => refreshAll());
  $('hist-page-prev')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      refreshTableOnly();
    }
  });
  $('hist-page-next')?.addEventListener('click', () => {
    if (currentPage < lastMeta.totalPages) {
      currentPage++;
      refreshTableOnly();
    }
  });

  $('hist-compare-btn')?.addEventListener('click', openCompare);
  $('hist-compare-close')?.addEventListener('click', () => {
    if ($('hist-compare-panel')) $('hist-compare-panel').hidden = true;
  });
  $('hist-detail-close')?.addEventListener('click', closeDetail);

  // Seçilenleri CSV / XLSX indir
  $('hist-export-sel-csv')?.addEventListener('click', () => {
    if (!selectedMap.size) return;
    const records = Array.from(selectedMap.values());
    triggerBlobDownload(recordExportBlob(records,currentType(),'csv'), 'hucrelab-secilen-analizler.csv');
  });
  $('hist-export-sel-xlsx')?.addEventListener('click', () => {
    if (!selectedMap.size) return;
    const records = Array.from(selectedMap.values());
    triggerBlobDownload(recordExportBlob(records,currentType(),'xlsx'), 'hucrelab-secilen-analizler.xlsx');
  });

  // Filtrelenmiş TÜM kayıtları (1000+ kayıt dahil, tüm sayfaları birleştirerek) CSV / XLSX indir
  async function exportAllFiltered(format) {
    const exportGen=filterGen,exportType=currentType(),query=new URLSearchParams(buildFilterQuery({exportAll:true}));
    const statusEl = $('history-status');
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;
    try {
      const allRows = [];
      let page = 1;
      let totalPages = 1;
      do {
        query.set('page',String(page));const qs=query.toString();
        const res = await request(`/history?${qs}`);
        if (isSessionStale(gen, expectedUserId)) return;
        const batch = Array.isArray(res.data) ? res.data : [];
        if(exportGen!==filterGen)return;
        allRows.push(...batch);
        totalPages = Number(res.meta?.totalPages || 1);
        page++;
      } while (page <= totalPages);

      if (!allRows.length) {
        if (statusEl) statusEl.textContent = 'Dışa aktarılacak filtrelenmiş kayıt bulunamadı.';
        return;
      }
      if(exportGen!==filterGen)return;
      const records = allRows;
      if (format === 'xlsx') {
        triggerBlobDownload(recordExportBlob(records,exportType,'xlsx'), 'hucrelab-analiz-gecmisi.xlsx');
      } else {
        triggerBlobDownload(recordExportBlob(records,exportType,'csv'), 'hucrelab-analiz-gecmisi.csv');
      }
    } catch (err) {
      if (isSessionStale(gen, expectedUserId)) return;
      if (statusEl) statusEl.textContent = err.message || 'Dışa aktarma başarısız.';
    }
  }
  $('hist-export-all-csv')?.addEventListener('click', () => exportAllFiltered('csv'));
  $('hist-export-all-xlsx')?.addEventListener('click', () => exportAllFiltered('xlsx'));

  // Düzenleme formu gönderimi
  $('history-edit-cancel')?.addEventListener('click', closeHistoryEdit);
  $('history-edit-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const id = Number($('history-edit-id').value);
    if (!id) return;
    const gen = sessionGen;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if ($('history-status')) $('history-status').textContent = 'Analiz bilgileri güncelleniyor…';
    try {
      const res = await request('/history/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          analiz_adi: $('history-edit-name').value,
          arastirmaci_notlari: $('history-edit-notes').value,
        }),
      });
      if (isSessionStale(gen, expectedUserId)) return;
      if (selectedMap.has(id) && res.data) {
        selectedMap.set(id, res.data);
      }
      closeHistoryEdit();
      await refreshTableOnly();
      if ($('history-status')) $('history-status').textContent = 'Analiz adı ve araştırmacı notları güncellendi.';
    } catch (err) {
      if (isSessionStale(gen, expectedUserId)) return;
      if ($('history-status')) $('history-status').textContent = err.message || 'Güncelleme başarısız.';
    }
  });

  return {
    onRoute(key) {
      if (key === 'history') refreshAll();
    },
    refresh: refreshAll,
    reset,
  };
}
