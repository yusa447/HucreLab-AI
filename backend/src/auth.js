import crypto from 'node:crypto';
import express from 'express';
import { pool } from './db.js';
import { clearAssistantConversationForUser } from './assistant.js';
import { MAX_AVATAR_BYTES, sanitizeAndEncodeAvatar } from './avatar.js';
import { verifyGoogleIdToken } from './google-oidc.js';

const SESSION_COOKIE = 'hs_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-z0-9._-]{3,40}$/;

export const ALLOWED_USER_TYPES = new Set([
  'ogrenci',
  'akademisyen',
  'arastirmaci',
  'laboratuvar_calisani',
  'bagimsiz_kullanici',
]);

export function hashPassword(plain) {
  if (typeof plain !== 'string' || plain.length < 4 || plain.length > 128) {
    throw new Error('Parola 4 ile 128 karakter arasında olmalıdır.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain, stored) {
  if (typeof plain !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || !header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function setSessionCookie(res, token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`
  );
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`
  );
}

function isDemoAdminIdentity(userRow) {
  if (!userRow || userRow.sistem_yetkisi !== 'yonetici') return false;
  const demoUsers = new Set([
    'admin',
    (process.env.DEMO_ADMIN_USERNAME || 'admin').trim().toLowerCase(),
  ]);
  const demoEmails = new Set([
    'admin@hucrelab.local',
    'admin@hastasesi.local',
    (process.env.DEMO_ADMIN_EMAIL || 'admin@hucrelab.local').trim().toLowerCase(),
  ]);
  const rowUser = (userRow.kullanici_adi || '').trim().toLowerCase();
  const rowEmail = (userRow.eposta || '').trim().toLowerCase();
  return demoUsers.has(rowUser) || demoEmails.has(rowEmail);
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    kullanici_adi: row.kullanici_adi || null,
    eposta: row.eposta || null,
    kullanici_turu: row.kullanici_turu || 'bagimsiz_kullanici',
    kullanici_turu_tamamlandi: row.kullanici_turu_tamamlandi !== false,
    sistem_yetkisi: row.sistem_yetkisi || 'kullanici',
    ad_soyad: row.ad_soyad || '',
    profil_gorsel_url: row.profil_gorsel_url || 'assets/nabiz/nabiz-fallback.png',
    ozel_profil_fotografi: Boolean(row.ozel_profil_fotografi),
    profil_fotografi_guncelleme: row.profil_fotografi_guncelleme || null,
    google_bagli: Boolean(row.google_bagli),
    google_eposta: row.google_eposta || null,
    yerel_demo_admin: isDemoAdminIdentity(row),
    olusturulma_tarihi: row.olusturulma_tarihi,
  };
}

export function isGoogleOAuthConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_REDIRECT_URI?.trim()
  );
}

function isLocalDemoAdminAllowed() {
  return (
    process.env.PUBLIC_MODE !== 'true' &&
    process.env.NODE_ENV !== 'production' &&
    process.env.SEED_DEMO_ADMIN === 'true'
  );
}

function isBlockedDemoAdminAccount(userRow) {
  if (!userRow || userRow.sistem_yetkisi !== 'yonetici') return false;
  if (isLocalDemoAdminAllowed()) return false;
  if (!userRow.parola_ozeti) return false;
  const demoUsers = new Set([
    'admin',
    (process.env.DEMO_ADMIN_USERNAME || 'admin').trim().toLowerCase(),
  ]);
  const demoEmails = new Set([
    'admin@hucrelab.local',
    'admin@hastasesi.local',
    (process.env.DEMO_ADMIN_EMAIL || 'admin@hucrelab.local').trim().toLowerCase(),
  ]);
  const rowUser = (userRow.kullanici_adi || '').trim().toLowerCase();
  const rowEmail = (userRow.eposta || '').trim().toLowerCase();
  if (!demoUsers.has(rowUser) && !demoEmails.has(rowEmail)) return false;
  const demoPasswords = new Set(['1234', process.env.DEMO_ADMIN_PASSWORD || '1234']);
  for (const candidate of demoPasswords) {
    if (candidate && verifyPassword(candidate, userRow.parola_ozeti)) return true;
  }
  return false;
}

