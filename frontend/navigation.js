export const DEFAULT_PATH = '/ana-sayfa';

export const ROUTES = {
  '/hucre-analizi': { key: 'cells', path: '/hucre-analizi', hash: '#/hucre-analizi', viewId: 'view-cells', title: 'Hücre Analizi | Hasta Sesi', navId: 'nav-cells', protected: false },
  '/analiz-gecmisi': { key: 'history', path: '/analiz-gecmisi', hash: '#/analiz-gecmisi', viewId: 'view-history', title: 'Analiz Geçmişi | Hasta Sesi', navId: 'nav-history', protected: false },
  '/model-performansi': { key: 'model', path: '/model-performansi', hash: '#/model-performansi', viewId: 'view-model', title: 'Model Performansı | Hasta Sesi', navId: 'nav-model', protected: false },
  '/hucre-galerisi': { key: 'gallery', path: '/hucre-galerisi', hash: '#/hucre-galerisi', viewId: 'view-gallery', title: 'Hücre Galerisi & Laboratuvar | Hasta Sesi', navId: 'nav-gallery', protected: false },
  '/hesabim': { key: 'account', path: '/hesabim', hash: '#/hesabim', viewId: 'view-account', title: 'Hesabım | Hasta Sesi', navId: 'nav-account', protected: true },
  '/admin-giris': { key: 'admin-login', path: '/admin-giris', hash: '#/admin-giris', viewId: 'view-admin-login', title: 'Admin Girişi | Hasta Sesi', navId: 'auth-login-link', protected: false },
  '/admin': { key: 'admin', path: '/admin', hash: '#/admin', viewId: 'view-admin', title: 'Admin Paneli | Hasta Sesi', navId: 'nav-admin', protected: true, adminOnly: true },
  '/ana-sayfa': {
    key: 'home',
    path: '/ana-sayfa',
    hash: '#/ana-sayfa',
    viewId: 'view-home',
    title: 'Ana Sayfa | Hasta Sesi',
    navId: 'nav-home',
    protected: false,
  },
  '/hastaneler': {
    key: 'hospitals',
    path: '/hastaneler',
    hash: '#/hastaneler',
    viewId: 'view-hospitals',
    title: 'Hastaneler | Hasta Sesi',
    navId: 'nav-hospitals',
    protected: true,
  },
  '/degerlendir': {
    key: 'evaluate',
    path: '/degerlendir',
    hash: '#/degerlendir',
    viewId: 'view-evaluate',
    title: 'Ziyaretini değerlendir | Hasta Sesi',
    navId: 'nav-evaluate',
    protected: true,
  },
  '/karsilastir': {
    key: 'compare',
    path: '/karsilastir',
    hash: '#/karsilastir',
    viewId: 'view-compare',
    title: 'Karşılaştır | Hasta Sesi',
    navId: 'nav-compare',
    protected: true,
  },
  '/sorun-bildirimi/yeni': {
    key: 'issue-new',
    path: '/sorun-bildirimi/yeni',
    hash: '#/sorun-bildirimi/yeni',
    viewId: 'view-issue-new',
    title: 'Yeni Bildirim | Hasta Sesi',
    navId: 'nav-issue-new',
    parentMenu: 'issues',
    protected: true,
  },
  '/sorun-bildirimi/takip': {
    key: 'issue-track',
    path: '/sorun-bildirimi/takip',
    hash: '#/sorun-bildirimi/takip',
    viewId: 'view-issue-track',
    title: 'Bildirim Takibi | Hasta Sesi',
    navId: 'nav-issue-track',
    parentMenu: 'issues',
    protected: true,
  },
  '/giris': {
    key: 'login',
    path: '/giris',
    hash: '#/giris',
    viewId: 'view-login',
    title: 'Giriş Yap | Hasta Sesi',
    navId: 'auth-login-link',
    protected: false,
  },
  '/hesap-olustur': {
    key: 'register',
    path: '/hesap-olustur',
    hash: '#/hesap-olustur',
    viewId: 'view-register',
    title: 'Hesap Oluştur | Hasta Sesi',
    navId: 'auth-register-link',
    protected: false,
  },
};

const LEGACY_DISABLED_PATHS = new Set([
  '/hastaneler',
  '/degerlendir',
  '/karsilastir',
  '/sorun-bildirimi/yeni',
  '/sorun-bildirimi/takip',
]);

export function resolveRoute(rawHash) {
  const cleaned = String(rawHash || '').trim();
  if (!cleaned || cleaned === '#' || cleaned === '#/') {
    return { route: ROUTES[DEFAULT_PATH], redirected: true };
  }
  const withoutHash = cleaned.startsWith('#') ? cleaned.slice(1) : cleaned;
  const normalized = withoutHash.length > 1 ? withoutHash.replace(/\/+$/, '') : withoutHash;
  if (LEGACY_DISABLED_PATHS.has(normalized)) {
    return { route: ROUTES[DEFAULT_PATH], redirected: true };
  }
  const matched = Object.hasOwn(ROUTES, normalized) ? ROUTES[normalized] : null;
  if (matched) {
    return { route: matched, redirected: cleaned !== matched.hash };
  }
  return { route: ROUTES[DEFAULT_PATH], redirected: true };
}

export function initNavigation({ onRouteChange, beforeRouteApply, canAccessRoute } = {}) {
  const $ = id => document.getElementById(id);
  const sidebar = $('sidebar');
  const backdrop = $('sidebar-backdrop');
  const mobileToggle = $('menu-toggle');
  const mobileClose = $('sidebar-close-mobile');
  const desktopToggle = $('desktop-menu-toggle');
  const desktopLabel = $('desktop-menu-label');
  const issuesToggle = $('nav-issues-toggle');
  const issuesSubmenu = $('nav-issues-submenu');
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

  function setIssuesExpanded(expanded) {
    const isOpen = Boolean(expanded);
    issuesToggle.setAttribute('aria-expanded', String(isOpen));
    issuesSubmenu.hidden = !isOpen;
  }

  function applyRoute(rawHash, { initial = false, focusView = false } = {}) {
    let { route, redirected } = resolveRoute(rawHash);
    if (typeof canAccessRoute === 'function') {
      const redirectHash = canAccessRoute(route);
      if (typeof redirectHash === 'string' && redirectHash) {
        const resolved = resolveRoute(redirectHash);
        route = resolved.route;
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

    if (route.parentMenu === 'issues') {
      setIssuesExpanded(true);
    }

    if (isMobile() && mobileOpen) {
      setMobileMenu(false);
    }

    if (typeof onRouteChange === 'function') {
      onRouteChange(route, { initial });
    }

    if (focusView) {
      const activeView = $(route.viewId);
      const heading = activeView?.querySelector('h1[tabindex="-1"]');
      if (heading) {
        heading.focus();
      } else {
        $('main')?.focus();
      }
    }
  }

  function navigate(hash) {
    const { route } = resolveRoute(hash);
    if (window.location.hash === route.hash) {
      applyRoute(route.hash, { initial: false, focusView: true });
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

  issuesToggle.addEventListener('click', () => {
    if (currentRoute.parentMenu === 'issues') {
      setIssuesExpanded(true);
      return;
    }
    const expanded = issuesToggle.getAttribute('aria-expanded') === 'true';
    setIssuesExpanded(!expanded);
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
