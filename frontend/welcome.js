import { mountAurora } from './aurora.js';

const TRANSITION_MS = 600;
const PANEL_KEYS = new Set(['hero', 'login', 'register', 'admin-login']);

export function routeKeyToWelcomePanel(routeKey) {
  if (routeKey === 'login') return 'login';
  if (routeKey === 'register') return 'register';
  if (routeKey === 'admin-login') return 'admin-login';
  return 'hero';
}

export function initWelcomeScreen({ initialPanel = 'hero', startOpen = true, onEnterApp, onAfterClose } = {}) {
  const screen = document.getElementById('welcome-screen');
  if (!screen) {
    return {
      isOpen: () => false,
      getPanel: () => 'hero',
      showPanel() {},
      openScreen() {},
      enterApp() {},
      closeImmediately() {},
      dispose() {},
    };
  }

  const aurora = screen.querySelector('.welcome-aurora');
  const panels = Array.from(screen.querySelectorAll('[data-welcome-panel]'));
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  const mobileHeader = document.querySelector('.mobile-header');
  const sidebar = document.getElementById('sidebar');
  const mainEl = document.getElementById('main');

  let open = false;
  let transitioning = false;
  let disposed = false;
  let closeTimer = null;
  let destroyAurora = null;
  let activePanel = PANEL_KEYS.has(initialPanel) ? initialPanel : 'hero';

  function setAppShellInert(inert) {
    if (inert) {
      if (mobileHeader) mobileHeader.inert = true;
      if (sidebar) sidebar.inert = true;
      if (mainEl) mainEl.inert = true;
    } else {
      if (mobileHeader) mobileHeader.inert = false;
      if (mainEl) mainEl.inert = false;
      if (typeof onAfterClose === 'function') {
        onAfterClose();
      } else if (sidebar) {
        sidebar.inert = false;
      }
    }
  }

  function ensureAuroraMounted() {
    if (!aurora || destroyAurora) return;
    destroyAurora = mountAurora(aurora);
  }

  function cleanupAurora() {
    if (destroyAurora) {
      destroyAurora();
      destroyAurora = null;
    }
    if (aurora) {
      aurora.replaceChildren();
    }
  }

  function showPanel(panelKey, { focus = false } = {}) {
    const nextKey = PANEL_KEYS.has(panelKey) ? panelKey : 'hero';
    activePanel = nextKey;
    for (const panel of panels) {
      const isTarget = panel.dataset.welcomePanel === nextKey;
      panel.hidden = !isTarget;
      panel.classList.remove('is-active');
      if (isTarget) {
        // Kart gecisinde yumusak animasyonu tetikle; Aurora arka planina dokunma.
        void panel.offsetWidth;
        panel.classList.add('is-active');
        if (focus) {
          const targetHeading = panel.querySelector('h2[tabindex="-1"]') || panel.querySelector('input');
          targetHeading?.focus();
        }
      }
    }
    screen.scrollTop = 0;
  }

  function openScreen(panelKey = 'hero', { focus = false } = {}) {
    if (disposed) return;
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    transitioning = false;
    open = true;
    screen.classList.remove('is-leaving');
    screen.hidden = false;
    screen.inert = false;
    document.body.classList.add('welcome-active');
    setAppShellInert(true);
    ensureAuroraMounted();
    showPanel(panelKey, { focus });
  }

  function finalizeClose({ focusMain = false } = {}) {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    open = false;
    transitioning = false;
    screen.classList.remove('is-leaving');
    screen.hidden = true;
    screen.inert = true;
    document.body.classList.remove('welcome-active');
    setAppShellInert(false);
    cleanupAurora();

    if (focusMain) {
      const mainHeading = document.querySelector('#main [data-view]:not([hidden]) h1[tabindex="-1"]');
      (mainHeading || mainEl)?.focus();
    }
  }

  function closeImmediately({ focusMain = false } = {}) {
    if (!open && !transitioning) {
      screen.hidden = true;
      screen.inert = true;
      cleanupAurora();
      return;
    }
    finalizeClose({ focusMain });
  }

  function enterApp({ focusMain = true } = {}) {
    if (!open || transitioning) return;
    transitioning = true;
    if (typeof onEnterApp === 'function') {
      onEnterApp();
    }
    if (reducedMotionQuery.matches) {
      finalizeClose({ focusMain });
      return;
    }
    screen.classList.add('is-leaving');
    closeTimer = window.setTimeout(() => {
      finalizeClose({ focusMain });
    }, TRANSITION_MS);
  }

  function handlePageHide(event) {
    if (event?.persisted) return;
    dispose();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    window.removeEventListener('pagehide', handlePageHide);

    const wasHoldingShell = open || transitioning;
    open = false;
    transitioning = false;
    screen.classList.remove('is-leaving');
    screen.hidden = true;
    screen.inert = true;
    document.body.classList.remove('welcome-active');
    if (wasHoldingShell) {
      setAppShellInert(false);
    }
    cleanupAurora();
  }

  if (startOpen) {
    openScreen(activePanel, { focus: false });
  } else {
    screen.hidden = true;
    screen.inert = true;
    cleanupAurora();
  }

  window.addEventListener('pagehide', handlePageHide);

  return {
    isOpen: () => open,
    getPanel: () => activePanel,
    showPanel,
    openScreen,
    enterApp,
    closeImmediately,
    dispose,
  };
}
