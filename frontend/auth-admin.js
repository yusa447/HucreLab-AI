export function initAuthAndAdmin(api, { onUserChange, onNavigate, onLoginSuccess, onLogout } = {}) {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });

  let currentUser = null;
  let googleEnabled = false;

  async function req(path, options = {}) {
    let res;
    try {
      res = await fetch(api + path, {
        credentials: 'include',
        ...options,
        signal: AbortSignal.timeout(10000),
      });
    } catch {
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
    const isAdmin = currentUser?.role === 'admin';

    const loginLink = $('auth-login-link');
    const regLink = $('auth-register-link');
    const accMenu = $('auth-account-menu');
    const accBtn = $('auth-account-btn');
    const logoutBtn = $('auth-logout-btn');
    const navAccountLi = $('nav-account')?.closest('li');
    const navAdminLi = $('nav-admin')?.closest('li');

    if (loginLink) loginLink.hidden = loggedIn;
    if (regLink) regLink.hidden = loggedIn;
    if (accMenu) accMenu.hidden = !loggedIn;
    if (accBtn && currentUser) accBtn.textContent = currentUser.username + (isAdmin ? ' (Admin)' : '');
    if (logoutBtn) logoutBtn.hidden = !loggedIn;
    if (navAccountLi) navAccountLi.hidden = !loggedIn;
    if (navAdminLi) navAdminLi.hidden = !isAdmin;

    if (currentUser) {
      fillProfileForm(currentUser);
    }
    if (typeof onUserChange === 'function') {
      onUserChange(currentUser);
    }
  }

  function fillProfileForm(u) {
    if (!$('account-form')) return;
    $('acc-username').textContent = u.username;
    $('acc-email').textContent = u.email || '—';
    $('acc-role').textContent = u.role === 'admin' ? 'Yönetici (admin)' : 'Standart Kullanıcı';
    $('acc-full-name').value = u.full_name || '';
    $('acc-phone').value = u.phone || '';
    $('acc-address').value = u.address || '';
    $('acc-birth-date').value = u.birth_date || '';
    $('acc-avatar-url').value = u.avatar_url || 'assets/nabiz/nabiz-fallback.png';
    const preview = $('acc-avatar-preview');
    if (preview) preview.src = u.avatar_url || 'assets/nabiz/nabiz-fallback.png';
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
        'Google ile giriş henüz yapılandırılmadı. KURULUM.md içindeki Google Cloud OAuth 2.0 ayarlarını tamamlayın; sahte giriş yapılmaz.',
        true
      );
      return;
    }
    window.location.href = api + '/auth/google';
  }

  // Login form
  $('login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('login-status', '');
    try {
      const data = await req('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: $('login-identifier').value,
          password: $('login-password').value,
        }),
      });
      currentUser = data.user;
      $('login-password').value = '';
      syncUi();
      showMsg('login-status', '');
      const target = currentUser.role === 'admin' ? '#/admin' : '#/hucre-analizi';
      if (typeof onLoginSuccess === 'function') onLoginSuccess(currentUser, target);
      else onNavigate?.(target);
    } catch (err) {
      showMsg('login-status', err.message, true);
    }
  });

  // Admin login form
  $('admin-login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('admin-login-status', '');
    try {
      const data = await req('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: $('admin-login-identifier').value,
          password: $('admin-login-password').value,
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

  // Register form
  $('register-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('register-status', '');
    try {
      const data = await req('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: $('reg-username').value,
          email: $('reg-email').value,
          password: $('reg-password').value,
          full_name: $('reg-full-name').value,
          phone: $('reg-phone').value,
          address: $('reg-address').value,
          birth_date: $('reg-birth-date').value || null,
        }),
      });
      currentUser = data.user;
      $('reg-password').value = '';
      syncUi();
      showMsg('register-status', '');
      if (typeof onLoginSuccess === 'function') onLoginSuccess(currentUser, '#/hesabim');
      else onNavigate?.('#/hesabim');
    } catch (err) {
      showMsg('register-status', err.message, true);
    }
  });

  // Profile update form (Hesabım)
  $('account-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg('account-status', '');
    try {
      const data = await req('/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: $('acc-full-name').value,
          phone: $('acc-phone').value,
          address: $('acc-address').value,
          birth_date: $('acc-birth-date').value || null,
          avatar_url: $('acc-avatar-url').value,
        }),
      });
      currentUser = data.user;
      syncUi();
      showMsg('account-status', 'Profil bilgileriniz PostgreSQL veritabanına kaydedildi.');
    } catch (err) {
      showMsg('account-status', err.message, true);
    }
  });

  $('acc-avatar-url')?.addEventListener('change', () => {
    const p = $('acc-avatar-preview');
    if (p) p.src = $('acc-avatar-url').value;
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

  // Admin overview loader
  async function loadAdminOverview() {
    if (!$('view-admin')) return;
    showMsg('admin-status', 'Yönetici verileri yükleniyor…');
    try {
      const d = await req('/admin/overview');
      showMsg('admin-status', '');
      $('admin-user-count').textContent = fmt.format(d.userCount);
      $('admin-analysis-count').textContent = fmt.format(d.summary.totalAnalyses);
      $('admin-total-cells').textContent = fmt.format(d.summary.totalCells);
      $('admin-services-text').textContent =
        `Backend: ${d.services.backend.toUpperCase()} · DB: ${d.services.database} · AI: ${d.services.ai.status}${d.services.ai.device ? ' (' + d.services.ai.device + ')' : ''}`;

      const uBody = $('admin-users-rows');
      uBody.replaceChildren();
      for (const u of d.users) {
        const tr = document.createElement('tr');
        for (const val of [u.username, u.email || '—', u.role, u.full_name || '—', new Date(u.created_at).toLocaleString('tr-TR')]) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.append(td);
        }
        uBody.append(tr);
      }

      const mBody = $('admin-model-rows');
      mBody.replaceChildren();
      for (const m of d.modelStats) {
        const tr = document.createElement('tr');
        for (const val of [m.model, m.device, fmt.format(m.run_count), fmt.format(m.total_cells), fmt.format(m.avg_seconds) + ' sn']) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.append(td);
        }
        mBody.append(tr);
      }

      const aBody = $('admin-analyses-rows');
      aBody.replaceChildren();
      for (const a of d.analyses) {
        const tr = document.createElement('tr');
        for (const val of [
          new Date(a.created_at).toLocaleString('tr-TR'),
          a.username || 'Anonim',
          a.model,
          a.device,
          fmt.format(a.cell_count),
          fmt.format(a.inference_seconds) + ' sn',
        ]) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.append(td);
        }
        aBody.append(tr);
      }
    } catch (err) {
      showMsg('admin-status', err.message, true);
    }
  }

  $('admin-refresh-btn')?.addEventListener('click', loadAdminOverview);

  return {
    refreshSession,
    getUser: () => currentUser,
    isAdmin: () => currentUser?.role === 'admin',
    onRoute(key) {
      if (key === 'admin') loadAdminOverview();
      if (key === 'account' && currentUser) fillProfileForm(currentUser);
    },
  };
}
