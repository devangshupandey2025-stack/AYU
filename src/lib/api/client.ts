/**
 * Shared API client.
 *
 * In production the Worker and the SPA share an origin, so the base is empty; in
 * local dev the Worker runs separately on :8787. `VITE_API_BASE` overrides both.
 *
 * The optional `token` is a Clerk session JWT. Hardware-facing endpoints do not
 * want one, and the per-user integration endpoints require it, so it is opt-in
 * rather than attached to everything.
 */

export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

export interface RequestOptions extends RequestInit {
  /** Clerk session token, when the endpoint is user-scoped. */
  token?: string | null;
}

export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { token, headers, ...rest } = init ?? {};

  const response = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `${response.status} ${response.statusText}${detail ? ` — ${detail.slice(0, 200)}` : ''}`,
    );
  }

  return (await response.json()) as T;
}
