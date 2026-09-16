import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { Env, LiveState } from '../env';
import { actorFrom, deviceAuthorized } from '../auth';
import {
  audit,
  ensureConnection,
  ensureDevice,
  ensurePatient,
  maxEcgSamples,
  resolveSession,
} from '../db';
import { ecgPayload, heartbeatPayload, readingPayload, statusPayload } from '../validation';

const app = new Hono<{ Bindings: Env }>();

/**
 * Hardware ingress.
 *
 * Every route is authenticated by the shared device secret and validated by a
 * Zod schema before anything touches the database.
 */
app.use('*', async (c, next) => {
  if (!deviceAuthorized(c.req.raw, c.env)) {
    c.executionCtx.waitUntil(
      audit(c.env, actorFrom(c.req.raw), 'ingest', c.req.path, 'denied', 'bad device secret'),
    );
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
});

function sessionStub(env: Env, patientId: string): DurableObjectStub {
  return env.PATIENT_SESSION.get(env.PATIENT_SESSION.idFromName(patientId));
}

/**
 * Minimal structural type for `waitUntil`. Hono's `executionCtx` and the
 * Cloudflare `ExecutionContext` differ in their extra members, so depending on
 * either one directly couples this module to a library's type shape.
 */
type WaitUntil = { waitUntil(promise: Promise<unknown>): void };

/**
 * Push a live-state patch to the patient Durable Object.
 *
 * Fire-and-forget: the ingest response must not wait on the broadcast, and the
 * runtime keeps the promise alive after the response is sent.
 */
function publishLive(
  env: Env,
  ctx: WaitUntil,
  patientId: string,
  patch: Partial<LiveState>,
): void {
  const promise = sessionStub(env, patientId)
    .fetch('https://patient-session/publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...patch, patientId }),
    })
    .then(() => undefined)
    .catch((error: unknown) => console.error('[ingest] live publish failed:', error));

  ctx.waitUntil(promise);
}

/** POST /ingest/vitals — the normalised measurement frame. */
app.post('/vitals', zValidator('json', readingPayload), async (c) => {
  const body = c.req.valid('json');
  const now = body.timestamp ?? Date.now();
  const patientId = body.patientId ?? body.deviceId;
  const heartRate = body.bpm ?? body.heartRate ?? null;

  const sessionId = await resolveSession(c.env, patientId, body.deviceId, body.sessionId);
  await ensurePatient(c.env, patientId);
  await ensureDevice(c.env, body.deviceId, now);
  await ensureConnection(c.env, body.deviceId, patientId, now);

  await c.env.DB.prepare(
    `INSERT INTO sensor_readings (
       session_id, device_id, patient_id, ts,
       heart_rate_bpm, spo2_percent, systolic_mmhg, diastolic_mmhg,
       temperature_c, respiratory_rate_bpm,
       perfusion_index, ppg_amplitude, pulse_transit_ms, blood_flow_ml_min,
       probe_site, ecg_sqi, ppg_sqi, source
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 'device')`,
  )
    .bind(
      sessionId,
      body.deviceId,
      patientId,
      now,
      heartRate,
      body.spo2 ?? null,
      body.systolic ?? null,
      body.diastolic ?? null,
      body.temperature ?? null,
      body.respiratoryRate ?? null,
      body.perfusion ?? body.perfusionIndex ?? null,
      body.ppgAmplitude ?? null,
      body.pulseTransitMs ?? body.pttMs ?? null,
      body.bloodFlowMlMin ?? null,
      body.probeSite ?? null,
      body.ecgSqi ?? null,
      body.ppgSqi ?? null,
    )
    .run();

  publishLive(c.env, c.executionCtx, patientId, {
    deviceId: body.deviceId,
    sessionId,
    online: true,
    lastSeenMs: now,
    heartRateBpm: heartRate ?? undefined,
    spo2Percent: body.spo2 ?? undefined,
    systolicMmHg: body.systolic ?? undefined,
    diastolicMmHg: body.diastolic ?? undefined,
    perfusionIndex: body.perfusion ?? body.perfusionIndex ?? undefined,
    ppgAmplitude: body.ppgAmplitude ?? undefined,
    pulseTransitMs: body.pulseTransitMs ?? body.pttMs ?? undefined,
    bloodFlowMlMin: body.bloodFlowMlMin ?? undefined,
    probeSite: body.probeSite,
    ecgSqi: body.ecgSqi ?? undefined,
    ppgSqi: body.ppgSqi ?? undefined,
  });

  return c.json({ ok: true, sessionId });
});

