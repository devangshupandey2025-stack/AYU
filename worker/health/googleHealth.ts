import type { Env } from '../env';

/**
 * Google Health API — the provider boundary.
 *
 * Every Google-specific string, path convention and unit lives here. If the
 * provider changes a path or a field name, this is the only file that should move.
 *
 * The API is the modernised Fitbit Web API (the legacy one is turned down in
 * September 2026), so this module is written against `health.googleapis.com/v4`.
 *
 * Two conventions in this API are easy to get wrong and are handled here:
 *   - data types are KEBAB-CASE in a path (`dataTypes/heart-rate`) but
 *     SNAKE-CASE in a filter (`heart_rate.interval.civil_start_time`)
 *   - numeric values arrive as STRINGS (`"countSum": "8430"`), and timestamps as
 *     ISO-8601. Both are converted at this boundary so nothing downstream has to
 *     know.
 *
 * Nothing here invents a value. A metric the provider does not return stays
 * absent, because a defaulted zero reads exactly like a measurement of zero.
 */

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

/**
 * Read-only scopes, per https://developers.google.com/health/scopes.
 *
 * Only what is displayed is requested: activity and fitness (steps, active
 * minutes, calories, VO2 max), health metrics and measurements (heart rate, HRV,
 * SpO2, respiratory rate), sleep, and profile — the last being what `getIdentity`
 * resolves an account against.
 */
export const GOOGLE_HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.profile.readonly',
];

/**
 * Rollup range caps. `heart-rate` and a few other types reject a range wider than
 * 14 days; everything else allows 90. Exceeding either is a hard 400, so callers
 * chunk against these rather than discovering the limit in production.
 */
export const MAX_ROLLUP_DAYS_HEART_RATE = 14;
export const MAX_ROLLUP_DAYS_DEFAULT = 90;

const MAX_ATTEMPTS = 3;

export interface TokenSet {
  accessToken: string;
  /** Absent on a refresh, and on a re-consent that did not grant offline access. */
  refreshToken: string | null;
  expiresAt: number;
  scopes: string;
}

export interface ProviderIdentity {
  healthUserId: string | null;
  legacyUserId: string | null;
}

/** One intraday heart-rate bucket, normalised to epoch milliseconds. */
export interface IntradaySample {
  ts: number;
  heartRateBpm: number;
  /** Bucket width, so a caller can tell a 1-minute sample from a coarser one. */
  windowMs: number;
}

/**
 * One civil day of aggregates. Every field is optional: a day the watch was not
 * worn has no resting heart rate, and that absence is meaningful.
 */
export interface DailyMetric {
  date: string;
  heartRateRestingBpm?: number;
  heartRateAvgBpm?: number;
  heartRateMinBpm?: number;
  heartRateMaxBpm?: number;
  hrvRmssdMs?: number;
  spo2AvgPercent?: number;
  spo2MinPercent?: number;
  respiratoryRateAvg?: number;
  sleepMinutesAsleep?: number;
  sleepMinutesDeep?: number;
  sleepMinutesRem?: number;
  sleepMinutesLight?: number;
  sleepEfficiency?: number;
  steps?: number;
  activeMinutes?: number;
  caloriesKcal?: number;
  vo2Max?: number;
  /** The provider objects this day was derived from, for traceability. */
  raw: Record<string, unknown>;
}

function apiBase(env: Env): string {
  // `||`, not `??`: this is only overridden to point at a stub during testing, and
  // an empty string would otherwise win over the default and produce relative URLs.
  return (env.GOOGLE_HEALTH_BASE_URL || 'https://health.googleapis.com').replace(/\/$/, '');
}

function configured(env: Env): boolean {
  return Boolean(env.GOOGLE_HEALTH_CLIENT_ID && env.GOOGLE_HEALTH_CLIENT_SECRET);
}

