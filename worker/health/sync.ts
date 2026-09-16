import type { Env } from '../env';
import { ensureConnection, ensureDevice, resolveSession } from '../db';
import { sealTokens, unsealTokens, type StoredTokens } from './crypto';
import {
  fetchDailyMetrics,
  fetchIntradayHeartRate,
  refreshAccessToken,
  type DailyMetric,
} from './googleHealth';

/**
 * The wearable sync pass.
 *
 * Runs on the existing every-minute cron, gated per connection so each account is
 * pulled at most once per interval rather than sixty times an hour. Pull, not
 * push: webhooks would be fresher, but a pull reuses the cron that already exists
 * and needs no public subscriber endpoint to manage.
 *
 * Everything here is idempotent. A sync that runs twice for the same window
 * produces the same rows, because a retry after a timeout is normal and must not
 * double a patient's step count.
 */

const SYNC_INTERVAL_MS = 15 * 60 * 1000;
const MAX_CONNECTIONS_PER_PASS = 50;
const MAX_BACKFILL_DAYS = 7;
const TOKEN_REFRESH_SKEW_MS = 60 * 1000;
const INTRADAY_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MAX_SAMPLES_PER_SYNC = 2000;
const INSERT_CHUNK = 100;

interface ConnectionRow {
  id: number;
  patient_id: string;
  token_enc: string;
  token_iv: string;
  expires_at: number;
  last_sync_ms: number | null;
}

export interface HealthSyncResult {
  connections: number;
  synced: number;
  readings: number;
  days: number;
  errors: number;
}

function civilDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The device id a patient's wearable readings are attributed to. */
export function wearableDeviceId(patientId: string): string {
  return `wearable_${patientId}`;
}

/**
 * Record a failed attempt.
 *
 * `last_sync_ms` advances even on failure. Without that, a connection that cannot
 * succeed would be retried on every single pass — sixty times an hour — instead of
 * at the normal interval.
 */
async function markError(env: Env, id: number, message: string, now: number): Promise<void> {
  await env.DB.prepare(
    `UPDATE health_connections SET last_sync_error = ?1, last_sync_ms = ?2 WHERE id = ?3`,
  )
    .bind(message.slice(0, 500), now, id)
    .run();
}

/**
 * Resolve a currently valid access token, refreshing when it is close to expiry.
 *
 * Refreshing a minute early rather than on failure keeps a sync from dying
 * halfway through with a 401 it cannot recover from.
 */
async function resolveAccessToken(
  env: Env,
  connection: ConnectionRow,
  now: number,
): Promise<{ accessToken: string | null; revoked: boolean }> {
  const stored = await unsealTokens(env, connection.token_enc, connection.token_iv);

  if (!stored) {
    // Almost always a rotated encryption key. Nothing here can recover it, and the
    // user has to reconnect, so the connection is flagged rather than retried.
    await markError(env, connection.id, 'stored credentials unreadable — reconnect required', now);
    return { accessToken: null, revoked: false };
  }

  if (connection.expires_at - TOKEN_REFRESH_SKEW_MS > now) {
    return { accessToken: stored.accessToken, revoked: false };
  }

  if (!stored.refreshToken) {
    await markError(env, connection.id, 'access expired and no refresh token was issued', now);
    return { accessToken: null, revoked: false };
  }

  const { tokens, revoked } = await refreshAccessToken(env, stored.refreshToken);

  if (revoked) {
    // The user withdrew access at Google. Retrying can never succeed, and the
    // connection has to be closed so it stops consuming the pass.
    await env.DB.prepare(
      `UPDATE health_connections
          SET disconnected_at = ?1, last_sync_error = 'access revoked at provider'
        WHERE id = ?2`,
    )
      .bind(now, connection.id)
      .run();
    return { accessToken: null, revoked: true };
  }

  if (!tokens) {
    // A transient provider failure: fall back to the expiring token and try again
    // next pass, rather than dropping the connection over one bad response.
    return { accessToken: stored.accessToken, revoked: false };
  }

  const next: StoredTokens = {
    accessToken: tokens.accessToken,
    // A refresh response omits the refresh token. The provider only issues one at
    // first consent, so keeping the stored value is what stops it disappearing.
    refreshToken: tokens.refreshToken ?? stored.refreshToken,
    expiresAt: tokens.expiresAt,
    scopes: tokens.scopes,
  };

  const sealed = await sealTokens(env, next);
  if (!sealed) return { accessToken: null, revoked: false };

  await env.DB.prepare(
    `UPDATE health_connections
        SET token_enc = ?1, token_iv = ?2, expires_at = ?3
      WHERE id = ?4`,
  )
    .bind(sealed.ciphertext, sealed.iv, next.expiresAt, connection.id)
    .run();

  return { accessToken: next.accessToken, revoked: false };
}

