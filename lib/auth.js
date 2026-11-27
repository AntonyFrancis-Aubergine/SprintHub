// Verifies Firebase Auth ID tokens (RS256 JWTs) with Web Crypto, no dependencies.
// Spec: https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { keys: null, until: 0 };

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKeys(fetchImpl) {
  if (jwksCache.keys && Date.now() < jwksCache.until) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new AuthError('Could not load Google sign-in keys.', 503);
  const body = await res.json();
  const maxAge = Number((res.headers?.get?.('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  jwksCache = { keys: body.keys || [], until: Date.now() + maxAge * 1000 };
  return jwksCache.keys;
}

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export async function verifyIdToken(token, projectId, { fetchImpl = (...a) => fetch(...a), now = Date.now() } = {}) {
  if (!token) throw new AuthError('Sign in with your Google work account.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('Malformed sign-in token.');
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new AuthError('Unexpected token algorithm.');

  const jwk = (await getKeys(fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) {
    jwksCache.until = 0; // keys may have rotated; refetch next time
    throw new AuthError('Sign-in token key not recognised. Sign in again.');
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new AuthError('Invalid sign-in token.');

  const t = Math.floor(now / 1000);
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new AuthError('Token is for a different Firebase project.');
  if (!(payload.exp > t - 60) || !(payload.iat <= t + 300) || !payload.sub) throw new AuthError('Sign-in expired. Sign in again.');
  return payload;
}

export function _resetJwksCache() {
  jwksCache = { keys: null, until: 0 };
}