/** POST /ingest/heartbeat — one R-peak; this is what phase-locks the animation. */
app.post('/heartbeat', zValidator('json', heartbeatPayload), async (c) => {
  const body = c.req.valid('json');
  const now = body.timestamp ?? Date.now();
  const patientId = body.patientId ?? body.deviceId;
  const heartRate = body.heartRate ?? body.bpm ?? 60000 / body.rrMs;
  const seq = body.seq ?? 0;

  const sessionId = await resolveSession(c.env, patientId, body.deviceId, body.sessionId);
  await ensurePatient(c.env, patientId);
  await ensureDevice(c.env, body.deviceId, now);

  await c.env.DB.prepare(
    `INSERT INTO heartbeats (
       session_id, device_id, patient_id, ts, seq, rr_ms, heart_rate_bpm, sqi, rr_valid
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
  )
    .bind(
      sessionId,
      body.deviceId,
      patientId,
      now,
      seq,
      body.rrMs,
      heartRate,
      body.sqi ?? null,
      body.rrValid === true ? 1 : 0,
    )
    .run();

  publishLive(c.env, c.executionCtx, patientId, {
    deviceId: body.deviceId,
    sessionId,
    online: true,
    lastSeenMs: now,
    rrMs: body.rrMs,
    heartRateBpm: heartRate,
    ecgSqi: body.sqi,
    beatSeq: seq,
    lastBeatMs: now,
  });

  return c.json({ ok: true, sessionId });
});

/** POST /ingest/ecg — batched raw trace. */
app.post('/ecg', zValidator('json', ecgPayload), async (c) => {
  const body = c.req.valid('json');
  const limit = maxEcgSamples(c.env);
  if (body.samples.length > limit) {
    return c.json({ error: `batch too large (max ${limit})` }, 413);
  }

  const now = body.timestamp ?? Date.now();
  const patientId = body.patientId ?? body.deviceId;
  const sessionId = await resolveSession(c.env, patientId, body.deviceId, body.sessionId);
  await ensurePatient(c.env, patientId);
  await ensureDevice(c.env, body.deviceId, now);

  await c.env.DB.prepare(
    `INSERT INTO ecg_batches (session_id, device_id, patient_id, ts, sample_rate_hz, samples, seq)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(
      sessionId,
      body.deviceId,
      patientId,
      now,
      body.sampleRateHz ?? null,
      JSON.stringify(body.samples),
      body.seq ?? null,
    )
    .run();

  publishLive(c.env, c.executionCtx, patientId, {
    deviceId: body.deviceId,
    sessionId,
    online: true,
    lastSeenMs: now,
  });

  return c.json({ ok: true, samples: body.samples.length, sessionId });
});

/** POST /ingest/status — online/offline transitions, including a last will. */
app.post('/status', zValidator('json', statusPayload), async (c) => {
  const body = c.req.valid('json');
  const now = Date.now();
  const patientId = body.patientId ?? body.deviceId;

  await ensurePatient(c.env, patientId);
  await ensureDevice(c.env, body.deviceId, now);

  if (body.online) {
    await ensureConnection(c.env, body.deviceId, patientId, now);
  } else {
    await c.env.DB.prepare(
      `UPDATE device_connections SET disconnected_at = ?1
       WHERE device_id = ?2 AND patient_id = ?3 AND disconnected_at IS NULL`,
    )
      .bind(now, body.deviceId, patientId)
      .run();
  }

  publishLive(c.env, c.executionCtx, patientId, {
    deviceId: body.deviceId,
    sessionId: body.sessionId,
    online: body.online,
    lastSeenMs: now,
  });

  return c.json({ ok: true });
});

export default app;