export function attachSession(db = pool) {
  return async (req, _res, next) => {
    req.user = null;
    req.sessionTokenHash = null;
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE];
    if (!rawToken || rawToken.length < 32) return next();
    const tokenHash = sha256Hex(rawToken);
    try {
      const { rows } = await db.query(
        `SELECT k.id, k.kullanici_adi, k.eposta, k.parola_ozeti, k.kullanici_turu, k.kullanici_turu_tamamlandi,
                k.sistem_yetkisi, k.ad_soyad, k.profil_gorsel_url,
                (k.profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                k.profil_fotografi_guncelleme,
                EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google') AS google_bagli,
                (SELECT b.eposta FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google' LIMIT 1) AS google_eposta,
                (SELECT b.eposta FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google' LIMIT 1) AS google_eposta,
                k.aktif, k.olusturulma_tarihi
         FROM kullanici_oturumlari o
         JOIN kullanicilar k ON k.id = o.kullanici_id
         WHERE o.oturum_ozeti = $1 AND o.son_gecerlilik_tarihi > now() AND k.aktif = true`,
        [tokenHash]
      );
      if (rows[0] && !isBlockedDemoAdminAccount(rows[0])) {
        req.user = sanitizeUser(rows[0]);
        req.sessionTokenHash = tokenHash;
      }
    } catch {
      // Veritabanı kapalıysa oturumsuz devam edilir; korumalı uçlar 401 döndürür.
    }
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekiyor.' });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekiyor.' });
  }
  if (req.user.sistem_yetkisi !== 'yonetici') {
    return res.status(403).json({ error: 'Bu alana yalnızca admin yetkisine sahip hesaplar erişebilir.' });
  }
  next();
}

function createLoginRateLimiter() {
  const attempts = new Map();
  return {
    check(key, now = Date.now()) {
      const list = attempts.get(key) || [];
      while (list.length && list[0] <= now - LOGIN_WINDOW_MS) list.shift();
      if (list.length >= LOGIN_MAX_ATTEMPTS) {
        attempts.set(key, list);
        return false;
      }
      list.push(now);
      attempts.set(key, list);
      if (attempts.size > 500) {
        for (const [k, v] of attempts.entries()) {
          while (v.length && v[0] <= now - LOGIN_WINDOW_MS) v.shift();
          if (!v.length) attempts.delete(k);
        }
      }
      return true;
    },
  };
}

const SAFE_AVATAR_URLS = new Set([
  'assets/nabiz/nabiz-fallback.png',
  'assets/cell/example.webp',
]);

function isValidAvatarUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (SAFE_AVATAR_URLS.has(trimmed)) return true;
  if (trimmed.startsWith('https://lh3.googleusercontent.com/')) return true;
  return false;
}

