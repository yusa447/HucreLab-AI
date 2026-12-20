import {datasetSample,renderRecordDetail,recordExportBlob} from './record-table.js';
import {triggerBlobDownload} from './export-utils.js';
const USER_TYPE_LABELS = {
  ogrenci: 'Öğrenci',
  akademisyen: 'Akademisyen',
  arastirmaci: 'Bilim İnsanı / Araştırmacı',
  laboratuvar_calisani: 'Laboratuvar Çalışanı',
  bagimsiz_kullanici: 'Bağımsız Kullanıcı',
};

const ROLE_LABELS = {
  yonetici: 'Yönetici (Admin)',
  kullanici: 'Kullanıcı',
};

export function initAuthAndAdmin(api, { onUserChange, onNavigate, onLoginSuccess, onLogout } = {}) {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
  const fmtSec = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const DEFAULT_AVATAR = 'assets/nabiz/nabiz-fallback.png';
  const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
  const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

  let currentUser = null;
  let googleEnabled = false;
  let accountGen = 0;
  let accountAbortCtrl = null;
  let pendingAvatarFile = null;
  let pendingAvatarPreviewUrl = null;
  let presetChangedExplicitly = false;
  let editingProfile = false;
  function setProfileEditing(editing) {
    editingProfile = editing;
    if ($('acc-full-name')) $('acc-full-name').readOnly = !editing;
    if ($('acc-username')) $('acc-username').readOnly = !editing || Boolean(currentUser?.yerel_demo_admin);
    if ($('acc-edit')) $('acc-edit').hidden = editing;
    if ($('acc-cancel')) $('acc-cancel').hidden = !editing;
  }
  $('acc-edit')?.addEventListener('click', () => { setProfileEditing(true); $('acc-full-name')?.focus(); });
  $('acc-cancel')?.addEventListener('click', () => {
    clearPendingAvatar(); presetChangedExplicitly = false;
    if (currentUser) fillProfileForm(currentUser);
    setProfileEditing(false);
  });

  function nextAccountSignal() {
    if (accountAbortCtrl) accountAbortCtrl.abort();
    accountAbortCtrl = new AbortController();
    return accountAbortCtrl.signal;
  }

  function resolveUserAvatarSrc(u) {
    if (!u) return DEFAULT_AVATAR;
    if (u.ozel_profil_fotografi) {
      const ts = u.profil_fotografi_guncelleme ? encodeURIComponent(u.profil_fotografi_guncelleme) : String(Date.now());
      return `${api}/auth/avatar?v=${ts}`;
    }
    return u.profil_gorsel_url || DEFAULT_AVATAR;
  }

  function clearPendingAvatar() {
    pendingAvatarFile = null;
    if (pendingAvatarPreviewUrl) {
      URL.revokeObjectURL(pendingAvatarPreviewUrl);
      pendingAvatarPreviewUrl = null;
    }
    if ($('acc-avatar-file')) $('acc-avatar-file').value = '';
    if ($('acc-avatar-upload-btn')) $('acc-avatar-upload-btn').disabled = true;
  }

  function clearAccountUi() {
    setProfileEditing(false);
    if ($('acc-username')) $('acc-username').value = '';
    accountGen++;
    if (accountAbortCtrl) {
      accountAbortCtrl.abort();
      accountAbortCtrl = null;
    }
    clearPendingAvatar();
    presetChangedExplicitly = false;
    if ($('topbar-avatar-img')) {
      $('topbar-avatar-img').src = DEFAULT_AVATAR;
      $('topbar-avatar-img').alt = '';
    }
    if ($('topbar-account-label')) $('topbar-account-label').textContent = 'Hesabım';
    if ($('acc-avatar-preview')) $('acc-avatar-preview').src = DEFAULT_AVATAR;
    if ($('acc-avatar-remove-btn')) $('acc-avatar-remove-btn').hidden = true;
    for (const id of [
      'acc-fullname-heading', 'acc-username-heading', 'acc-email-heading',
      'acc-user-type-label', 'acc-role',
      'acc-info-username', 'acc-info-email', 'acc-info-joined', 'acc-info-google', 'acc-info-role',
      'acc-stat-analyses', 'acc-stat-cells', 'acc-stat-avg-time',
    ]) {
      if ($(id)) $(id).textContent = '—';
    }
    if ($('account-form')) $('account-form').reset();
    if ($('acc-google-reauth-form')) {
      $('acc-google-reauth-form').hidden = true;
      $('acc-google-reauth-form').reset();
    }
    showMsg('acc-google-link-status', '');
    showMsg('account-status', '');
  }

  async function req(path, options = {}) {
    let res;
    try {
      const timeoutSig = AbortSignal.timeout(10000);
      const signal = options.signal ? AbortSignal.any([options.signal, timeoutSig]) : timeoutSig;
      res = await fetch(api + path, {
        credentials: 'include',
        ...options,
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error('API bağlantısı kurulamadı. Yerel Node.js sunucusunun çalıştığını kontrol edin.');
    }
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error('Sunucudan geçersiz yanıt alındı.');
    }
    if (!res.ok) throw new Error(body.error || 'İşlem tamamlanamadı.');
    return body.data;
  }

  function showMsg(id, text, isError = false) {
    const el = $(id);
    if (!el) return;
    el.hidden = !text;
    el.textContent = text;
    const baseClass = el.classList.contains('welcome-card-notice')
      ? 'welcome-card-notice'
      : el.classList.contains('welcome-auth-notice')
        ? 'welcome-auth-notice'
        : 'notice';
    el.className = baseClass + (isError ? ' error' : '');
  }

  function syncUi() {
    const loggedIn = Boolean(currentUser);
    const isAdmin = currentUser?.sistem_yetkisi === 'yonetici';

    const loginLink = $('auth-login-link');
    const regLink = $('auth-register-link');
    const accMenu = $('auth-account-menu');
    const accBtn = $('auth-account-btn');
    const accLabel = $('topbar-account-label');
    const topbarAvatar = $('topbar-avatar-img');
    const logoutBtn = $('auth-logout-btn');
    const navAccountLi = $('nav-account')?.closest('li');
    const navAdminLi = $('nav-admin')?.closest('li');

    if (loginLink) loginLink.hidden = loggedIn;
    if (regLink) regLink.hidden = loggedIn;
    if (accMenu) accMenu.hidden = !loggedIn;
    if (currentUser) {
      const displayName = currentUser.kullanici_adi || currentUser.ad_soyad || currentUser.eposta || 'Hesabım';
      if (accLabel) accLabel.textContent = displayName + (isAdmin ? ' (Admin)' : '');
      else if (accBtn) accBtn.textContent = displayName + (isAdmin ? ' (Admin)' : '');
      if (topbarAvatar) {
        topbarAvatar.src = resolveUserAvatarSrc(currentUser);
        topbarAvatar.alt = `${displayName} profil fotoğrafı`;
      }
    } else {
      clearAccountUi();
    }
    if (logoutBtn) logoutBtn.hidden = !loggedIn;
    if (navAccountLi) navAccountLi.hidden = !loggedIn;
    if (navAdminLi) navAdminLi.hidden = !isAdmin;
    const homeAdminLabsCard = $('home-admin-labs-card');
    const homeExploreGrid = $('home-explore-grid');
    if (homeAdminLabsCard) homeAdminLabsCard.hidden = !isAdmin;
    if (homeExploreGrid) homeExploreGrid.classList.toggle('is-single', !isAdmin);
    if (!isAdmin) clearAdminOverview();

    if (currentUser) {
      fillProfileForm(currentUser);
    }
    if (typeof onUserChange === 'function') {
      onUserChange(currentUser);
    }
  }

  function fillProfileForm(u) {
    if (!$('account-form')) return;
    const roleLabel = ROLE_LABELS[u.sistem_yetkisi] || u.sistem_yetkisi || 'Kullanıcı';
    const typeLabel = USER_TYPE_LABELS[u.kullanici_turu] || u.kullanici_turu || '—';
    const joinedText = u.olusturulma_tarihi
      ? new Date(u.olusturulma_tarihi).toLocaleDateString('tr-TR', { year: 'numeric', month: 'long', day: 'numeric' })
      : '—';

    if ($('acc-fullname-heading')) $('acc-fullname-heading').textContent = u.ad_soyad || u.kullanici_adi || 'Kullanıcı';
    if ($('acc-username-heading')) $('acc-username-heading').textContent = u.kullanici_adi ? `@${u.kullanici_adi}` : '—';
    if ($('acc-email-heading')) $('acc-email-heading').textContent = u.eposta || '—';
    if ($('acc-user-type-label')) $('acc-user-type-label').textContent = typeLabel;
    if ($('acc-role')) $('acc-role').textContent = roleLabel;

    if ($('acc-info-username')) $('acc-info-username').textContent = u.kullanici_adi || '—';
    if ($('acc-info-email')) $('acc-info-email').textContent = u.eposta || '—';
    if ($('acc-info-joined')) $('acc-info-joined').textContent = joinedText;
    if ($('acc-info-google')) {
      $('acc-info-google').textContent = u.google_bagli
        ? (u.google_eposta ? `Bağlı (${u.google_eposta})` : 'Bağlı')
        : 'Bağlı değil';
    }
    if ($('acc-info-role')) $('acc-info-role').textContent = roleLabel;
    syncGoogleLinkUi(u);

    $('acc-user-type').value = u.kullanici_turu || 'bagimsiz_kullanici';
    $('acc-full-name').value = u.ad_soyad || '';
    if ($('acc-username')) { $('acc-username').value = u.kullanici_adi || ''; $('acc-username').title = u.yerel_demo_admin ? 'Yerel demo admin kullanıcı adı sabittir.' : ''; }
    $('acc-avatar-url').value = u.profil_gorsel_url || DEFAULT_AVATAR;
    const typeNotice = $('acc-type-notice');
    if (typeNotice) typeNotice.hidden = u.kullanici_turu_tamamlandi !== false;
    const removeBtn = $('acc-avatar-remove-btn');
    if (removeBtn) removeBtn.hidden = !u.ozel_profil_fotografi;

    const preview = $('acc-avatar-preview');
    if (preview && !pendingAvatarPreviewUrl) {
      preview.src = resolveUserAvatarSrc(u);
    }
  }

  async function loadAccountStats() {
    if (!currentUser || !$('view-account')) return;
    const gen = ++accountGen;
    const expectedUserId = currentUser.id;
    const signal = nextAccountSignal();
    try {
      const d = await req('/cells/history/summary?range=all', { signal });
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      const st = d?.stats || {};
      if ($('acc-stat-analyses')) $('acc-stat-analyses').textContent = fmt.format(Number(st.totalAnalyses || 0));
      if ($('acc-stat-cells')) $('acc-stat-cells').textContent = fmt.format(Number(st.totalCells || 0));
      if ($('acc-stat-avg-time')) {
        $('acc-stat-avg-time').textContent = st.avgInferenceSeconds !== null && st.avgInferenceSeconds !== undefined
          ? `${fmtSec.format(Number(st.avgInferenceSeconds))} sn`
          : '—';
      }
    } catch {
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      if ($('acc-stat-analyses')) $('acc-stat-analyses').textContent = '—';
      if ($('acc-stat-cells')) $('acc-stat-cells').textContent = '—';
      if ($('acc-stat-avg-time')) $('acc-stat-avg-time').textContent = '—';
    }
  }

  async function refreshSession() {
    try {
      const [meData, cfgData] = await Promise.all([
        req('/auth/me').catch(() => ({ user: null })),
        req('/auth/config').catch(() => ({ googleEnabled: false })),
      ]);
      currentUser = meData?.user || null;
      googleEnabled = Boolean(cfgData?.googleEnabled);
    } catch {
      currentUser = null;
      googleEnabled = false;
    }
    syncUi();
    return currentUser;
  }

  function triggerGoogleLogin(noticeId) {
    if (!googleEnabled) {
      showMsg(
        noticeId,
        'Google ile giriş henüz yapılandırılmadı. backend/.env içindeki Google Cloud OAuth 2.0 ayarlarını tamamlayın; sahte giriş yapılmaz.',
        true
      );
      return;
    }
    window.location.href = api + '/auth/google';
  }

  // Normal kullanıcı girişi: kullanıcı adı VEYA e-posta + şifre
  $('login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('login-status', '');
    try {
      const data = await req('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kimlik: $('login-identifier').value,
          parola: $('login-password').value,
        }),
      });
      currentUser = data.user;
      $('login-password').value = '';
      syncUi();
      showMsg('login-status', '');
      const target = currentUser.sistem_yetkisi === 'yonetici'
        ? '#/admin'
        : (currentUser.kullanici_turu_tamamlandi === false ? '#/hesabim' : '#/hucre-analizi');
      if (typeof onLoginSuccess === 'function') onLoginSuccess(currentUser, target);
      else onNavigate?.(target);
    } catch (err) {
      showMsg('login-status', err.message, true);
    }
  });

  // Admin girişi: kullanıcı adı + şifre (e-posta zorunluluğu yok)
  $('admin-login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('admin-login-status', '');
    try {
      const data = await req('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kullanici_adi: $('admin-login-username').value,
          parola: $('admin-login-password').value,
          adminOnly: true,
        }),
      });
      currentUser = data.user;
      $('admin-login-password').value = '';
      syncUi();
      showMsg('admin-login-status', '');
      if (typeof onLoginSuccess === 'function') onLoginSuccess(currentUser, '#/admin');
      else onNavigate?.('#/admin');
    } catch (err) {
      showMsg('admin-login-status', err.message, true);
    }
  });

  // Yeni hesap oluşturma: yalnızca kullanıcı adı, e-posta, şifre ve kullanıcı türü
  $('register-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('register-status', '');
    try {
      const data = await req('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kullanici_adi: $('reg-username').value,
          eposta: $('reg-email').value,
          parola: $('reg-password').value,
          kullanici_turu: $('reg-user-type').value,
        }),
      });
      currentUser = data.user;
      $('reg-password').value = '';
      syncUi();
      showMsg('register-status', '');
      if (typeof onLoginSuccess === 'function') onLoginSuccess(currentUser, '#/hucre-analizi');
      else onNavigate?.('#/hucre-analizi');
    } catch (err) {
      showMsg('register-status', err.message, true);
    }
  });

  // Profil güncelleme (Hesabım — telefon/adres/doğum tarihi yok)
  $('account-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!currentUser) return;
    const gen = ++accountGen;
    const expectedUserId = currentUser.id;
    const signal = nextAccountSignal();
    showMsg('account-status', '');
    try {
      const data = await req('/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          ad_soyad: $('acc-full-name').value,
          ...(editingProfile && $('acc-username')?.value !== (currentUser.kullanici_adi || '') ? { kullanici_adi: $('acc-username').value } : {}),
          kullanici_turu: $('acc-user-type').value,
          profil_gorsel_url: $('acc-avatar-url').value,
          ozel_fotografi_kaldir: presetChangedExplicitly,
        }),
      });
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      presetChangedExplicitly = false;
      currentUser = data.user;
      setProfileEditing(false);
      syncUi();
      showMsg('account-status', 'Profil bilgileriniz PostgreSQL veritabanına kaydedildi.');
    } catch (err) {
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      showMsg('account-status', err.message, true);
    }
  });

  $('acc-avatar-url')?.addEventListener('change', () => {
    clearPendingAvatar();
    presetChangedExplicitly = true;
    const p = $('acc-avatar-preview');
    if (p) p.src = $('acc-avatar-url').value;
  });

  // Özel profil fotoğrafı seçme ve dairesel önizleme
  $('acc-avatar-file')?.addEventListener('change', e => {
    const file = e.target.files?.[0] || null;
    clearPendingAvatar();
    if (!file) {
      if ($('acc-avatar-preview') && currentUser) $('acc-avatar-preview').src = resolveUserAvatarSrc(currentUser);
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      showMsg('account-status', 'Profil fotoğrafı en fazla 5 MB olabilir.', true);
      return;
    }
    const extOk = /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!ALLOWED_AVATAR_MIMES.has(file.type) && !extOk) {
      showMsg('account-status', 'Yalnızca JPG, JPEG, PNG ve WEBP dosyaları desteklenir (SVG desteklenmez).', true);
      return;
    }
    pendingAvatarFile = file;
    pendingAvatarPreviewUrl = URL.createObjectURL(file);
    presetChangedExplicitly = false;
    if ($('acc-avatar-preview')) $('acc-avatar-preview').src = pendingAvatarPreviewUrl;
    if ($('acc-avatar-upload-btn')) $('acc-avatar-upload-btn').disabled = false;
    showMsg('account-status', 'Önizleme hazır. Kaydetmek için "Fotoğrafı Kaydet" düğmesine basın.');
  });

  // Özel profil fotoğrafı yükleme (POST /api/auth/avatar)
  $('acc-avatar-upload-btn')?.addEventListener('click', async () => {
    if (!currentUser || !pendingAvatarFile) return;
    const gen = ++accountGen;
    const expectedUserId = currentUser.id;
    const signal = nextAccountSignal();
    const btn = $('acc-avatar-upload-btn');
    btn.disabled = true;
    showMsg('account-status', 'Profil fotoğrafı doğrulanıyor ve kaydediliyor…');
    try {
      const data = await req('/auth/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
        body: pendingAvatarFile,
      });
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      clearPendingAvatar();
      presetChangedExplicitly = false;
      currentUser = data.user;
      syncUi();
      showMsg('account-status', `Profil fotoğrafı kaydedildi (${data.width}×${data.height} px).`);
    } catch (err) {
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      btn.disabled = !pendingAvatarFile;
      showMsg('account-status', err.message || 'Profil fotoğrafı yüklenemedi.', true);
    }
  });

  // Özel profil fotoğrafını kaldırma / Varsayılan Nabız avatarına dönme
  async function deleteCustomAvatar({ resetDefault = false } = {}) {
    if (!currentUser) return;
    const gen = ++accountGen;
    const expectedUserId = currentUser.id;
    const signal = nextAccountSignal();
    showMsg('account-status', 'Avatar güncelleniyor…');
    try {
      const qs = resetDefault ? '?resetDefault=1' : '';
      const data = await req(`/auth/avatar${qs}`, { method: 'DELETE', signal });
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      clearPendingAvatar();
      presetChangedExplicitly = false;
      currentUser = data.user;
      syncUi();
      showMsg('account-status', resetDefault ? 'Varsayılan Nabız avatarına dönüldü.' : 'Özel profil fotoğrafı kaldırıldı.');
    } catch (err) {
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      showMsg('account-status', err.message || 'Avatar güncellenemedi.', true);
    }
  }

  $('acc-avatar-remove-btn')?.addEventListener('click', () => deleteCustomAvatar({ resetDefault: false }));
  $('acc-avatar-reset-btn')?.addEventListener('click', () => deleteCustomAvatar({ resetDefault: true }));

  // Hesabım — Google Hesabı Bağlama UI ve yakın zamanlı şifre doğrulaması
  function syncGoogleLinkUi(u) {
    const btn = $('acc-google-link-btn');
    const reauthForm = $('acc-google-reauth-form');
    if (!btn) return;
    if (!u || u.google_bagli) {
      btn.hidden = true;
      if (reauthForm) reauthForm.hidden = true;
      return;
    }
    btn.hidden = false;
    if (u.yerel_demo_admin) {
      btn.disabled = true;
      showMsg(
        'acc-google-link-status',
        'Yerel demo admin hesabına Google hesabı bağlanamaz. Bu özellik yalnızca bireysel kullanıcı hesapları içindir.'
      );
      if (reauthForm) reauthForm.hidden = true;
    } else {
      btn.disabled = false;
    }
  }

  function handleGoogleLinkCallbackQuery() {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx < 0) return;
    const params = new URLSearchParams(hash.slice(qIdx + 1));
    const st = params.get('link_status');
    const err = params.get('link_error');
    if (!st && !err) return;
    const messages = {
      linked: ['Google hesabınız mevcut HücreLab AI hesabınıza başarıyla bağlandı.', false],
      already_linked: ['Bu Google hesabı zaten hesabınıza bağlı.', false],
      demo_admin: ['Yerel demo admin hesabına Google hesabı bağlanamaz.', true],
      already_used: ['Bu Google hesabı başka bir HücreLab AI kullanıcısına bağlı.', true],
      user_already_linked: ['Hesabınıza zaten bir Google hesabı bağlı.', true],
      session_mismatch: ['Oturum doğrulaması eşleşmedi. Lütfen tekrar deneyin.', true],
      invalid_state: ['Güvenlik doğrulaması (state) geçersiz veya süresi doldu. Tekrar deneyin.', true],
      verify_failed: ['Google kimlik doğrulaması (ID Token) tamamlanamadı.', true],
    };
    const msg = messages[st || err];
    if (msg) showMsg('acc-google-link-status', msg[0], msg[1]);
    // Tek seferlik sorgu parametrelerini URL'den temizle
    window.history.replaceState(null, '', '#/hesabim');
  }

  $('acc-google-link-btn')?.addEventListener('click', () => {
    if (!currentUser) return;
    if (currentUser.yerel_demo_admin) {
      showMsg('acc-google-link-status', 'Yerel demo admin hesabına Google hesabı bağlanamaz.', true);
      return;
    }
    if (!googleEnabled) {
      showMsg(
        'acc-google-link-status',
        'Google OAuth henüz yapılandırılmadı. backend/.env içindeki Google Cloud OAuth 2.0 ayarlarını tamamlayın; sahte bağlantı kurulmaz.',
        true
      );
      return;
    }
    showMsg('acc-google-link-status', '');
    if ($('acc-google-reauth-form')) {
      $('acc-google-reauth-form').hidden = false;
      $('acc-google-reauth-pass')?.focus();
    }
  });

  $('acc-google-reauth-cancel')?.addEventListener('click', () => {
    if ($('acc-google-reauth-form')) {
      $('acc-google-reauth-form').hidden = true;
      $('acc-google-reauth-form').reset();
    }
    showMsg('acc-google-link-status', '');
  });

  $('acc-google-reauth-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!currentUser) return;
    const gen = ++accountGen;
    const expectedUserId = currentUser.id;
    const signal = nextAccountSignal();
    const passInput = $('acc-google-reauth-pass');
    const parola = passInput?.value || '';
    showMsg('acc-google-link-status', 'Kimlik doğrulanıyor…');
    try {
      const data = await req('/auth/google/link/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ parola }),
      });
      if (passInput) passInput.value = '';
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      if (data?.redirectUrl) {
        window.location.href = data.redirectUrl;
      }
    } catch (err) {
      if (passInput) passInput.value = '';
      if (gen !== accountGen || !currentUser || currentUser.id !== expectedUserId) return;
      showMsg('acc-google-link-status', err.message || 'Google hesabı bağlama başlatılamadı.', true);
    }
  });

  async function doLogout() {
    try {
      await req('/auth/logout', { method: 'POST' });
    } catch (err) {
      showMsg('account-status', err.message || 'Çıkış yapılamadı. Sunucu bağlantısını kontrol edin.', true);
      showMsg('admin-status', err.message || 'Çıkış yapılamadı. Sunucu bağlantısını kontrol edin.', true);
      return;
    }
    currentUser = null;
    syncUi();
    if (typeof onLogout === 'function') onLogout();
    else onNavigate?.('#/ana-sayfa');
  }

  $('auth-logout-btn')?.addEventListener('click', doLogout);
  $('account-logout-btn')?.addEventListener('click', doLogout);
  $('auth-account-btn')?.addEventListener('click', () => onNavigate?.('#/hesabim'));

  $('login-google-btn')?.addEventListener('click', () => triggerGoogleLogin('login-status'));
  $('welcome-google-btn')?.addEventListener('click', () => triggerGoogleLogin('welcome-auth-status'));

  // Admin Paneli: 4 sekme, sunucu taraflı filtreleme/sayfalama, veri yükleme ve çıkış temizliği
  let adminLoadGen = 0;
  let adminAbortCtrl = null;
  let adminUsersAbortCtrl = null;
  let adminAnalysesAbortCtrl = null;
  let adminUsersPage = 1;
  const ADMIN_USERS_PAGE_SIZE = 10;
  let adminAnalysesPage = 1;
  let adminAnalysesSeq=0;
  const adminType=()=>$('admin-analysis-type')?.value || 'all';
  const ADMIN_ANALYSES_PAGE_SIZE = 15;
  let activeAdminTab = 'overview';

  async function reqFull(path, options = {}) {
    let res;
    try {
      const timeoutSig = AbortSignal.timeout(10000);
      const signal = options.signal ? AbortSignal.any([options.signal, timeoutSig]) : timeoutSig;
      res = await fetch(api + path, { credentials: 'include', ...options, signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error('API bağlantısı kurulamadı.');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'İşlem tamamlanamadı.');
    return body;
  }

  function setAdminTab(tabKey) {
    const valid = ['overview', 'users', 'analyses', 'labs'];
    activeAdminTab = valid.includes(tabKey) ? tabKey : 'overview';
    for (const key of valid) {
      const btn = $(`admin-tab-btn-${key}`);
      const panel = $(`admin-panel-${key}`);
      const isAct = key === activeAdminTab;
      if (btn) {
        btn.classList.toggle('is-active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
      }
      if (panel) panel.hidden = !isAct;
    }
  }

  for (const btn of document.querySelectorAll('.admin-tab-btn[data-admin-tab]')) {
    btn.addEventListener('click', () => {
      setAdminTab(btn.dataset.adminTab);
      if (btn.dataset.adminTab === 'users') fetchAdminUsers();
      if (btn.dataset.adminTab === 'analyses') fetchAdminAnalyses();
    });
  }

  const ADMIN_DONUT_PALETTE = ['#2563eb', '#0ea5e9', '#1d4ed8', '#6366f1', '#0f2145', '#64748b'];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function renderAdminDonut(svgId, legendId, totalId, rows, labelMap) {
    const svg = $(svgId);
    const legend = $(legendId);
    const totalEl = $(totalId);
    if (!svg || !legend) return;
    svg.replaceChildren();
    legend.replaceChildren();

    const cleanRows = (Array.isArray(rows) ? rows : [])
      .map(r => ({ key: r.key, count: Number(r.count || 0) }))
      .filter(r => r.count > 0);
    const total = cleanRows.reduce((acc, r) => acc + r.count, 0);
    if (totalEl) totalEl.textContent = fmt.format(total);

    const r = 52;
    const cx = 70;
    const cy = 70;
    const circ = 2 * Math.PI * r;

    const bg = document.createElementNS(SVG_NS, 'circle');
    bg.setAttribute('cx', String(cx));
    bg.setAttribute('cy', String(cy));
    bg.setAttribute('r', String(r));
    bg.setAttribute('fill', 'none');
    bg.setAttribute('stroke', '#e2e8f0');
    bg.setAttribute('stroke-width', '16');
    svg.append(bg);

    if (!total) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'Henüz kayıt yok.';
      legend.append(li);
      return;
    }

    let offset = 0;
    cleanRows.forEach((item, idx) => {
      const frac = item.count / total;
      const segLen = frac * circ;
      const color = ADMIN_DONUT_PALETTE[idx % ADMIN_DONUT_PALETTE.length];

      const seg = document.createElementNS(SVG_NS, 'circle');
      seg.setAttribute('cx', String(cx));
      seg.setAttribute('cy', String(cy));
      seg.setAttribute('r', String(r));
      seg.setAttribute('fill', 'none');
      seg.setAttribute('stroke', color);
      seg.setAttribute('stroke-width', '16');
      seg.setAttribute('stroke-dasharray', `${segLen} ${Math.max(0, circ - segLen)}`);
      seg.setAttribute('stroke-dashoffset', String(-offset));
      seg.setAttribute('transform', `rotate(-90 ${cx} ${cy})`);
      svg.append(seg);
      offset += segLen;

      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'admin-legend-dot';
      dot.style.backgroundColor = color;
      const label = document.createElement('span');
      label.className = 'admin-legend-label';
      label.textContent = labelMap[item.key] || item.key;
      const val = document.createElement('strong');
      val.className = 'admin-legend-val';
      val.textContent = `${fmt.format(item.count)} (%${Math.round(frac * 100)})`;
      li.append(dot, label, val);
      legend.append(li);
    });
  }

  function formatLoginMethod(u) {
    const hasPw = Boolean(u.has_password);
    const hasGoogle = Boolean(u.google_bagli);
    if (hasPw && hasGoogle) return 'Şifre + Google';
    if (hasGoogle) return 'Google';
    if (hasPw) return 'Şifre';
    return '—';
  }

  async function fetchAdminUsers() {
    const uBody = $('admin-users-rows');
    if (!uBody || currentUser?.sistem_yetkisi !== 'yonetici') return;
    const gen = adminLoadGen;
    const expectedAdminId = currentUser.id;
    if (adminUsersAbortCtrl) adminUsersAbortCtrl.abort();
    adminUsersAbortCtrl = new AbortController();
    const params = new URLSearchParams({
      page: String(adminUsersPage),
      pageSize: String(ADMIN_USERS_PAGE_SIZE),
    });
    const q = ($('admin-user-search')?.value || '').trim();
    if (q) params.set('q', q);
    try {
      const body = await reqFull(`/admin/users?${params.toString()}`, { signal: adminUsersAbortCtrl.signal });
      if (gen !== adminLoadGen || !currentUser || currentUser.id !== expectedAdminId || currentUser.sistem_yetkisi !== 'yonetici') return;
      const items = Array.isArray(body.data) ? body.data : [];
      const meta = body.meta || { total: items.length, page: 1, totalPages: 1 };
      adminUsersPage = meta.page;
      if ($('admin-users-count-label')) $('admin-users-count-label').textContent = `${fmt.format(meta.total)} kullanıcı`;
      if ($('admin-users-page-info')) $('admin-users-page-info').textContent = `Sayfa ${meta.page} / ${meta.totalPages}`;
      if ($('admin-users-prev')) $('admin-users-prev').disabled = meta.page <= 1;
      if ($('admin-users-next')) $('admin-users-next').disabled = meta.page >= meta.totalPages;
      uBody.replaceChildren();
      for (const u of items) {
        const tr = document.createElement('tr');
        const userTd = document.createElement('td');
        const uname = u.kullanici_adi || u.eski_kullanici_adi || '—';
        if (u.aktif === false) {
          const del = document.createElement('del');
          del.textContent = uname;
          userTd.append(del);
        } else {
          const strong = document.createElement('strong');
          strong.textContent = uname;
          userTd.append(strong);
          if (u.eski_kullanici_adi && u.kullanici_adi && u.eski_kullanici_adi !== u.kullanici_adi) {
            userTd.append(' (');
            const delOld = document.createElement('del');
            delOld.textContent = u.eski_kullanici_adi;
            userTd.append(delOld, ')');
          }
        }
        tr.append(userTd);

        const userCells = [
          { text: u.eposta || '—' },
          { text: USER_TYPE_LABELS[u.kullanici_turu] || u.kullanici_turu, italic: true },
          { text: ROLE_LABELS[u.sistem_yetkisi] || u.sistem_yetkisi, underline: u.sistem_yetkisi === 'yonetici' },
          { text: formatLoginMethod(u) },
          { text: new Date(u.olusturulma_tarihi).toLocaleString('tr-TR') },
        ];
        for (const c of userCells) {
          const td = document.createElement('td');
          if (c.italic) {
            const em = document.createElement('em');
            em.textContent = c.text;
            td.append(em);
          } else if (c.underline) {
            const uEl = document.createElement('u');
            uEl.textContent = c.text;
            td.append(uEl);
          } else {
            td.textContent = c.text;
          }
          tr.append(td);
        }
        uBody.append(tr);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || gen !== adminLoadGen) return;
      showMsg('admin-status', err.message, true);
    }
  }

  function adminAnalysisQuery() {
    const params = new URLSearchParams({
      page: String(adminAnalysesPage),
      pageSize: String(ADMIN_ANALYSES_PAGE_SIZE), type:adminType(),
    });
    const qUser = ($('admin-analysis-user')?.value || '').trim();
    const dsVal = ($('admin-analysis-dataset')?.value || '').trim();
    const fromVal = $('admin-analysis-from')?.value || '';
    const toVal = $('admin-analysis-to')?.value || '';
    if (qUser) params.set('q', qUser);
    if (dsVal) params.set('dataset', dsVal);
    if (fromVal) params.set('from', fromVal);
    if (toVal) params.set('to', toVal);

    return params;
  }
  function adminAnalysisHead() {
    const head=$('admin-analyses-head');if(!head)return;
    const tissue=adminType()==='tissue';
    const labels=['Tarih','Kullanıcı','Analiz Adı',tissue?'Veri Seti / Örnek':'Veri Seti','Model','Cihaz',tissue?'Tahmini Çekirdek':adminType()==='all'?'Hücre / Çekirdek':'Hücre',...(tissue?['Çekirdek Kaplama Oranı']:[]),'Çıkarım Süresi','İşlem'];
    head.replaceChildren(...labels.map(label=>{const th=document.createElement('th');th.textContent=label;return th;}));
  }
  async function exportAdminAnalyses(format) {
    if(currentUser?.sistem_yetkisi!=='yonetici')return;
    const userId=currentUser.id,gen=adminLoadGen,seq=adminAnalysesSeq,type=adminType(),query=adminAnalysisQuery();query.set('pageSize','50');
    const rows=[];let page=1,totalPages=1;
    try {do {
      query.set('page',String(page));const body=await reqFull('/admin/analyses?'+query.toString());
      if(gen!==adminLoadGen||seq!==adminAnalysesSeq||currentUser?.id!==userId||currentUser?.sistem_yetkisi!=='yonetici')return;
      rows.push(...body.data);totalPages=body.meta.totalPages;page++;
    }while(page<=totalPages);
    triggerBlobDownload(recordExportBlob(rows,type,format,{admin:true}),'hucrelab-admin-analizler.'+format);
    }catch(error){if(gen===adminLoadGen&&seq===adminAnalysesSeq)showMsg('admin-status',error.message,true);}
  }
  $('admin-analyses-csv')?.addEventListener('click',()=>exportAdminAnalyses('csv'));
  $('admin-analyses-xlsx')?.addEventListener('click',()=>exportAdminAnalyses('xlsx'));
  async function fetchAdminAnalyses() {
    const aBody = $('admin-analyses-rows');
    if (!aBody || currentUser?.sistem_yetkisi !== 'yonetici') return;
    const gen = adminLoadGen; const seq=++adminAnalysesSeq;
    adminAnalysisHead();aBody.replaceChildren();if($('admin-analysis-detail'))$('admin-analysis-detail').hidden=true;
    const expectedAdminId = currentUser.id;
    if (adminAnalysesAbortCtrl) adminAnalysesAbortCtrl.abort();
    adminAnalysesAbortCtrl = new AbortController();
    const params=adminAnalysisQuery();
    try {
      const body = await reqFull(`/admin/analyses?${params.toString()}`, { signal: adminAnalysesAbortCtrl.signal });
      if (seq!==adminAnalysesSeq || gen !== adminLoadGen || !currentUser || currentUser.id !== expectedAdminId || currentUser.sistem_yetkisi !== 'yonetici') return;
      const items = Array.isArray(body.data) ? body.data : [];
      const meta = body.meta || { total: items.length, page: 1, totalPages: 1 };
      adminAnalysesPage = meta.page;
      if ($('admin-analyses-page-info')) $('admin-analyses-page-info').textContent = `Sayfa ${meta.page} / ${meta.totalPages} (${fmt.format(meta.total)} kayıt)`;
      if ($('admin-analyses-prev')) $('admin-analyses-prev').disabled = meta.page <= 1;
      if ($('admin-analyses-next')) $('admin-analyses-next').disabled = meta.page >= meta.totalPages;
      aBody.replaceChildren();
      for (const a of items) {
        const tr = document.createElement('tr');
        const dsLabel = adminType()==='tissue'?datasetSample(a):(a.veri_seti_kodu ? String(a.veri_seti_kodu).toUpperCase() : 'Kayıtlı değil');
        const analysisCells = [
          { text: new Date(a.olusturulma_tarihi).toLocaleString('tr-TR') },
          { text: a.kullanici_adi || a.eposta || 'V1 Anonim Kayıt' },
          { text: a.analiz_adi || '—', strong: Boolean(a.analiz_adi) },
          { text: dsLabel },
          { text: a.model_adi, strong: true },
          { text: a.cihaz, italic: true },
          { text: fmt.format(a.hucre_sayisi), strong: true },
          ...(adminType()==='tissue'?[{text:a.on_plan_yuzdesi==null?'Kayıtlı değil':'%'+fmt.format(a.on_plan_yuzdesi)}]:[]),
          { text: `${fmt.format(a.cikarim_suresi_sn)} sn`, underline: true },
        ];
        for (const c of analysisCells) {
          const td = document.createElement('td');
          if (c.strong) {
            const s = document.createElement('strong');
            s.textContent = c.text;
            td.append(s);
          } else if (c.italic) {
            const em = document.createElement('em');
            em.textContent = c.text;
            td.append(em);
          } else if (c.underline) {
            const uEl = document.createElement('u');
            uEl.textContent = c.text;
            td.append(uEl);
          } else {
            td.textContent = c.text;
          }
          tr.append(td);
        }
        const action=document.createElement('td'),button=document.createElement('button');button.type='button';button.className='secondary hist-row-btn';button.textContent='Detay';button.addEventListener('click',()=>{const detail=$('admin-analysis-detail');if(detail){renderRecordDetail(detail,a);detail.scrollIntoView({behavior:'smooth',block:'nearest'});}});action.append(button);tr.append(action);
        aBody.append(tr);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || seq!==adminAnalysesSeq || gen !== adminLoadGen) return;
      showMsg('admin-status', err.message, true);
    }
  }

  $('admin-user-search')?.addEventListener('input', () => { adminUsersPage = 1; fetchAdminUsers(); });
  $('admin-users-prev')?.addEventListener('click', () => { adminUsersPage = Math.max(1, adminUsersPage - 1); fetchAdminUsers(); });
  $('admin-users-next')?.addEventListener('click', () => { adminUsersPage++; fetchAdminUsers(); });

  for (const id of ['admin-analysis-type','admin-analysis-user', 'admin-analysis-dataset', 'admin-analysis-from', 'admin-analysis-to']) {
    $(id)?.addEventListener(id === 'admin-analysis-user' ? 'input' : 'change', () => {
      adminAnalysesPage = 1;
      fetchAdminAnalyses();
    });
  }
  $('admin-analysis-clear')?.addEventListener('click', () => {
    if($('admin-analysis-type'))$('admin-analysis-type').value='all';
    if ($('admin-analysis-user')) $('admin-analysis-user').value = '';
    if ($('admin-analysis-dataset')) $('admin-analysis-dataset').value = '';
    if ($('admin-analysis-from')) $('admin-analysis-from').value = '';
    if ($('admin-analysis-to')) $('admin-analysis-to').value = '';
    adminAnalysesPage = 1;
    fetchAdminAnalyses();
  });
  $('admin-analyses-prev')?.addEventListener('click', () => { adminAnalysesPage = Math.max(1, adminAnalysesPage - 1); fetchAdminAnalyses(); });
  $('admin-analyses-next')?.addEventListener('click', () => { adminAnalysesPage++; fetchAdminAnalyses(); });

  function clearAdminOverview() {
    adminLoadGen++;
    if (adminAbortCtrl) { adminAbortCtrl.abort(); adminAbortCtrl = null; }
    if (adminUsersAbortCtrl) { adminUsersAbortCtrl.abort(); adminUsersAbortCtrl = null; }
    if (adminAnalysesAbortCtrl) { adminAnalysesAbortCtrl.abort(); adminAnalysesAbortCtrl = null; }
    adminUsersPage = 1;
    adminAnalysesPage = 1; adminAnalysesSeq++;if($('admin-analysis-type'))$('admin-analysis-type').value='all';if($('admin-analysis-detail'))$('admin-analysis-detail').replaceChildren();
    setAdminTab('overview');
    if ($('admin-user-count')) $('admin-user-count').textContent = '0';
    if ($('admin-analysis-count')) $('admin-analysis-count').textContent = '0';
    if ($('admin-total-cells')) $('admin-total-cells').textContent = '0';
    if ($('admin-avg-time')) $('admin-avg-time').textContent = '—';
    if ($('admin-svc-backend')) $('admin-svc-backend').textContent = '—';
    if ($('admin-svc-db')) $('admin-svc-db').textContent = '—';
    if ($('admin-svc-ai')) $('admin-svc-ai').textContent = '—';
    if ($('admin-svc-hw')) $('admin-svc-hw').textContent = '';
    if ($('admin-svc-datasets')) $('admin-svc-datasets').textContent = '—';
    if ($('admin-svc-datasets-meta')) $('admin-svc-datasets-meta').textContent = '';
    if ($('admin-user-search')) $('admin-user-search').value = '';
    if ($('admin-analysis-user')) $('admin-analysis-user').value = '';
    if ($('admin-analysis-dataset')) $('admin-analysis-dataset').value = '';
    if ($('admin-analysis-from')) $('admin-analysis-from').value = '';
    if ($('admin-analysis-to')) $('admin-analysis-to').value = '';
    $('admin-users-rows')?.replaceChildren();
    $('admin-model-rows')?.replaceChildren();
    $('admin-analyses-rows')?.replaceChildren();
    renderAdminDonut('admin-chart-types-svg', 'admin-chart-types-legend', 'admin-chart-types-total', [], USER_TYPE_LABELS);
    renderAdminDonut('admin-chart-roles-svg', 'admin-chart-roles-legend', 'admin-chart-roles-total', [], ROLE_LABELS);
    showMsg('admin-status', '');
  }

  async function loadAdminOverview() {
    if (!$('view-admin') || currentUser?.sistem_yetkisi !== 'yonetici') return;
    const gen = ++adminLoadGen;
    const expectedAdminId = currentUser.id;
    if (adminAbortCtrl) adminAbortCtrl.abort();
    adminAbortCtrl = new AbortController();
    showMsg('admin-status', 'Admin verileri yükleniyor…');
    try {
      const d = await req('/admin/overview', { signal: adminAbortCtrl.signal });
      if (gen !== adminLoadGen || !currentUser || currentUser.id !== expectedAdminId || currentUser.sistem_yetkisi !== 'yonetici') {
        return;
      }
      showMsg('admin-status', '');
      if ($('admin-user-count')) $('admin-user-count').textContent = fmt.format(d.userCount);
      if ($('admin-analysis-count')) $('admin-analysis-count').textContent = fmt.format(d.summary.totalAnalyses);
      if ($('admin-total-cells')) $('admin-total-cells').textContent = fmt.format(d.summary.totalCells);
      if ($('admin-avg-time')) {
        $('admin-avg-time').textContent = d.summary.avgInferenceSeconds !== null && d.summary.avgInferenceSeconds !== undefined
          ? `${fmtSec.format(Number(d.summary.avgInferenceSeconds))} sn`
          : '—';
      }

      // Servis ve donanım kartları
      if ($('admin-svc-backend')) $('admin-svc-backend').textContent = d.services.backend === 'ok' ? 'Çalışıyor (OK)' : 'Hata';
      if ($('admin-svc-db')) $('admin-svc-db').textContent = d.services.database === 'connected' ? 'Bağlı' : 'Bağlantı Yok';
      const ai = d.services.ai || {};
      if ($('admin-svc-ai')) {
        $('admin-svc-ai').textContent = ai.status === 'ok'
          ? `Hazır · ${ai.model || 'cpdino-vitb'}`
          : 'Çevrimdışı';
      }
      if ($('admin-svc-hw')) {
        if (ai.status === 'ok') {
          const hw = ai.cuda_available && ai.gpu_name
            ? `${ai.gpu_name}${ai.vram_total_gb ? ` (${ai.vram_total_gb} GB VRAM)` : ''} · CUDA`
            : `${ai.cpu_name || 'CPU'}${ai.cpu_cores ? ` (${ai.cpu_cores} çekirdek)` : ''} · CPU Modu`;
          $('admin-svc-hw').textContent = `${hw} · Model ${ai.loaded ? 'Yüklü' : 'Beklemede'}`;
        } else {
          $('admin-svc-hw').textContent = 'FastAPI (8001) erişilemiyor.';
        }
      }
      const ds = d.datasets || {};
      if ($('admin-svc-datasets')) {
        $('admin-svc-datasets').textContent = ds.ready
          ? `${fmt.format(ds.dataset_count)} Veri Seti · ${fmt.format(ds.image_count)} Görüntü`
          : 'Kurulu Değil';
      }
      if ($('admin-svc-datasets-meta')) {
        $('admin-svc-datasets-meta').textContent = ds.ready && Array.isArray(ds.names) && ds.names.length
          ? ds.names.join(' · ')
          : 'scripts/setup-datasets.py çalıştırılmalı.';
      }

      renderAdminDonut(
        'admin-chart-types-svg',
        'admin-chart-types-legend',
        'admin-chart-types-total',
        (d.userTypeStats || []).map(r => ({ key: r.kullanici_turu, count: r.sayi })),
        USER_TYPE_LABELS
      );
      renderAdminDonut(
        'admin-chart-roles-svg',
        'admin-chart-roles-legend',
        'admin-chart-roles-total',
        (d.roleStats || []).map(r => ({ key: r.sistem_yetkisi, count: r.sayi })),
        ROLE_LABELS
      );

      const mBody = $('admin-model-rows');
      mBody?.replaceChildren();
      const modelRows = [...(d.modelStats || [])];
      if (!modelRows.some(m => m.model_adi.startsWith('CellViT'))) modelRows.push({model_adi:'CellViT (H&E Doku Analizi) · Henüz başarılı canlı koşu kaydı yok',cihaz:'—',calisma_sayisi:0,toplam_hucre:0,ortalama_sn:null});
      for (const m of modelRows) {
        const tr = document.createElement('tr');
        for (const val of [
          m.model_adi.startsWith('CellViT') && m.calisma_sayisi ? m.model_adi + ' · H&E Doku Analizi' : m.model_adi,
          m.cihaz,
          fmt.format(m.calisma_sayisi),
          fmt.format(m.toplam_hucre),
          m.ortalama_sn == null ? '—' : `${fmt.format(m.ortalama_sn)} sn`,
        ]) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.append(td);
        }
        mBody?.append(tr);
      }

      await Promise.all([fetchAdminUsers(), fetchAdminAnalyses()]);
    } catch (err) {
      if (err?.name === 'AbortError' || gen !== adminLoadGen) return;
      showMsg('admin-status', err.message, true);
    }
  }

  $('admin-refresh-btn')?.addEventListener('click', loadAdminOverview);

  return {
    refreshSession,
    getUser: () => currentUser,
    isAdmin: () => currentUser?.sistem_yetkisi === 'yonetici',
    onRoute(key, { scrollTarget = null } = {}) {
      if (key === 'admin' && currentUser?.sistem_yetkisi === 'yonetici') {
        setAdminTab(scrollTarget === 'admin-lab-section' ? 'labs' : activeAdminTab);
        loadAdminOverview();
      }
      if (key === 'account' && currentUser) {
        fillProfileForm(currentUser);
        loadAccountStats();
        handleGoogleLinkCallbackQuery();
      }
    },
  };
}
