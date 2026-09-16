import type { Env } from './env';

/**
 * Signed tokens for the voice webhook.
 *
 * Twilio fetches our TwiML and posts the keypad result back with no Clerk session,
 * so the URL itself has to be the credential. A bare alert id would be guessable,
 * and a guessed id would let someone acknowledge — and thereby silence — an alert
 * that nobody has actually seen. That is the one failure mode worth spending a
 * signature on.
 *
 * The signing key is DERIVED from `TOKEN_ENCRYPTION_KEY` rather than reusing it
 * directly. Reusing one secret across two primitives is the kind of shortcut that
 * looks fine until one of them is weakened, so a labelled subkey is derived with
 * HMAC instead. No extra secret to configure, and no shared key material.
 */

const DERIVATION_LABEL = 'occlusense:voice-token:v1';

/**
 * How long a call link stays valid.
 *
 * Long enough to cover retries and a patient calling back, short enough that a
 * leaked URL is not a permanent ability to suppress escalation.
 */
export const VOICE_TOKEN_TTL_MS = 60 * 60 * 1000;

export interface VoiceTokenPayload {
  alertId: number;
  exp: number;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): Uint8Array | null {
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

function decodeKey(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Derive the signing key.
 *
 * Cached per root key string so the derivation runs once per isolate, and so a
 * rotated secret is picked up rather than served from a stale singleton.
 */
const keyCache = new Map<string, CryptoKey>();

async function signingKey(env: Env): Promise<CryptoKey | null> {
  const root = env.TOKEN_ENCRYPTION_KEY;
  if (!root) return null;

  const cached = keyCache.get(root);
  if (cached) return cached;

  const raw = decodeKey(root);
  if (!raw || raw.length !== 32) {
    console.error('[voice-token] TOKEN_ENCRYPTION_KEY must be base64-encoded 32 bytes');
    return null;
  }

  const rootKey = await crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const subkey = await crypto.subtle.sign(
    'HMAC',
    rootKey,
    new TextEncoder().encode(DERIVATION_LABEL),
  );

  const key = await crypto.subtle.importKey(
    'raw',
    subkey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  keyCache.set(root, key);
  return key;
}

/** Sign a payload into `<base64url(payload)>.<base64url(hmac)>`. */
export async function signVoiceToken(
  env: Env,
  alertId: number,
  ttlMs = VOICE_TOKEN_TTL_MS,
): Promise<string | null> {
  const key = await signingKey(env);
  if (!key) return null;

  const payload: VoiceTokenPayload = { alertId, exp: Date.now() + ttlMs };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(encoded),
  );

  return `${encoded}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * Verify a token.
 *
 * Returns null for every failure — malformed, wrong signature, or expired — so a
 * caller cannot distinguish "tampered" from "stale", and neither reaches the
 * handler.
 */
export async function verifyVoiceToken(
  env: Env,
  token: string,
): Promise<VoiceTokenPayload | null> {
  const key = await signingKey(env);
  if (!key) return null;

  const separator = token.lastIndexOf('.');
  if (separator <= 0) return null;

  const encoded = token.slice(0, separator);
  const signature = base64UrlDecode(token.slice(separator + 1));
  if (!signature) return null;

  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      signature,
      new TextEncoder().encode(encoded),
    );
    if (!valid) return null;
  } catch {
    return null;
  }

  const decoded = base64UrlDecode(encoded);
  if (!decoded) return null;

  try {
    const payload = JSON.parse(new TextDecoder().decode(decoded)) as Partial<VoiceTokenPayload>;
    if (typeof payload.alertId !== 'number' || typeof payload.exp !== 'number') return null;
    if (payload.exp < Date.now()) return null;
    return { alertId: payload.alertId, exp: payload.exp };
  } catch {
    return null;
  }
}
