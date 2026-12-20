export const DEFAULT_PATH = '/ana-sayfa';

export const ROUTES = {
  '/hucre-analizi': { key: 'cells', path: '/hucre-analizi', hash: '#/hucre-analizi', viewId: 'view-cells', title: 'Hücre Analizi | HücreLab AI', navId: 'nav-cells', protected: true },
  '/he-doku-analizi': { key: 'he-preview', path: '/he-doku-analizi', hash: '#/he-doku-analizi', viewId: 'view-he-preview', title: 'H&E Doku Analizi (Önizleme) | HücreLab AI', navId: 'nav-he-preview', protected: true },
  '/analiz-gecmisi': { key: 'history', path: '/analiz-gecmisi', hash: '#/analiz-gecmisi', viewId: 'view-history', title: 'Analiz Geçmişi | HücreLab AI', navId: 'nav-history', protected: true },
  '/veri-setleri': { key: 'datasets', path: '/veri-setleri', hash: '#/veri-setleri', viewId: 'view-datasets', title: 'Veri Setleri ve Performans | HücreLab AI', navId: 'nav-datasets', protected: true },
  '/hesabim': { key: 'account', path: '/hesabim', hash: '#/hesabim', viewId: 'view-account', title: 'Hesabım | HücreLab AI', navId: 'nav-account', protected: true },
  '/admin-giris': { key: 'admin-login', path: '/admin-giris', hash: '#/admin-giris', viewId: 'view-admin-login', title: 'Admin Girişi | HücreLab AI', navId: 'auth-login-link', protected: false },
  '/admin': { key: 'admin', path: '/admin', hash: '#/admin', viewId: 'view-admin', title: 'Admin Paneli | HücreLab AI', navId: 'nav-admin', protected: true, adminOnly: true },
  '/ana-sayfa': {
    key: 'home',
    path: '/ana-sayfa',
    hash: '#/ana-sayfa',
    viewId: 'view-home',
    title: 'Ana Sayfa | HücreLab AI',
    navId: 'nav-home',
    protected: true,
  },
  '/giris': {
    key: 'login',
    path: '/giris',
    hash: '#/giris',
    viewId: 'view-login',
    title: 'Giriş Yap | HücreLab AI',
    navId: 'auth-login-link',
    protected: false,
  },
  '/hesap-olustur': {
    key: 'register',
    path: '/hesap-olustur',
    hash: '#/hesap-olustur',
    viewId: 'view-register',
    title: 'Hesap Oluştur | HücreLab AI',
    navId: 'auth-register-link',
    protected: false,
  },
};

export function resolveRoute(rawHash) {
  const cleaned = String(rawHash || '').trim();
  if (!cleaned || cleaned === '#' || cleaned === '#/') {
    return { route: ROUTES[DEFAULT_PATH], redirected: true };
  }
  const withoutHash = cleaned.startsWith('#') ? cleaned.slice(1) : cleaned;
  const qIdx = withoutHash.indexOf('?');
  const pathPart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const queryPart = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '';
  const normalized = pathPart.length > 1 ? pathPart.replace(/\/+$/, '') : pathPart;
  if (normalized === '/model-performansi' || normalized === '/veri-setleri/performans') {
    return { route: ROUTES['/veri-setleri'], redirected: true, scrollTarget: 'ds-model-performance', query: queryPart };
  }
  if (normalized === '/hucre-galerisi') {
    return { route: ROUTES['/veri-setleri'], redirected: true, scrollTarget: null, query: queryPart };
  }
  if (normalized === '/admin/laboratuvarlar') {
    return { route: ROUTES['/admin'], redirected: true, scrollTarget: 'admin-lab-section', query: queryPart };
  }
  const matched = Object.hasOwn(ROUTES, normalized) ? ROUTES[normalized] : null;
  if (matched) {
    return { route: matched, redirected: !queryPart && cleaned !== matched.hash, scrollTarget: null, query: queryPart };
  }
  return { route: ROUTES[DEFAULT_PATH], redirected: true, scrollTarget: null, query: '' };
}

