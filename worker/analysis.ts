import type { Env } from './env';
import {
  inferPerfusion,
  type PerfusionBaseline,
  type PerfusionSignals,
  type ProbeSite,
} from '../src/lib/physiology/index';

/**
 * The cron pass: rolling personal baselines, deviation alerts, signal-derived
 * perfusion suspicions, and retention.
 *
 * Rule-based on purpose — explainable and cheap. The perfusion inference is a
 * heuristic and is stored with its confidence so it can never masquerade as a
 * measurement.
 */

const WINDOW_MS = 120_000;
const Z_THRESHOLD = 2.5;
const OFFLINE_AFTER_MS = 20_000;
const MIN_SAMPLES = 10;

const HOUR = 60 * 60 * 1000;
const RETENTION_MS = {
  readings: 6 * HOUR,
  heartbeats: HOUR,
  ecg: 30 * 60 * 1000,
  resolvedAlerts: 24 * HOUR,
  perfusion: 6 * HOUR,
  audit: 7 * 24 * HOUR,
};

const HR_KIND = 'heart_rate_deviation';
const SPO2_KIND = 'spo2_deviation';
const OFFLINE_KIND = 'device_offline';

interface DeviceRow {
  device_id: string;
  /** Resolved from the most recent reading; null when a device has never reported. */
  patient_id: string | null;
  last_seen_ms: number;
}

interface ReadingRow {
  ts: number;
  heart_rate_bpm: number | null;
  spo2_percent: number | null;
  perfusion_index: number | null;
  ppg_amplitude: number | null;
  pulse_transit_ms: number | null;
  probe_site: string | null;
}

function stats(values: Array<number | null>): { mean: number; std: number; n: number } {
  const xs = values.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  );
  if (xs.length === 0) return { mean: 0, std: 0, n: 0 };
  const mean = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const variance = xs.reduce((sum, value) => sum + (value - mean) ** 2, 0) / xs.length;
  return { mean, std: Math.sqrt(variance), n: xs.length };
}

async function raiseAlert(
  env: Env,
  deviceId: string,
  patientId: string,
  kind: string,
  severity: string,
  message: string,
  value: number,
  baseline: number,
  zScore: number,
): Promise<boolean> {
  const open = await env.DB.prepare(
    `SELECT id FROM alerts WHERE device_id = ?1 AND resolved = 0 AND kind = ?2 LIMIT 1`,
  )
    .bind(deviceId, kind)
    .first<{ id: number }>();
  if (open) return false;

  await env.DB.prepare(
    `INSERT INTO alerts (device_id, patient_id, kind, severity, message, value, baseline, z_score, ts, resolved)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0)`,
  )
    .bind(deviceId, patientId, kind, severity, message, value, baseline, zScore, Date.now())
    .run();
  return true;
}

