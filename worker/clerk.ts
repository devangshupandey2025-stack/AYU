import type { Context, Next } from 'hono';
import type { Env } from './env';
import { audit } from './db';

/**
 * Clerk session verification.
 *
 * `auth.ts` knows only shared secrets, which cannot express "this request belongs
 * to this particular user". A per-user health integration needs that, so session
 * tokens are verified here.
 *
 * Verification is local: Clerk publishes its signing keys as a JWKS, and the
 * signature is checked with WebCrypto RS256. That avoids a round trip to Clerk on
 * every request and, unlike verifying with a secret key against their API, needs
 * no secret material in the Worker at all.
 */

export interface ClerkPrincipal {
  userId: string;
}

/** Tolerance for clock skew between the token issuer and this isolate. */
const CLOCK_SKEW_MS = 30_000;
const JWKS_TTL_MS = 60 * 60 * 1000;

interface Jwk {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

/**
 * Module-scope cache. Workers reuse isolates across requests, so this turns a
 * per-request fetch into roughly one per isolate per hour. Keyed by URL so a
 * configuration change does not serve keys from the previous issuer.
 */
let jwksCache: { url: string; fetchedAt: number; keys: Jwk[] } | null = null;

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const normalised = value.replace(/-/g, '+').replace(/_/g, '/');
    const remainder = normalised.length % 4;
    const padded = remainder === 0 ? normalised : normalised + '='.repeat(4 - remainder);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function decodeJson<T>(segment: string): T | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

function jwksUrl(env: Env): string | null {
  if (env.CLERK_JWKS_URL) return env.CLERK_JWKS_URL;
  if (env.CLERK_ISSUER) return `${env.CLERK_ISSUER.replace(/\/$/, '')}/.well-known/jwks.json`;
  return null;
}

/**
 * Fetch and cache the signing keys.
 *
 * `force` bypasses the cache, which is how an unrecognised `kid` is handled: the
 * keys may simply have rotated since this isolate last looked.
 */
async function loadJwks(env: Env, force = false): Promise<Jwk[] | null> {
  const url = jwksUrl(env);
  if (!url) return null;

  const now = Date.now();
  if (!force && jwksCache && jwksCache.url === url && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }

  try {
    const response = await fetch(url, { headers: { accept: 'application/json' } });
    if (!response.ok) {
      console.error(`[clerk] JWKS fetch failed: ${response.status}`);
      return jwksCache?.url === url ? jwksCache.keys : null;
    }
    const body = (await response.json()) as { keys?: Jwk[] };
    const keys = body.keys ?? [];
    jwksCache = { url, fetchedAt: now, keys };
    return keys;
  } catch (error) {
    console.error('[clerk] JWKS fetch errored:', error);
    // A network blip should not invalidate keys already known to be good.
    return jwksCache?.url === url ? jwksCache.keys : null;
  }
}

async function verifySignature(
  jwk: Jwk,
  signedPortion: string,
  signature: Uint8Array,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature,
    new TextEncoder().encode(signedPortion),
  );
}

/**
 * Development-only bypass.
 *
 * Guarded on two independent conditions so it cannot be switched on by setting a
 * single variable: the environment must be 'development' *and* the bypass flag
 * must be exactly 'true'. `wrangler.jsonc` ships the flag as 'false'.
 */
function devBypassUser(env: Env, request: Request): string | null {
  if (env.ENVIRONMENT !== 'development') return null;
  if (env.DEV_AUTH_BYPASS !== 'true') return null;
  return request.headers.get('x-dev-user');
}

/**
 * Verify the bearer token on a request.
 *
 * Returns null when the header is absent, malformed, expired, issued for a
 * different issuer, or signed by a key that cannot be resolved. Every failure is
 * indistinguishable to the caller on purpose.
 */
export async function verifyClerkSession(
  request: Request,
  env: Env,
): Promise<ClerkPrincipal | null> {
  const bypass = devBypassUser(env, request);
  if (bypass) return { userId: bypass };

  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;

  const token = header.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerSegment, payloadSegment, signatureSegment] = parts;

  const jwtHeader = decodeJson<{ alg?: string; kid?: string; typ?: string }>(headerSegment);
  if (!jwtHeader || jwtHeader.alg !== 'RS256') return null;

  const payload = decodeJson<{ sub?: string; iss?: string; exp?: number; nbf?: number }>(
    payloadSegment,
  );
  if (!payload || !payload.sub) return null;

  const now = Date.now();
  if (typeof payload.exp === 'number' && payload.exp * 1000 + CLOCK_SKEW_MS < now) return null;
  if (typeof payload.nbf === 'number' && payload.nbf * 1000 - CLOCK_SKEW_MS > now) return null;
  if (env.CLERK_ISSUER && payload.iss !== env.CLERK_ISSUER) return null;

  const signature = base64UrlToBytes(signatureSegment);
  if (!signature) return null;

  const signedPortion = `${headerSegment}.${payloadSegment}`;

  let keys = await loadJwks(env);
  if (!keys || keys.length === 0) return null;

  let jwk = jwtHeader.kid ? keys.find((key) => key.kid === jwtHeader.kid) : undefined;

  if (!jwk) {
    // An unknown kid is most often a rotation the cache has not seen yet.
    keys = await loadJwks(env, true);
    jwk = jwtHeader.kid
      ? keys?.find((key) => key.kid === jwtHeader.kid)
      : keys?.length === 1
        ? keys[0]
        : undefined;
  }

  if (!jwk) return null;

  try {
    const valid = await verifySignature(jwk, signedPortion, signature);
    return valid ? { userId: payload.sub } : null;
  } catch (error) {
    console.error('[clerk] signature verification failed:', error);
    return null;
  }
}

/** Route variables set by `requireClerk`. */
export interface AuthenticatedEnv {
  Bindings: Env;
  Variables: { principal: ClerkPrincipal };
}

/**
 * Middleware gating a route group behind a valid Clerk session.
 *
 * Mirrors the ingest gate in `routes/ingest.ts`: the denial is audited before the
 * 401 is returned, because a run of denials is the signal worth having.
 */
export function requireClerk() {
  return async (c: Context<AuthenticatedEnv>, next: Next): Promise<Response | void> => {
    const principal = await verifyClerkSession(c.req.raw, c.env);

    if (!principal) {
      c.executionCtx.waitUntil(
        audit(c.env, 'anonymous', 'api', c.req.path, 'denied', 'no valid session token'),
      );
      return c.json({ error: 'unauthorized' }, 401);
    }

    c.set('principal', principal);
    await next();
  };
}
