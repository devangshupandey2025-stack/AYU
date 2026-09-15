import type { Env } from './env';

/**
 * Length-independent comparison. Only the length short-circuits, which is not
 * sensitive for a fixed-format token.
 */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Hardware credential presented on `x-device-secret`. */
export function deviceAuthorized(request: Request, env: Env): boolean {
  const secret = env.DEVICE_SECRET;
  if (!secret) return false;
  return safeEqual(request.headers.get('x-device-secret') ?? '', secret);
}

/**
 * Operator credential for privileged writes (anatomy uploads), presented as
 * `Authorization: Bearer <token>`.
 */
export function adminAuthorized(request: Request, env: Env): boolean {
  const token = env.ADMIN_TOKEN;
  if (!token) return false;
  const header = request.headers.get('authorization') ?? '';
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  return safeEqual(header.slice(prefix.length), token);
}

/** Actor label used for audit records. */
export function actorFrom(request: Request): string {
  const device = request.headers.get('x-device-id');
  if (device) return `device:${device}`;
  return 'anonymous';
}
