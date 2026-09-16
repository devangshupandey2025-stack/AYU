import { Hono } from 'hono';
import type { Env } from '../env';
import { requireClerk, type AuthenticatedEnv } from '../clerk';
import { audit } from '../db';
import { sealTokens, unsealTokens } from '../health/crypto';
import { buildAuthUrl, exchangeCode, fetchIdentity, revokeToken } from '../health/googleHealth';
import { syncPatientNow } from '../health/sync';

/**
 * Per-user integration endpoints.
 *
 * Two routers are exported because they sit at different prefixes:
 *   - `meRoutes`           → /api/me
 *   - `integrationRoutes`  → /api/integrations
 *
 * Everything except the OAuth callback requires a verified Clerk session. The
 * callback cannot: it is a browser redirect from Google carrying no Clerk token,
 * so the single-use `oauth_states` row is what authenticates it.
 */

const STATE_TTL_MS = 10 * 60 * 1000;

interface IdentityRow {
  clerk_user_id: string;
  patient_id: string;
  display_code: string;
}

interface ConnectionSummary {
  provider: string;
  healthUserId: string | null;
  legacyUserId: string | null;
  scopes: string | null;
  connectedAt: number;
  lastSyncMs: number | null;
  lastSyncError: string | null;
  daysAvailable: number;
  latestDate: string | null;
}

async function patientFor(env: Env, clerkUserId: string): Promise<IdentityRow | null> {
  return await env.DB.prepare(
    `SELECT i.clerk_user_id, i.patient_id, p.display_code
       FROM user_identities i
       JOIN patients p ON p.id = i.patient_id
      WHERE i.clerk_user_id = ?1`,
  )
    .bind(clerkUserId)
    .first<IdentityRow>();
}

/**
 * Resolve the caller's patient, minting one on first connection.
 *
 * The patient id is opaque and minted here rather than derived from the Clerk id,
 * so the health record is not addressable by an identity-provider identifier.
 */
