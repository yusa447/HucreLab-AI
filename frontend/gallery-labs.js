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
    setLabStatus('Laboratuvar kayıtları PostgreSQL’den yükleniyor…');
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
        setLabStatus(`${labs.length} kurmaca araştırma laboratuvarı veritabanından yüklendi.`);
      } else {
        setLabStatus('Henüz laboratuvar kaydı yok.');
      }
      if (scrollTarget && $(scrollTarget)) {
        $(scrollTarget).scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
      }
    } catch (err) {
      if (seq !== loadSeq || isSessionStale(gen, expectedUserId)) return;
      setLabStatus(err.message || 'Laboratuvar verileri yüklenemedi (yerel API/PostgreSQL bağlantısını kontrol edin).', true);
    }
  }

  function reset() {
    sessionGen++;
    loadSeq++;
    if (labAbortCtrl) {
      labAbortCtrl.abort();
      labAbortCtrl = null;
    }
    labs = [];
    labSelect?.replaceChildren();
    setLabStatus('');
    if ($('lab-info-form')) $('lab-info-form').reset();
    const img = $('lab-image-preview');
    if (img) {
      img.src = 'assets/cell/example.webp';
      img.alt = 'Laboratuvar görseli';
    }
    if ($('home-guide-details')) $('home-guide-details').open = false;
  }

  labSelect?.addEventListener('change', () => {
    const selected = labs.find(l => String(l.id) === labSelect.value);
    fillLabForm(selected);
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
      setLabStatus('Laboratuvar kaydı PostgreSQL veritabanında güncellendi.');
    } catch (err) {
      if (isSessionStale(gen, expectedUserId)) return;
      setLabStatus(err.message || 'Güncelleme başarısız.', true);
    }
  });

  return {
    onRoute(key, { scrollTarget = null } = {}) {
      if (key === 'admin' && typeof isAdmin === 'function' && isAdmin()) {
        loadLabs({ scrollTarget });
      }
    },
    reset,
  };
}
