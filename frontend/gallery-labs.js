export function initGalleryAndLabs(api, { getCurrentUser, isAdmin } = {}) {
  const $ = id => document.getElementById(id);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // 1. Aynı sayfada aşağıya bağlantı (ALMS #23) — hash router'ı bozmadan yumuşak kaydırma
  for (const link of document.querySelectorAll('a[data-scroll-target]')) {
    link.addEventListener('click', e => {
      e.preventDefault();
      const targetId = link.getAttribute('data-scroll-target');
      const target = targetId ? $(targetId) : null;
      if (target) {
        const parentDetails = target.closest('details');
        if (parentDetails && !parentDetails.open) parentDetails.open = true;
        target.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
        target.focus?.({ preventScroll: true });
      }
    });
  }

  // 1b. Responsive resim haritası (ALMS #24): görüntü boyutuna göre <area> koordinatlarını dinamik ölçekle
  const mapImg = $('cellpose-regions-img');
  const mapAreas = Array.from(document.querySelectorAll('map[name="cellpose-regions-map"] area[data-base-coords]'));
  const BASE_MAP_W = 704;
  const BASE_MAP_H = 520;

  function syncResponsiveImageMap() {
    if (!mapImg || !mapAreas.length) return;
    const natW = mapImg.naturalWidth || BASE_MAP_W;
    const natH = mapImg.naturalHeight || BASE_MAP_H;
    const curW = mapImg.clientWidth;
    const curH = mapImg.clientHeight;
    if (!curW || !curH) return;
    const sx = curW / natW;
    const sy = curH / natH;
    for (const area of mapAreas) {
      const base = (area.getAttribute('data-base-coords') || '')
        .split(',')
        .map(v => Number(v.trim()));
      if (base.length !== 4 || base.some(n => !Number.isFinite(n))) continue;
      const scaled = [
        Math.round(base[0] * sx),
        Math.round(base[1] * sy),
        Math.round(base[2] * sx),
        Math.round(base[3] * sy),
      ];
      area.setAttribute('coords', scaled.join(','));
    }
  }

  if (mapImg) {
    mapImg.addEventListener('load', syncResponsiveImageMap);
    window.addEventListener('resize', syncResponsiveImageMap);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => syncResponsiveImageMap());
      ro.observe(mapImg);
    }
    $('home-guide-details')?.addEventListener('toggle', () => {
      if ($('home-guide-details')?.open) {
        window.requestAnimationFrame(syncResponsiveImageMap);
      }
    });
    syncResponsiveImageMap();
  }

  // 1c. Normal kullanıcılara açık salt okunur PostgreSQL Laboratuvar Bilgileri formu (6 veri tipi)
  let userLabs = [];
  let userLabLoadSeq = 0;
  let userLabAbortCtrl = null;
  const userLabSelect = $('user-lab-select');
  const userLabStatus = $('user-lab-status');

  function nextUserLabSignal() {
    if (userLabAbortCtrl) userLabAbortCtrl.abort();
    userLabAbortCtrl = new AbortController();
    return userLabAbortCtrl.signal;
  }

  function isUserSessionStale(gen, expectedUserId) {
    const curId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    return gen !== sessionGen || !expectedUserId || curId !== expectedUserId;
  }

  function setUserLabStatus(text, isError = false) {
    if (!userLabStatus) return;
    userLabStatus.hidden = !text;
    userLabStatus.textContent = text;
    userLabStatus.className = 'notice' + (isError ? ' error' : '');
  }

  function fillUserLabForm(lab) {
    if (!lab) return;
    if ($('user-lab-name')) $('user-lab-name').value = lab.ad || '';
    if ($('user-lab-sample-count')) $('user-lab-sample-count').value = lab.ornek_sayisi ?? 0;
    if ($('user-lab-established-date')) $('user-lab-established-date').value = lab.kurulus_tarihi || '';
    if ($('user-lab-address')) $('user-lab-address').value = lab.adres || '';
    if ($('user-lab-phone')) $('user-lab-phone').value = lab.telefon || '';
    if ($('user-lab-description')) $('user-lab-description').value = lab.aciklama || '';
    const img = $('user-lab-image-preview');
    if (img) {
      img.src = lab.gorsel_url || 'assets/cell/example.webp';
      img.alt = lab.ad || 'Eğitim laboratuvarı görseli';
    }
  }

  async function loadUserLabDirectory() {
    if (!userLabSelect) return;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!expectedUserId) return;

    const gen = sessionGen;
    const seq = ++userLabLoadSeq;
    const signal = AbortSignal.any([nextUserLabSignal(), AbortSignal.timeout(8000)]);
    setUserLabStatus('Eğitim laboratuvarı kayıtları yükleniyor…');
    try {
      const res = await fetch(api + '/labs/directory', { credentials: 'include', signal });
      const body = await res.json();
      if (seq !== userLabLoadSeq || isUserSessionStale(gen, expectedUserId)) return;
      if (!res.ok) throw new Error(body.error || 'Laboratuvar rehberi alınamadı.');
      userLabs = Array.isArray(body.data) ? body.data : [];
      const prevSelected = userLabSelect.value;
      userLabSelect.replaceChildren();
      for (const lab of userLabs) {
        userLabSelect.add(new Option(`${lab.ad} (#${lab.id})`, String(lab.id)));
      }
      if (userLabs.length) {
        const chosen = userLabs.find(l => String(l.id) === prevSelected) || userLabs[0];
        userLabSelect.value = String(chosen.id);
        fillUserLabForm(chosen);
        setUserLabStatus('');
      } else {
        setUserLabStatus('Henüz kayıtlı eğitim laboratuvarı bulunmuyor.');
      }
    } catch (err) {
      if (seq !== userLabLoadSeq || isUserSessionStale(gen, expectedUserId)) return;
      if (err?.name === 'AbortError') return;
      setUserLabStatus(err.message || 'Laboratuvar rehberi yüklenemedi.', true);
    }
  }

  userLabSelect?.addEventListener('change', () => {
    const selected = userLabs.find(l => String(l.id) === userLabSelect.value);
    fillUserLabForm(selected);
  });

  // 2. Yöneticiye özel PostgreSQL çoklu veri tipi araştırma laboratuvarı formu
  let labs = [];
  let sessionGen = 0;
  let loadSeq = 0;
  let labAbortCtrl = null;
  const labSelect = $('lab-select');
  const labStatus = $('lab-form-status');

  function nextLabSignal() {
    if (labAbortCtrl) labAbortCtrl.abort();
    labAbortCtrl = new AbortController();
    return labAbortCtrl.signal;
  }

  function isSessionStale(gen, expectedUserId) {
    const curId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    const adminOk = typeof isAdmin === 'function' ? isAdmin() : false;
    return gen !== sessionGen || !expectedUserId || curId !== expectedUserId || !adminOk;
  }

  function setLabStatus(text, isError = false) {
    if (!labStatus) return;
    labStatus.hidden = !text;
    labStatus.textContent = text;
    labStatus.className = 'notice' + (isError ? ' error' : '');
  }

  function syncLabCardSelection(selectedId) {
    const grid = $('admin-lab-cards');
    if (!grid) return;
    for (const card of grid.querySelectorAll('.admin-lab-card')) {
      const isSelected = card.dataset.labId === String(selectedId);
      card.classList.toggle('is-selected', isSelected);
      card.setAttribute('aria-selected', String(isSelected));
    }
  }

  function renderLabCards(selectedId) {
    const grid = $('admin-lab-cards');
    if (!grid) return;
    grid.replaceChildren();
    for (const lab of labs) {
      const isSelected = String(lab.id) === String(selectedId);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'admin-lab-card' + (isSelected ? ' is-selected' : '');
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', String(isSelected));
      card.dataset.labId = String(lab.id);

      const img = document.createElement('img');
      img.src = lab.gorsel_url || 'assets/cell/example.webp';
      img.alt = lab.ad || 'Laboratuvar';
      img.className = 'admin-lab-card-thumb';

      const body = document.createElement('div');
      body.className = 'admin-lab-card-body';

      const title = document.createElement('strong');
      title.textContent = lab.ad || `Laboratuvar #${lab.id}`;

      const meta = document.createElement('span');
      meta.className = 'admin-lab-card-meta';
      meta.textContent = `${lab.ornek_sayisi ?? 0} örnek · ${lab.kurulus_tarihi || '—'}`;

      const contact = document.createElement('span');
      contact.className = 'admin-lab-card-contact';
      contact.textContent = `${lab.adres || '—'} · ${lab.telefon || '—'}`;

      body.append(title, meta, contact);
      card.append(img, body);
      card.addEventListener('click', () => {
        if (labSelect) labSelect.value = String(lab.id);
        fillLabForm(lab);
        syncLabCardSelection(lab.id);
      });
      grid.append(card);
    }
  }

  function fillLabForm(lab) {
    if (!lab) return;
    if ($('lab-name')) $('lab-name').value = lab.ad || '';
    if ($('lab-sample-count')) $('lab-sample-count').value = lab.ornek_sayisi ?? 0;
    if ($('lab-established-date')) $('lab-established-date').value = lab.kurulus_tarihi || '';
    if ($('lab-address')) $('lab-address').value = lab.adres || '';
    if ($('lab-phone')) $('lab-phone').value = lab.telefon || '';
    if ($('lab-description')) $('lab-description').value = lab.aciklama || '';
    const img = $('lab-image-preview');
    if (img) {
      img.src = lab.gorsel_url || 'assets/cell/example.webp';
      img.alt = lab.ad || 'Laboratuvar görseli';
    }
  }

  async function loadLabs({ scrollTarget = null } = {}) {
    if (!labSelect) return;
    const adminOk = typeof isAdmin === 'function' ? isAdmin() : false;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!adminOk || !expectedUserId) return;

    const gen = sessionGen;
    const seq = ++loadSeq;
    const signal = AbortSignal.any([nextLabSignal(), AbortSignal.timeout(8000)]);
    setLabStatus('Laboratuvar kayıtları yükleniyor…');
    try {
      const res = await fetch(api + '/labs', { credentials: 'include', signal });
      const body = await res.json();
      if (seq !== loadSeq || isSessionStale(gen, expectedUserId)) return;
      if (!res.ok) throw new Error(body.error || 'Laboratuvar kayıtları alınamadı.');
      labs = body.data || [];
      labSelect.replaceChildren();
      for (const lab of labs) {
        labSelect.add(new Option(`${lab.ad} (#${lab.id})`, String(lab.id)));
      }
      if (labs.length) {
        fillLabForm(labs[0]);
        renderLabCards(labs[0].id);
        setLabStatus('');
      } else {
        renderLabCards(null);
        setLabStatus('Henüz laboratuvar kaydı yok.');
      }
      if (scrollTarget && $(scrollTarget)) {
        $(scrollTarget).scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
      }
    } catch (err) {
      if (seq !== loadSeq || isSessionStale(gen, expectedUserId)) return;
      setLabStatus(err.message || 'Laboratuvar verileri yüklenemedi.', true);
    }
  }

  function reset() {
    sessionGen++;
    loadSeq++;
    userLabLoadSeq++;
    if (labAbortCtrl) {
      labAbortCtrl.abort();
      labAbortCtrl = null;
    }
    if (userLabAbortCtrl) {
      userLabAbortCtrl.abort();
      userLabAbortCtrl = null;
    }
    labs = [];
    userLabs = [];
    labSelect?.replaceChildren();
    userLabSelect?.replaceChildren();
    $('admin-lab-cards')?.replaceChildren();
    setLabStatus('');
    setUserLabStatus('');
    if ($('lab-info-form')) $('lab-info-form').reset();
    if ($('user-lab-form')) $('user-lab-form').reset();
    const img = $('lab-image-preview');
    if (img) {
      img.src = 'assets/cell/example.webp';
      img.alt = 'Laboratuvar görseli';
    }
    const userImg = $('user-lab-image-preview');
    if (userImg) {
      userImg.src = 'assets/cell/example.webp';
      userImg.alt = 'Seçili eğitim laboratuvarı görseli';
    }
    if ($('home-guide-details')) $('home-guide-details').open = false;
  }

  labSelect?.addEventListener('change', () => {
    const selected = labs.find(l => String(l.id) === labSelect.value);
    fillLabForm(selected);
    syncLabCardSelection(selected?.id);
  });

  $('lab-info-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const adminOk = typeof isAdmin === 'function' ? isAdmin() : false;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    if (!adminOk || !expectedUserId) return;
    const id = Number(labSelect?.value);
    if (!id) return;
    const gen = sessionGen;
    const signal = AbortSignal.any([nextLabSignal(), AbortSignal.timeout(8000)]);
    setLabStatus('Değişiklikler kaydediliyor…');
    try {
      const res = await fetch(`${api}/labs/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          ad: $('lab-name').value,
          ornek_sayisi: Number($('lab-sample-count').value),
          kurulus_tarihi: $('lab-established-date').value,
          adres: $('lab-address').value,
          telefon: $('lab-phone').value,
          aciklama: $('lab-description').value,
        }),
      });
      const body = await res.json();
      if (isSessionStale(gen, expectedUserId)) return;
      if (!res.ok) throw new Error(body.error || 'Kayıt güncellenemedi.');
      const idxLab = labs.findIndex(l => l.id === id);
      if (idxLab >= 0) labs[idxLab] = body.data;
      const idxUserLab = userLabs.findIndex(l => l.id === id);
      if (idxUserLab >= 0) {
        userLabs[idxUserLab] = body.data;
        if (userLabSelect && String(userLabSelect.value) === String(id)) {
          fillUserLabForm(body.data);
        }
      }
      renderLabCards(id);
      setLabStatus('Laboratuvar kaydı güncellendi.');
    } catch (err) {
      if (isSessionStale(gen, expectedUserId)) return;
      setLabStatus(err.message || 'Güncelleme başarısız.', true);
    }
  });

  return {
    onRoute(key, { scrollTarget = null } = {}) {
      if (key === 'home') {
        loadUserLabDirectory();
        window.requestAnimationFrame(syncResponsiveImageMap);
      }
      if (key === 'admin' && typeof isAdmin === 'function' && isAdmin()) {
        loadLabs({ scrollTarget });
      }
    },
    reset,
  };
}
