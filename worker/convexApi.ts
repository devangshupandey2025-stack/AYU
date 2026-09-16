/**
 * Minimal client for the Convex deployment.
 *
 * Convex splits its origins: HTTP actions are served from `.convex.site`, and the
 * function API (`/api/query`, `/api/mutation`) from `.convex.cloud`. Posting a
 * function call to the site domain returns the SPA rather than a result — a
 * failure that looks like success unless the response body is inspected, which is
 * why `status` is checked here rather than trusting the HTTP code alone.
 *
 * Every call is bounded by a timeout and returns `null` on failure. The analysis
 * pass must not be wedged or failed by a slow or unreachable Convex.
 */

import type { Env } from './env';

const TIMEOUT_MS = 2500;

/** The function-API origin, derived from the configured site origin. */
export function convexApiBase(env: Env): string | null {
  const configured = env.CONVEX_SITE_URL?.replace(/\/+$/, '');
  if (!configured) return null;
  return configured.replace(/\.convex\.site$/, '.convex.cloud');
}

async function call(
  env: Env,
  kind: 'query' | 'mutation',
  path: string,
  args: Record<string, unknown>,
): Promise<any> {
  const base = convexApiBase(env);
  if (!base) return null;

  // Drop undefined keys: Convex validates arguments strictly, and an explicit
  // `undefined` on an optional field is not the same as an absent one.
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) clean[key] = value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/${kind}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, args: clean, format: 'json' }),
      signal: controller.signal,
    });

    const body = (await response.json().catch(() => null)) as
      | { status?: string; errorMessage?: string; value?: unknown }
      | null;

    if (!response.ok || !body || body.status === 'error') {
      console.error(
        `[convex] ${kind} ${path} failed: HTTP ${response.status} ` +
          `${body?.errorMessage ?? ''}`.trim().slice(0, 300),
      );
      return null;
    }
    return body.value;
  } catch (error) {
    console.error(
      `[convex] ${kind} ${path} failed:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const convexQuery = (env: Env, path: string, args: Record<string, unknown> = {}) =>
  call(env, 'query', path, args);

export const convexMutation = (env: Env, path: string, args: Record<string, unknown> = {}) =>
  call(env, 'mutation', path, args);
