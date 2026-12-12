const AUTO_ADVANCE_MS = 7000;

const USER_TYPE_LABELS = {
  ogrenci: 'Öğrenci',
  akademisyen: 'Akademisyen',
  arastirmaci: 'Bilim İnsanı / Araştırmacı',
  laboratuvar_calisani: 'Laboratuvar Çalışanı',
  bagimsiz_kullanici: 'Bağımsız Kullanıcı',
};

export function initHomeCarousel() {
  const container = document.getElementById('home-carousel');
  if (!container) {
    return { setActive() {} };
  }

  const slides = Array.from(container.querySelectorAll('.feature-card[data-slide]'));
  const dots = Array.from(container.querySelectorAll('.carousel-dot[data-slide-target]'));
  const prevBtn = document.getElementById('carousel-prev');
  const nextBtn = document.getElementById('carousel-next');
  const toggleBtn = document.getElementById('carousel-toggle');
  const statusNode = document.getElementById('carousel-status');
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let currentIndex = 0;
  let isActiveView = false;
  let userPaused = false;
  let focusPaused = false;
  let timerId = null;

  function isReducedMotion() {
    return reducedMotionQuery.matches;
  }

  function shouldAutoAdvance() {
    return isActiveView && !document.hidden && !userPaused && !focusPaused && !isReducedMotion();
  }

  function stopTimer() {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  function startTimerIfAllowed() {
    stopTimer();
    if (!shouldAutoAdvance()) return;
    timerId = window.setInterval(() => {
      goTo(currentIndex + 1, { announce: false });
    }, AUTO_ADVANCE_MS);
  }

  function updateControls() {
    const effectivelyPaused = userPaused || isReducedMotion();
    toggleBtn.setAttribute('aria-pressed', String(effectivelyPaused));
    toggleBtn.textContent = effectivelyPaused ? 'Başlat' : 'Durdur';
    toggleBtn.disabled = isReducedMotion();

    let stateLabel = 'Otomatik geçiş açık (7 sn)';
    if (isReducedMotion()) {
      stateLabel = 'Hareket azaltma etkin · Elle geçiş';
    } else if (userPaused) {
      stateLabel = 'Otomatik geçiş durduruldu';
    } else if (focusPaused) {
      stateLabel = 'Odak nedeniyle duraklatıldı';
    }
    statusNode.textContent = `${currentIndex + 1} / ${slides.length} · ${stateLabel}`;
  }

  function goTo(index, { announce = false } = {}) {
    const total = slides.length;
    if (total === 0) return;
    currentIndex = ((index % total) + total) % total;

    slides.forEach((slide, i) => {
      const active = i === currentIndex;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
    });

    dots.forEach((dot, i) => {
      dot.setAttribute('aria-current', String(i === currentIndex));
    });

    statusNode.setAttribute('aria-live', announce ? 'polite' : 'off');
    updateControls();
  }

  prevBtn.addEventListener('click', () => {
    goTo(currentIndex - 1, { announce: true });
    startTimerIfAllowed();
  });

  nextBtn.addEventListener('click', () => {
    goTo(currentIndex + 1, { announce: true });
    startTimerIfAllowed();
  });

  toggleBtn.addEventListener('click', () => {
    if (isReducedMotion()) return;
    userPaused = !userPaused;
    statusNode.setAttribute('aria-live', 'polite');
    updateControls();
    startTimerIfAllowed();
  });

  dots.forEach(dot => {
    dot.addEventListener('click', () => {
      const target = Number(dot.dataset.slideTarget);
      if (Number.isInteger(target)) {
        goTo(target, { announce: true });
        startTimerIfAllowed();
      }
    });
  });

  container.addEventListener('focusin', () => {
    focusPaused = true;
    stopTimer();
    updateControls();
  });

  container.addEventListener('focusout', event => {
    if (container.contains(event.relatedTarget)) return;
    focusPaused = false;
    updateControls();
    startTimerIfAllowed();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopTimer();
    } else {
      startTimerIfAllowed();
    }
  });

  reducedMotionQuery.addEventListener('change', () => {
    updateControls();
    startTimerIfAllowed();
  });

  goTo(0, { announce: false });

  return {
    setActive(active) {
      isActiveView = Boolean(active);
      if (isActiveView) {
        updateControls();
        startTimerIfAllowed();
      } else {
        stopTimer();
      }
    },
  };
}