/** Build the consent URL the browser is sent to. Returns null when unconfigured. */
export function buildAuthUrl(env: Env, state: string): string | null {
  if (!env.GOOGLE_HEALTH_CLIENT_ID || !env.GOOGLE_HEALTH_REDIRECT_URI) return null;

  const params = new URLSearchParams({
    client_id: env.GOOGLE_HEALTH_CLIENT_ID,
    redirect_uri: env.GOOGLE_HEALTH_REDIRECT_URI,
    response_type: 'code',
    scope: GOOGLE_HEALTH_SCOPES.join(' '),
    // `offline` plus `consent` is what actually yields a refresh token. Without the
    // prompt, a returning user gets no refresh token and sync dies at first expiry.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return `${AUTHORIZE_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
}

function toTokenSet(body: TokenResponse, previousRefreshToken: string | null): TokenSet | null {
  if (!body.access_token) return null;
  return {
    accessToken: body.access_token,
    // A refresh response omits refresh_token; keeping the original is what stops a
    // token silently disappearing after the first refresh.
    refreshToken: body.refresh_token ?? previousRefreshToken,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    scopes: body.scope ?? GOOGLE_HEALTH_SCOPES.join(' '),
  };
}

export async function exchangeCode(env: Env, code: string): Promise<TokenSet | null> {
  if (!configured(env)) return null;

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_HEALTH_CLIENT_ID as string,
      client_secret: env.GOOGLE_HEALTH_CLIENT_SECRET as string,
      code,
      grant_type: 'authorization_code',
      redirect_uri: env.GOOGLE_HEALTH_REDIRECT_URI ?? '',
    }),
  });

  const body = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || body.error) {
    console.error('[google-health] code exchange failed:', response.status, body.error);
    return null;
  }

  return toTokenSet(body, null);
}

export async function refreshAccessToken(
  env: Env,
  refreshToken: string,
): Promise<{ tokens: TokenSet | null; revoked: boolean }> {
  if (!configured(env)) return { tokens: null, revoked: false };

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_HEALTH_CLIENT_ID as string,
      client_secret: env.GOOGLE_HEALTH_CLIENT_SECRET as string,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const body = (await response.json().catch(() => ({}))) as TokenResponse;

  if (!response.ok || body.error) {
    // `invalid_grant` means the user revoked access. Retrying forever would burn
    // the rate limit for every other connection, so it is reported distinctly.
    const revoked = body.error === 'invalid_grant';
    console.error('[google-health] refresh failed:', response.status, body.error);
    return { tokens: null, revoked };
  }

  return { tokens: toTokenSet(body, refreshToken), revoked: false };
}

/** Best-effort revocation on disconnect. Failure is logged, never surfaced. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
  } catch (error) {
    console.error('[google-health] revoke failed:', error);
  }
}

async function fetchJson(
  url: string,
  init: RequestInit,
  attempt = 1,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const response = await fetch(url, init);

  // The docs are explicit about backoff: instant retries multiply congestion.
  if ((response.status === 429 || response.status === 504) && attempt < MAX_ATTEMPTS) {
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    return fetchJson(url, init, attempt + 1);
  }

  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

function authorised(accessToken: string): HeadersInit {
  return { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
}

/**
 * Resolve the provider account ids.
 *
 * The token response carries no user id, so this is a required call immediately
 * after consent. Both ids are stored: `healthUserId` is the new account system,
 * `legacyUserId` (6 alphanumeric characters) is the Fitbit-era one, and holding
 * both is what makes a later migration possible without orphaning records.
 */
export async function fetchIdentity(
  env: Env,
  accessToken: string,
): Promise<ProviderIdentity | null> {
  const result = await fetchJson(`${apiBase(env)}/v4/users/me/identity`, {
    headers: authorised(accessToken),
  });

  if (!result.ok) {
    console.error('[google-health] identity lookup failed:', result.status);
    return null;
  }

  const body = (result.body ?? {}) as { healthUserId?: string; legacyUserId?: string };
  return {
    healthUserId: body.healthUserId ?? null,
    legacyUserId: body.legacyUserId ?? null,
  };
}

interface DataPoint {
  dataSource?: { device?: { displayName?: string }; platform?: string };
  [key: string]: unknown;
}