async function resolveAlerts(env: Env, deviceId: string, kind: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE alerts SET resolved = 1 WHERE device_id = ?1 AND kind = ?2 AND resolved = 0`,
  )
    .bind(deviceId, kind)
    .run();
}

/**
 * Persist signal-derived suspicions as `inferred` blockages.
 *
 * The `WHERE blockages.source = 'inferred'` guard means a clinician's manual entry
 * is never overwritten by the model.
 */
async function persistInferredBlockages(
  env: Env,
  patientId: string,
  candidates: Array<{ vesselId: string; percent: number; confidence: number }>,
): Promise<void> {
  const now = Date.now();
  for (const candidate of candidates) {
    await env.DB.prepare(
      `INSERT INTO blockages (
         patient_id, vessel_id, blockage_percent, source, confidence, note, created_at, updated_at
       ) VALUES (?1, ?2, ?3, 'inferred', ?4, ?5, ?6, ?6)
       ON CONFLICT (patient_id, vessel_id) DO UPDATE SET
         blockage_percent = excluded.blockage_percent,
         confidence = excluded.confidence,
         note = excluded.note,
         updated_at = excluded.updated_at
       WHERE blockages.source = 'inferred'`,
    )
      .bind(
        patientId,
        candidate.vesselId,
        candidate.percent,
        candidate.confidence,
        'Derived from the live signal stream — a suspicion, not a diagnosis.',
        now,
      )
      .run();
  }
}

/** A device with a resolved patient — the analysis pass only handles these. */
type ActiveDevice = DeviceRow & { patient_id: string };

async function analyseDevice(
  env: Env,
  device: ActiveDevice,
): Promise<{ alerts: number; inferred: number }> {
  const now = Date.now();
  let alerts = 0;
  let inferred = 0;

  if (now - device.last_seen_ms > OFFLINE_AFTER_MS) {
    const raised = await raiseAlert(
      env,
      device.device_id,
      device.patient_id,
      OFFLINE_KIND,
      'medium',
      `No data for ${Math.round((now - device.last_seen_ms) / 1000)} s`,
      Math.round((now - device.last_seen_ms) / 1000),
      0,
      0,
    );
    return { alerts: raised ? 1 : 0, inferred: 0 };
  }

  await resolveAlerts(env, device.device_id, OFFLINE_KIND);

  const rows = await env.DB.prepare(
    `SELECT ts, heart_rate_bpm, spo2_percent, perfusion_index,
            ppg_amplitude, pulse_transit_ms, probe_site
     FROM sensor_readings
     WHERE device_id = ?1 AND ts >= ?2
     ORDER BY ts ASC
     LIMIT 500`,
  )
    .bind(device.device_id, now - WINDOW_MS)
    .all<ReadingRow>();

  const window = rows.results ?? [];
  if (window.length < MIN_SAMPLES) return { alerts: 0, inferred: 0 };

  const hr = stats(window.map((row) => row.heart_rate_bpm));
  const spo2 = stats(window.map((row) => row.spo2_percent));
  const ppg = stats(window.map((row) => row.ppg_amplitude));
  const perfusion = stats(window.map((row) => row.perfusion_index));
  const transit = stats(window.map((row) => row.pulse_transit_ms));

  await env.DB.prepare(
    `INSERT INTO baselines (
       device_id, patient_id, hr_mean, hr_std, spo2_mean, spo2_std,
       ppg_mean, perfusion_mean, transit_mean, sample_count, window_ms, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
     ON CONFLICT (device_id) DO UPDATE SET
       hr_mean = excluded.hr_mean, hr_std = excluded.hr_std,
       spo2_mean = excluded.spo2_mean, spo2_std = excluded.spo2_std,
       ppg_mean = excluded.ppg_mean, perfusion_mean = excluded.perfusion_mean,
       transit_mean = excluded.transit_mean, sample_count = excluded.sample_count,
       window_ms = excluded.window_ms, updated_at = excluded.updated_at`,
  )
    .bind(
      device.device_id,
      device.patient_id,
      hr.mean,
      hr.std,
      spo2.n > 0 ? spo2.mean : null,
      spo2.n > 0 ? spo2.std : null,
      ppg.n > 0 ? ppg.mean : null,
      perfusion.n > 0 ? perfusion.mean : null,
      transit.n > 0 ? transit.mean : null,
      window.length,
      WINDOW_MS,
      now,
    )
    .run();

  const latest = window[window.length - 1];

  if (hr.std > 0 && latest.heart_rate_bpm !== null) {
    const z = (latest.heart_rate_bpm - hr.mean) / hr.std;
    if (Math.abs(z) >= Z_THRESHOLD) {
      const raised = await raiseAlert(
        env,
        device.device_id,
        device.patient_id,
        HR_KIND,
        Math.abs(z) >= 3.5 ? 'high' : 'medium',
        `Heart rate ${latest.heart_rate_bpm.toFixed(1)} vs personal baseline ${hr.mean.toFixed(1)} (z=${z.toFixed(1)})`,
        latest.heart_rate_bpm,
        hr.mean,
        z,
      );
      if (raised) alerts += 1;
    } else {
      await resolveAlerts(env, device.device_id, HR_KIND);
    }
  }

  if (latest.spo2_percent !== null && spo2.std > 0) {
    const z = (latest.spo2_percent - spo2.mean) / spo2.std;
    if (Math.abs(z) >= Z_THRESHOLD) {
      const raised = await raiseAlert(
        env,
        device.device_id,
        device.patient_id,
        SPO2_KIND,
        Math.abs(z) >= 3.5 ? 'high' : 'medium',
        `SpO2 ${latest.spo2_percent.toFixed(1)} vs personal baseline ${spo2.mean.toFixed(1)} (z=${z.toFixed(1)})`,
        latest.spo2_percent,
        spo2.mean,
        z,
      );
      if (raised) alerts += 1;
    } else {
      await resolveAlerts(env, device.device_id, SPO2_KIND);
    }
  }

  const baseline: PerfusionBaseline = {
    ppgAmplitude: ppg.n > 0 ? ppg.mean : undefined,
    perfusionIndex: perfusion.n > 0 ? perfusion.mean : undefined,
    pulseTransitMs: transit.n > 0 ? transit.mean : undefined,
    sampleCount: window.length,
  };

  const signals: PerfusionSignals = {
    heartRateBpm: latest.heart_rate_bpm ?? undefined,
    spo2Percent: latest.spo2_percent ?? undefined,
    ppgAmplitude: latest.ppg_amplitude ?? undefined,
    perfusionIndex: latest.perfusion_index ?? undefined,
    pulseTransitMs: latest.pulse_transit_ms ?? undefined,
    probeSite: (latest.probe_site as ProbeSite | null) ?? undefined,
  };

  const findings = inferPerfusion(signals, baseline).filter((finding) => finding.deficit > 0.1);

  for (const finding of findings) {
    await env.DB.prepare(
      `INSERT INTO perfusion_observations (patient_id, territory, deficit, confidence, rationale, ts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
      .bind(
        device.patient_id,
        finding.territory,
        finding.deficit,
        finding.confidence,
        finding.rationale.join(' '),
        now,
      )
      .run();
  }

  const candidates: Array<{ vesselId: string; percent: number; confidence: number }> = [];
  for (const finding of findings) {
    if (finding.suggestedDiameterReduction === null) continue;
    // Only the most proximal plausible conduit is proposed: the heuristic cannot
    // localise a lesion, and offering several would imply precision it lacks.
    const vesselId = finding.candidateVessels[0];
    if (!vesselId) continue;
    candidates.push({
      vesselId,
      percent: Math.round(finding.suggestedDiameterReduction * 100),
      confidence: finding.confidence,
    });
  }

  if (candidates.length > 0) {
    await persistInferredBlockages(env, device.patient_id, candidates);
    inferred = candidates.length;
  }

  return { alerts, inferred };
}

async function prune(env: Env): Promise<number> {
  const now = Date.now();
  let removed = 0;

  const statements: Array<[string, number]> = [
    ['DELETE FROM sensor_readings WHERE ts < ?1', now - RETENTION_MS.readings],
    ['DELETE FROM heartbeats WHERE ts < ?1', now - RETENTION_MS.heartbeats],
    ['DELETE FROM ecg_batches WHERE ts < ?1', now - RETENTION_MS.ecg],
    ['DELETE FROM perfusion_observations WHERE ts < ?1', now - RETENTION_MS.perfusion],
    ['DELETE FROM alerts WHERE resolved = 1 AND ts < ?1', now - RETENTION_MS.resolvedAlerts],
    ['DELETE FROM audit_log WHERE ts < ?1', now - RETENTION_MS.audit],
  ];

  for (const [sql, cutoff] of statements) {
    const result = await env.DB.prepare(sql).bind(cutoff).run();
    removed += result.meta?.changes ?? 0;
  }

  return removed;
}

/**
 * One cron pass over every device that has reported recently.
 *
 * The patient a device belongs to is resolved from its most recent reading rather
 * than stored on the device: the schema normalises the device/subject relationship
 * into `device_connections`, because a device is an asset that can serve several
 * patients over its life and that history has to survive reassignment.
 */
export async function runAnalysisPass(
  env: Env,
): Promise<{ devices: number; alerts: number; inferred: number; pruned: number }> {
  const devices = await env.DB.prepare(
    `SELECT d.device_id,
            d.last_seen_ms,
            (SELECT r.patient_id FROM sensor_readings r
              WHERE r.device_id = d.device_id
              ORDER BY r.ts DESC LIMIT 1) AS patient_id
     FROM devices d
     ORDER BY d.last_seen_ms DESC
     LIMIT 200`,
  ).all<DeviceRow>();

  let alerts = 0;
  let inferred = 0;
  let considered = 0;

  for (const device of devices.results ?? []) {
    if (!device.patient_id) continue; // never reported — nothing to analyse
    considered += 1;
    try {
      const result = await analyseDevice(env, { ...device, patient_id: device.patient_id });
      alerts += result.alerts;
      inferred += result.inferred;
    } catch (error) {
      console.error(`[analysis] ${device.device_id} failed:`, error);
    }
  }

  const pruned = await prune(env);

  return { devices: considered, alerts, inferred, pruned };
}
