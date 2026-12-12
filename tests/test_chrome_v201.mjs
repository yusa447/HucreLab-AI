import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE_URL = (process.env.TEST_BASE_URL || 'http://127.0.0.1:3099').replace(/\/$/, '');
const OUT_DIR = process.env.SCREENSHOT_DIR || path.resolve(import.meta.dirname, '..', 'docs', 'images');
const CAPTURE = process.env.CAPTURE_SCREENSHOTS === '1';
const RUN_SEGMENT = process.env.RUN_SEGMENT !== '0';
const CHROME_EXE = process.env.CHROMIUM_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const RUN_ID = Date.now();
const TEST_USER = `ogrenci_demo_${RUN_ID}`;
const TEST_EMAIL = `${TEST_USER}@ornek.local`;
const results = { checks: {}, screenshots: [], errors: [] };

const sleep = ms => new Promise(r => setTimeout(r, ms));

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const txt = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'JS exception';
        this.exceptions.push(txt);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed');
    }
    return res.result?.value;
  }
  async waitFor(condExpr, timeoutMs = 15000, label = condExpr) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.eval(`return Boolean(${condExpr});`);
      if (ok) return;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for: ${label}`);
  }
  async clickPoint(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async screenshot(filePath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(filePath, Buffer.from(data, 'base64'));
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchChrome(port, userDataDir) {
  const proc = spawn(CHROME_EXE, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const pageTarget = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) return { proc, wsUrl: pageTarget.webSocketDebuggerUrl };
      }
    } catch {}
  }
  proc.kill();
  throw new Error('Chrome DevTools endpoint did not start');
}

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CdpSession(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  return cdp;
}

async function checkNoOverflow(cdp, label) {
  const info = await cdp.eval(`return {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth
  };`);
  const ok = info.scrollWidth <= info.clientWidth + 1;
  results.checks[`no_overflow_${label}`] = { ok, ...info };
  if (!ok) throw new Error(`Horizontal overflow on ${label}: ${JSON.stringify(info)}`);
}

const tmpDir1 = await fs.mkdtemp(path.join(os.tmpdir(), 'hl-cdp-desk-'));
const tmpDir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'hl-cdp-mob-'));
let chrome1, chrome2;

try {
  // ================= DESKTOP 1440x900 =================
  chrome1 = await launchChrome(9223, tmpDir1);
  const cdp = await connectCdp(chrome1.wsUrl);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  await cdp.send('Page.navigate', { url: `${BASE_URL}/index.html` });
  await cdp.waitFor(`document.getElementById('welcome-screen') && !document.getElementById('welcome-screen').hidden && document.getElementById('welcome-register-btn')`, 15000, 'welcome-screen visible');
  await sleep(600);
  if (CAPTURE) {
    await cdp.screenshot(path.join(OUT_DIR, 'v201-welcome-desktop.png'));
    results.screenshots.push('v201-welcome-desktop.png');
  }

  // Register normal user (unique per run so repeated runs on the same DB never hit 409)
  await cdp.eval(`document.getElementById('welcome-register-btn').click();`);
  await cdp.waitFor(`!document.getElementById('welcome-panel-register')?.hidden`, 5000, 'register panel');
  await cdp.eval(`
    document.getElementById('reg-username').value = '${TEST_USER}';
    document.getElementById('reg-email').value = '${TEST_EMAIL}';
    document.getElementById('reg-password').value = 'DemoPass123!';
    document.getElementById('reg-user-type').value = 'ogrenci';
    document.querySelector('#register-form button[type="submit"]').click();
  `);
  await cdp.waitFor(`document.getElementById('welcome-screen')?.hidden === true`, 15000, 'logged in');
  await sleep(700);

  // Unauthorized admin route & API blocked
  await cdp.eval(`window.location.hash = '#/admin';`);
  await sleep(500);
  const homeVisAfterAdmin = await cdp.eval(`return !document.getElementById('view-home').hidden;`);
  const unauthCodes = await cdp.eval(`
    const r1 = await fetch('/api/admin/overview', { credentials: 'include' });
    const r2 = await fetch('/api/labs', { credentials: 'include' });
    const r3 = await fetch('/api/labs/1', { method: 'PATCH', credentials: 'include', headers: {'Content-Type':'application/json'}, body: '{}' });
    return [r1.status, r2.status, r3.status];
  `);
  if (!homeVisAfterAdmin || unauthCodes.some(c => c !== 403)) {
    throw new Error(`Admin authz check failed: homeVis=${homeVisAfterAdmin}, codes=${JSON.stringify(unauthCodes)}`);
  }
  results.checks.normal_user_admin_blocked = { redirectedToHome: true, statusCodes: unauthCodes };

  // Home Right Info Panel (#home-info-aside), xx-large & xx-small, User Lab Form (6 types)
  await cdp.waitFor(`document.getElementById('user-lab-name')?.value?.length > 0`, 10000, 'user-lab-name populated');
  const homeChecks = await cdp.eval(`
    const aside = document.getElementById('home-info-aside');
    const comp = document.querySelector('.home-compare-card');
    const aRect = aside.getBoundingClientRect();
    const cRect = comp.getBoundingClientRect();
    const xxlPx = parseFloat(getComputedStyle(document.querySelector('#home-title.typography-xxl')).fontSize);
    const xxsPx = parseFloat(getComputedStyle(document.querySelector('.home-aside-micro.typography-xxs')).fontSize);
    const img = document.getElementById('user-lab-image-preview');
    return {
      asideParagraphs: aside.querySelectorAll('p').length,
      asideX: Math.round(aRect.x),
      compareX: Math.round(cRect.x),
      xxlPx,
      xxsPx,
      labOptions: document.querySelectorAll('#user-lab-select option').length,
      labName: document.getElementById('user-lab-name').value,
      labCount: document.getElementById('user-lab-sample-count').value,
      labDate: document.getElementById('user-lab-established-date').value,
      labAddress: document.getElementById('user-lab-address').value,
      labPhone: document.getElementById('user-lab-phone').value,
      labDesc: document.getElementById('user-lab-description').value,
      labImgOk: img.complete && img.naturalWidth > 0,
      labReadonly: document.getElementById('user-lab-name').readOnly
    };
  `);
  if (homeChecks.asideParagraphs < 4 || homeChecks.asideX <= homeChecks.compareX + 200) {
    throw new Error(`Home right aside failed: ${JSON.stringify(homeChecks)}`);
  }
  if (homeChecks.xxlPx < 30 || homeChecks.xxsPx > 10.5) {
    throw new Error(`Typography xx-large/xx-small failed: ${JSON.stringify(homeChecks)}`);
  }
  if (homeChecks.labOptions < 3 || !homeChecks.labName || !homeChecks.labCount || !homeChecks.labDate || !homeChecks.labAddress || !homeChecks.labPhone || !homeChecks.labImgOk || !homeChecks.labReadonly) {
    throw new Error(`User lab form 6 types failed: ${JSON.stringify(homeChecks)}`);
  }
  results.checks.home_desktop_checks = homeChecks;
  await checkNoOverflow(cdp, 'desktop_home');

  if (CAPTURE) {
    await cdp.eval(`window.scrollTo(0, 0);`);
    await sleep(300);
    await cdp.screenshot(path.join(OUT_DIR, 'v201-home-desktop.png'));
    results.screenshots.push('v201-home-desktop.png');
    await cdp.eval(`document.getElementById('home-lab-directory').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(300);
    await cdp.screenshot(path.join(OUT_DIR, 'v201-home-lab-form-desktop.png'));
    results.screenshots.push('v201-home-lab-form-desktop.png');
  }

  // Platform guide: 2x2 Quadrant, Iframe, In-page scroll link, Responsive Image Map (3 regions on Desktop)
  await cdp.eval(`
    const d = document.getElementById('home-guide-details');
    if (!d.open) d.open = true;
    document.getElementById('home-iframe-sec').scrollIntoView({ behavior: 'instant', block: 'center' });
  `);
  await cdp.waitFor(`(document.querySelector('#home-iframe-sec iframe.lab-iframe')?.contentDocument?.body?.innerText?.trim()?.length || 0) > 10`, 8000, 'lazy iframe loaded');
  const guideInfo = await cdp.eval(`
    const qBoxes = document.querySelectorAll('#home-quadrant .quadrant-box').length;
    const iframe = document.querySelector('#home-iframe-sec iframe.lab-iframe');
    const iframeText = iframe?.contentDocument?.body?.innerText?.trim()?.slice(0, 80) || '';
    const scrollLinks = document.querySelectorAll('#home-guide-details a[data-scroll-target]').length;
    return { qBoxes, iframeText, scrollLinks };
  `);
  if (guideInfo.qBoxes !== 4 || !guideInfo.iframeText || guideInfo.scrollLinks < 3) {
    throw new Error(`Guide quadrant/iframe failed: ${JSON.stringify(guideInfo)}`);
  }
  results.checks.quadrant_iframe_scrolllinks = guideInfo;

  // Click all 3 regions of responsive image map on Desktop
  for (const [fracX, expectedViewId] of [[0.16, 'view-cells'], [0.50, 'view-history'], [0.84, 'view-datasets']]) {
    await cdp.eval(`document.getElementById('nav-home').click();`);
    await cdp.waitFor(`!document.getElementById('view-home').hidden`, 5000, 'home view');
    await cdp.eval(`
      const d = document.getElementById('home-guide-details');
      if (!d.open) d.open = true;
      document.getElementById('cellpose-regions-img').scrollIntoView({ behavior: 'instant', block: 'center' });
    `);
    await sleep(350);
    const box = await cdp.eval(`
      const r = document.getElementById('cellpose-regions-img').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    `);
    await cdp.clickPoint(box.x + box.w * fracX, box.y + box.h * 0.5);
    await cdp.waitFor(`!document.getElementById('${expectedViewId}').hidden`, 5000, `imagemap desktop -> ${expectedViewId}`);
  }
  results.checks.imagemap_desktop_3_regions = true;

  // Datasets: Ticker, 10-slide carousel, &nbsp; tech results
  await cdp.eval(`document.getElementById('nav-datasets').click();`);
  await cdp.waitFor(`!document.getElementById('view-datasets').hidden`, 5000, 'datasets view');
  await sleep(500);
  const dsCheck = await cdp.eval(`
    const ticker = document.querySelector('.ticker-bar .ticker-track')?.textContent?.trim() || '';
    const cap1 = document.getElementById('ds-img-caption')?.textContent?.trim() || '';
    document.getElementById('ds-img-next').click();
    const cap2 = document.getElementById('ds-img-caption')?.textContent?.trim() || '';
    const hasNbsp = document.getElementById('ds-tech-results').innerHTML.includes('&nbsp;&nbsp;&nbsp;');
    return { tickerLen: ticker.length, cap1, cap2, hasNbsp };
  `);
  if (!dsCheck.tickerLen || !dsCheck.cap1 || dsCheck.cap1 === dsCheck.cap2 || !dsCheck.hasNbsp) {
    throw new Error(`Datasets check failed: ${JSON.stringify(dsCheck)}`);
  }
  results.checks.datasets_ticker_carousel_nbsp = dsCheck;
  await checkNoOverflow(cdp, 'desktop_datasets');
  if (CAPTURE) {
    await cdp.eval(`window.scrollTo(0, 0);`);
    await sleep(250);
    await cdp.screenshot(path.join(OUT_DIR, 'v201-datasets-desktop.png'));
    results.screenshots.push('v201-datasets-desktop.png');
  }

  // Real CellposeDINO CUDA segmentation + Analysis History dynamic table formatting
  await cdp.eval(`document.getElementById('nav-cells').click();`);
  await cdp.waitFor(`!document.getElementById('view-cells').hidden`, 5000, 'cells view');
  if (RUN_SEGMENT) {
    await cdp.eval(`
      document.getElementById('cells-sample').click();
      document.getElementById('cells-analysis-name').value = 'V2.0.1 Dogrulama Analizi';
      document.getElementById('cells-researcher-notes').value = 'Gercek CellposeDINO CUDA testi';
    `);
    await cdp.waitFor(`!document.getElementById('cells-submit').disabled`, 5000, 'submit enabled');
    await cdp.eval(`document.getElementById('cells-submit').click();`);
    await cdp.waitFor(`!document.getElementById('cells-result').hidden`, 185000, 'segmentation result');
    await sleep(400);
    const segInfo = await cdp.eval(`return {
      count: document.getElementById('cells-count').textContent,
      time: document.getElementById('cells-time').textContent,
      coverage: document.getElementById('cells-coverage').textContent
    };`);
    results.checks.real_cuda_segmentation_ui = segInfo;
    await checkNoOverflow(cdp, 'desktop_cells');
    if (CAPTURE) {
      await cdp.eval(`window.scrollTo(0, 0);`);
      await sleep(250);
      await cdp.screenshot(path.join(OUT_DIR, 'v201-cells-desktop.png'));
      results.screenshots.push('v201-cells-desktop.png');
    }

    // History view: dynamic table formatting (strong, em, u, vertical-align: bottom)
    await cdp.eval(`document.getElementById('nav-history').click();`);
    await cdp.waitFor(`document.querySelectorAll('#history-rows tr').length > 0`, 10000, 'history rows');
    const histFmt = await cdp.eval(`
      const tr = document.querySelector('#history-rows tr');
      const td = tr.querySelector('td');
      return {
        rows: document.querySelectorAll('#history-rows tr').length,
        hasStrong: tr.querySelectorAll('strong').length > 0,
        hasEm: tr.querySelectorAll('em').length > 0,
        hasU: tr.querySelectorAll('u').length > 0,
        vAlign: getComputedStyle(td).verticalAlign
      };
    `);
    if (!histFmt.hasStrong || !histFmt.hasEm || !histFmt.hasU || histFmt.vAlign !== 'bottom') {
      throw new Error(`History table formatting failed: ${JSON.stringify(histFmt)}`);
    }
    results.checks.history_table_formatting = histFmt;
    await checkNoOverflow(cdp, 'desktop_history');
    if (CAPTURE) {
      await cdp.eval(`window.scrollTo(0, 0);`);
      await sleep(250);
      await cdp.screenshot(path.join(OUT_DIR, 'v201-history-desktop.png'));
      results.screenshots.push('v201-history-desktop.png');
    }
  }

  // Logout & Admin login (admin / 1234)
  await cdp.eval(`document.getElementById('auth-logout-btn').click();`);
  await cdp.waitFor(`!document.getElementById('welcome-screen').hidden`, 10000, 'back to welcome');
  await cdp.eval(`document.getElementById('welcome-admin-login').click();`);
  await cdp.waitFor(`!document.getElementById('welcome-panel-admin-login').hidden`, 5000, 'admin login panel');
  await cdp.eval(`
    document.getElementById('admin-login-username').value = 'admin';
    document.getElementById('admin-login-password').value = '1234';
    document.querySelector('#admin-login-form button[type="submit"]').click();
  `);
  await cdp.waitFor(`document.getElementById('welcome-screen').hidden && !document.getElementById('view-admin').hidden`, 15000, 'admin view');
  await sleep(700);
  await checkNoOverflow(cdp, 'desktop_admin');
  if (CAPTURE) {
    await cdp.eval(`window.scrollTo(0, 0);`);
    await sleep(200);
    await cdp.screenshot(path.join(OUT_DIR, 'v201-admin-desktop.png'));
    results.screenshots.push('v201-admin-desktop.png');
  }

  // Admin Labs tab update & verify sync to #user-lab-form (with guaranteed restore on error)
  await cdp.eval(`document.getElementById('admin-tab-btn-labs').click();`);
  await cdp.waitFor(`document.getElementById('lab-name')?.value?.length > 0`, 10000, 'admin lab loaded');
  const origLabCount = await cdp.eval(`return document.getElementById('lab-sample-count').value;`);
  const updatedLabCount = String(Number(origLabCount) + 5);
  let labMutated = false;
  try {
    await cdp.eval(`
      document.getElementById('lab-sample-count').value = '${updatedLabCount}';
      document.querySelector('#lab-info-form button[type="submit"]').click();
    `);
    await cdp.waitFor(`document.getElementById('lab-form-status')?.textContent?.includes('güncellendi')`, 10000, 'lab updated');
    labMutated = true;
    if (CAPTURE) {
      await cdp.eval(`document.getElementById('admin-lab-section').scrollIntoView({ behavior: 'instant', block: 'start' });`);
      await sleep(250);
      await cdp.screenshot(path.join(OUT_DIR, 'v201-admin-labs-desktop.png'));
      results.screenshots.push('v201-admin-labs-desktop.png');
    }

    // Navigate to Home and confirm #user-lab-sample-count reflects updated value
    await cdp.eval(`document.getElementById('nav-home').click();`);
    await cdp.waitFor(`document.getElementById('user-lab-sample-count')?.value === '${updatedLabCount}'`, 10000, 'user lab synced');
    results.checks.admin_lab_update_synced = { orig: origLabCount, updated: updatedLabCount };
  } finally {
    if (labMutated) {
      await cdp.eval(`
        const listRes = await fetch('/api/labs', { credentials: 'include' });
        const listJson = await listRes.json();
        const lab1 = (listJson.data || []).find(l => l.id === 1);
        if (lab1) {
          await fetch('/api/labs/1', {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...lab1, ornek_sayisi: ${Number(origLabCount)} }),
          });
        }
      `).catch(() => {});
    }
  }

  if (cdp.exceptions.length > 0) {
    throw new Error(`Desktop JS exceptions: ${JSON.stringify(cdp.exceptions)}`);
  }
  cdp.close();
  chrome1.proc.kill();
  chrome1 = null;

  // ================= MOBILE 390x844 =================
  chrome2 = await launchChrome(9224, tmpDir2);
  const mcdp = await connectCdp(chrome2.wsUrl);
  await mcdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  await mcdp.send('Page.navigate', { url: `${BASE_URL}/index.html` });
  await mcdp.waitFor(`!document.getElementById('welcome-screen')?.hidden`, 15000, 'mobile welcome');
  await mcdp.eval(`document.getElementById('welcome-email-login').click();`);
  await mcdp.waitFor(`!document.getElementById('welcome-panel-login')?.hidden`, 5000, 'mobile login');
  await mcdp.eval(`
    document.getElementById('login-identifier').value = '${TEST_USER}';
    document.getElementById('login-password').value = 'DemoPass123!';
    document.querySelector('#login-form button[type="submit"]').click();
  `);
  await mcdp.waitFor(`document.getElementById('welcome-screen').hidden`, 15000, 'mobile logged in');
  await mcdp.eval(`window.location.hash = '#/ana-sayfa';`);
  await mcdp.waitFor(`!document.getElementById('view-home').hidden && document.getElementById('user-lab-name')?.value?.length > 0`, 10000, 'mobile home ready');
  await sleep(400);

  const mobLayout = await mcdp.eval(`
    const a = document.getElementById('home-info-aside').getBoundingClientRect();
    const c = document.querySelector('.home-compare-card').getBoundingClientRect();
    return { asideY: Math.round(a.y), compareBottom: Math.round(c.y + c.height) };
  `);
  if (mobLayout.asideY < mobLayout.compareBottom - 5) {
    throw new Error(`Mobile aside did not stack below compare card: ${JSON.stringify(mobLayout)}`);
  }
  results.checks.mobile_aside_stacked = mobLayout;
  await checkNoOverflow(mcdp, 'mobile_home');
  if (CAPTURE) {
    await mcdp.eval(`window.scrollTo(0, 0);`);
    await sleep(250);
    await mcdp.screenshot(path.join(OUT_DIR, 'v201-home-mobile.png'));
    results.screenshots.push('v201-home-mobile.png');
  }

  // Mobile Responsive Image Map (3 regions)
  for (const [fracX, expectedViewId] of [[0.16, 'view-cells'], [0.50, 'view-history'], [0.84, 'view-datasets']]) {
    await mcdp.eval(`window.location.hash = '#/ana-sayfa';`);
    await mcdp.waitFor(`!document.getElementById('view-home').hidden`, 5000, 'mobile home');
    await mcdp.eval(`
      const d = document.getElementById('home-guide-details');
      if (!d.open) d.open = true;
      document.getElementById('cellpose-regions-img').scrollIntoView({ behavior: 'instant', block: 'center' });
    `);
    await sleep(350);
    const box = await mcdp.eval(`
      const img = document.getElementById('cellpose-regions-img');
      const r = img.getBoundingClientRect();
      const coords = Array.from(document.querySelectorAll('map[name="cellpose-regions-map"] area')).map(a => a.getAttribute('coords'));
      return { x: r.x, y: r.y, w: r.width, h: r.height, coords };
    `);
    if (box.w > 390) throw new Error(`Mobile image map wider than 390px: ${JSON.stringify(box)}`);
    await checkNoOverflow(mcdp, 'mobile_imagemap');
    await mcdp.clickPoint(box.x + box.w * fracX, box.y + box.h * 0.5);
    await mcdp.waitFor(`!document.getElementById('${expectedViewId}').hidden`, 5000, `imagemap mobile -> ${expectedViewId}`);
    results.checks[`imagemap_mobile_${expectedViewId}`] = { imgWidth: Math.round(box.w), scaledCoords: box.coords };
  }

  if (mcdp.exceptions.length > 0) {
    throw new Error(`Mobile JS exceptions: ${JSON.stringify(mcdp.exceptions)}`);
  }
  mcdp.close();
  chrome2.proc.kill();
  chrome2 = null;

  console.log(JSON.stringify(results, null, 2));
  console.log('FULL_CHROME_CDP_V201_PASS');
} finally {
  if (chrome1) try { chrome1.proc.kill(); } catch {}
  if (chrome2) try { chrome2.proc.kill(); } catch {}
  await fs.rm(tmpDir1, { recursive: true, force: true }).catch(() => {});
  await fs.rm(tmpDir2, { recursive: true, force: true }).catch(() => {});
}
