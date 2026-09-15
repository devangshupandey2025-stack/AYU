import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { Env, LiveState } from '../env';
import { actorFrom } from '../auth';
import { audit, ensurePatient, latestReading } from '../db';
import { blockagePayload, flowQuery, historyQuery, sessionCreatePayload } from '../validation';
import { solveHaemodynamics, type StenosisState } from '../../src/lib/physiology/index';

const app = new Hono<{ Bindings: Env }>();

const MAX_HISTORY_ROWS = 2000;

function sessionStub(env: Env, patientId: string): DurableObjectStub {
  return env.PATIENT_SESSION.get(env.PATIENT_SESSION.idFromName(patientId));
}

/**
 * Blockage state for a patient.
 *
 * Manual entries take precedence over inferred ones for the same vessel: an
 * operator's assertion and a signal-derived suspicion are different claims and
 * must not be silently interchanged.
 */
async function readBlockages(
  env: Env,
  patientId: string,
): Promise<Record<string, StenosisState>> {
  const rows = await env.DB.prepare(
    `SELECT vessel_id, blockage_percent, source, confidence
     FROM blockages
     WHERE patient_id = ?1 AND resolved_at IS NULL
     ORDER BY (source = 'manual') DESC, updated_at DESC`,
  )
    .bind(patientId)
    .all<{
      vessel_id: string;
      blockage_percent: number;
      source: string;
      confidence: number | null;
    }>();

  const blockages: Record<string, StenosisState> = {};
  for (const row of rows.results ?? []) {
    if (blockages[row.vessel_id]) continue; // FIRST WINS, and manual sorted first
    blockages[row.vessel_id] = {
      // Stored as a percentage for the UI; the solver works in fractions.
      diameterReduction: Math.min(0.95, row.blockage_percent / 100),
      source: row.source === 'manual' ? 'manual' : 'inferred',
      confidence: row.confidence ?? undefined,
    };
  }
  return blockages;
}

// ---------------------------------------------------------------- patients

