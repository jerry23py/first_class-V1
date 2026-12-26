import crypto from 'node:crypto';

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface JwkKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedKeys: JwkKey[] = [];
let cacheExpiresAt = 0;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 300;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? Math.min(val, 3600) : 300;
}

async function fetchFirebaseJwks(): Promise<JwkKey[]> {
  if (Date.now() < cacheExpiresAt && cachedKeys.length > 0) {
    return cachedKeys;
  }
  const res = await fetch(FIREBASE_JWKS_URL, { method: 'GET' });
  if (!res.ok) {
    throw new Error('Unable to retrieve Firebase public signing keys.');
  }
  const body = (await res.json()) as { keys?: JwkKey[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('Firebase JWKS response did not include signing keys.');
  }
  const maxAge = parseMaxAgeSeconds(res.headers.get('cache-control'));
  cachedKeys = body.keys;
  cacheExpiresAt = Date.now() + maxAge * 1000;
  return cachedKeys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(padded, 'base64');
  return JSON.parse(buf.toString('utf8')) as T;
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 20 ? token : null;
}

export function validateFirebaseClaims(
  payload: Record<string, unknown>,
  projectId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifiedFirebaseToken {
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid token issuer.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Invalid token audience.');
  }
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || exp <= nowSeconds) {
    throw new Error('Authentication token has expired.');
  }
  const iat = Number(payload.iat);
  if (!Number.isFinite(iat) || iat > nowSeconds + 300) {
    throw new Error('Authentication token issued-at time is invalid.');
  }
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128) {
    throw new Error('Authentication token is missing a valid user identifier.');
  }
  const emailVerified = payload.email_verified === true;
  if (!emailVerified) {
    throw new Error('Verified email address required.');
  }
  const email = typeof payload.email === 'string' ? payload.email : '';
  return { uid: sub, email, emailVerified };
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
): Promise<VerifiedFirebaseToken> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported authentication token algorithm.');
  }

  const keys = await fetchFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('Token signing key was not found.');
  }

  const publicKey = crypto.createPublicKey({
    key: {
      kty: jwk.kty,
      n: jwk.n,
      e: jwk.e,
    },
    format: 'jwk',
  });

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(signatureB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const validSig = verifier.verify(publicKey, signature);
  if (!validSig) {
    throw new Error('Authentication token signature verification failed.');
  }

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  return validateFirebaseClaims(payload, projectId);
}
