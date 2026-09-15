import type { Env } from './env';

/**
 * Data-access helpers shared by the ingest and read routes.
 *
 * Referential integrity is the application's job: D1 does not enforce foreign
 * keys by default, so parents are created before children here rather than
 * relying on the database to complain.
 */

/** Record a security-relevant event. Denials are recorded too — a run of them is the signal. */
export async function audit(
  env: Env,
  actor: string,
  action: string,
  subject: string | null,
  outcome: 'allowed' | 'denied',
  detail?: string,
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_log (ts, actor, action, subject, outcome, detail)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
      .bind(Date.now(), actor, action, subject, outcome, detail ?? null)
      .run();
  } catch (error) {
    // Auditing must never take the request down with it.
    console.error('[audit] write failed:', error);
  }
}

export async function ensurePatient(env: Env, patientId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO patients (id, display_code, created_at) VALUES (?1, ?1, ?2)
     ON CONFLICT (id) DO NOTHING`,
  )
    .bind(patientId, Date.now())
    .run();
}

export async function ensureDevice(
  env: Env,
  deviceId: string,
  now: number,
  kind = 'esp32',
  profile = 'default',
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO devices (device_id, kind, profile, created_at, last_seen_ms)
     VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT (device_id) DO UPDATE SET last_seen_ms = excluded.last_seen_ms`,
  )
    .bind(deviceId, kind, profile, now)
    .run();
}

/** Open a connection interval if this device is not already bound to this patient. */
export async function ensureConnection(
  env: Env,
  deviceId: string,
  patientId: string,
  now: number,
): Promise<void> {
  const open = await env.DB.prepare(
    `SELECT id FROM device_connections
     WHERE device_id = ?1 AND patient_id = ?2 AND disconnected_at IS NULL
     ORDER BY connected_at DESC LIMIT 1`,
  )
    .bind(deviceId, patientId)
    .first<{ id: number }>();
  if (open) return;

  await env.DB.prepare(
    `INSERT INTO device_connections (device_id, patient_id, connected_at) VALUES (?1, ?2, ?3)`,
  )
    .bind(deviceId, patientId, now)
    .run();
}

/**
 * Resolve the session a reading belongs to.
 *
 * A device is not required to manage sessions: if it supplies an id we use it,
 * otherwise the most recent open session for the patient is reused, and a new one
 * is opened when there is none. This keeps the session spine populated without
 * pushing bookkeeping onto firmware.
 */
export async function resolveSession(
  env: Env,
  patientId: string,
  deviceId: string,
  sessionId?: string,
): Promise<string> {
  if (sessionId) return sessionId;

  const open = await env.DB.prepare(
    `SELECT id FROM sessions WHERE patient_id = ?1 AND ended_at IS NULL
     ORDER BY started_at DESC LIMIT 1`,
  )
    .bind(patientId)
    .first<{ id: string }>();
  if (open) return open.id;

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO sessions (id, patient_id, device_id, mode, started_at)
     VALUES (?1, ?2, ?3, 'live', ?4)`,
  )
    .bind(id, patientId, deviceId, Date.now())
    .run();
  return id;
}

/** Latest measurement row for a patient, used to seed the flow solve. */
export async function latestReading(
  env: Env,
  patientId: string,
): Promise<{ ts: number; heart_rate_bpm: number | null; spo2_percent: number | null } | null> {
  return await env.DB.prepare(
    `SELECT ts, heart_rate_bpm, spo2_percent FROM sensor_readings
     WHERE patient_id = ?1 ORDER BY ts DESC LIMIT 1`,
  )
    .bind(patientId)
    .first<{ ts: number; heart_rate_bpm: number | null; spo2_percent: number | null }>();
}

export function maxEcgSamples(env: Env): number {
  const parsed = Number(env.MAX_ECG_SAMPLES ?? 5000);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 20_000) : 5000;
}
