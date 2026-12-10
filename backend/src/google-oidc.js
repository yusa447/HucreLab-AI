import crypto from 'node:crypto';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_SEC = 120;

let jwksCache = { keys: [], expiresAt: 0 };

function decodeBase64UrlJson(segment) {
  const raw = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(raw);
}

async function fetchGoogleJwks(fetcher = fetch, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys.length && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }
  const res = await fetcher(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('google_jwks_fetch_failed');
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  if (!keys.length) throw new Error('google_jwks_empty');

  let maxAgeSec = 3600;
  const cc = res.headers?.get?.('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  if (match) {
    maxAgeSec = Math.max(60, Math.min(86400, Number(match[1])));
  }
  jwksCache = { keys, expiresAt: now + maxAgeSec * 1000 };
  return keys;
}

export function resetJwksCacheForTest() {
  jwksCache = { keys: [], expiresAt: 0 };
}

/**
 * Verifies a Google OpenID Connect ID Token (RS256 signature + iss/aud/exp/iat/nonce/sub/email_verified).
 * Uses Node's built-in node:crypto and Google's official JWKS endpoint (no external JWT library required).
 */
export async function verifyGoogleIdToken(
  idToken,
  { expectedAudience, expectedNonce, fetcher = fetch, nowSec = Math.floor(Date.now() / 1000) } = {}
) {
  if (typeof idToken !== 'string') throw new Error('id_token_missing');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('id_token_malformed');
  const [headerSeg, payloadSeg, sigSeg] = parts;

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(headerSeg);
    payload = decodeBase64UrlJson(payloadSeg);
  } catch {
    throw new Error('id_token_decode_failed');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('id_token_unsupported_alg');
  }

  let keys = await fetchGoogleJwks(fetcher, false);
  let jwk = keys.find(k => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) {
    keys = await fetchGoogleJwks(fetcher, true);
    jwk = keys.find(k => k.kid === header.kid && k.kty === 'RSA');
  }
  if (!jwk) throw new Error('id_token_unknown_kid');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signingInput = Buffer.from(`${headerSeg}.${payloadSeg}`, 'utf8');
  const signature = Buffer.from(sigSeg, 'base64url');
  const sigValid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!sigValid) throw new Error('id_token_invalid_signature');

  if (!VALID_ISSUERS.has(payload.iss)) throw new Error('id_token_invalid_issuer');
  if (!expectedAudience || payload.aud !== expectedAudience) throw new Error('id_token_invalid_audience');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - CLOCK_SKEW_SEC) {
    throw new Error('id_token_expired');
  }
  if (typeof payload.iat === 'number' && payload.iat > nowSec + CLOCK_SKEW_SEC) {
    throw new Error('id_token_future_iat');
  }

  if (expectedNonce) {
    const actualNonce = typeof payload.nonce === 'string' ? payload.nonce : '';
    const nonceOk =
      actualNonce.length === expectedNonce.length &&
      crypto.timingSafeEqual(Buffer.from(actualNonce), Buffer.from(expectedNonce));
    if (!nonceOk) throw new Error('id_token_invalid_nonce');
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    throw new Error('id_token_missing_sub');
  }
  if (typeof payload.email !== 'string' || !payload.email.trim() || payload.email_verified !== true) {
    throw new Error('id_token_unverified_email');
  }

  return {
    sub: payload.sub.trim(),
    email: payload.email.trim().toLowerCase(),
    email_verified: true,
    name: typeof payload.name === 'string' ? payload.name.slice(0, 80) : '',
    picture: typeof payload.picture === 'string' ? payload.picture : '',
  };
}
