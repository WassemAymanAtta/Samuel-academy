import { createPublicKey, verify } from 'node:crypto';
import { badRequest } from './errors';

/**
 * Google Identity Services sends a signed JWT ("credential") to the browser.
 * We verify it locally against Google's published keys instead of trusting the
 * payload, so a forged request cannot impersonate any Google account.
 */

export interface GoogleClaims {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
  aud: string;
  iss: string;
  exp: number;
}

type Jwk = { kid?: string; kty?: string; n?: string; e?: string; alg?: string };

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

let keyCache: { keys: Jwk[]; fetchedAt: number } | null = null;

async function fetchKeys(): Promise<Jwk[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(JWKS_URL, { signal: controller.signal });
    if (!response.ok) throw new Error(`jwks_${response.status}`);
    const body = (await response.json()) as { keys?: Jwk[] };
    return Array.isArray(body.keys) ? body.keys : [];
  } finally {
    clearTimeout(timer);
  }
}

async function keysFor(kid: string): Promise<Jwk[]> {
  const fresh = keyCache && Date.now() - keyCache.fetchedAt < 60 * 60 * 1000;
  if (fresh && keyCache!.keys.some((key) => key.kid === kid)) return keyCache!.keys;

  const keys = await fetchKeys();
  keyCache = { keys, fetchedAt: Date.now() };
  return keys;
}

function decodePart(part: string): Record<string, unknown> {
  try {
    const json = Buffer.from(part, 'base64url').toString('utf8');
    const value = JSON.parse(json) as unknown;
    if (!value || typeof value !== 'object') throw new Error('not_an_object');
    return value as Record<string, unknown>;
  } catch {
    throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');
  }
}

export async function verifyGoogleCredential(credential: string, clientId: string): Promise<GoogleClaims> {
  const parts = credential.split('.');
  if (parts.length !== 3) throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');
  const [headerPart, payloadPart, signaturePart] = parts;

  const header = decodePart(headerPart);
  const payload = decodePart(payloadPart);

  if (header.alg !== 'RS256') throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');
  if (payload.aud !== clientId) throw badRequest('تسجيل الدخول بجوجل غير مُعدّ لهذا الموقع');
  if (!ISSUERS.includes(String(payload.iss))) throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');
  if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) {
    throw badRequest('انتهت صلاحية تسجيل الدخول بجوجل، حاول مرة أخرى');
  }
  if (typeof payload.sub !== 'string' || !payload.sub) throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');
  if (typeof payload.email !== 'string' || !payload.email) throw badRequest('لم يشارك حساب جوجل بريدًا إلكترونيًا');
  if (payload.email_verified !== true) throw badRequest('بريد حساب جوجل غير موثّق');

  const kid = typeof header.kid === 'string' ? header.kid : '';
  if (!kid) throw badRequest('استجابة تسجيل الدخول من جوجل غير صالحة');

  let keys: Jwk[];
  try {
    keys = await keysFor(kid);
  } catch (error) {
    console.error('google_jwks_failed', error);
    throw badRequest('تعذّر التحقق من حساب جوجل الآن، حاول بعد قليل');
  }

  const data = Buffer.from(`${headerPart}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, 'base64url');
  const valid = keys
    .filter((key) => key.kid === kid && key.kty === 'RSA' && key.n && key.e)
    .some((key) => {
      try {
        const publicKey = createPublicKey({ key: key as never, format: 'jwk' });
        return verify('RSA-SHA256', data, publicKey, signature);
      } catch {
        return false;
      }
    });

  if (!valid) throw badRequest('تعذّر التحقق من حساب جوجل');

  return {
    sub: payload.sub,
    email: String(payload.email).trim().toLowerCase(),
    email_verified: true,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    aud: String(payload.aud),
    iss: String(payload.iss),
    exp: payload.exp,
  };
}
