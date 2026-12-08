const AUTO_ADVANCE_MS = 7000;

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
  let isActiveView = true;
  let userPaused = false;
  let focusPaused = false;
  let timerId = null;

  function isReducedMotion() {
    return reducedMotionQuery.matches;
  }

  function shouldAutoAdvance() {
    return isActiveView && !userPaused && !focusPaused && !isReducedMotion();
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

  reducedMotionQuery.addEventListener('change', () => {
    updateControls();
    startTimerIfAllowed();
  });

  goTo(0, { announce: false });
  startTimerIfAllowed();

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
