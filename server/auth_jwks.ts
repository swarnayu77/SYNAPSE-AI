import crypto from 'node:crypto';
import { backendConfig } from './config.ts';

interface JwkKey {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
}

export interface VerifiedSupabaseClaims {
  sub: string;
  email?: string;
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  user_metadata?: {
    full_name?: string;
    name?: string;
  };
}

const JWKS_TTL_MS = Math.max(60_000, backendConfig.jwksCacheTtlSeconds * 1000);
const SUPABASE_AUD = backendConfig.supabaseJwtAudience;

let jwksCache: { keys: Map<string, JwkKey>; fetchedAt: number } = {
  keys: new Map(),
  fetchedAt: 0,
};

export function getSupabaseUrl(): string | null {
  return backendConfig.supabaseUrl;
}

export function isSupabaseJwksConfigured(): boolean {
  return Boolean(getSupabaseUrl());
}

export function getSupabaseJwtMode(): 'jwks+hs256' | 'jwks' | 'hs256' | 'session-only' {
  const hasJwks = isSupabaseJwksConfigured();
  const hasHs256 = Boolean(backendConfig.supabaseJwtSecret);
  if (hasJwks && hasHs256) return 'jwks+hs256';
  if (hasJwks) return 'jwks';
  if (hasHs256) return 'hs256';
  return 'session-only';
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8')) as T;
  } catch {
    return null;
  }
}

async function fetchJwksKeys(force = false): Promise<Map<string, JwkKey>> {
  const baseUrl = getSupabaseUrl();
  if (!baseUrl) return new Map();

  if (!force && jwksCache.keys.size > 0 && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}/auth/v1/.well-known/jwks.json`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`JWKS fetch returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as { keys?: JwkKey[] };
    const map = new Map<string, JwkKey>();
    for (const k of data.keys || []) {
      if (k && typeof k.kid === 'string') map.set(k.kid, k);
    }
    jwksCache = { keys: map, fetchedAt: Date.now() };
    return map;
  } finally {
    clearTimeout(timer);
  }
}

function validateStandardClaims(claims: VerifiedSupabaseClaims, expectedIssuer: string | null): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims.sub || typeof claims.sub !== 'string') return false;
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return false;
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 30) return false;
  if (expectedIssuer && claims.iss !== expectedIssuer) return false;
  if (!claims.aud) return false;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(SUPABASE_AUD)) return false;
  return true;
}

/**
 * Verifies a 3-part Supabase JWT using Supabase JWKS (ES256 / RS256) when SUPABASE_URL is set,
 * with optional legacy HS256 fallback only when SUPABASE_JWT_SECRET is explicitly configured.
 */
export async function verifySupabaseJwt(token: string): Promise<VerifiedSupabaseClaims | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const claims = decodeBase64UrlJson<VerifiedSupabaseClaims>(payloadB64);
  if (!header || !claims || !header.alg) return null;

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf-8');
  const signature = Buffer.from(sigB64, 'base64url');
  const baseUrl = getSupabaseUrl();
  const expectedIssuer = baseUrl ? `${baseUrl}/auth/v1` : null;

  // Preferred path: asymmetric Supabase JWKS verification
  if ((header.alg === 'ES256' || header.alg === 'RS256') && baseUrl) {
    if (!header.kid) return null;
    try {
      let keys = await fetchJwksKeys(false);
      let jwk = keys.get(header.kid);
      if (!jwk) {
        keys = await fetchJwksKeys(true);
        jwk = keys.get(header.kid);
      }
      if (!jwk) return null;

      const publicKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
      const verified =
        header.alg === 'ES256'
          ? crypto.verify('sha256', signingInput, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
          : crypto.verify('sha256', signingInput, publicKey, signature);

      if (!verified) return null;
      return validateStandardClaims(claims, expectedIssuer) ? claims : null;
    } catch {
      return null;
    }
  }

  // Legacy HS256 fallback only when SUPABASE_JWT_SECRET is explicitly set
  const legacySecret = process.env.SUPABASE_JWT_SECRET?.trim();
  if (header.alg === 'HS256' && legacySecret) {
    const expectedSig = crypto.createHmac('sha256', legacySecret).update(signingInput).digest();
    if (signature.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(signature, expectedSig)) return null;
    return validateStandardClaims(claims, expectedIssuer) ? claims : null;
  }

  return null;
}