export function createAuthRoutes({ db = pool, fetcher = fetch } = {}) {
  const router = express.Router();
  const loginLimiter = createLoginRateLimiter();
  const oauthStates = new Map();

  async function issueSession(res, userId) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await db.query(
      'INSERT INTO kullanici_oturumlari (oturum_ozeti, kullanici_id, son_gecerlilik_tarihi) VALUES ($1, $2, $3)',
      [tokenHash, userId, expiresAt]
    );
    setSessionCookie(res, rawToken);
  }

  router.get('/config', (_req, res) => {
    res.json({
      data: {
        googleEnabled: isGoogleOAuthConfigured(),
        userTypes: Array.from(ALLOWED_USER_TYPES),
      },
    });
  });

  router.get('/me', (req, res) => {
    res.json({ data: { user: req.user || null } });
  });

  router.post('/register', async (req, res) => {
    const clientKey = req.ip || req.socket?.remoteAddress || 'local';
    if (!loginLimiter.check(`reg:${clientKey}`)) {
      return res.status(429).json({ error: 'Çok fazla kayıt denemesi. Lütfen birkaç dakika bekleyin.' });
    }

    const username = typeof req.body?.kullanici_adi === 'string'
      ? req.body.kullanici_adi.trim().toLowerCase()
      : (typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '');
    const email = typeof req.body?.eposta === 'string'
      ? req.body.eposta.trim().toLowerCase()
      : (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '');
    const password = typeof req.body?.parola === 'string'
      ? req.body.parola
      : (typeof req.body?.password === 'string' ? req.body.password : '');
    const rawUserType = typeof req.body?.kullanici_turu === 'string' ? req.body.kullanici_turu.trim() : '';

    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({ error: 'Kullanıcı adı 3–40 karakter olmalı; küçük harf, rakam, nokta, alt çizgi veya tire içerebilir.' });
    }
    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
    }
    if (!ALLOWED_USER_TYPES.has(rawUserType)) {
      return res.status(400).json({ error: 'Geçerli bir kullanıcı türü seçin.' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır.' });
    }

    // Güvenlik: Kayıt ekranından sistem_yetkisi asla alınamaz; her yeni hesap 'kullanici' yetkisiyle açılır.
    const passwordHash = hashPassword(password);
    try {
      const { rows } = await db.query(
        `INSERT INTO kullanicilar
           (kullanici_adi, eposta, parola_ozeti, kullanici_turu, kullanici_turu_tamamlandi, sistem_yetkisi)
         VALUES ($1, $2, $3, $4, true, 'kullanici')
         RETURNING id, kullanici_adi, eposta, kullanici_turu, kullanici_turu_tamamlandi,
                   sistem_yetkisi, ad_soyad, profil_gorsel_url, olusturulma_tarihi`,
        [username, email, passwordHash, rawUserType]
      );
      await issueSession(res, rows[0].id);
      return res.status(201).json({ data: { user: sanitizeUser(rows[0]) } });
    } catch (error) {
      if (error?.code === '23505') {
        return res.status(409).json({ error: 'Bu kullanıcı adı veya e-posta adresi zaten kayıtlı.' });
      }
      throw error;
    }
  });

  router.post('/login', async (req, res) => {
    const clientKey = req.ip || req.socket?.remoteAddress || 'local';
    if (!loginLimiter.check(`login:${clientKey}`)) {
      return res.status(429).json({ error: 'Çok fazla başarısız giriş denemesi. Lütfen 5 dakika bekleyin.' });
    }

    const adminOnly = Boolean(req.body?.adminOnly);
    const rawId =
      typeof req.body?.kullanici_adi === 'string' ? req.body.kullanici_adi :
      typeof req.body?.kimlik === 'string' ? req.body.kimlik :
      typeof req.body?.identifier === 'string' ? req.body.identifier :
      typeof req.body?.eposta === 'string' ? req.body.eposta :
      typeof req.body?.email === 'string' ? req.body.email :
      typeof req.body?.username === 'string' ? req.body.username : '';
    const identifier = rawId.trim().toLowerCase();
    const password = typeof req.body?.parola === 'string'
      ? req.body.parola
      : (typeof req.body?.password === 'string' ? req.body.password : '');

    if (!identifier || !password) {
      return res.status(400).json({
        error: adminOnly ? 'Kullanıcı adı ve şifre gereklidir.' : 'Kullanıcı adı/e-posta ve şifre gereklidir.',
      });
    }

    let rows;
    if (adminOnly) {
      // Admin girişinde e-posta zorunluluğu yoktur; kullanıcı adı ile doğrulanır.
      ({ rows } = await db.query(
        `SELECT k.id, k.kullanici_adi, k.eposta, k.parola_ozeti, k.kullanici_turu, k.kullanici_turu_tamamlandi,
                k.sistem_yetkisi, k.ad_soyad, k.profil_gorsel_url,
                (k.profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                k.profil_fotografi_guncelleme,
                EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google') AS google_bagli,
                (SELECT b.eposta FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google' LIMIT 1) AS google_eposta,
                k.aktif, k.olusturulma_tarihi
         FROM kullanicilar k
         WHERE k.aktif = true AND (
           (k.kullanici_adi IS NOT NULL AND lower(k.kullanici_adi) = $1)
           OR (k.eposta IS NOT NULL AND lower(k.eposta) = $1)
         )`,
        [identifier]
      ));
    } else {
      // Normal kullanıcı girişi: kullanıcı adı VEYA e-posta ile giriş yapılabilir.
      ({ rows } = await db.query(
        `SELECT k.id, k.kullanici_adi, k.eposta, k.parola_ozeti, k.kullanici_turu, k.kullanici_turu_tamamlandi,
                k.sistem_yetkisi, k.ad_soyad, k.profil_gorsel_url,
                (k.profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                k.profil_fotografi_guncelleme,
                EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google') AS google_bagli,
                (SELECT b.eposta FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google' LIMIT 1) AS google_eposta,
                k.aktif, k.olusturulma_tarihi
         FROM kullanicilar k
         WHERE k.aktif = true AND (
           (k.kullanici_adi IS NOT NULL AND lower(k.kullanici_adi) = $1)
           OR (k.eposta IS NOT NULL AND lower(k.eposta) = $1)
         )`,
        [identifier]
      ));
    }

    const userRow = rows[0];
    if (!userRow || !userRow.parola_ozeti || !verifyPassword(password, userRow.parola_ozeti)) {
      return res.status(401).json({
        error: adminOnly ? 'Kullanıcı adı veya şifre hatalı.' : 'Kullanıcı adı/e-posta veya şifre hatalı.',
      });
    }
    if (isBlockedDemoAdminAccount(userRow)) {
      return res.status(403).json({ error: 'Yerel demo admin girişi bu ortamda devre dışı.' });
    }
    if (adminOnly && userRow.sistem_yetkisi !== 'yonetici') {
      return res.status(403).json({ error: 'Bu giriş ekranı yalnızca admin yetkisine sahip hesaplar içindir.' });
    }

    await issueSession(res, userRow.id);
    return res.json({ data: { user: sanitizeUser(userRow) } });
  });

  router.post('/logout', async (req, res) => {
    if (req.user?.id) {
      clearAssistantConversationForUser(req.user.id);
    }
    if (req.sessionTokenHash) {
      await db.query('DELETE FROM kullanici_oturumlari WHERE oturum_ozeti = $1', [req.sessionTokenHash]);
    }
    clearSessionCookie(res);
    res.json({ data: { ok: true } });
  });

  router.patch('/profile', requireAuth, async (req, res) => {
    let username = req.user.kullanici_adi;
    if (Object.hasOwn(req.body || {}, 'kullanici_adi')) {
      if (typeof req.body.kullanici_adi !== 'string' || !USERNAME_RE.test(req.body.kullanici_adi.trim().toLowerCase())) return res.status(400).json({ error: 'Kullanıcı adı 3–40 karakter olmalı; harf, rakam, nokta, alt çizgi veya tire kullanın.' });
      username = req.body.kullanici_adi.trim().toLowerCase();
      if (req.user.yerel_demo_admin && username !== req.user.kullanici_adi) return res.status(403).json({ error: 'Yerel demo admin kullanıcı adı sabittir; Ad Soyad bilgisini düzenleyebilirsiniz.' });
    }
    const fullName = typeof req.body?.ad_soyad === 'string'
      ? req.body.ad_soyad.trim().slice(0, 80)
      : req.user.ad_soyad;
    const rawAvatar = req.body?.profil_gorsel_url ?? req.body?.avatar_url;
    const avatarUrl = typeof rawAvatar === 'string' && isValidAvatarUrl(rawAvatar)
      ? rawAvatar.trim()
      : req.user.profil_gorsel_url;
    const rawUserType = typeof req.body?.kullanici_turu === 'string' ? req.body.kullanici_turu.trim() : '';
    const hasValidType = ALLOWED_USER_TYPES.has(rawUserType);
    const userType = hasValidType ? rawUserType : req.user.kullanici_turu;
    const typeCompleted = hasValidType ? true : req.user.kullanici_turu_tamamlandi;

    const clearCustomPhoto = req.body?.ozel_fotografi_kaldir === true;
    try { const { rows } = await db.query(
      `UPDATE kullanicilar
       SET ad_soyad = $1, kullanici_adi = CASE WHEN $8 THEN $7 ELSE kullanici_adi END,
           profil_gorsel_url = $2,
           kullanici_turu = $3,
           kullanici_turu_tamamlandi = $4,
           profil_fotografi_veri = CASE WHEN $6 THEN NULL ELSE profil_fotografi_veri END,
           profil_fotografi_mime = CASE WHEN $6 THEN NULL ELSE profil_fotografi_mime END,
           profil_fotografi_guncelleme = CASE WHEN $6 THEN NULL ELSE profil_fotografi_guncelleme END
       WHERE id = $5
       RETURNING id, kullanici_adi, eposta, kullanici_turu, kullanici_turu_tamamlandi,
                 sistem_yetkisi, ad_soyad, profil_gorsel_url,
                 (profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                 profil_fotografi_guncelleme,
                 EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = kullanicilar.id AND b.saglayici = 'google') AS google_bagli,
                 olusturulma_tarihi`,
      [fullName, avatarUrl, userType, typeCompleted, req.user.id, clearCustomPhoto, username, Object.hasOwn(req.body || {}, 'kullanici_adi')]
    );
    res.json({ data: { user: sanitizeUser(rows[0]) } });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'Bu kullanıcı adı zaten alınmış. Başka bir ad seçin.' });
      throw error;
    }
  });

  // Kullanıcı profil fotoğrafı görüntüleme (yalnızca oturum sahibinin kendi fotoğrafı)
  router.get('/avatar', requireAuth, async (req, res) => {
    const { rows } = await db.query(
      'SELECT profil_fotografi_veri, profil_fotografi_mime FROM kullanicilar WHERE id = $1 AND aktif = true',
      [req.user.id]
    );
    const row = rows[0];
    if (!row || !row.profil_fotografi_veri || !row.profil_fotografi_mime) {
      return res.status(404).json({ error: 'Kayıtlı özel profil fotoğrafı bulunamadı.' });
    }
    res.set('Content-Type', row.profil_fotografi_mime);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');
    res.send(row.profil_fotografi_veri);
  });

  // Kullanıcı profil fotoğrafı yükleme (maks 5 MB, gerçek içerik + yeniden kodlama ≤256x256, metadata temiz)
  const avatarRawParser = express.raw({ type: () => true, limit: MAX_AVATAR_BYTES + 1 });
  router.post(
    '/avatar',
    requireAuth,
    (req, res, next) => {
      avatarRawParser(req, res, err => {
        if (err) {
          if (err.type === 'entity.too.large' || err.status === 413) {
            return res.status(413).json({ error: 'Profil fotoğrafı en fazla 5 MB olabilir.' });
          }
          return res.status(400).json({ error: 'Profil fotoğrafı yüklenemedi.' });
        }
        next();
      });
    },
    async (req, res) => {
      if (!loginLimiter.check(`avatar:${req.user.id}`)) {
        return res.status(429).json({ error: 'Çok fazla profil fotoğrafı yükleme denemesi. Lütfen birkaç dakika bekleyin.' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Lütfen geçerli bir görsel dosyası seçin.' });
      }
      if (req.body.length > MAX_AVATAR_BYTES) {
        return res.status(413).json({ error: 'Profil fotoğrafı en fazla 5 MB olabilir.' });
      }
      let encoded;
      try {
        encoded = await sanitizeAndEncodeAvatar(req.body);
      } catch (err) {
        return res.status(err.statusCode || 400).json({ error: err.message || 'Geçersiz görsel dosyası.' });
      }

      const { rows } = await db.query(
        `UPDATE kullanicilar
         SET profil_fotografi_veri = $1,
             profil_fotografi_mime = $2,
             profil_fotografi_guncelleme = now()
         WHERE id = $3
         RETURNING id, kullanici_adi, eposta, kullanici_turu, kullanici_turu_tamamlandi,
                   sistem_yetkisi, ad_soyad, profil_gorsel_url,
                   (profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                   profil_fotografi_guncelleme,
                   EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = kullanicilar.id AND b.saglayici = 'google') AS google_bagli,
                   olusturulma_tarihi`,
        [encoded.buffer, encoded.mime, req.user.id]
      );
      res.json({ data: { user: sanitizeUser(rows[0]), width: encoded.width, height: encoded.height } });
    }
  );

  // Özel profil fotoğrafını kaldırma (isteğe bağlı varsayılan Nabız avatarına sıfırlama)
  router.delete('/avatar', requireAuth, async (req, res) => {
    const resetDefault = req.query?.resetDefault === '1';
    const { rows } = await db.query(
      `UPDATE kullanicilar
       SET profil_fotografi_veri = NULL,
           profil_fotografi_mime = NULL,
           profil_fotografi_guncelleme = NULL,
           profil_gorsel_url = CASE WHEN $2 THEN 'assets/nabiz/nabiz-fallback.png' ELSE profil_gorsel_url END
       WHERE id = $1
       RETURNING id, kullanici_adi, eposta, kullanici_turu, kullanici_turu_tamamlandi,
                 sistem_yetkisi, ad_soyad, profil_gorsel_url,
                 (profil_fotografi_veri IS NOT NULL) AS ozel_profil_fotografi,
                 profil_fotografi_guncelleme,
                 EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = kullanicilar.id AND b.saglayici = 'google') AS google_bagli,
                 olusturulma_tarihi`,
      [req.user.id, resetDefault]
    );
    res.json({ data: { user: sanitizeUser(rows[0]) } });
  });

  // Gerçek Google OAuth 2.0 / OpenID Connect (Authorization Code + PKCE + Nonce + ID Token doğrulaması).
  // Normal giriş (purpose: 'login') ve mevcut hesaba bağlama (purpose: 'link') kesin olarak ayrıdır.
  const OAUTH_STATE_COOKIE = 'hs_oauth_state';
  const LINK_STATE_TTL_MS = 5 * 60 * 1000;
  const MAX_OAUTH_STATES = 500;

  function pruneOAuthStates(now = Date.now()) {
    for (const [k, v] of oauthStates.entries()) {
      if (v.expiresAt <= now) oauthStates.delete(k);
    }
    while (oauthStates.size >= MAX_OAUTH_STATES) {
      const oldestKey = oauthStates.keys().next().value;
      if (oldestKey === undefined) break;
      oauthStates.delete(oldestKey);
    }
  }

  function buildGoogleAuthUrl({ state, nonce, challenge }) {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID.trim(),
      redirect_uri: process.env.GOOGLE_REDIRECT_URI.trim(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  // Mevcut oturum sahibine Google hesabı bağlama başlatma (yakın zamanlı parola doğrulaması + PKCE + nonce)
  router.post('/google/link/start', requireAuth, async (req, res) => {
    if (isDemoAdminIdentity(req.user)) {
      return res.status(403).json({
        error: 'Yerel demo admin hesabına Google hesabı bağlanamaz. Google bağlama yalnızca bireysel kullanıcı hesapları içindir.',
      });
    }
    if (!isGoogleOAuthConfigured()) {
      return res.status(503).json({
        error: 'Google OAuth henüz yapılandırılmadı. backend/.env içindeki Google Cloud OAuth 2.0 ayarlarını tamamlayın; sahte bağlantı kurulmaz.',
      });
    }
    if (!loginLimiter.check(`glink:${req.user.id}`)) {
      return res.status(429).json({ error: 'Çok fazla hesap bağlama denemesi. Lütfen birkaç dakika bekleyin.' });
    }

    const password = typeof req.body?.parola === 'string'
      ? req.body.parola
      : (typeof req.body?.password === 'string' ? req.body.password : '');
    if (!password) {
      return res.status(400).json({ error: 'Hesap bağlamadan önce güvenlik için mevcut şifrenizi doğrulayın.' });
    }

    const { rows } = await db.query(
      `SELECT k.id, k.parola_ozeti, k.sistem_yetkisi, k.kullanici_adi, k.eposta,
              EXISTS (SELECT 1 FROM bagli_hesaplar b WHERE b.kullanici_id = k.id AND b.saglayici = 'google') AS google_bagli
       FROM kullanicilar k WHERE k.id = $1 AND k.aktif = true`,
      [req.user.id]
    );
    const row = rows[0];
    if (!row || isDemoAdminIdentity(row)) {
      return res.status(403).json({ error: 'Bu hesaba Google hesabı bağlanamaz.' });
    }
    if (row.google_bagli) {
      return res.status(409).json({ error: 'Bu hesaba zaten bir Google hesabı bağlı.' });
    }
    if (!row.parola_ozeti || !verifyPassword(password, row.parola_ozeti)) {
      return res.status(401).json({ error: 'Mevcut şifreniz doğrulanamadı.' });
    }

    const now = Date.now();
    pruneOAuthStates(now);
    const state = crypto.randomBytes(24).toString('hex');
    const nonce = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    oauthStates.set(state, {
      purpose: 'link',
      userId: req.user.id,
      sessionTokenHash: req.sessionTokenHash,
      nonce,
      verifier,
      expiresAt: now + LINK_STATE_TTL_MS,
    });

    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=300${secure}`
    );

    res.json({
      data: {
        redirectUrl: buildGoogleAuthUrl({ state, nonce, challenge }),
      },
    });
  });

  // Normal Google ile giriş başlatma
  router.get('/google', (req, res) => {
    const clientKey = req.ip || req.socket?.remoteAddress || 'local';
    if (!loginLimiter.check(`gauth:${clientKey}`)) {
      return res.status(429).json({ error: 'Çok fazla Google giriş denemesi. Lütfen birkaç dakika bekleyin.' });
    }
    if (!isGoogleOAuthConfigured()) {
      return res.status(503).json({
        error: 'Google ile giriş henüz yapılandırılmadı. backend/.env içindeki Google OAuth adımlarını tamamlayın.',
      });
    }
    const now = Date.now();
    pruneOAuthStates(now);
    const state = crypto.randomBytes(24).toString('hex');
    const nonce = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    oauthStates.set(state, {
      purpose: 'login',
      nonce,
      verifier,
      expiresAt: now + OAUTH_STATE_TTL_MS,
    });

    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${secure}`
    );

    res.redirect(buildGoogleAuthUrl({ state, nonce, challenge }));
  });

  router.get('/google/callback', async (req, res) => {
    const frontendOrigin = (process.env.FRONTEND_ORIGIN || 'http://127.0.0.1:5500').replace(/\/$/, '');
    const clearStateCookie = () =>
      res.append('Set-Cookie', `${OAUTH_STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0`);
    if (!isGoogleOAuthConfigured()) {
      clearStateCookie();
      return res.redirect(`${frontendOrigin}/index.html#/giris`);
    }
    const state = String(req.query.state || '');
    const code = String(req.query.code || '');
    const cookies = parseCookies(req.headers.cookie);
    const cookieState = String(cookies[OAUTH_STATE_COOKIE] || '');
    clearStateCookie();

    const saved = oauthStates.get(state);
    oauthStates.delete(state);
    const isLinkFlow = saved?.purpose === 'link';
    const failBase = isLinkFlow ? `${frontendOrigin}/index.html#/hesabim` : `${frontendOrigin}/index.html#/giris`;

    const statesMatch =
      state.length > 0 &&
      state.length === cookieState.length &&
      crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState));
    if (!statesMatch || !saved || saved.expiresAt <= Date.now() || !code) {
      return res.redirect(`${failBase}${isLinkFlow ? '?link_error=invalid_state' : ''}`);
    }

    if (isLinkFlow) {
      if (!req.user || !req.sessionTokenHash || req.user.id !== saved.userId || req.sessionTokenHash !== saved.sessionTokenHash) {
        return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_error=session_mismatch`);
      }
      if (isDemoAdminIdentity(req.user)) {
        return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_error=demo_admin`);
      }
    }

    try {
      const tokenRes = await fetcher('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID.trim(),
          client_secret: process.env.GOOGLE_CLIENT_SECRET.trim(),
          redirect_uri: process.env.GOOGLE_REDIRECT_URI.trim(),
          grant_type: 'authorization_code',
          code,
          code_verifier: saved.verifier,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenRes.ok) throw new Error('google_token_error');
      const tokens = await tokenRes.json();

      // Google OpenID Connect ID Token kriptografik imza + iss/aud/exp/nonce/sub/email_verified doğrulaması
      const profile = await verifyGoogleIdToken(tokens.id_token, {
        expectedAudience: process.env.GOOGLE_CLIENT_ID.trim(),
        expectedNonce: saved.nonce,
        fetcher,
      });

      const email = profile.email;
      const googleSub = profile.sub;

      if (isLinkFlow) {
        // Hesap bağlama akışı: yeni hesap oluşturmaz, e-posta benzerliğiyle sessiz birleştirme yapmaz,
        // kullanici_turu / sistem_yetkisi / profil fotoğrafı / analiz kayıtlarını değiştirmez.
        const existingSub = await db.query(
          'SELECT kullanici_id FROM bagli_hesaplar WHERE saglayici = $1 AND saglayici_kullanici_id = $2',
          ['google', googleSub]
        );
        if (existingSub.rows[0]) {
          if (existingSub.rows[0].kullanici_id === saved.userId) {
            return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_status=already_linked`);
          }
          return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_error=already_used`);
        }
        const existingForUser = await db.query(
          'SELECT id FROM bagli_hesaplar WHERE saglayici = $1 AND kullanici_id = $2',
          ['google', saved.userId]
        );
        if (existingForUser.rows[0]) {
          return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_error=user_already_linked`);
        }

        try {
          await db.query(
            `INSERT INTO bagli_hesaplar (saglayici, saglayici_kullanici_id, kullanici_id, eposta)
             VALUES ('google', $1, $2, $3)`,
            [googleSub, saved.userId, email]
          );
        } catch (err) {
          if (err?.code === '23505') {
            return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_error=already_used`);
          }
          throw err;
        }
        return res.redirect(`${frontendOrigin}/index.html#/hesabim?link_status=linked`);
      }

      // Normal Google ile giriş akışı
      const fullName = profile.name;
      const avatar = isValidAvatarUrl(profile.picture) ? profile.picture : 'assets/nabiz/nabiz-fallback.png';
      let userId;
      let needsProfileCompletion = false;
      const existingOAuth = await db.query(
        `SELECT b.kullanici_id, k.kullanici_turu_tamamlandi
         FROM bagli_hesaplar b
         JOIN kullanicilar k ON k.id = b.kullanici_id
         WHERE b.saglayici = $1 AND b.saglayici_kullanici_id = $2`,
        ['google', googleSub]
      );
      if (existingOAuth.rows[0]) {
        userId = existingOAuth.rows[0].kullanici_id;
        needsProfileCompletion = existingOAuth.rows[0].kullanici_turu_tamamlandi === false;
      } else {
        const existingEmail = await db.query(
          'SELECT id FROM kullanicilar WHERE eposta IS NOT NULL AND lower(eposta) = $1',
          [email]
        );
        if (existingEmail.rows[0]) {
          // Güvenlik: E-posta benzerliğine dayanarak hiçbir mevcut hesap (parolalı veya parolasız) sessizce birleştirilmez.
          return res.redirect(`${frontendOrigin}/index.html#/giris?oauth_error=email_exists`);
        }
        const baseUsername = email.split('@')[0].replace(/[^a-z0-9._-]/g, '').slice(0, 28) || 'kullanici';
        const uniqueUsername = `${baseUsername}_${crypto.randomBytes(3).toString('hex')}`;
        const created = await db.query(
          `INSERT INTO kullanicilar
             (kullanici_adi, eposta, parola_ozeti, kullanici_turu, kullanici_turu_tamamlandi,
              sistem_yetkisi, ad_soyad, profil_gorsel_url)
           VALUES ($1, $2, NULL, 'bagimsiz_kullanici', false, 'kullanici', $3, $4) RETURNING id`,
          [uniqueUsername, email, fullName, avatar]
        );
        userId = created.rows[0].id;
        needsProfileCompletion = true;
        await db.query(
          `INSERT INTO bagli_hesaplar (saglayici, saglayici_kullanici_id, kullanici_id, eposta)
           VALUES ('google', $1, $2, $3) ON CONFLICT (saglayici, saglayici_kullanici_id) DO NOTHING`,
          [googleSub, userId, email]
        );
      }
      await issueSession(res, userId);
      const targetHash = needsProfileCompletion ? '#/hesabim' : '#/hucre-analizi';
      return res.redirect(`${frontendOrigin}/index.html${targetHash}`);
    } catch {
      return res.redirect(`${failBase}${isLinkFlow ? '?link_error=verify_failed' : ''}`);
    }
  });

  return router;
}