/**
 * Write intraday heart rate for the window being synced.
 *
 * The window is cleared before it is rewritten, which is what makes a repeated
 * sync produce identical rows instead of a second copy of the same afternoon.
 */
async function writeReadings(
  env: Env,
  patientId: string,
  deviceId: string,
  samples: Array<{ ts: number; heartRateBpm: number }>,
): Promise<number> {
  if (samples.length === 0) return 0;

  const sessionId = await resolveSession(env, patientId, deviceId);
  const from = Math.min(...samples.map((sample) => sample.ts));
  const to = Math.max(...samples.map((sample) => sample.ts));

  await env.DB.prepare(
    `DELETE FROM sensor_readings
      WHERE device_id = ?1 AND source = 'wearable' AND ts >= ?2 AND ts <= ?3`,
  )
    .bind(deviceId, from, to)
    .run();

  let written = 0;

  for (let i = 0; i < samples.length; i += INSERT_CHUNK) {
    const chunk = samples.slice(i, i + INSERT_CHUNK);
    const statement = env.DB.prepare(
      `INSERT INTO sensor_readings (
         session_id, device_id, patient_id, ts, heart_rate_bpm, probe_site, source
       ) VALUES (?1, ?2, ?3, ?4, ?5, 'wrist', 'wearable')`,
    );

    await env.DB.batch(
      chunk.map((sample) =>
        statement.bind(sessionId, deviceId, patientId, sample.ts, sample.heartRateBpm),
      ),
    );
    written += chunk.length;
  }

  return written;
}

/**
 * Upsert daily aggregates.
 *
 * A re-sync of a day replaces that day's row wholesale rather than merging, since
 * the provider recomputes a day's aggregates as more data syncs in and a partial
 * merge would mix two different computations.
 */
async function writeDailyMetrics(
  env: Env,
  patientId: string,
  metrics: DailyMetric[],
): Promise<number> {
  if (metrics.length === 0) return 0;

  const now = Date.now();
  const statement = env.DB.prepare(
    `INSERT INTO health_daily_metrics (
       patient_id, provider, metric_date,
       heart_rate_resting_bpm, heart_rate_avg_bpm, heart_rate_min_bpm, heart_rate_max_bpm,
       hrv_rmssd_ms, spo2_avg_percent, spo2_min_percent, respiratory_rate_avg,
       sleep_minutes_asleep, sleep_minutes_deep, sleep_minutes_rem, sleep_minutes_light,
       sleep_efficiency, steps, active_minutes, calories_kcal, vo2_max, raw, synced_at
     ) VALUES (?1, 'google_health', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
               ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)
     ON CONFLICT (patient_id, provider, metric_date) DO UPDATE SET
       heart_rate_resting_bpm = excluded.heart_rate_resting_bpm,
       heart_rate_avg_bpm     = excluded.heart_rate_avg_bpm,
       heart_rate_min_bpm     = excluded.heart_rate_min_bpm,
       heart_rate_max_bpm     = excluded.heart_rate_max_bpm,
       hrv_rmssd_ms           = excluded.hrv_rmssd_ms,
       spo2_avg_percent       = excluded.spo2_avg_percent,
       spo2_min_percent       = excluded.spo2_min_percent,
       respiratory_rate_avg   = excluded.respiratory_rate_avg,
       sleep_minutes_asleep   = excluded.sleep_minutes_asleep,
       sleep_minutes_deep     = excluded.sleep_minutes_deep,
       sleep_minutes_rem      = excluded.sleep_minutes_rem,
       sleep_minutes_light    = excluded.sleep_minutes_light,
       sleep_efficiency       = excluded.sleep_efficiency,
       steps                  = excluded.steps,
       active_minutes         = excluded.active_minutes,
       calories_kcal          = excluded.calories_kcal,
       vo2_max                = excluded.vo2_max,
       raw                    = excluded.raw,
       synced_at              = excluded.synced_at`,
  );

  const nullish = (value: number | undefined) => value ?? null;

  await env.DB.batch(
    metrics.map((metric) =>
      statement.bind(
        patientId,
        metric.date,
        nullish(metric.heartRateRestingBpm),
        nullish(metric.heartRateAvgBpm),
        nullish(metric.heartRateMinBpm),
        nullish(metric.heartRateMaxBpm),
        nullish(metric.hrvRmssdMs),
        nullish(metric.spo2AvgPercent),
        nullish(metric.spo2MinPercent),
        nullish(metric.respiratoryRateAvg),
        nullish(metric.sleepMinutesAsleep),
        nullish(metric.sleepMinutesDeep),
        nullish(metric.sleepMinutesRem),
        nullish(metric.sleepMinutesLight),
        nullish(metric.sleepEfficiency),
        metric.steps ?? null,
        metric.activeMinutes ?? null,
        nullish(metric.caloriesKcal),
        nullish(metric.vo2Max),
        JSON.stringify(metric.raw),
        now,
      ),
    ),
  );

  return metrics.length;
}

