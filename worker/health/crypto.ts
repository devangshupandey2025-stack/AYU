import type { Env } from '../env';

/**
 * Token encryption.
 *
 * Provider access and refresh tokens are bearer credentials: anyone holding one
 * can read a user's health data. They are encrypted at rest with AES-GCM under a
 * key that lives only as a Worker secret, so a leaked database dump does not hand
 * over live access to every connected account.
 *
 * AES-GCM is authenticated, so a tampered ciphertext fails to decrypt rather than
 * yielding plausible garbage. Every encryption uses a fresh random IV; reusing one
 * with the same key would break both confidentiality and the authentication tag.
 *
 * Key layout: `TOKEN_ENCRYPTION_KEY` is a base64-encoded 32-byte key.
 * Generate one with: `openssl rand -base64 32`
 */

const KEY_CACHE = new Map<string, CryptoKey>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Import the configured key.
 *
 * Cached per raw key string so the import cost is paid once per isolate, and so a
 * key rotation in the environment is picked up rather than serving the old key
 * from a module-level singleton.
 */
async function importKey(env: Env): Promise<CryptoKey | null> {
  const raw = env.TOKEN_ENCRYPTION_KEY;
  if (!raw) return null;

  const cached = KEY_CACHE.get(raw);
  if (cached) return cached;

  const bytes = base64ToBytes(raw);
  if (!bytes || bytes.length !== 32) {
    console.error('[crypto] TOKEN_ENCRYPTION_KEY must be base64-encoded 32 bytes');
    return null;
  }

  const key = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
  KEY_CACHE.set(raw, key);
  return key;
}

export interface SealedToken {
  ciphertext: string;
  iv: string;
}

/**
 * The provider token set as it is stored.
 *
 * Access and refresh tokens are sealed as one blob rather than two columns. Two
 * columns would need two IVs, and pairing a single IV with two ciphertexts is a
 * nonce reuse, which breaks GCM's guarantees outright. Sealing them together also
 * means a refresh that returns no new refresh token cannot accidentally orphan the
 * existing one.
 */
export interface StoredTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string;
}

/** Encrypt a token. Returns null when no usable key is configured. */
export async function encryptToken(env: Env, plaintext: string): Promise<SealedToken | null> {
  const key = await importKey(env);
  if (!key) return null;

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Decrypt a token.
 *
 * Returns null for every failure mode — no key, malformed base64, wrong key after
 * a rotation, or a tampered tag — rather than throwing. A rotated key must mark
 * connections as broken and ask the user to reconnect; it must not take down the
 * cron pass that every other connection depends on.
 */
export async function decryptToken(
  env: Env,
  ciphertext: string,
  iv: string,
): Promise<string | null> {
  const key = await importKey(env);
  if (!key) return null;

  const ivBytes = base64ToBytes(iv);
  const data = base64ToBytes(ciphertext);
  if (!ivBytes || !data) return null;

  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, key, data);
    return new TextDecoder().decode(plaintext);
  } catch {
    return null;
  }
}

/** Seal a token set for storage. */
export async function sealTokens(env: Env, tokens: StoredTokens): Promise<SealedToken | null> {
  return encryptToken(env, JSON.stringify(tokens));
}

/**
 * Open a stored token set.
 *
 * Returns null when the key has been rotated, the row is malformed, or the tag
 * does not verify. A key rotation must surface as "reconnect required" rather than
 * as a crash inside the cron pass.
 */
export async function unsealTokens(
  env: Env,
  ciphertext: string,
  iv: string,
): Promise<StoredTokens | null> {
  const plaintext = await decryptToken(env, ciphertext, iv);
  if (!plaintext) return null;

  try {
    const parsed = JSON.parse(plaintext) as Partial<StoredTokens>;
    if (typeof parsed.accessToken !== 'string' || parsed.accessToken.length === 0) return null;

    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      scopes: typeof parsed.scopes === 'string' ? parsed.scopes : '',
    };
  } catch {
    return null;
  }
}
