import { EvaluationFlow, questions } from './evaluation-flow.mjs';
import { initNavigation } from './navigation.js';
import { initHomeCarousel } from './home.js';
import { initWelcomeScreen, routeKeyToWelcomePanel } from './welcome.js';
import { initNabiz } from './nabiz.js';
import { initCells } from './cells.js';
import { initAuthAndAdmin } from './auth-admin.js';
import { initGalleryAndLabs } from './gallery-labs.js';

const API = 'http://127.0.0.1:3000/api';
const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
let flow = new EvaluationFlow();
let choicesVersion = 0;
let ready = false;
let waitingDraft = '';
let nextChoiceAt = 0;
let activeRouteKey = 'home';
let hospitalsInitialized = false;
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
$('visitDate').max = today();
async function api(path, options = {}) {
  try {
    const response = await fetch(`${API}${path}`, { ...options, signal: AbortSignal.timeout(10000) });
    const payload = await response.json();
    if (!response.ok) throw Object.assign(new Error(payload.error || 'İstek tamamlanamadı.'), { fromApi: true });
    return payload.data;
  } catch (error) {
    if (error.fromApi) throw error;
    throw new Error('API bağlantısı kurulamadı. Yerel API’nin çalıştığını kontrol edip yeniden deneyin.');
  }
}
function message(id, text, error = false) {
  $(id).textContent = text;
  $(id).hidden = !text;
  if (id === 'connection') $(id).className = `notice${error ? ' error' : ''}`;
}
function resetSelect(id, placeholder) {
  $(id).replaceChildren(new Option(placeholder, ''));
  $(id).disabled = true;
}
function fillSelect(id, rows, placeholder) {
  resetSelect(id, rows.length ? placeholder : 'Seçenek bulunamadı');
  rows.forEach(row => $(id).add(new Option(row.name, row.id)));
  $(id).disabled = rows.length === 0;
}
function clearErrors() {
  document.querySelectorAll('.field-error').forEach(node => { node.textContent = ''; node.hidden = true; });
  document.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
}
function validateVisit() {
  clearErrors();
  $('visitDate').max = today();
  let first;
  for (const key of ['hospitalId', 'branchId', 'doctorId', 'visitDate']) {
    const field = $(key);
    const invalid = !field.value || (key === 'visitDate' && (!field.validity.valid || field.value > today()));
    if (invalid) {
      message(`${key}-error`, key === 'visitDate' ? 'Bugün veya geçmiş geçerli bir tarih seçin.' : 'Geçerli bir seçim yapın.');
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', `${key}-error`);
      first ??= field;
    }
  }
  if (first) { message('visit-error', 'İşaretlenen ziyaret bilgilerini tamamlayın.'); first.focus(); return null; }
  return { hospitalId: Number($('hospitalId').value), branchId: Number($('branchId').value), doctorId: Number($('doctorId').value), visitDate: $('visitDate').value };
}
async function loadHospitals() {
  ready = false;
  $('start').disabled = true;
  $('retry-connection').hidden = true;
  message('connection', 'Hastaneler yükleniyor…');
  try {
    const rows = await api('/hospitals');
    fillSelect('hospitalId', rows, 'Hastane seçin');
    ready = rows.length > 0;
    message('connection', rows.length ? '' : 'Henüz hastane kaydı yok.');
  } catch (error) { message('connection', error.message, true); $('retry-connection').hidden = false; }
  $('start').disabled = !ready;
}
$('retry-connection').addEventListener('click', loadHospitals);
$('hospitalId').addEventListener('change', async () => {
  const version = ++choicesVersion;
  clearErrors();
  resetSelect('branchId', 'Önce hastane seçin');
  resetSelect('doctorId', 'Önce branş seçin');
  $('visitDate').value = ''; $('visitDate').disabled = true;
  message('connection', '');
  if (!$('hospitalId').value) return;
  message('connection', 'Branşlar yükleniyor…');
  try {
    const rows = await api(`/branches?hospitalId=${$('hospitalId').value}`);
    if (version !== choicesVersion) return;
    fillSelect('branchId', rows, 'Branş seçin');
    message('connection', rows.length ? '' : 'Bu hastanede branş bulunamadı.');
  } catch (error) { if (version === choicesVersion) message('connection', `${error.message} Hastaneyi yeniden seçerek deneyin.`, true); }
});
$('branchId').addEventListener('change', async () => {
  const version = ++choicesVersion;
  clearErrors();
  resetSelect('doctorId', 'Önce branş seçin');
  $('visitDate').value = ''; $('visitDate').disabled = true;
  message('connection', '');
  if (!$('branchId').value) return;
  message('connection', 'Doktorlar yükleniyor…');
  try {
    const rows = await api(`/doctors?hospitalId=${$('hospitalId').value}&branchId=${$('branchId').value}`);
    if (version !== choicesVersion) return;
    fillSelect('doctorId', rows, 'Doktor seçin');
    message('connection', rows.length ? '' : 'Bu branşta doktor bulunamadı.');
  } catch (error) { if (version === choicesVersion) message('connection', `${error.message} Branşı yeniden seçerek deneyin.`, true); }
});
$('doctorId').addEventListener('change', () => {
  clearErrors(); $('visitDate').value = ''; $('visitDate').max = today(); $('visitDate').disabled = !$('doctorId').value;
});
function selectedText(id) { return $(id).selectedOptions[0]?.textContent || ''; }
function render(focus = true) {
  const shouldFocus = focus && activeRouteKey === 'evaluate';
  const stage = flow.stage;
  $('visit-stage').hidden = stage !== 'visit';
  $('question-stage').hidden = stage !== 'questions';
  $('save-stage').hidden = !['ready', 'saving', 'error'].includes(stage);
  $('report-stage').hidden = stage !== 'report';
  $('evaluation').hidden = stage === 'report';
  for (const key of ['visit', 'questions', 'report']) {
    const current = (key === 'questions' && ['questions', 'ready', 'saving', 'error'].includes(stage)) || stage === key;
    if (current) $(`stage-${key}`).setAttribute('aria-current', 'step'); else $(`stage-${key}`).removeAttribute('aria-current');
  }
  if (stage === 'questions') {
    const index = flow.index;
    const question = questions[index];
    const waiting = question.key === 'waitingMinutes';
    $('progress-text').textContent = `Soru ${index + 1} / 7`;
    $('progress').value = index + 1;
    $('question-category').textContent = index < 3 ? 'DOKTORLA İLETİŞİM' : 'HASTANE HİZMETLERİ';
    $('question-title').textContent = question.title;
    $('question-hint').textContent = index < 3 ? 'Bu ifadeye ne kadar katılıyorsunuz?' : waiting ? 'Dakikayı yazdıktan sonra Devam’a basın veya uygulanamayan yanıtı seçin.' : 'Deneyiminize en uygun yanıtı seçin.';
    $('visit-context').textContent = `${selectedText('hospitalId')} · ${selectedText('branchId')} · ${selectedText('doctorId')}`;
    $('question-options').replaceChildren();
    $('waiting-area').hidden = !waiting;
    $('waitingMinutes').disabled = !waiting;
    $('question-footer').textContent = index === 6 ? 'Son yanıtınızla değerlendirmeniz kaydedilir.' : waiting ? 'Dakika girişi Devam ile onaylanır.' : 'Seçtiğinizde sonraki soruya geçilir.';
    if (waiting) {
      $('waitingMinutes').value = waitingDraft;
      $('waiting-null').setAttribute('aria-pressed', String(Object.hasOwn(flow.answers, question.key) && flow.answers[question.key] === null));
    } else {
      for (const option of question.options) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'answer-option';
        if (option.value === null) button.classList.add('not-applicable');
        button.setAttribute('aria-pressed', String(Object.hasOwn(flow.answers, question.key) && flow.answers[question.key] === option.value));
        if (option.score) {
          const score = document.createElement('span'); score.className = 'option-score'; score.textContent = option.score; button.append(score);
        }
        const label = document.createElement('span'); label.textContent = option.label; button.append(label);
        button.addEventListener('click', event => { if (event.detail < 2) choose(index, option.value); });
        $('question-options').append(button);
      }
    }
    if (shouldFocus) $('question-title').focus();
  } else if (['saving', 'error'].includes(stage)) {
    $('save-title').textContent = stage === 'saving' ? 'Değerlendirmeniz kaydediliyor…' : 'Değerlendirme kaydedilemedi';
    $('save-message').textContent = stage === 'saving' ? 'Yedi yanıtınız aynı ziyaret olarak kaydediliyor.' : `${flow.error.message} Yanıtlarınız korundu. Tekrar denediğinizde aynı değerlendirme gönderilir.`;
    $('retry-save').hidden = stage !== 'error';
    $('retry-save').disabled = stage === 'saving';
    $('save-stage').setAttribute('aria-busy', String(stage === 'saving'));
    if (shouldFocus) $('save-title').focus();
  } else if (stage === 'report') {
    renderReport(flow.result);
    if (shouldFocus) $('report-title').focus();
  } else if (shouldFocus) $('visit-heading').focus();
}
function choose(index, value) {
  if (flow.stage !== 'questions' || flow.index !== index || Date.now() < nextChoiceAt) return;
  nextChoiceAt = Date.now() + 300;
  clearErrors();
  flow.answer(value);
  if (flow.stage === 'ready') persist(); else render();
}
$('waitingMinutes').addEventListener('input', () => { waitingDraft = $('waitingMinutes').value; message('question-error', ''); $('waitingMinutes').removeAttribute('aria-invalid'); });
$('waiting-null').addEventListener('click', event => {
  if (event.detail > 1 || flow.stage !== 'questions' || flow.index !== 3 || Date.now() < nextChoiceAt) return;
  waitingDraft = ''; choose(3, null);
});
$('back').addEventListener('click', () => {
  clearErrors();
  if (flow.back()) { nextChoiceAt = 0; render(); }
});
$('evaluation').addEventListener('submit', event => {
  event.preventDefault();
  if (flow.stage === 'visit') {
    const visit = validateVisit();
    if (visit && ready && flow.begin(visit)) { nextChoiceAt = 0; render(); }
  } else if (flow.stage === 'questions' && flow.index === 3) {
    const input = $('waitingMinutes');
    const minutes = Number(input.value);
    if (!input.value || !input.validity.valid || !Number.isInteger(minutes) || minutes < 0) {
      message('question-error', 'Negatif olmayan tam dakika girin. Zamanında kabul için 0 yazın.');
      input.setAttribute('aria-invalid', 'true'); input.focus(); return;
    }
    choose(3, minutes);
  }
});
async function persist() {
  if (!['ready', 'error'].includes(flow.stage)) return;
  const request = flow.save(body => api('/visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  render();
  await request;
  render();
}
$('retry-save').addEventListener('click', persist);
function scoreCard(target, score, count, label) {
  const value = document.createElement('div');
  value.className = score === null ? 'empty' : 'big-score';
  value.textContent = score === null ? 'Henüz veri yok' : number.format(score);
  if (score !== null) { const unit = document.createElement('small'); unit.textContent = ' / 5'; value.append(unit); }
  const valid = document.createElement('span'); valid.className = 'score-count'; valid.textContent = `${count} geçerli ziyaret · ${label}`;
  $(target).replaceChildren(value, valid);
}
function renderReport(data) {
  const { visit, profile, services } = data;
  $('visit-number').textContent = visit.id;
  const date = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul' }).format(new Date(`${visit.visitDate}T12:00:00Z`));
  $('personal-context').textContent = `${profile.doctor.hospital_name} · ${profile.doctor.branch_name} · ${profile.doctor.name} · ${date}`;
  scoreCard('personal-score', visit.communicationScore, visit.communicationScore === null ? 0 : 1, 'Kişisel iletişim puanı');
  $('profile-name').textContent = profile.doctor.name;
  $('profile-detail').textContent = `${profile.doctor.hospital_name} · ${profile.doctor.branch_name}`;
  scoreCard('profile-result', profile.communication.score, profile.communication.count, 'İletişim puanı');
  $('services-context').textContent = `${profile.doctor.hospital_name} · ${profile.doctor.branch_name} · Tüm kayıtlar`;
  $('services-result').replaceChildren();
  for (const [key, title, unit] of [['waiting', 'Bekleme medyanı', ' dakika'], ['wayfinding', 'Yön bulma ortalaması', ' / 5'], ['cleanliness', 'Temizlik ortalaması', ' / 5'], ['queue', 'Görsel sıra takibi', '%']]) {
    const metric = document.createElement('div'); metric.className = 'metric';
    const label = document.createElement('span'); label.className = 'metric-title'; label.textContent = title;
    const value = document.createElement('strong');
    value.textContent = services[key].value === null ? 'Henüz veri yok' : key === 'queue' ? `%${number.format(services[key].value)}` : `${number.format(services[key].value)}${unit}`;
    const valid = document.createElement('small'); valid.textContent = `${services[key].count} geçerli yanıt`;
    metric.append(label, value, valid); $('services-result').append(metric);
  }
}
$('new-evaluation').addEventListener('click', () => {
  flow = new EvaluationFlow(); waitingDraft = ''; nextChoiceAt = 0; choicesVersion++;
  $('hospitalId').value = '';
  resetSelect('branchId', 'Önce hastane seçin'); resetSelect('doctorId', 'Önce branş seçin');
  $('visitDate').value = ''; $('visitDate').disabled = true;
  clearErrors(); message('connection', ''); render();
});
render(false);
const WELCOME_ROUTE_KEYS = new Set(['home', 'login', 'register', 'admin-login']);
const homeCarousel = initHomeCarousel();
const cells = initCells(API);
const galleryLabs = initGalleryAndLabs(API);
let nabiz = null;
let welcome = null;
let nav = null;
let authReady = false;
const authAdmin = initAuthAndAdmin(API, {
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
  onRouteChange(route, { initial }) {
    activeRouteKey = route.key;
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
      cells.onRoute(route.key);
      galleryLabs.onRoute(route.key);
      authAdmin.onRoute(route.key);
      homeCarousel.setActive(route.key === 'home');
    }
    nabiz?.setRoute(route.key);
    if (route.key === 'evaluate' && !hospitalsInitialized) {
      hospitalsInitialized = true;
      loadHospitals();
    }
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
  initialRoute: activeRouteKey,
  initialMode: welcome.isOpen() ? 'welcome' : 'corner',
});
authAdmin.refreshSession().then(user => {
  authReady = true;
  const current = nav.getCurrentRoute();
  if (user) {
    welcome.closeImmediately({ focusMain: false });
    nabiz?.setMode('corner');
    if (current.key === 'login' || current.key === 'register' || current.key === 'admin-login') {
      nav.navigate(authAdmin.isAdmin() ? '#/admin' : '#/hucre-analizi');
    } else if (current.adminOnly && !authAdmin.isAdmin()) {
      nav.navigate('#/ana-sayfa');
    } else {
      cells.onRoute(current.key);
      galleryLabs.onRoute(current.key);
      authAdmin.onRoute(current.key);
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