export function initHomeDashboard(apiBase, { getCurrentUser } = {}) {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat('tr-TR');
  const fmtDec = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let requestSeq = 0;
  let activeCountFrames = [];

  function cancelCountUps() {
    for (const id of activeCountFrames) {
      window.cancelAnimationFrame(id);
    }
    activeCountFrames = [];
  }

  function animateMetric(el, target, formatFn, durationMs = 420) {
    if (!el) return;
    if (reducedMotionQuery.matches || document.hidden || target === 0) {
      el.textContent = formatFn(target);
      return;
    }
    const start = performance.now();
    const step = now => {
      if (reducedMotionQuery.matches || document.hidden) {
        el.textContent = formatFn(target);
        return;
      }
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = formatFn(target * eased);
      if (progress < 1) {
        const rafId = window.requestAnimationFrame(step);
        activeCountFrames.push(rafId);
      } else {
        el.textContent = formatFn(target);
      }
    };
    activeCountFrames.push(window.requestAnimationFrame(step));
  }

  // Hafif Spotlight efekti (yalnızca işaretçi üzerinde, WebGL/boşta döngü yok)
  const homeView = $('view-home');
  if (homeView) {
    homeView.addEventListener('pointermove', e => {
      if (reducedMotionQuery.matches || e.pointerType === 'touch') return;
      const card = e.target.closest?.('.spotlight-card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
      card.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
    });
  }

  // 1. Orijinal / Segmentasyon kaydırmalı karşılaştırma aracı
  const stage = $('home-compare-stage');
  const range = $('home-compare-range');
  const pctLabel = $('home-compare-pct');

  function setSplit(value) {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    if (stage) stage.style.setProperty('--split', `${clamped}%`);
    if (range) range.value = String(clamped);
    if (pctLabel) pctLabel.textContent = `%${clamped}`;
  }

  if (range) {
    range.addEventListener('input', () => setSplit(range.value));
  }

  if (stage) {
    let dragging = false;
    const updateFromPointer = clientX => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setSplit(pct);
    };
    stage.addEventListener('pointerdown', e => {
      dragging = true;
      stage.setPointerCapture?.(e.pointerId);
      updateFromPointer(e.clientX);
    });
    stage.addEventListener('pointermove', e => {
      if (!dragging) return;
      updateFromPointer(e.clientX);
    });
    const endDrag = e => {
      if (!dragging) return;
      dragging = false;
      if (stage.hasPointerCapture?.(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    setSplit(50);
  }

  // 1b. "Nabız nedir?" kartı etkileşimli 4 pozlu sürükleme/dokunma galerisi (otomatik geçiş yok)
  const nabizStage = $('home-nabiz-stage');
  const nabizImg = $('home-nabiz-ref-img');
  const nabizPrev = $('home-nabiz-prev');
  const nabizNext = $('home-nabiz-next');
  const nabizCounter = $('home-nabiz-counter');

  if (nabizStage && nabizImg) {
    const NABIZ_POSES = [
      { src: 'assets/nabiz/nabiz-pose-1.webp', alt: 'Nabız 3B rehber maskotu — 1. poz: karşılayan gülümseme' },
      { src: 'assets/nabiz/nabiz-pose-2.webp', alt: 'Nabız 3B rehber maskotu — 2. poz: selam veren duruş' },
      { src: 'assets/nabiz/nabiz-pose-3.webp', alt: 'Nabız 3B rehber maskotu — 3. poz: neşeli yürüyüş' },
      { src: 'assets/nabiz/nabiz-pose-4.webp', alt: 'Nabız 3B rehber maskotu — 4. poz: bilgisayarla çalışma' },
    ];
    let poseIndex = 0;

    function setNabizPose(index) {
      const total = NABIZ_POSES.length;
      poseIndex = ((index % total) + total) % total;
      const pose = NABIZ_POSES[poseIndex];
      nabizImg.src = pose.src;
      nabizImg.alt = pose.alt;
      if (nabizCounter) nabizCounter.textContent = `${poseIndex + 1}/${total}`;
    }

    // Komşu pozları hafifçe ön yükle (anlık geçiş için)
    for (let i = 1; i < NABIZ_POSES.length; i++) {
      const pre = new Image();
      pre.src = NABIZ_POSES[i].src;
    }

    nabizPrev?.addEventListener('click', () => setNabizPose(poseIndex - 1));
    nabizNext?.addEventListener('click', () => setNabizPose(poseIndex + 1));

    nabizStage.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setNabizPose(poseIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setNabizPose(poseIndex + 1);
      }
    });

    const SWIPE_THRESHOLD = 36;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let lastDy = 0;

    nabizStage.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastDx = 0;
      lastDy = 0;
      nabizStage.classList.add('is-dragging');
      nabizStage.setPointerCapture?.(e.pointerId);
    });

    nabizStage.addEventListener('pointermove', e => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      lastDx = e.clientX - startX;
      lastDy = e.clientY - startY;
      if (!reducedMotionQuery.matches && Math.abs(lastDx) > 6 && Math.abs(lastDx) >= Math.abs(lastDy)) {
        const clamped = Math.max(-42, Math.min(42, lastDx * 0.45));
        nabizImg.style.transform = `translateX(${Math.round(clamped)}px)`;
      }
    });

    const resetNabizDrag = e => {
      activePointerId = null;
      nabizStage.classList.remove('is-dragging');
      nabizImg.style.transform = '';
      if (e && nabizStage.hasPointerCapture?.(e.pointerId)) {
        nabizStage.releasePointerCapture(e.pointerId);
      }
    };

    const finishNabizDrag = e => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      resetNabizDrag(e);
      if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) setNabizPose(poseIndex + 1);
        else setNabizPose(poseIndex - 1);
      }
    };

    const cancelNabizDrag = e => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      resetNabizDrag(e);
    };

    nabizStage.addEventListener('pointerup', finishNabizDrag);
    nabizStage.addEventListener('pointercancel', cancelNabizDrag);

    setNabizPose(0);
  }

  // 2. Kişiselleştirilmiş başlık, kullanıcı bazlı istatistikler ve FastAPI durumu
  function updateHeroUser() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const titleEl = $('home-title');
    const badgeEl = $('home-user-type-badge');
    if (!user) return;
    const displayName = user.ad_soyad || user.kullanici_adi || user.eposta || 'Araştırmacı';
    if (titleEl) titleEl.textContent = `Hoş geldiniz, ${displayName}`;
    if (badgeEl) {
      const typeLabel = USER_TYPE_LABELS[user.kullanici_turu] || 'Kullanıcı';
      const roleSuffix = user.sistem_yetkisi === 'yonetici' ? ' · Admin' : '';
      badgeEl.textContent = `${typeLabel}${roleSuffix}`;
    }
  }

  async function fetchJson(path) {
    const res = await fetch(apiBase + path, { credentials: 'include' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'İstek başarısız.');
    return body.data;
  }

  function renderRecent(rows) {
    const list = $('home-recent-list');
    const empty = $('home-recent-empty');
    const status = $('home-recent-status');
    if (!list || !empty || !status) return;
    list.replaceChildren();
    if (!rows.length) {
      status.hidden = true;
      list.hidden = true;
      empty.hidden = false;
      return;
    }
    status.hidden = true;
    empty.hidden = true;
    list.hidden = false;

    for (const r of rows) {
      const li = document.createElement('li');
      li.className = 'home-recent-item';

      const mainDiv = document.createElement('div');
      mainDiv.className = 'home-recent-main';
      const title = document.createElement('span');
      title.className = 'home-recent-title';
      title.textContent = r.analiz_adi || `Analiz #${r.id}`;
      const meta = document.createElement('span');
      meta.className = 'home-recent-meta';
      const dateStr = new Date(r.olusturulma_tarihi).toLocaleString('tr-TR');
      meta.textContent = `${dateStr} · ${r.model_adi} (${r.cihaz})`;
      mainDiv.append(title, meta);

      const metricsDiv = document.createElement('div');
      metricsDiv.className = 'home-recent-metrics';
      const countEl = document.createElement('span');
      countEl.className = 'home-recent-count';
      countEl.textContent = `${fmtInt.format(r.hucre_sayisi)} hücre`;
      const timeEl = document.createElement('span');
      timeEl.className = 'home-recent-time';
      timeEl.textContent = `${fmtDec.format(r.cikarim_suresi_sn)} sn`;
      metricsDiv.append(countEl, timeEl);

      li.append(mainDiv, metricsDiv);
      list.append(li);
    }
  }

  function reset() {
    requestSeq++;
    cancelCountUps();
    const titleEl = $('home-title');
    const badgeEl = $('home-user-type-badge');
    const analysesEl = $('home-kpi-analyses');
    const cellsEl = $('home-kpi-cells');
    const avgTimeEl = $('home-kpi-avg-time');
    const deviceEl = $('home-kpi-device');
    const hwMetaEl = $('home-kpi-hw-meta');
    const modelBadgeEl = $('home-kpi-model-badge');
    const list = $('home-recent-list');
    const empty = $('home-recent-empty');
    const status = $('home-recent-status');
    if (titleEl) titleEl.textContent = 'HücreLab AI’ya hoş geldiniz';
    if (badgeEl) badgeEl.textContent = 'Oturum Açıldı';
    if (analysesEl) analysesEl.textContent = '—';
    if (cellsEl) cellsEl.textContent = '—';
    if (avgTimeEl) avgTimeEl.textContent = '—';
    if (deviceEl) deviceEl.textContent = 'Kontrol ediliyor…';
    if (hwMetaEl) hwMetaEl.textContent = 'Donanım bilgisi algılanıyor…';
    if (modelBadgeEl) {
      modelBadgeEl.className = 'home-status-pill';
      modelBadgeEl.textContent = 'FastAPI bekleniyor';
    }
    if (list) {
      list.replaceChildren();
      list.hidden = true;
    }
    if (empty) empty.hidden = true;
    if (status) {
      status.hidden = false;
      status.textContent = 'Analizleriniz yükleniyor…';
    }
  }

  async function refresh() {
    const seq = ++requestSeq;
    const expectedUserId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
    updateHeroUser();
    const analysesEl = $('home-kpi-analyses');
    const cellsEl = $('home-kpi-cells');
    const avgTimeEl = $('home-kpi-avg-time');
    const deviceEl = $('home-kpi-device');
    const hwMetaEl = $('home-kpi-hw-meta');
    const modelBadgeEl = $('home-kpi-model-badge');
    const recentListEl = $('home-recent-list');
    const recentEmptyEl = $('home-recent-empty');
    const recentStatusEl = $('home-recent-status');

    const isStale = () => {
      const currentId = typeof getCurrentUser === 'function' ? (getCurrentUser()?.id || null) : null;
      return seq !== requestSeq || !expectedUserId || currentId !== expectedUserId;
    };

    // PostgreSQL kullanıcı özeti
    fetchJson('/cells/dashboard')
      .then(data => {
        if (isStale()) return;
        cancelCountUps();
        animateMetric(analysesEl, Number(data.totalAnalyses || 0), v => fmtInt.format(Math.round(v)));
        animateMetric(cellsEl, Number(data.totalCells || 0), v => fmtInt.format(Math.round(v)));
        if (avgTimeEl) {
          if (data.avgInferenceSeconds === null || data.avgInferenceSeconds === undefined) {
            avgTimeEl.textContent = '—';
          } else {
            animateMetric(avgTimeEl, Number(data.avgInferenceSeconds), v => `${fmtDec.format(v)} sn`);
          }
        }
        renderRecent(Array.isArray(data.recentAnalyses) ? data.recentAnalyses : []);
      })
      .catch(() => {
        if (isStale()) return;
        if (analysesEl) analysesEl.textContent = '—';
        if (cellsEl) cellsEl.textContent = '—';
        if (avgTimeEl) avgTimeEl.textContent = '—';
        if (recentListEl) {
          recentListEl.replaceChildren();
          recentListEl.hidden = true;
        }
        if (recentEmptyEl) recentEmptyEl.hidden = true;
        if (recentStatusEl) {
          recentStatusEl.hidden = false;
          recentStatusEl.textContent = 'Analiz kayıtları şu an yüklenemedi.';
        }
      });

    // FastAPI dinamik model ve donanım durumu (PyTorch çalışma ortamından)
    fetchJson('/cells/health')
      .then(h => {
        if (isStale()) return;
        const modelName = typeof h.model === 'string' && h.model.trim() ? h.model.trim() : 'cpdino-vitb';
        const isLoaded = h.loaded === true;
        const cudaAvailable = h.cuda_available === true;
        const isGpuMode = (h.execution_mode === 'gpu') || String(h.device || '').toLowerCase().startsWith('cuda');
        const gpuName = typeof h.gpu_name === 'string' && h.gpu_name.trim() ? h.gpu_name.trim() : '';
        const vramGb = Number.isFinite(Number(h.vram_total_gb)) && Number(h.vram_total_gb) > 0
          ? `${fmtDec.format(Number(h.vram_total_gb))} GB VRAM`
          : '';
        const cpuCores = Number.isInteger(h.cpu_cores) && h.cpu_cores > 0 ? `${h.cpu_cores} çekirdek` : '';
        const cpuName = typeof h.cpu_name === 'string' && h.cpu_name.trim() ? h.cpu_name.trim() : 'CPU';

        if (isGpuMode) {
          if (deviceEl) deviceEl.textContent = gpuName || 'CUDA GPU';
          const parts = ['GPU Modu', 'CUDA Aktif'];
          if (vramGb) parts.push(vramGb);
          if (hwMetaEl) hwMetaEl.textContent = parts.join(' · ');
        } else {
          if (deviceEl) deviceEl.textContent = 'CPU Çalışma Modu';
          const parts = [cudaAvailable ? 'CUDA Mevcut (CPU seçili)' : 'CUDA Kullanılamıyor'];
          if (cpuCores) parts.push(cpuCores);
          else if (cpuName) parts.push(cpuName);
          if (hwMetaEl) hwMetaEl.textContent = parts.join(' · ');
        }

        if (modelBadgeEl) {
          modelBadgeEl.className = 'home-status-pill is-online';
          modelBadgeEl.textContent = isLoaded
            ? `${modelName} · Yüklü`
            : `${modelName} · İlk istekte yüklenecek`;
        }
      })
      .catch(() => {
        if (isStale()) return;
        if (deviceEl) deviceEl.textContent = 'Çevrimdışı';
        if (hwMetaEl) hwMetaEl.textContent = 'FastAPI servisi yanıt vermiyor';
        if (modelBadgeEl) {
          modelBadgeEl.className = 'home-status-pill is-offline';
          modelBadgeEl.textContent = 'AI servisi erişilemiyor';
        }
      });
  }

  return {
    onRoute(key) {
      if (key === 'home') {
        refresh();
      } else {
        cancelCountUps();
      }
    },
    refresh,
    reset,
  };
}