async function resolvePatient(env: Env, clerkUserId: string, now: number): Promise<IdentityRow> {
  const existing = await patientFor(env, clerkUserId);
  if (existing) return existing;

  const uuid = crypto.randomUUID();
  const patientId = `sub_${uuid}`;
  const displayCode = `SUBJ-${uuid.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

  // `ensurePatient` is deliberately not used: it sets display_code to the patient
  // id, which reads acceptably for a device but not for a person.
  await env.DB.prepare(`INSERT INTO patients (id, display_code, created_at) VALUES (?1, ?2, ?3)`)
    .bind(patientId, displayCode, now)
    .run();

  await env.DB.prepare(
    `INSERT INTO user_identities (clerk_user_id, patient_id, created_at)
     VALUES (?1, ?2, ?3)
     ON CONFLICT (clerk_user_id) DO NOTHING`,
  )
    .bind(clerkUserId, patientId, now)
    .run();

  // Re-read so a concurrent first connection cannot leave two callers believing
  // they own different records.
  return (await patientFor(env, clerkUserId)) ?? {
    clerk_user_id: clerkUserId,
    patient_id: patientId,
    display_code: displayCode,
  };
}

async function listConnections(env: Env, patientId: string): Promise<ConnectionSummary[]> {
  const rows = await env.DB.prepare(
    `SELECT c.provider, c.health_user_id, c.legacy_user_id, c.scopes,
            c.connected_at, c.last_sync_ms, c.last_sync_error,
            (SELECT COUNT(*) FROM health_daily_metrics m
              WHERE m.patient_id = c.patient_id AND m.provider = c.provider) AS days_available,
            (SELECT MAX(m.metric_date) FROM health_daily_metrics m
              WHERE m.patient_id = c.patient_id AND m.provider = c.provider) AS latest_date
       FROM health_connections c
      WHERE c.patient_id = ?1 AND c.disconnected_at IS NULL
      ORDER BY c.connected_at DESC`,
  )
    .bind(patientId)
    .all<{
      provider: string;
      health_user_id: string | null;
      legacy_user_id: string | null;
      scopes: string | null;
      connected_at: number;
      last_sync_ms: number | null;
      last_sync_error: string | null;
      days_available: number;
      latest_date: string | null;
    }>();

  return (rows.results ?? []).map((row) => ({
    provider: row.provider,
    healthUserId: row.health_user_id,
    legacyUserId: row.legacy_user_id,
    scopes: row.scopes,
    connectedAt: row.connected_at,
    lastSyncMs: row.last_sync_ms,
    lastSyncError: row.last_sync_error,
    daysAvailable: row.days_available,
    latestDate: row.latest_date,
  }));
}

function baseUrl(env: Env, request: Request): string {
  // `||`, not `??`: both .dev.vars and wrangler.jsonc default PUBLIC_BASE_URL to an
  // empty string, and an empty base would make the post-consent redirect relative.
  return (env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/$/, '');
}

// ---------------------------------------------------------------- /api/me

export const meRoutes = new Hono<AuthenticatedEnv>();

meRoutes.use('*', requireClerk());

meRoutes.get('/', async (c) => {
  const { userId } = c.get('principal');
  const identity = await patientFor(c.env, userId);

  if (!identity) {
    // A user who has never connected has no patient yet, which is not an error.
    return c.json({ userId, patientId: null, displayCode: null, connections: [] });
  }

  return c.json({
    userId,
    patientId: identity.patient_id,
    displayCode: identity.display_code,
    connections: await listConnections(c.env, identity.patient_id),
  });
});

// -------------------------------------------------------- /api/integrations

export const integrationRoutes = new Hono<AuthenticatedEnv>();

// Registered per path rather than as a group wildcard, so the callback below stays
// reachable — it is the one route that cannot present a Clerk token.
integrationRoutes.use('/', requireClerk());
integrationRoutes.use('/google-health/connect', requireClerk());
integrationRoutes.use('/google-health/sync', requireClerk());
integrationRoutes.use('/google-health/daily', requireClerk());
integrationRoutes.use('/google-health', requireClerk());

integrationRoutes.get('/', async (c) => {
  const { userId } = c.get('principal');
  const identity = await patientFor(c.env, userId);
  return c.json({ connections: identity ? await listConnections(c.env, identity.patient_id) : [] });
});

/** Mint a single-use state row and hand back the consent URL. */
integrationRoutes.get('/google-health/connect', async (c) => {
  const { userId } = c.get('principal');
  const now = Date.now();
  const state = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');

  const url = buildAuthUrl(c.env, state);
  if (!url) return c.json({ error: 'google_health_not_configured' }, 503);

  await c.env.DB.prepare(
    `INSERT INTO oauth_states (state, clerk_user_id, created_at) VALUES (?1, ?2, ?3)`,
  )
    .bind(state, userId, now)
    .run();

  // Opportunistic cleanup: states are only valid for ten minutes, so anything
  // older than a day is dead weight.
  c.executionCtx.waitUntil(
    c.env.DB.prepare(`DELETE FROM oauth_states WHERE created_at < ?1`)
      .bind(now - 24 * 60 * 60 * 1000)
      .run()
      .then(() => undefined),
  );

  return c.json({ url });
});

/**
 * OAuth callback.
 *
 * The only unauthenticated route in this file. Its authorisation is the `state`
 * row: single-use (consumed with a conditional UPDATE so two racing redirects
 * cannot both win), short-lived, and bound to the Clerk user who started the flow.
 */
integrationRoutes.get('/google-health/callback', async (c) => {
  const base = baseUrl(c.env, c.req.raw);
  const redirect = (status: string) =>
    c.redirect(`${base}/integrations?connected=${encodeURIComponent(status)}`, 302);

  // Google reports a refusal as `error` rather than a status code.
  if (c.req.query('error')) {
    await audit(c.env, 'anonymous', 'oauth:callback', 'google_health', 'denied', 'user declined');
    return redirect('denied');
  }

  const state = c.req.query('state');
  const code = c.req.query('code');
  if (!state || !code) return c.json({ error: 'missing_code_or_state' }, 400);

  const now = Date.now();

  // Consume the state atomically. The `used_at IS NULL` guard is what makes it
  // single-use; checking and then updating separately would leave a replay window.
  const consumed = await c.env.DB.prepare(
    `UPDATE oauth_states SET used_at = ?1 WHERE state = ?2 AND used_at IS NULL`,
  )
    .bind(now, state)
    .run();

  if ((consumed.meta?.changes ?? 0) !== 1) {
    await audit(c.env, 'anonymous', 'oauth:callback', state, 'denied', 'unknown or replayed state');
    return c.json({ error: 'invalid_state' }, 400);
  }

  const record = await c.env.DB.prepare(
    `SELECT clerk_user_id, created_at FROM oauth_states WHERE state = ?1`,
  )
    .bind(state)
    .first<{ clerk_user_id: string; created_at: number }>();

  if (!record || now - record.created_at > STATE_TTL_MS) {
    return c.json({ error: 'expired_state' }, 400);
  }

  const tokens = await exchangeCode(c.env, code);
  if (!tokens) {
    await audit(c.env, `user:${record.clerk_user_id}`, 'oauth:callback', 'google_health', 'denied', 'code exchange failed');
    return redirect('failed');
  }

  const identity = await fetchIdentity(c.env, tokens.accessToken);
  const patient = await resolvePatient(c.env, record.clerk_user_id, now);

  /**
   * Preserve the existing refresh token when this consent did not issue a new one.
   *
   * Google only returns a refresh token when it decides to, so without this a
   * re-connection could overwrite a working credential with nothing and leave the
   * user syncing until the access token expires, then dead.
   */
  const previous = await c.env.DB.prepare(
    `SELECT token_enc, token_iv FROM health_connections
      WHERE patient_id = ?1 AND provider = 'google_health'`,
  )
    .bind(patient.patient_id)
    .first<{ token_enc: string; token_iv: string }>();

  let refreshToken = tokens.refreshToken;
  if (!refreshToken && previous) {
    const prior = await unsealTokens(c.env, previous.token_enc, previous.token_iv);
    refreshToken = prior?.refreshToken ?? null;
  }

  const sealed = await sealTokens(c.env, { ...tokens, refreshToken });
  if (!sealed) return redirect('failed');

  await c.env.DB.prepare(
    `INSERT INTO health_connections (
       patient_id, provider, health_user_id, legacy_user_id,
       token_enc, token_iv, scopes, expires_at, connected_at, disconnected_at, last_sync_error
     ) VALUES (?1, 'google_health', ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, NULL)
     ON CONFLICT (patient_id, provider) DO UPDATE SET
       health_user_id  = excluded.health_user_id,
       legacy_user_id  = excluded.legacy_user_id,
       token_enc       = excluded.token_enc,
       token_iv        = excluded.token_iv,
       scopes          = excluded.scopes,
       expires_at      = excluded.expires_at,
       connected_at    = excluded.connected_at,
       disconnected_at = NULL,
       last_sync_ms    = NULL,
       last_sync_error = NULL`,
  )
    .bind(
      patient.patient_id,
      identity?.healthUserId ?? null,
      identity?.legacyUserId ?? null,
      sealed.ciphertext,
      sealed.iv,
      tokens.scopes,
      tokens.expiresAt,
      now,
    )
    .run();

  await audit(
    c.env,
    `user:${record.clerk_user_id}`,
    'oauth:callback',
    patient.patient_id,
    'allowed',
    'connection established',
  );

  // Pull immediately so the user does not land on an empty page after consenting.
  c.executionCtx.waitUntil(syncPatientNow(c.env, patient.patient_id).then(() => undefined));

  return redirect('ok');
});

/** Force a sync for the caller. */
integrationRoutes.post('/google-health/sync', async (c) => {
  const { userId } = c.get('principal');
  const identity = await patientFor(c.env, userId);
  if (!identity) return c.json({ error: 'not_connected' }, 404);

  const outcome = await syncPatientNow(c.env, identity.patient_id);
  if (outcome.error === 'not_connected') return c.json({ error: 'not_connected' }, 404);

  return c.json({
    ok: outcome.error === null,
    readings: outcome.readings,
    days: outcome.days,
    error: outcome.error,
  });
});

/**
 * Daily wearable metrics for the caller.
 *
 * Returns the rows the browser panel renders. Reports also read this table, but a
 * report is a frozen document and the wrong shape for a live view — this returns
 * exactly the daily figures, newest first, and nothing else.
 */
integrationRoutes.get('/google-health/daily', async (c) => {
  const { userId } = c.get('principal');
  const identity = await patientFor(c.env, userId);
  if (!identity) return c.json({ days: [] });

  const requested = Number(c.req.query('days') ?? 14);
  // Bounded so a hand-edited query string cannot ask for an unbounded scan.
  const window = Number.isFinite(requested) ? Math.min(Math.max(Math.round(requested), 1), 90) : 14;
  const from = new Date(Date.now() - window * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const rows = await c.env.DB.prepare(
    `SELECT metric_date, heart_rate_resting_bpm, hrv_rmssd_ms, spo2_avg_percent,
            respiratory_rate_avg, sleep_minutes_asleep, steps, active_minutes
       FROM health_daily_metrics
      WHERE patient_id = ?1 AND metric_date >= ?2
      ORDER BY metric_date DESC
      LIMIT 90`,
  )
    .bind(identity.patient_id, from)
    .all<{
      metric_date: string;
      heart_rate_resting_bpm: number | null;
      hrv_rmssd_ms: number | null;
      spo2_avg_percent: number | null;
      respiratory_rate_avg: number | null;
      sleep_minutes_asleep: number | null;
      steps: number | null;
      active_minutes: number | null;
    }>();

  return c.json({
    days: (rows.results ?? []).map((row) => ({
      date: row.metric_date,
      restingHr: row.heart_rate_resting_bpm,
      hrvRmssdMs: row.hrv_rmssd_ms,
      spo2AvgPercent: row.spo2_avg_percent,
      respiratoryRateAvg: row.respiratory_rate_avg,
      sleepMinutesAsleep: row.sleep_minutes_asleep,
      steps: row.steps,
      activeMinutes: row.active_minutes,
    })),
  });
});

/** Disconnect: revoke at the provider, then close the interval locally. */
integrationRoutes.delete('/google-health', async (c) => {
  const { userId } = c.get('principal');
  const identity = await patientFor(c.env, userId);
  if (!identity) return c.json({ error: 'not_connected' }, 404);

  const now = Date.now();
  const row = await c.env.DB.prepare(
    `SELECT token_enc, token_iv FROM health_connections
      WHERE patient_id = ?1 AND provider = 'google_health' AND disconnected_at IS NULL`,
  )
    .bind(identity.patient_id)
    .first<{ token_enc: string; token_iv: string }>();

  if (!row) return c.json({ error: 'not_connected' }, 404);

  // Revoking upstream is best-effort. The row is closed regardless, so a provider
  // outage cannot leave a connection the user believes they removed.
  const stored = await unsealTokens(c.env, row.token_enc, row.token_iv);
  if (stored?.refreshToken) await revokeToken(stored.refreshToken);
  else if (stored) await revokeToken(stored.accessToken);

  await c.env.DB.prepare(
    `UPDATE health_connections SET disconnected_at = ?1, last_sync_error = NULL
      WHERE patient_id = ?2 AND provider = 'google_health' AND disconnected_at IS NULL`,
  )
    .bind(now, identity.patient_id)
    .run();

  await audit(c.env, `user:${userId}`, 'oauth:disconnect', identity.patient_id, 'allowed');

  return c.json({ ok: true, disconnected: true });
});
