export function initCells(api) {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
  const max = 5 * 1024 * 1024;
  let selected = null, previewUrl = null, busy = false;
  const status = (text, error = false) => {
    $('cells-status').hidden = !text;
    $('cells-status').textContent = text;
    $('cells-status').className = 'notice' + (error ? ' error' : '');
  };
  const sync = () => {
    $('cells-submit').disabled = busy || !selected;
    $('cells-file').disabled = busy;
    $('cells-sample').disabled = busy;
  };
  const inputPreview = $('cells-input-preview');
  inputPreview.addEventListener('error', () => {
    if (!selected) return;
    inputPreview.hidden = true;
    status('Tarayıcınız bu dosya biçiminin (ör. TIFF) önizlemesini desteklemiyor; yine de Analiz Et ile PNG segmentasyon sonucunu görebilirsiniz.');
  });
  inputPreview.addEventListener('load', () => {
    inputPreview.hidden = false;
  });
  function select(blob) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    selected = null;
    $('cells-result').hidden = true;
    $('cells-output-preview').removeAttribute('src');
    $('cells-images').hidden = true;
    inputPreview.hidden = false;
    if (!blob) { sync(); return; }
    if (!blob.size || blob.size > max) { status('Dosya boş veya 5 MB sınırını aşıyor.', true); sync(); return; }
    selected = blob;
    previewUrl = URL.createObjectURL(blob);
    inputPreview.src = previewUrl;
    $('cells-output-preview').closest('figure').hidden = true;
    $('cells-images').hidden = false;
    status('Görüntü seçildi. Analiz Et düğmesine basın.');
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
      $('cells-health').textContent = 'Model servisi hazır · ' + d.model + ' · ' + d.device.toUpperCase();
    } catch {
      $('cells-health').textContent = 'Model servisi çalışmıyor; kurulum belgesindeki Python servisini başlatın.';
    }
  }
  async function history() {
    $('history-status').textContent = 'Analizler yükleniyor…';
    $('history-rows').replaceChildren();
    try {
      const rows = await request('/history');
      $('history-status').textContent = rows.length ? rows.length + ' kayıt' : 'Henüz analiz kaydı yok.';
      for (const r of rows) {
        const tr = document.createElement('tr');
        const cells = [
          { text: new Date(r.created_at).toLocaleString('tr-TR') },
          { text: r.model, strong: true },
          { text: r.device, italic: true },
          { text: fmt.format(r.cell_count), strong: true },
          { text: fmt.format(r.inference_seconds) + ' sn' },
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
          } else {
            td.textContent = c.text;
          }
          tr.append(td);
        }
        $('history-rows').append(tr);
      }
    } catch (e) {
      $('history-status').textContent = e.message || 'Geçmiş yüklenemedi.';
    }
  }
  $('cells-file').addEventListener('change', e => select(e.target.files[0]));
  $('cells-sample').addEventListener('click', async () => {
    busy = true; sync();
    try {
      const res = await fetch(new URL('./assets/cell/example.webp', import.meta.url));
      if (!res.ok) throw new Error();
      $('cells-file').value = '';
      select(await res.blob());
    } catch { status('Örnek görüntü yüklenemedi.', true); }
    finally { busy = false; sync(); }
  });
  $('cells-form').addEventListener('submit', async e => {
    e.preventDefault(); if (busy || !selected) return;
    busy = true; sync(); $('cells-result').hidden = true; $('cells-output-preview').closest('figure').hidden = true;
    status('Model analiz ediyor… İlk çalıştırmada ağırlıklar indirilebilir.');
    try {
      const d = await request('/segment', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: selected });
      const url = 'data:image/png;base64,' + d.overlay_png_base64;
      $('cells-output-preview').src = url;
      $('cells-output-preview').closest('figure').hidden = false;
      $('cells-download').href = url;
      $('cells-count').textContent = fmt.format(d.cell_count);
      $('cells-time').textContent = fmt.format(d.inference_seconds) + ' sn';
      $('cells-coverage').textContent = '%' + fmt.format(d.foreground_percent);
      $('cells-area').textContent = fmt.format(d.mean_cell_area_px) + ' px²';
      $('cells-meta').textContent = d.model + ' · ' + d.device + ' · ' + d.width + ' × ' + d.height + ' px';
      $('cells-result').hidden = false;
      status(d.saved ? 'Analiz tamamlandı ve sayısal sonuç kaydedildi.' : 'Analiz tamamlandı; geçmişe kaydedilemedi. Veritabanını kontrol edin.');
      health();
    } catch (err) { status(err.message || 'Analiz başarısız.', true); }
    finally { busy = false; sync(); }
  });
  $('history-refresh').addEventListener('click', history);
  return { onRoute(key) { if (key === 'cells') health(); if (key === 'history') history(); } };
}