/** Read a numeric value that the API may have serialised as a string. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toMillis(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Civil date from the API's `{year, month, day}` shape. */
function civilDate(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const date = (value as { date?: { year?: number; month?: number; day?: number } }).date;
  if (!date?.year || !date?.month || !date?.day) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

/**
 * Pull one numeric field out of a data type's payload.
 *
 * The API wraps each type in an object named after it (`steps: { countSum: "40" }`,
 * `heartRate: { beatsPerMinute: "72" }`). The candidate list is deliberately
 * explicit rather than "first number found": guessing would turn a timestamp into
 * a heart rate, and a wrong number with a real unit is worse than a missing one.
 */
function pick(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = toNumber(source[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/**
 * Intraday heart rate between two instants.
 *
 * `heart-rate` is one of the types capped at a 14-day rollup range, and intraday
 * detail is what makes it useful here, so this pages through the list endpoint
 * against a filter on the interval's civil start time.
 */
export async function fetchIntradayHeartRate(
  env: Env,
  accessToken: string,
  startMs: number,
  endMs: number,
): Promise<IntradaySample[]> {
  const samples: IntradaySample[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({
      // Kebab-case in the path, snake-case in the filter.
      filter: `heart_rate.interval.civil_start_time >= "${new Date(startMs).toISOString().slice(0, 19)}"`,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const result = await fetchJson(
      `${apiBase(env)}/v4/users/me/dataTypes/heart-rate/dataPoints?${params.toString()}`,
      { headers: authorised(accessToken) },
    );

    if (!result.ok) {
      console.error('[google-health] heart-rate fetch failed:', result.status);
      break;
    }

    const body = (result.body ?? {}) as { dataPoints?: DataPoint[]; nextPageToken?: string };
    for (const point of body.dataPoints ?? []) {
      const heartRate = asRecord(point.heartRate);
      if (!heartRate) continue;

      const interval = asRecord(heartRate.interval);
      const start = toMillis(interval?.startTime);
      const end = toMillis(interval?.endTime);
      if (start === undefined) continue;

      const bpm = pick(heartRate, ['beatsPerMinute', 'value', 'bpm', 'average']);
      if (bpm === undefined) continue;

      samples.push({
        ts: start,
        heartRateBpm: bpm,
        windowMs: end !== undefined && end > start ? end - start : 60_000,
      });
    }

    pageToken = body.nextPageToken || undefined;
    if (!pageToken) break;
  }

  return samples.filter((sample) => sample.ts >= startMs && sample.ts <= endMs);
}

/**
 * Daily aggregate types, and how to read each one's payload.
 *
 * `steps` is the only one whose key names are confirmed in the public examples
 * (`countSum`). The rest are read against the most plausible naming the API uses
 * for averages and minima; the raw payload is kept on every row so a mismatch is
 * visible immediately and can be corrected here without a schema change.
 */
const DAILY_TYPES: Array<{
  type: string;
  apply: (metric: DailyMetric, payload: Record<string, unknown>) => void;
}> = [
  {
    type: 'daily-resting-heart-rate',
    apply: (metric, payload) => {
      metric.heartRateRestingBpm = pick(payload, ['beatsPerMinute', 'value', 'average']);
    },
  },
  {
    type: 'daily-heart-rate-variability',
    apply: (metric, payload) => {
      metric.hrvRmssdMs = pick(payload, ['rmssdMilliseconds', 'rmssd', 'value', 'average']);
    },
  },
  {
    type: 'daily-oxygen-saturation',
    apply: (metric, payload) => {
      metric.spo2AvgPercent = pick(payload, ['averagePercent', 'average', 'value']);
      metric.spo2MinPercent = pick(payload, ['minPercent', 'minimum', 'min']);
    },
  },
  {
    type: 'daily-respiratory-rate',
    apply: (metric, payload) => {
      metric.respiratoryRateAvg = pick(payload, ['breathsPerMinute', 'average', 'value']);
    },
  },
  {
    type: 'steps',
    apply: (metric, payload) => {
      const count = pick(payload, ['countSum', 'count', 'value']);
      if (count !== undefined) metric.steps = Math.round(count);
    },
  },
  {
    type: 'active-minutes',
    apply: (metric, payload) => {
      const minutes = pick(payload, ['minutesSum', 'minutes', 'value']);
      if (minutes !== undefined) metric.activeMinutes = Math.round(minutes);
    },
  },
];

/**
 * Daily aggregates across a civil date range.
 *
 * Uses `dailyRollUp`, which returns one bucketed object per day. `windowSizeDays:
 * 1` keeps the bucket equal to a civil day, so a value is never smeared across
 * days the user did not wear the device.
 */
export async function fetchDailyMetrics(
  env: Env,
  accessToken: string,
  startDate: string,
  endDate: string,
): Promise<DailyMetric[]> {
  const byDate = new Map<string, DailyMetric>();

  const at = (date: string): DailyMetric => {
    const existing = byDate.get(date);
    if (existing) return existing;

    const created: DailyMetric = { date, raw: {} };
    byDate.set(date, created);
    return created;
  };

  for (const { type, apply } of DAILY_TYPES) {
    const result = await fetchJson(
      `${apiBase(env)}/v4/users/me/dataTypes/${type}/dataPoints:dailyRollUp`,
      {
        method: 'POST',
        headers: { ...authorised(accessToken), 'content-type': 'application/json' },
        body: JSON.stringify({
          range: {
            start: { date: { year: Number(startDate.slice(0, 4)), month: Number(startDate.slice(5, 7)), day: Number(startDate.slice(8, 10)) } },
            end: { date: { year: Number(endDate.slice(0, 4)), month: Number(endDate.slice(5, 7)), day: Number(endDate.slice(8, 10)) } },
          },
          windowSizeDays: 1,
        }),
      },
    );

    if (!result.ok) {
      console.error(`[google-health] dailyRollUp ${type} failed:`, result.status);
      continue;
    }

    const body = (result.body ?? {}) as { rollupDataPoints?: Array<Record<string, unknown>> };
    for (const point of body.rollupDataPoints ?? []) {
      const date = civilDate(point.civilStartTime) ?? civilDate(point.civilEndTime);
      if (!date) continue;

      const payload = asRecord(point[type.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())]);
      const metric = at(date);

      if (payload) {
        apply(metric, payload);
        metric.raw[type] = payload;
      }
    }
  }

  await fetchSleep(env, accessToken, startDate, endDate, byDate);

  return [...byDate.values()]
    .filter((metric) => Object.keys(metric.raw).length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Sleep is a session, not a rollup: it is an interval with stages, so it needs its
 * own call. Pages are capped at 25 sessions, and the documented advice is to fetch
 * only a recent window during a first load.
 */
async function fetchSleep(
  env: Env,
  accessToken: string,
  startDate: string,
  endDate: string,
  byDate: Map<string, DailyMetric>,
): Promise<void> {
  let pageToken: string | undefined;

  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({
      filter: `sleep.interval.civil_end_time >= "${startDate}" AND sleep.interval.civil_end_time <= "${endDate}"`,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const result = await fetchJson(
      `${apiBase(env)}/v4/users/me/dataTypes/sleep/dataPoints?${params.toString()}`,
      { headers: authorised(accessToken) },
    );

    if (!result.ok) {
      console.error('[google-health] sleep fetch failed:', result.status);
      return;
    }

    const body = (result.body ?? {}) as { dataPoints?: DataPoint[]; nextPageToken?: string };

    for (const point of body.dataPoints ?? []) {
      const sleep = asRecord(point.sleep);
      if (!sleep) continue;

      const interval = asRecord(sleep.interval);
      // Sleep is attributed to the day it ended: a night spanning midnight is the
      // night that produced the following morning's numbers.
      const end = toMillis(interval?.endTime);
      const date =
        civilDate(interval?.civilEndTime) ??
        (end !== undefined ? new Date(end).toISOString().slice(0, 10) : undefined);
      if (!date) continue;

      const summary = asRecord(sleep.summary);
      if (!summary) continue;

      const metric = byDate.get(date) ?? { date, raw: {} };
      byDate.set(date, metric);

      const asleep = toNumber(summary.minutesAsleep);
      if (asleep !== undefined) metric.sleepMinutesAsleep = asleep;

      const period = toNumber(summary.minutesInSleepPeriod);
      const awake = toNumber(summary.minutesAwake);
      if (asleep !== undefined && period !== undefined && period > 0) {
        metric.sleepEfficiency = Math.round((asleep / period) * 1000) / 10;
      } else if (asleep !== undefined && awake !== undefined && asleep + awake > 0) {
        metric.sleepEfficiency = Math.round((asleep / (asleep + awake)) * 1000) / 10;
      }

      const stages = Array.isArray(summary.stagesSummary) ? summary.stagesSummary : [];
      for (const stage of stages) {
        const record = asRecord(stage);
        if (!record) continue;
        const minutes = toNumber(record.minutes);
        if (minutes === undefined) continue;

        if (record.type === 'DEEP') metric.sleepMinutesDeep = minutes;
        else if (record.type === 'REM') metric.sleepMinutesRem = minutes;
        else if (record.type === 'LIGHT') metric.sleepMinutesLight = minutes;
      }

      metric.raw.sleep = sleep;
    }

    pageToken = body.nextPageToken || undefined;
    if (!pageToken) return;
  }
}
