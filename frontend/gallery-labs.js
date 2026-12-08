export function initGalleryAndLabs(api) {
  const $ = id => document.getElementById(id);

  // 1. Kayan resimler (ALMS #6): izinli yerel gorsellerle etkilesimli slider
  const slides = Array.from(document.querySelectorAll('#gallery-image-slider .img-slide'));
  const prevBtn = $('gallery-img-prev');
  const nextBtn = $('gallery-img-next');
  const toggleBtn = $('gallery-img-toggle');
  const captionEl = $('gallery-img-caption');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let idx = 0;
  let paused = false;
  let timer = null;

  function showSlide(n) {
    if (!slides.length) return;
    idx = ((n % slides.length) + slides.length) % slides.length;
    slides.forEach((el, i) => {
      const active = i === idx;
      el.classList.toggle('is-active', active);
      el.hidden = !active;
    });
    if (captionEl) captionEl.textContent = slides[idx].dataset.caption || '';
  }

  function startSlider() {
    if (timer) window.clearInterval(timer);
    if (paused || reducedMotion.matches || slides.length < 2) return;
    timer = window.setInterval(() => showSlide(idx + 1), 4500);
  }

  prevBtn?.addEventListener('click', () => { showSlide(idx - 1); startSlider(); });
  nextBtn?.addEventListener('click', () => { showSlide(idx + 1); startSlider(); });
  toggleBtn?.addEventListener('click', () => {
    paused = !paused;
    toggleBtn.textContent = paused ? 'Devam Et' : 'Durdur';
    toggleBtn.setAttribute('aria-pressed', String(paused));
    if (paused && timer) { window.clearInterval(timer); timer = null; } else { startSlider(); }
  });
  showSlide(0);

  // 2. Ayni sayfada asagiya baglanti (ALMS #23) — hash router'i bozmadan yumusak kaydirma
  for (const link of document.querySelectorAll('a[data-scroll-target]')) {
    link.addEventListener('click', e => {
      e.preventDefault();
      const targetId = link.getAttribute('data-scroll-target');
      const target = targetId ? $(targetId) : null;
      if (target) {
        target.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
        target.focus?.();
      }
    });
  }

  // 3. PostgreSQL'den metin, sayi, tarih, resim, adres, telefon ceken laboratuvar formu
  let labs = [];
  const labSelect = $('lab-select');
  const labStatus = $('lab-form-status');

  function setLabStatus(text, isError = false) {
    if (!labStatus) return;
    labStatus.hidden = !text;
    labStatus.textContent = text;
    labStatus.className = 'notice' + (isError ? ' error' : '');
  }

  function fillLabForm(lab) {
    if (!lab) return;
    $('lab-name').value = lab.name || '';
    $('lab-sample-count').value = lab.sample_count ?? 0;
    $('lab-established-date').value = lab.established_date || '';
    $('lab-address').value = lab.address || '';
    $('lab-phone').value = lab.phone || '';
    $('lab-description').value = lab.description || '';
    const img = $('lab-image-preview');
    if (img) {
      img.src = lab.image_url || 'assets/cell/example.webp';
      img.alt = lab.name || 'Laboratuvar görseli';
    }
  }

  async function loadLabs() {
    if (!labSelect) return;
    setLabStatus('Laboratuvar kayıtları PostgreSQL’den yükleniyor…');
    try {
      const res = await fetch(api + '/labs', { credentials: 'include', signal: AbortSignal.timeout(8000) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Laboratuvar kayıtları alınamadı.');
      labs = body.data || [];
      labSelect.replaceChildren();
      for (const lab of labs) {
        labSelect.add(new Option(`${lab.name} (#${lab.id})`, String(lab.id)));
      }
      if (labs.length) {
        fillLabForm(labs[0]);
        setLabStatus(`${labs.length} kurmaca araştırma laboratuvarı veritabanından yüklendi.`);
      } else {
        setLabStatus('Henüz laboratuvar kaydı yok.');
      }
    } catch (err) {
      setLabStatus(err.message || 'Laboratuvar verileri yüklenemedi (yerel API/PostgreSQL bağlantısını kontrol edin).', true);
    }
  }

  labSelect?.addEventListener('change', () => {
    const selected = labs.find(l => String(l.id) === labSelect.value);
    fillLabForm(selected);
  });

  $('lab-info-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const id = Number(labSelect?.value);
    if (!id) return;
    setLabStatus('Değişiklikler kaydediliyor…');
    try {
      const res = await fetch(`${api}/labs/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('lab-name').value,
          sample_count: Number($('lab-sample-count').value),
          established_date: $('lab-established-date').value,
          address: $('lab-address').value,
          phone: $('lab-phone').value,
          description: $('lab-description').value,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Kayıt güncellenemedi.');
      const idxLab = labs.findIndex(l => l.id === id);
      if (idxLab >= 0) labs[idxLab] = body.data;
      setLabStatus('Laboratuvar kaydı PostgreSQL veritabanında güncellendi.');
    } catch (err) {
      setLabStatus(err.message || 'Güncelleme başarısız.', true);
    }
  });

  return {
    onRoute(key) {
      if (key === 'gallery') {
        startSlider();
        loadLabs();
      } else if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
    },
  };
}
