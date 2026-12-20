import { initNavigation } from './navigation.js';
import { initHomeCarousel, initHomeDashboard } from './home.js';
import { initWelcomeScreen, routeKeyToWelcomePanel } from './welcome.js';
import { initNabiz } from './nabiz.js';
import { initCells } from './cells.js';
import { initHePreview } from './he-preview.js';
import { initHistory } from './history.js';
import { initDatasets } from './datasets.js';
import { initAuthAndAdmin } from './auth-admin.js';
import { initGalleryAndLabs } from './gallery-labs.js';

const RUNTIME_API_BASE = typeof window.__HUCRELAB_CONFIG__?.apiBase === 'string'
  ? window.__HUCRELAB_CONFIG__.apiBase.trim().replace(/\/+$/, '')
  : '';
const IS_LOCAL_SPLIT_DEV =
  (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') &&
  window.location.port === '5500';
const API = RUNTIME_API_BASE || (IS_LOCAL_SPLIT_DEV ? 'http://127.0.0.1:3000/api' : `${window.location.origin}/api`);
const WELCOME_ROUTE_KEYS = new Set(['home', 'login', 'register', 'admin-login']);

let activeRouteKey = 'home';
let pendingScrollTarget = null;
let nabiz = null;
let welcome = null;
let nav = null;
let authReady = false;
let authAdmin = null;

const homeCarousel = initHomeCarousel();
const homeDashboard = initHomeDashboard(API, { getCurrentUser: () => authAdmin?.getUser() || null });
const cells = initCells(API, { getCurrentUser: () => authAdmin?.getUser() || null });
const hePreview = initHePreview(API, { getCurrentUser: () => authAdmin?.getUser() || null });
const historyArchive = initHistory(API, { getCurrentUser: () => authAdmin?.getUser() || null });
const datasets = initDatasets(API, {
  getCurrentUser: () => authAdmin?.getUser() || null,
  onAnalyzeSample(sample) {
    nav?.navigate('#/hucre-analizi');
    cells.loadFromDatasetSample(sample);
  },
});
const galleryLabs = initGalleryAndLabs(API, {
  getCurrentUser: () => authAdmin?.getUser() || null,
  isAdmin: () => authAdmin?.isAdmin() || false,
});

document.addEventListener('he-open-sample', event => { nav?.navigate('#/he-doku-analizi'); if (event.detail.dataset_id === 'cmu') hePreview.openCmu(); else hePreview.openSample(event.detail); });

document.addEventListener('he-open-gallery', event => {
  nav?.navigate('#/he-doku-analizi');
  if (event.detail.datasetId === 'cmu') hePreview.openCmu();
  else hePreview.openPicker(event.detail.datasetId);
});

authAdmin = initAuthAndAdmin(API, {
  onNavigate(hash) {
    nav?.navigate(hash);
  },
  onLoginSuccess(_user, targetHash) {
    nabiz?.setPasswordPrivacy(false);
    nabiz?.resetConversation();
    nabiz?.playHappy();
    nav?.navigate(targetHash);
    welcome?.enterApp({ focusMain: true });
  },
  onLogout() {
    homeDashboard.reset();
    cells.resetAll({ force: true });
    hePreview.reset();
    historyArchive.reset();
    datasets.reset();
    galleryLabs.reset();
    nabiz?.resetConversation({ notifyServer: true });
    welcome?.openScreen('hero', { focus: false });
    nabiz?.setMode('welcome');
    nav?.navigate('#/ana-sayfa');
  },
  onUserChange() {
    if (!authReady || !nav) return;
    const current = nav.getCurrentRoute();
    if (!authAdmin.getUser()) {
      const targetPanel = routeKeyToWelcomePanel(current.key);
      if (!welcome?.isOpen()) {
        welcome?.openScreen(targetPanel, { focus: false });
        nabiz?.setMode('welcome');
      }
      return;
    }
    if (current.adminOnly && !authAdmin.isAdmin()) {
      nav.navigate('#/ana-sayfa');
    }
  },
});

nav = initNavigation({
  canAccessRoute(route) {
    if (!authReady) return null;
    const user = authAdmin.getUser();
    if (!user) {
      if (route.adminOnly) return '#/admin-giris';
      if (!WELCOME_ROUTE_KEYS.has(route.key)) return '#/giris';
      return null;
    }
    if (route.adminOnly && !authAdmin.isAdmin()) {
      return '#/ana-sayfa';
    }
    if (route.key === 'login' || route.key === 'register' || route.key === 'admin-login') {
      return authAdmin.isAdmin() ? '#/admin' : '#/hucre-analizi';
    }
    return null;
  },
  onRouteChange(route, { initial, scrollTarget } = {}) {
    activeRouteKey = route.key;
    if (scrollTarget) pendingScrollTarget = scrollTarget;
    const user = authAdmin.getUser();
    if (!user) {
      const panelKey = routeKeyToWelcomePanel(route.key);
      if (welcome) {
        if (!welcome.isOpen()) {
          welcome.openScreen(panelKey, { focus: !initial });
          nabiz?.setMode('welcome');
        } else {
          welcome.showPanel(panelKey, { focus: !initial });
        }
      }
    } else {
      const target = scrollTarget || pendingScrollTarget;
      pendingScrollTarget = null;
      cells.onRoute(route.key);
      hePreview.onRoute(route.key);
      historyArchive.onRoute(route.key);
      datasets.onRoute(route.key, { scrollTarget: target });
      galleryLabs.onRoute(route.key, { scrollTarget: target });
      authAdmin.onRoute(route.key, { scrollTarget: target });
      homeDashboard.onRoute(route.key);
      homeCarousel.setActive(route.key === 'home');
    }
    nabiz?.setRoute(route.key);
  },
});

welcome = initWelcomeScreen({
  initialPanel: routeKeyToWelcomePanel(nav.getCurrentRoute().key),
  startOpen: true,
  onEnterApp() {
    nabiz?.transitionToCorner();
  },
  onAfterClose() {
    nav.syncAccessibility();
  },
});

nabiz = initNabiz({
  getCurrentUser: () => authAdmin?.getUser() || null,
  initialRoute: activeRouteKey,
  initialMode: welcome.isOpen() ? 'welcome' : 'corner',
});

authAdmin.refreshSession().then(user => {
  authReady = true;
  const current = nav.getCurrentRoute();
  if (user) {
    welcome.closeImmediately({ focusMain: false });
    nabiz?.setMode('corner');
    if (user.kullanici_turu_tamamlandi === false && current.key !== 'account') {
      nav.navigate('#/hesabim');
    } else if (current.key === 'login' || current.key === 'register' || current.key === 'admin-login') {
      nav.navigate(authAdmin.isAdmin() ? '#/admin' : '#/hucre-analizi');
    } else if (current.adminOnly && !authAdmin.isAdmin()) {
      nav.navigate('#/ana-sayfa');
    } else {
      const target = pendingScrollTarget;
      pendingScrollTarget = null;
      cells.onRoute(current.key);
      hePreview.onRoute(current.key);
      historyArchive.onRoute(current.key);
      datasets.onRoute(current.key, { scrollTarget: target });
      galleryLabs.onRoute(current.key, { scrollTarget: target });
      authAdmin.onRoute(current.key, { scrollTarget: target });
      homeDashboard.onRoute(current.key);
      homeCarousel.setActive(current.key === 'home');
    }
  } else {
    const targetHash = current.adminOnly
      ? '#/admin-giris'
      : (!WELCOME_ROUTE_KEYS.has(current.key) ? '#/giris' : null);
    if (targetHash) {
      nav.navigate(targetHash);
    } else {
      welcome.showPanel(routeKeyToWelcomePanel(current.key), { focus: false });
    }
  }
});