async function syncConnection(
  env: Env,
  connection: ConnectionRow,
  now: number,
): Promise<{ readings: number; days: number; error: string | null }> {
  const { accessToken, revoked } = await resolveAccessToken(env, connection, now);
  if (revoked) return { readings: 0, days: 0, error: 'revoked' };
  if (!accessToken) {
    const error = 'no usable access token';
    await markError(env, connection.id, error, now);
    return { readings: 0, days: 0, error };
  }

  const patientId = connection.patient_id;
  const deviceId = wearableDeviceId(patientId);

  await ensureDevice(env, deviceId, now, 'wearable', 'google_health');
  await ensureConnection(env, deviceId, patientId, now);

  // Sync the gap since the last pass, but never more than a day at a time: a
  // first connection should not try to pull a year of intraday samples.
  const since = Math.max(
    connection.last_sync_ms ?? now - INTRADAY_LOOKBACK_MS,
    now - INTRADAY_LOOKBACK_MS,
  );

  const samples = (
    await fetchIntradayHeartRate(env, accessToken, since, now)
  ).slice(0, MAX_SAMPLES_PER_SYNC);

  const readings = await writeReadings(env, patientId, deviceId, samples);

  const from = civilDate(now - MAX_BACKFILL_DAYS * 24 * 60 * 60 * 1000);
  const days = await writeDailyMetrics(
    env,
    patientId,
    await fetchDailyMetrics(env, accessToken, from, civilDate(now)),
  );

  await env.DB.prepare(
    `UPDATE health_connections SET last_sync_ms = ?1, last_sync_error = NULL WHERE id = ?2`,
  )
    .bind(now, connection.id)
    .run();

  return { readings, days, error: null };
}

/**
 * Sync one patient immediately, ignoring the interval gate.
 *
 * Backs the manual "Sync now" action, where the user has asked for fresh data and
 * waiting out a 15-minute window would just look broken.
 */
export async function syncPatientNow(
  env: Env,
  patientId: string,
): Promise<{ readings: number; days: number; error: string | null }> {
  const connection = await env.DB.prepare(
    `SELECT id, patient_id, token_enc, token_iv, expires_at, last_sync_ms
       FROM health_connections
      WHERE patient_id = ?1 AND disconnected_at IS NULL
      ORDER BY connected_at DESC
      LIMIT 1`,
  )
    .bind(patientId)
    .first<ConnectionRow>();

  if (!connection) return { readings: 0, days: 0, error: 'not_connected' };

  return syncConnection(env, connection, Date.now());
}

/**
 * One pass over the connections that are due.
 *
 * Capped per pass so a single tick cannot exhaust the CPU budget the analysis pass
 * shares with it; the remainder are picked up by the next minute's run.
 */
export async function runHealthSyncPass(env: Env): Promise<HealthSyncResult> {
  const now = Date.now();
  const cutoff = now - SYNC_INTERVAL_MS;

  const result = await env.DB.prepare(
    `SELECT id, patient_id, token_enc, token_iv, expires_at, last_sync_ms
       FROM health_connections
      WHERE disconnected_at IS NULL
        AND (last_sync_ms IS NULL OR last_sync_ms < ?1)
      ORDER BY COALESCE(last_sync_ms, 0) ASC
      LIMIT ?2`,
  )
    .bind(cutoff, MAX_CONNECTIONS_PER_PASS)
    .all<ConnectionRow>();

  const connections = result.results ?? [];
  let synced = 0;
  let readings = 0;
  let days = 0;
  let errors = 0;

  for (const connection of connections) {
    try {
      const outcome = await syncConnection(env, connection, now);
      if (outcome.error) {
        errors += 1;
        continue;
      }
      synced += 1;
      readings += outcome.readings;
      days += outcome.days;
    } catch (error) {
      // One broken connection must not stop the pass for every other account.
      errors += 1;
      console.error(`[health-sync] connection ${connection.id} failed:`, error);
      await markError(env, connection.id, String(error), now);
    }
  }

  return { connections: connections.length, synced, readings, days, errors };
}