export function initNavigation({ onRouteChange, beforeRouteApply, canAccessRoute } = {}) {
  const $ = id => document.getElementById(id);
  const sidebar = $('sidebar');
  const backdrop = $('sidebar-backdrop');
  const mobileToggle = $('menu-toggle');
  const mobileClose = $('sidebar-close-mobile');
  const desktopToggle = $('desktop-menu-toggle');
  const desktopLabel = $('desktop-menu-label');
  const skipLink = document.querySelector('.skip[href="#main"]');
  const views = Array.from(document.querySelectorAll('[data-view]'));
  const navLinks = Array.from(document.querySelectorAll('.nav-item[href], .nav-subitem[href], .account-btn[href]'));
  const mobileMedia = window.matchMedia('(max-width: 700px)');

  let desktopCollapsed = false;
  let mobileOpen = false;
  let currentRoute = ROUTES[DEFAULT_PATH];

  function isMobile() {
    return mobileMedia.matches;
  }

  function syncSidebarAccessibility() {
    if (isMobile()) {
      sidebar.classList.toggle('is-open', mobileOpen);
      backdrop.hidden = !mobileOpen;
      mobileToggle.setAttribute('aria-expanded', String(mobileOpen));
      mobileToggle.textContent = mobileOpen ? '✕ Kapat' : '☰ Menü';
      sidebar.inert = !mobileOpen;
    } else {
      mobileOpen = false;
      sidebar.classList.remove('is-open');
      backdrop.hidden = true;
      mobileToggle.setAttribute('aria-expanded', 'false');
      mobileToggle.textContent = '☰ Menü';
      document.body.classList.toggle('sidebar-collapsed', desktopCollapsed);
      desktopToggle.setAttribute('aria-expanded', String(!desktopCollapsed));
      desktopLabel.textContent = desktopCollapsed ? 'Menüyü göster' : 'Menüyü gizle';
      sidebar.inert = desktopCollapsed;
    }
    if (document.body.classList.contains('welcome-active')) {
      sidebar.inert = true;
    }
  }

  function setMobileMenu(open, { returnFocus = false } = {}) {
    if (!isMobile()) return;
    mobileOpen = Boolean(open);
    syncSidebarAccessibility();
    if (!mobileOpen && returnFocus) {
      mobileToggle.focus();
    }
  }

  function setDesktopCollapsed(collapsed) {
    desktopCollapsed = Boolean(collapsed);
    syncSidebarAccessibility();
  }

  function applyRoute(rawHash, { initial = false, focusView = false } = {}) {
    let { route, redirected, scrollTarget } = resolveRoute(rawHash);
    if (typeof canAccessRoute === 'function') {
      const redirectHash = canAccessRoute(route);
      if (typeof redirectHash === 'string' && redirectHash) {
        const resolved = resolveRoute(redirectHash);
        route = resolved.route;
        scrollTarget = resolved.scrollTarget || null;
        redirected = true;
      }
    }
    if (redirected) {
      const targetUrl = `${window.location.pathname}${window.location.search}${route.hash}`;
      try {
        window.history.replaceState(null, '', targetUrl);
      } catch {
        window.location.hash = route.hash;
      }
    }

    if (!initial && typeof beforeRouteApply === 'function') {
      beforeRouteApply(route, { initial });
    }

    currentRoute = route;
    document.title = route.title;

    for (const view of views) {
      view.hidden = view.id !== route.viewId;
    }

    for (const link of navLinks) {
      if (link.id === route.navId) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }

    if (isMobile() && mobileOpen) {
      setMobileMenu(false);
    }

    if (typeof onRouteChange === 'function') {
      onRouteChange(route, { initial, scrollTarget });
    }

    if (focusView) {
      const activeView = $(route.viewId);
      const heading = scrollTarget ? $(scrollTarget)?.querySelector('h2[tabindex="-1"]') : activeView?.querySelector('h1[tabindex="-1"]');
      if (heading) {
        heading.focus({ preventScroll: Boolean(scrollTarget) });
      } else {
        $('main')?.focus();
      }
    }
  }

  function navigate(hash) {
    const { route, scrollTarget } = resolveRoute(hash);
    if (window.location.hash === route.hash) {
      applyRoute(hash, { initial: false, focusView: true });
      return;
    }
    if (scrollTarget) {
      applyRoute(hash, { initial: false, focusView: true });
      return;
    }
    window.location.hash = route.hash;
  }

  mobileToggle.addEventListener('click', () => {
    setMobileMenu(!mobileOpen);
  });

  if (mobileClose) {
    mobileClose.addEventListener('click', () => {
      setMobileMenu(false, { returnFocus: true });
    });
  }

  backdrop.addEventListener('click', () => {
    setMobileMenu(false, { returnFocus: true });
  });

  desktopToggle.addEventListener('click', () => {
    setDesktopCollapsed(!desktopCollapsed);
  });

  if (skipLink) {
    skipLink.addEventListener('click', event => {
      event.preventDefault();
      const activeView = $(currentRoute.viewId);
      const target = activeView?.querySelector('h1[tabindex="-1"]') || $('main');
      target?.focus();
    });
  }

  sidebar.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#/"]');
    if (!link) return;
    if (isMobile() && mobileOpen) {
      setMobileMenu(false);
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isMobile() && mobileOpen) {
      event.preventDefault();
      setMobileMenu(false, { returnFocus: true });
    }
  });

  mobileMedia.addEventListener('change', () => {
    syncSidebarAccessibility();
  });

  window.addEventListener('hashchange', () => {
    applyRoute(window.location.hash, { initial: false, focusView: true });
  });

  syncSidebarAccessibility();
  applyRoute(window.location.hash, { initial: true, focusView: false });

  return {
    navigate,
    getCurrentRoute: () => currentRoute,
    syncAccessibility: syncSidebarAccessibility,
  };
}