app.get('/', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT p.id, p.display_code, p.label,
            d.device_id, d.kind, d.last_seen_ms,
            (SELECT heart_rate_bpm FROM sensor_readings r
              WHERE r.patient_id = p.id ORDER BY r.ts DESC LIMIT 1) AS heart_rate_bpm,
            (SELECT spo2_percent FROM sensor_readings r
              WHERE r.patient_id = p.id AND r.spo2_percent IS NOT NULL ORDER BY r.ts DESC LIMIT 1) AS spo2_percent
     FROM patients p
     LEFT JOIN device_connections dc
       ON dc.patient_id = p.id AND dc.disconnected_at IS NULL
     LEFT JOIN devices d ON d.device_id = dc.device_id
     ORDER BY COALESCE(d.last_seen_ms, p.created_at) DESC
     LIMIT 100`,
  ).all();

  return c.json({ patients: rows.results ?? [] });
});

app.get('/:id/live', async (c) => {
  const patientId = c.req.param('id');
  const response = await sessionStub(c.env, patientId).fetch(
    'https://patient-session/snapshot',
  );
  const body = (await response.json()) as { live: LiveState | null };
  return c.json(body);
});

/** Historical readings, so measurements can be plotted over time. */
app.get('/:id/history', zValidator('query', historyQuery), async (c) => {
  const patientId = c.req.param('id');
  const { minutes } = c.req.valid('query');
  const since = Date.now() - minutes * 60_000;

  const rows = await c.env.DB.prepare(
    `SELECT ts, session_id, heart_rate_bpm, spo2_percent, systolic_mmhg, diastolic_mmhg,
            perfusion_index, ppg_amplitude, pulse_transit_ms, source
     FROM sensor_readings
     WHERE patient_id = ?1 AND ts >= ?2
     ORDER BY ts DESC
     LIMIT ?3`,
  )
    .bind(patientId, since, MAX_HISTORY_ROWS)
    .all();

  return c.json({ minutes, samples: (rows.results ?? []).reverse() });
});

/**
 * Solved whole-body haemodynamics.
 *
 * Runs the same solver the browser runs, so the two agree by construction; this
 * endpoint exists so the numbers can be trusted without a client.
 */
app.get('/:id/flow', zValidator('query', flowQuery), async (c) => {
  const patientId = c.req.param('id');
  const query = c.req.valid('query');

  const blockages = await readBlockages(c.env, patientId);
  const reading = await latestReading(c.env, patientId);

  const heartRateBpm = query.bpm ?? reading?.heart_rate_bpm ?? undefined;
  const result = solveHaemodynamics({
    heartRateBpm,
    cardiacOutputMlMin: query.cardiacOutputMlMin,
    stenoses: blockages,
  });

  return c.json({
    patientId,
    source: heartRateBpm === undefined ? 'assumed-resting' : 'measured',
    measuredAt: reading?.ts ?? null,
    ...result,
  });
});

// ---------------------------------------------------------------- blockages

app.get('/:id/blockages', async (c) => {
  const patientId = c.req.param('id');
  const rows = await c.env.DB.prepare(
    `SELECT vessel_id, blockage_percent, segment_fraction, severity, onset_ts,
            source, confidence, note, created_at, updated_at
     FROM blockages
     WHERE patient_id = ?1 AND resolved_at IS NULL
     ORDER BY (source = 'manual') DESC, blockage_percent DESC`,
  )
    .bind(patientId)
    .all();

  return c.json({ blockages: rows.results ?? [] });
});

app.put(
  '/:id/blockages/:vesselId',
  zValidator('json', blockagePayload),
  async (c) => {
    const patientId = c.req.param('id');
    const vesselId = c.req.param('vesselId');
    const body = c.req.valid('json');
    const now = Date.now();

    await ensurePatient(c.env, patientId);

    await c.env.DB.prepare(
      `INSERT INTO blockages (
         patient_id, vessel_id, blockage_percent, segment_fraction,
         source, confidence, note, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, 'manual', 1.0, ?5, ?6, ?6)
       ON CONFLICT (patient_id, vessel_id) DO UPDATE SET
         blockage_percent = excluded.blockage_percent,
         segment_fraction = excluded.segment_fraction,
         source = 'manual',
         confidence = 1.0,
         note = excluded.note,
         updated_at = excluded.updated_at,
         resolved_at = NULL`,
    )
      .bind(
        patientId,
        vesselId,
        body.blockagePercent,
        body.segmentFraction ?? null,
        body.note ?? null,
        now,
      )
      .run();

    return c.json({ ok: true, vesselId, blockagePercent: body.blockagePercent });
  },
);

app.delete('/:id/blockages/:vesselId', async (c) => {
  const patientId = c.req.param('id');
  const vesselId = c.req.param('vesselId');

  const result = await c.env.DB.prepare(
    `DELETE FROM blockages
     WHERE patient_id = ?1 AND vessel_id = ?2 AND source = 'manual'`,
  )
    .bind(patientId, vesselId)
    .run();

  return c.json({ ok: true, removed: result.meta?.changes ?? 0 });
});

// ---------------------------------------------------------------- sessions

app.post('/:id/sessions', zValidator('json', sessionCreatePayload), async (c) => {
  const patientId = c.req.param('id');
  const body = c.req.valid('json');
  const id = crypto.randomUUID();

  await ensurePatient(c.env, patientId);
  await c.env.DB.prepare(
    `INSERT INTO sessions (id, patient_id, device_id, mode, started_at, note)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  )
    .bind(id, patientId, body.deviceId ?? null, body.mode, Date.now(), body.note ?? null)
    .run();

  return c.json({ ok: true, sessionId: id, mode: body.mode }, 201);
});

app.patch('/:id/sessions/:sessionId', async (c) => {
  const patientId = c.req.param('id');
  const sessionId = c.req.param('sessionId');

  const result = await c.env.DB.prepare(
    `UPDATE sessions SET ended_at = ?1 WHERE id = ?2 AND patient_id = ?3 AND ended_at IS NULL`,
  )
    .bind(Date.now(), sessionId, patientId)
    .run();

  if ((result.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'no open session with that id' }, 404);
  }
  return c.json({ ok: true, sessionId, ended: true });
});

// ---------------------------------------------------------------- live stream

app.get('/:id/stream', async (c) => {
  const upgrade = c.req.header('upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return c.json({ error: 'expected a websocket upgrade' }, 400);
  }

  const patientId = c.req.param('id');
  c.executionCtx.waitUntil(
    audit(c.env, actorFrom(c.req.raw), 'stream:open', patientId, 'allowed'),
  );

  return sessionStub(c.env, patientId).fetch('https://patient-session/stream', c.req.raw);
});

export default app;
export { readBlockages };
