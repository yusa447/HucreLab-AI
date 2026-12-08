import crypto from 'node:crypto';
import express from 'express';
import { pool } from './db.js';
import { clearAssistantConversationForUser } from './assistant.js';

const SESSION_COOKIE = 'hs_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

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
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  );
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email || null,
    role: row.role,
    full_name: row.full_name || '',
    phone: row.phone || '',
    address: row.address || '',
    birth_date: row.birth_date ? String(row.birth_date).slice(0, 10) : null,
    avatar_url: row.avatar_url || 'assets/nabiz/nabiz-fallback.png',
    created_at: row.created_at,
  };
}

export function isGoogleOAuthConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_REDIRECT_URI?.trim()
  );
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
        `SELECT u.id, u.username, u.email, u.role, u.full_name, u.phone, u.address,
                to_char(u.birth_date, 'YYYY-MM-DD') AS birth_date, u.avatar_url, u.is_active, u.created_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active = true`,
        [tokenHash]
      );
      if (rows[0]) {
        req.user = sanitizeUser(rows[0]);
        req.sessionTokenHash = tokenHash;
      }
    } catch {
      // DB kapaliysa veya 001 migration henuz uygulanmadiysa anonim devam edilir.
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
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Bu alana yalnızca yönetici (admin) erişebilir.' });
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
  const oauthStates = new Map(); // state -> { verifier, expiresAt }

  async function issueSession(res, userId) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await db.query(
      'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [tokenHash, userId, expiresAt]
    );
    setSessionCookie(res, rawToken);
  }

  router.get('/config', (_req, res) => {
    res.json({
      data: {
        googleEnabled: isGoogleOAuthConfigured(),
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
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim().slice(0, 80) : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 30) : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 200) : '';
    const birthDate = typeof req.body?.birth_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.birth_date.trim())
      ? req.body.birth_date.trim()
      : null;

    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      return res.status(400).json({ error: 'Kullanıcı adı 3–40 karakter olmalı; harf, rakam, nokta, alt çizgi veya tire içerebilir.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Parola en az 6 karakter olmalıdır.' });
    }

    const passwordHash = hashPassword(password);
    try {
      const { rows } = await db.query(
        `INSERT INTO users (username, email, password_hash, role, full_name, phone, address, birth_date)
         VALUES ($1, $2, $3, 'user', $4, $5, $6, $7)
         RETURNING id, username, email, role, full_name, phone, address,
                   to_char(birth_date, 'YYYY-MM-DD') AS birth_date, avatar_url, created_at`,
        [username, email, passwordHash, fullName, phone, address, birthDate]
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
    const rawId = typeof req.body?.identifier === 'string'
      ? req.body.identifier
      : (typeof req.body?.email === 'string' ? req.body.email : (typeof req.body?.username === 'string' ? req.body.username : ''));
    const identifier = rawId.trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const adminOnly = Boolean(req.body?.adminOnly);

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Kullanıcı adı/e-posta ve parola gereklidir.' });
    }

    const { rows } = await db.query(
      `SELECT id, username, email, password_hash, role, full_name, phone, address,
              to_char(birth_date, 'YYYY-MM-DD') AS birth_date, avatar_url, is_active, created_at
       FROM users
       WHERE (lower(username) = $1 OR lower(email) = $1) AND is_active = true
       LIMIT 1`,
      [identifier]
    );
    const userRow = rows[0];
    if (!userRow || !userRow.password_hash || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Kullanıcı adı/e-posta veya parola hatalı.' });
    }
    if (adminOnly && userRow.role !== 'admin') {
      return res.status(403).json({ error: 'Bu giriş ekranı yalnızca yönetici (admin) hesapları içindir.' });
    }

    await issueSession(res, userRow.id);
    return res.json({ data: { user: sanitizeUser(userRow) } });
  });

  router.post('/logout', async (req, res) => {
    if (req.user?.id) {
      clearAssistantConversationForUser(req.user.id);
    }
    if (req.sessionTokenHash) {
      await db.query('DELETE FROM user_sessions WHERE token_hash = $1', [req.sessionTokenHash]);
    }
    clearSessionCookie(res);
    res.json({ data: { ok: true } });
  });

  router.patch('/profile', requireAuth, async (req, res) => {
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim().slice(0, 80) : req.user.full_name;
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 30) : req.user.phone;
    const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 200) : req.user.address;
    const birthDate = req.body?.birth_date === null || req.body?.birth_date === ''
      ? null
      : (typeof req.body?.birth_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.birth_date.trim())
        ? req.body.birth_date.trim()
        : req.user.birth_date);
    const avatarUrl = typeof req.body?.avatar_url === 'string' && isValidAvatarUrl(req.body.avatar_url)
      ? req.body.avatar_url.trim()
      : req.user.avatar_url;

    const { rows } = await db.query(
      `UPDATE users
       SET full_name = $1, phone = $2, address = $3, birth_date = $4, avatar_url = $5
       WHERE id = $6
       RETURNING id, username, email, role, full_name, phone, address,
                 to_char(birth_date, 'YYYY-MM-DD') AS birth_date, avatar_url, created_at`,
      [fullName, phone, address, birthDate, avatarUrl, req.user.id]
    );
    res.json({ data: { user: sanitizeUser(rows[0]) } });
  });

  // Gercek Google OAuth 2.0 (Authorization Code + PKCE + tarayiciya bagli state cerezi).
  // Kimlik bilgileri yoksa sahte giris yapmaz.
  const OAUTH_STATE_COOKIE = 'hs_oauth_state';
  router.get('/google', (_req, res) => {
    if (!isGoogleOAuthConfigured()) {
      return res.status(503).json({
        error: 'Google ile giriş henüz yapılandırılmadı. KURULUM.md içindeki Google OAuth adımlarını tamamlayın.',
      });
    }
    const now = Date.now();
    for (const [k, v] of oauthStates.entries()) {
      if (v.expiresAt <= now) oauthStates.delete(k);
    }
    const state = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    oauthStates.set(state, { verifier, expiresAt: now + OAUTH_STATE_TTL_MS });

    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${secure}`
    );

    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID.trim(),
      redirect_uri: process.env.GOOGLE_REDIRECT_URI.trim(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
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
    const statesMatch =
      state.length > 0 &&
      state.length === cookieState.length &&
      crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState));
    if (!statesMatch || !saved || saved.expiresAt <= Date.now() || !code) {
      return res.redirect(`${frontendOrigin}/index.html#/giris`);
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
      const userInfoRes = await fetcher('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!userInfoRes.ok) throw new Error('google_userinfo_error');
      const profile = await userInfoRes.json();
      if (!profile.sub || !profile.email || profile.email_verified !== true) {
        throw new Error('google_profile_unverified');
      }

      const email = String(profile.email).toLowerCase();
      const fullName = String(profile.name || '').slice(0, 80);
      const avatar = isValidAvatarUrl(profile.picture) ? profile.picture : 'assets/nabiz/nabiz-fallback.png';

      let userId;
      const existingOAuth = await db.query(
        'SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
        ['google', String(profile.sub)]
      );
      if (existingOAuth.rows[0]) {
        userId = existingOAuth.rows[0].user_id;
      } else {
        const existingEmail = await db.query('SELECT id FROM users WHERE lower(email) = $1', [email]);
        if (existingEmail.rows[0]) {
          userId = existingEmail.rows[0].id;
        } else {
          const baseUsername = email.split('@')[0].replace(/[^a-z0-9._-]/g, '').slice(0, 28) || 'user';
          const uniqueUsername = `${baseUsername}_${crypto.randomBytes(3).toString('hex')}`;
          const created = await db.query(
            `INSERT INTO users (username, email, password_hash, role, full_name, avatar_url)
             VALUES ($1, $2, NULL, 'user', $3, $4) RETURNING id`,
            [uniqueUsername, email, fullName, avatar]
          );
          userId = created.rows[0].id;
        }
        await db.query(
          `INSERT INTO oauth_accounts (provider, provider_user_id, user_id, email)
           VALUES ('google', $1, $2, $3) ON CONFLICT (provider, provider_user_id) DO NOTHING`,
          [String(profile.sub), userId, email]
        );
      }
      await issueSession(res, userId);
      return res.redirect(`${frontendOrigin}/index.html#/hucre-analizi`);
    } catch {
      return res.redirect(`${frontendOrigin}/index.html#/giris`);
    }
  });

  return router;
}
