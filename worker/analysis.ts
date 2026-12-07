import type { Env } from './env';
import { dispatchAlert } from './notifications';
import { loadModelManifest, scoreHeads, type HeadScore } from './ecg/client';
import { BATCHES_PER_WINDOW, stitchWindow, type EcgBatch } from './ecg/window';
import { submitAnomaly } from './anomalySink';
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
const DAY = 24 * HOUR;
const RETENTION_MS = {
  readings: 6 * HOUR,
  /**
   * Wearable readings are synced in buckets and are the only record of a watch's
   * intraday history, so they outlive the continuous hardware trace. Reports over
   * a 7/30/90-day period read from here, and the daily aggregates in
   * `health_daily_metrics` carry the longer-term record beyond this window.
   */
  wearableReadings: 30 * DAY,
  heartbeats: HOUR,
  ecg: 30 * 60 * 1000,
  resolvedAlerts: DAY,
  perfusion: 6 * HOUR,
  audit: 7 * DAY,
};

const HR_KIND = 'heart_rate_deviation';
const SPO2_KIND = 'spo2_deviation';
const OFFLINE_KIND = 'device_offline';

/**
 * One kind for every ECG detection, whatever the label.
 *
 * A kind per label would let a noisy model hold several alerts open at once and,
 * worse, resolve one label and raise another on the next pass — a resolve/raise
 * pair that reads to the notification layer as two fresh events about the same
 * patient.
 */
const ECG_KIND = 'ecg_anomaly';

/**
 * Starting threshold, not a calibrated operating point.
 *
 * The models have never been run against this device's own recordings, and the
 * measured sens@90%spec for the shipped labels runs 0.38–0.60, so a probability
 * well above the decision boundary is the honest place to start. If this fires
 * constantly on real ward data the fix is to raise it and say so, not to tune it
 * quietly.
 */
const DEFAULT_ECG_ESCALATE_THRESHOLD = 0.9;

/** Minimum age of an open ECG alert before a quiet pass may resolve it. */
const DEFAULT_ECG_EPISODE_HOLD_MS = 5 * 60 * 1000;

interface DeviceRow {
  device_id: string;
  /** Distinguishes continuous hardware from a synced consumer wearable. */
  kind: string;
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

  const inserted = await env.DB.prepare(
    `INSERT INTO alerts (device_id, patient_id, kind, severity, message, value, baseline, z_score, ts, resolved)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0)`,
  )
    .bind(deviceId, patientId, kind, severity, message, value, baseline, zScore, Date.now())
    .run();

  // The alert id is what the call token is built from, so a keypress can be tied
  // back to the exact alert it acknowledged.
  const alertId = inserted.meta?.last_row_id ?? undefined;

  // Fan out to the notification channels. Awaited so the severity routing and
  // cooldown are applied deterministically, but every channel swallows its own
  // failures — a provider outage must not fail the analysis pass.
  await dispatchAlert(env, {
    patientId,
    deviceId,
    kind,
    severity: severity as 'info' | 'medium' | 'high',
    message,
    value,
    baseline,
    zScore,
    alertId,
  }).catch((error) => console.error('[analysis] notification dispatch failed:', error));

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
): Promise<{ alerts: number; inferred: number; ecg: number }> {
  const now = Date.now();
  let alerts = 0;
  let inferred = 0;

  /**
   * Wearable data does not feed the acute path.
   *
   * A watch syncs in buckets every few minutes at best, so it would fail the
   * 20-second liveness check on every pass — raising a `device_offline` alert each
   * time and placing phone calls about a device that is working exactly as
   * designed. The 120-second window with its ten-sample floor never fills either,
   * so nothing below would run anyway.
   *
   * The consequence is deliberate: synced aggregate data is reported and kept, but
   * only the continuous first-party trace raises deviation alerts and drives
   * perfusion inference. A bucket is not a trace, and the two must not be averaged
   * into each other to manufacture a baseline.
   */
  if (device.kind === 'wearable') return { alerts: 0, inferred: 0, ecg: 0 };

  /**
   * ECG scoring runs before the liveness check, deliberately.
   *
   * `ecgData` is a thirty-minute buffer, so a window that has already arrived is
   * still perfectly scorable long after the device stopped talking. The early
   * return for an offline device threw that away, and the consequence was not
   * subtle: a device that publishes in bursts was never scored at all, because by
   * the time the pass ran it had been quiet for longer than the twenty-second
   * liveness window. That is why the CNN and GBM produced nothing while the
   * rule-engine SpO2 events kept arriving — those come from vitals, and vitals
   * never went through this gate.
   *
   * Liveness decides whether to raise the offline alert. It has nothing to say
   * about whether captured signal can be read.
   */
  const ecgAlerts = await analyseEcg(env, device);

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
    return { alerts: raised ? 1 : 0, inferred: 0, ecg: ecgAlerts };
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
  if (window.length < MIN_SAMPLES) return { alerts: 0, inferred: 0, ecg: ecgAlerts };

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

  return { alerts: alerts + ecgAlerts, inferred, ecg: ecgAlerts };
}

/**
 * Recent ECG for a device, oldest-first, read from the Worker's local D1 store.
 */
async function recentEcgBatches(env: Env, deviceId: string, limit: number): Promise<EcgBatch[]> {
  const rows = await env.DB.prepare(
    `SELECT ts, seq, samples FROM ecg_batches
     WHERE device_id = ?1 ORDER BY ts DESC LIMIT ?2`,
  )
    .bind(deviceId, limit)
    .all<{ ts: number; seq: number | null; samples: string }>();

  const out: EcgBatch[] = [];
  for (const row of [...(rows.results ?? [])].reverse()) {
    let samples: unknown;
    try {
      samples = JSON.parse(row.samples);
    } catch (error) {
      console.error(`[analysis] ${deviceId}: invalid ECG batch JSON:`, error);
      continue;
    }
    if (
      !Array.isArray(samples) ||
      !samples.every((sample): sample is number => typeof sample === 'number' && Number.isFinite(sample))
    ) {
      console.error(`[analysis] ${deviceId}: ECG batch contains invalid samples`);
      continue;
    }

    out.push({
      ts: row.ts,
      seq: row.seq,
      samples,
    });
  }

  warnOnImpliedRate(deviceId, out);
  return out;
}

/**
 * Log loudly when the stream's implied sample rate is not the 250 Hz every model
 * was trained at.
 *
 * The rate is implied by samples-per-batch over seconds-between-batches. This catches
 * the failure that otherwise appears only as "the model detects nothing" — a
 * firmware sampling at 500 Hz, or sending 500 samples every two seconds — and
 * without it that costs a day to find.
 */
function warnOnImpliedRate(deviceId: string, batches: EcgBatch[]): void {
  if (batches.length < 2) return;

  const deltas: number[] = [];
  for (let i = 1; i < batches.length; i += 1) {
    const delta = batches[i].ts - batches[i - 1].ts;
    if (delta > 0) deltas.push(delta);
  }
  if (deltas.length === 0) return;
  deltas.sort((a, b) => a - b);

  const medianMs = deltas[Math.floor(deltas.length / 2)];
  const perBatch = batches[batches.length - 1].samples.length;
  const impliedHz = perBatch / (medianMs / 1000);

  if (Math.abs(impliedHz - 250) > 25) {
    console.error(
      `[analysis] ${deviceId}: the ECG stream implies ~${impliedHz.toFixed(0)} Hz ` +
        `(${perBatch} samples every ${medianMs} ms), but every model was trained at 250 Hz. ` +
        `Scores from this stream are not valid until that is reconciled.`,
    );
  }
}

function escalateThreshold(env: Env): number {
  const parsed = Number(env.ECG_ESCALATE_THRESHOLD ?? '');
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1
    ? parsed
    : DEFAULT_ECG_ESCALATE_THRESHOLD;
}

function episodeHoldMs(env: Env): number {
  const parsed = Number(env.ECG_EPISODE_HOLD_MS ?? '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ECG_EPISODE_HOLD_MS;
}

/**
 * Minimum device-reported ECG signal quality before the anomaly detector may
 * raise anything.
 *
 * The requirement is "alert when something is wrong, provided it is not random
 * noise", and the detector alone does not deliver that: measured against
 * synthetic strips it scores mains hum (0.29) and a dead electrode (0.27) *above*
 * a normal sinus rhythm (0.06). So a clean-looking score on a noisy strip is not
 * evidence of anything, and signal quality is what distinguishes the two.
 *
 * Deliberately does not gate the pathology heads: they report a specific finding
 * against their own operating point, and the console already shows their quality
 * caveat. This gate exists because the anomaly head's whole job is to say
 * "something is abnormal", which a noisy strip cannot support.
 */
const DEFAULT_ECG_QUALITY_FLOOR = 0.5;
const DEMO_MODEL_FLAG_THRESHOLD = 0.75;
const DEMO_MODEL_FLAG_HOLD_MS = 5 * 60 * 1000;

function ecgQualityFloor(env: Env): number {
  const parsed = Number(env.ECG_QUALITY_FLOOR ?? '');
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : DEFAULT_ECG_QUALITY_FLOOR;
}

/**
 * Whether the anomaly detector may raise an alert by itself.
 *
 * Off unless explicitly enabled, and that is a measured decision rather than a
 * cautious one. Swept against MIT-BIH — the model's own training distribution —
 * no threshold brings the record-level false-alarm rate below 11%, and reaching
 * even that costs two thirds of the detections:
 *
 *     thr   clean records flagged   abnormal detected
 *     0.50          61.5%                95.5%
 *     0.85          23.1%                90.9%
 *     0.99          11.5%                36.4%
 *
 * Continuous monitoring makes it worse rather than better, because every extra
 * window is another chance to flag. The head still scores, and its score is still
 * recorded on detections; it just does not page anyone, because an alarm that
 * fires on most clean recordings is one people learn to ignore — and then a real
 * one is ignored too.
 *
 * The likely cause is upstream of the threshold: the sidecar omits the training
 * preprocessing, so the score distribution this service produces is probably not
 * the one the 0.0936 threshold was computed on. Recover that recipe and this
 * flag can go back on.
 */
function anomalyHeadAlerts(env: Env): boolean {
  return env.ECG_SCORE_DEMO_MODE !== 'true' && env.ECG_ANOMALY_HEAD_ALERTS === 'true';
}

/**
 * Score the newest contiguous ECG window, and raise at most one alert per episode.
 *
 * Contiguity is established *before* scoring, never after. A window that spans a
 * dropped message looks like a rhythm disturbance to the model, so scoring it
 * would manufacture exactly the finding we are looking for — and it would be
 * indistinguishable from a real one in the alert table.
 *
 * Any failure along the way returns 0. The rule-based alerts in the caller have
 * already run by this point, but the pass as a whole still must not throw: the
 * cron has one shot a minute and a model outage is not a reason to lose it.
 */
async function analyseEcg(env: Env, device: ActiveDevice): Promise<number> {
  // Either head alone is worth running, so requiring only one URL keeps a
  // half-configured deployment useful rather than silent.
  if (!env.ECG_MODEL_URL && !env.GBM_MODEL_URL && !env.ANOMALY_MODEL_URL) return 0;

  const batches = await recentEcgBatches(env, device.device_id, BATCHES_PER_WINDOW + 2);
  const stitched = stitchWindow(batches);
  if (!stitched.ok) {
    // "Not enough batches yet" is the normal state at the start of every session
    // and is not worth a line; a rejected gap is.
    if (!stitched.reason.startsWith('only ')) {
      console.log(`[analysis] ${device.device_id} ecg window rejected: ${stitched.reason}`);
    }
    return 0;
  }

  const { cnn, gbm, anomaly } = await scoreHeads(env, stitched.samples);
  const heads = [cnn, gbm, anomaly].filter((head): head is HeadScore => head !== null);
  if (heads.length === 0) {
    console.error(
      `[analysis] ${device.device_id}: no ECG head returned a usable score (service unreachable?)`,
    );
    return 0;
  }

  const manifest = env.ECG_SCORE_DEMO_MODE === 'true' ? null : await loadModelManifest(env);
  const shipped = manifest?.shippedTargets ?? [];
  const threshold = escalateThreshold(env);

  /**
   * The anomaly detector is held apart from the two detection heads.
   *
   * It answers a different question — "is this strip abnormal?" — against a
   * threshold recorded on a different dataset, and 0.0936 separates abnormal
   * strip from normal strip rather than one pathology from another. Comparing it
   * against `ECG_ESCALATE_THRESHOLD` would be a category error. It carries its
   * own verdict, and it can raise a detection when the pathology heads are
   * quiet, which is the case it exists for.
   *
   * The headline among the pathology heads is whichever is strongest on a
   * shipped target — not the CNN by rank. On a paced record the CNN ranked Paced
   * seventh at 0.350 while the GBM caught it at 0.588; a fixed head would
   * discard that, and an average would bury it. `shipped` filtering still
   * applies, so a confident CTO or UA score never becomes the alerted label.
   */
  const pathologyHeads = [cnn, gbm].filter((head): head is HeadScore => head !== null);
  const candidates: Array<{ head: HeadScore; label: string; score: number }> = [];
  for (const head of pathologyHeads) {
    for (const candidateLabel of shipped) {
      const score = head.scores[candidateLabel];
      if (typeof score === 'number') candidates.push({ head, label: candidateLabel, score });
    }
  }

  const best =
    candidates.length > 0 ? candidates.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  const pathologyFired = best !== null && best.score >= threshold;
  const anomalyFlagged = anomaly?.flagged === true;

  /**
   * The anomaly head only raises when the strip was clean enough to believe.
   *
   * This is the difference between "something is wrong" and "the electrode is
   * loose": the detector scores both, and only the device's own signal quality
   * separates them. Logged rather than silent, because a detector that flags into
   * a gate that always rejects it is indistinguishable from a dead detector.
   */
  const quality = await latestEcgSqi(env, device.device_id);
  if (env.ECG_SCORE_DEMO_MODE === 'true') {
    try {
      await env.DB.prepare(
        `INSERT INTO ecg_model_scores (
           device_id, patient_id, scored_at, signal_quality,
           window_started_at, window_ended_at, verified_by, heads
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(device_id) DO UPDATE SET
           patient_id = excluded.patient_id,
           scored_at = excluded.scored_at,
           signal_quality = excluded.signal_quality,
           window_started_at = excluded.window_started_at,
           window_ended_at = excluded.window_ended_at,
           verified_by = excluded.verified_by,
           heads = excluded.heads`,
      )
        .bind(
          device.device_id,
          device.patient_id,
          Date.now(),
          quality,
          stitched.startedAt,
          stitched.endedAt,
          stitched.verifiedBy,
          JSON.stringify(heads),
        )
        .run();

      const anomalyScore = heads.find((head) => head.head === 'anomaly');
      if (anomalyScore && anomalyScore.risk > DEMO_MODEL_FLAG_THRESHOLD) {
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO ecg_demo_flags (
             device_id, patient_id, raised_at, last_seen_at, risk, signal_quality, heads
           ) VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6)
           ON CONFLICT(device_id) DO UPDATE SET
             patient_id = excluded.patient_id,
             raised_at = CASE
               WHEN excluded.last_seen_at - ecg_demo_flags.last_seen_at > ?7
               THEN excluded.raised_at
               ELSE ecg_demo_flags.raised_at
             END,
             last_seen_at = excluded.last_seen_at,
             risk = excluded.risk,
             signal_quality = excluded.signal_quality,
             heads = excluded.heads`,
        )
          .bind(
            device.device_id,
            device.patient_id,
            now,
            anomalyScore.risk,
            quality,
            JSON.stringify(heads),
            DEMO_MODEL_FLAG_HOLD_MS,
          )
          .run();
      }
    } catch (error) {
      console.error(
        `[analysis] ${device.device_id}: could not save demo model score:`,
        error instanceof Error ? error.message : error,
      );
    }
    return 0;
  }

  const qualityFloor = ecgQualityFloor(env);
  const qualityOk = quality !== null && quality >= qualityFloor;
  const anomalyAlertsEnabled = anomalyHeadAlerts(env);
  const anomalyUsable = anomalyAlertsEnabled && anomalyFlagged && qualityOk;

  if (anomalyFlagged && !anomalyUsable) {
    console.log(
      `[analysis] ${device.device_id}: anomaly detector flagged ` +
        `(${anomaly?.risk.toFixed(3)}) but did not raise - ` +
        `${!anomalyAlertsEnabled ? 'head alerts are disabled pending calibration' : `signal quality ${quality === null ? 'was not reported' : quality.toFixed(2)}`}`,
    );
  }

  const label = pathologyFired && best !== null ? best.label : null;
  const risk =
    pathologyFired && best !== null ? best.score : anomalyUsable ? (anomaly?.risk ?? 0) : 0;
  const disagreement = describeDisagreement(cnn, gbm, shipped, threshold);

  const open = await env.DB.prepare(
    `SELECT id, ts FROM alerts WHERE device_id = ?1 AND kind = ?2 AND resolved = 0 LIMIT 1`,
  )
    .bind(device.device_id, ECG_KIND)
    .first<{ id: number; ts: number }>();

  if (!pathologyFired && !anomalyUsable) {
    /**
     * Hold the episode open briefly before resolving it.
     *
     * The score is noisy pass to pass; without a hold, a value that oscillates
     * around the threshold resolves and re-raises on consecutive minutes, and
     * each raise is a fresh notification about the same event.
     */
    if (open && Date.now() - open.ts >= episodeHoldMs(env)) {
      await resolveAlerts(env, device.device_id, ECG_KIND);
    }
    return 0;
  }

  // The open alert *is* the cooldown: one episode, one alert, however many passes
  // the score stays high. Same shape as the z-score kinds above.
  if (open) return 0;

  const point = label === null ? undefined : manifest?.operatingPoints[label];
  const caveat =
    point && point.auprc !== null
      ? ` (AUPRC ${point.auprc.toFixed(2)}, ${((point.sensAtSpec90 ?? 0) * 100).toFixed(0)}% sens @90% spec, prevalence ${((point.prevalence ?? 0) * 100).toFixed(1)}%)`
      : '';

  /**
   * Say which thing fired. An anomaly-detector hit with no pathology label is a
   * different claim from a named detection, and the message must not blur them:
   * "ECG anomaly 0.72" reads as a screening flag, "ECG OMI 0.91" reads as a
   * specific finding, and only one of those is what the model actually said.
   */
  const source =
    pathologyFired && best !== null
      ? `${best.head.model} v${best.head.modelVersion}`
      : 'anomaly detector (tcnn)';
  const anomalyNote = anomalyUsable && !pathologyFired
    ? '; no pathology label crossed threshold'
    : '';

  // Kept to ASCII: this string can be delivered by SMS, where a non-GSM character
  // switches the whole message to UCS-2 and shortens it.
  const raised = await raiseAlert(
    env,
    device.device_id,
    device.patient_id,
    ECG_KIND,
    risk >= 0.95 ? 'high' : 'medium',
    `ECG ${label ?? 'anomaly'} ${risk.toFixed(2)}${caveat} - ${source}, ` +
      `${stitched.verifiedBy === 'seq' ? 'sequence-verified' : 'timestamp-verified'} window` +
      `${anomalyNote}` +
      `${disagreement === null ? '' : `; ${disagreement}`}` +
      `; model not validated on this device's own recordings`,
    risk,
    0,
    0,
  );

  if (!raised) return 0;

  /**
   * Mirror the detection where the console and the validator can see it.
   *
   * Only on the raise, not on every pass: the local alert already holds one
   * episode to one alert, and mirroring every pass would put the same event in
   * front of a clinician a dozen times a minute.
   */
  const primaryHead = (pathologyFired && best !== null ? best.head : anomaly) ?? null;
  /**
   * The deployed `anomalies:ingestAnomaly` contract, and nothing more.
   *
   * There is no field for per-head scores or for the disagreement, so both stay
   * in the local alert message above. The detector's own summary is recorded
   * separately: the validator reads the ECG score itself, which is what the
   * brief's Phase 3 asks for.
   */
  const clusterId = await submitAnomaly(env, {
    deviceId: device.device_id,
    patientId: device.patient_id,
    type: 'ecg_anomaly',
    source: 'ml_model',
    model: primaryHead?.model ?? 'unknown',
    modelVersion: primaryHead?.modelVersion ?? 'unknown',
    score: risk,
    confidence: risk,
    durationMs: 10_000,
    ecgScore: risk,
    ...(quality === null ? {} : { signalQuality: quality }),
  });

  if (clusterId === null) {
    console.log(
      `[analysis] ${device.device_id}: detection recorded locally but not mirrored to Convex`,
    );
  } else {
    await recordHeadDetail(env, {
      clusterId,
      deviceId: device.device_id,
      patientId: device.patient_id,
      heads,
    });
  }

  return 1;
}

/**
 * Persist the per-head breakdown in D1, keyed to the Convex cluster.
 *
 * Convex's `anomalies` table carries one score per concept and no per-head field,
 * and its schema cannot be changed from this repository — the deployment's source
 * is not here, and pushing a partial tree would delete deployed functions. So the
 * breakdown is stored where the Worker owns it outright, and joined back on
 * `clusterId` when the console asks. Every model's numbers stay visible without
 * anything being pushed to the backend that is already running.
 *
 * Best-effort: a failure here must not cost the alert that was just raised.
 */
async function recordHeadDetail(
  env: Env,
  entry: { clusterId: string; deviceId: string; patientId: string; heads: HeadScore[] },
): Promise<void> {
  try {
    const payload = entry.heads.map((head) => ({
      head: head.head,
      model: head.model,
      modelVersion: head.modelVersion,
      label: head.label,
      risk: head.risk,
      scores: head.scores,
      ...(head.flagged === undefined ? {} : { flagged: head.flagged }),
    }));

    await env.DB.prepare(
      `INSERT INTO ecg_detections (cluster_id, device_id, patient_id, created_at, heads)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(cluster_id) DO UPDATE SET heads = excluded.heads, created_at = excluded.created_at`,
    )
      .bind(entry.clusterId, entry.deviceId, entry.patientId, Date.now(), JSON.stringify(payload))
      .run();
  } catch (error) {
    console.error(
      `[analysis] ${entry.deviceId}: could not record per-head detail:`,
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Describe how the two heads differ, in one line, or return null when they do
 * not meaningfully disagree.
 *
 * A bare label mismatch is *not* a disagreement: on most windows every label is
 * near zero for both heads, so "the top labels differ" is true almost always and
 * says nothing. Only mismatches where a head is actually asserting something get
 * reported, which is why the 0.5 floor exists.
 */
function describeDisagreement(
  cnn: HeadScore | null,
  gbm: HeadScore | null,
  shipped: string[],
  threshold: number,
): string | null {
  if (!cnn && !gbm) return null;
  if (!cnn) return 'gbm scored but cnn did not respond';
  if (!gbm) return 'cnn scored but gbm did not respond';

  const top = (head: HeadScore) => {
    const ranked = shipped
      .map((label) => ({ label, score: head.scores[label] ?? 0 }))
      .sort((a, b) => b.score - a.score);
    return ranked[0] ?? { label: 'none', score: 0 };
  };

  const a = top(cnn);
  const b = top(gbm);

  if (a.label !== b.label) {
    if (Math.max(a.score, b.score) < 0.5) return null;
    return (
      `heads disagree: cnn ${a.label} ${a.score.toFixed(2)} ` +
      `vs gbm ${b.label} ${b.score.toFixed(2)}`
    );
  }

  const aOver = a.score >= threshold;
  const bOver = b.score >= threshold;
  if (aOver !== bOver) {
    return (
      `heads agree on ${a.label} but only one crosses threshold ` +
      `(cnn ${a.score.toFixed(2)}, gbm ${b.score.toFixed(2)})`
    );
  }

  return null;
}

/** Latest ECG signal-quality index for a device, for caveating a detection. */
async function latestEcgSqi(env: Env, deviceId: string): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT ecg_sqi FROM sensor_readings
      WHERE device_id = ?1 AND ecg_sqi IS NOT NULL
      ORDER BY ts DESC
      LIMIT 1`,
  )
    .bind(deviceId)
    .first<{ ecg_sqi: number | null }>();

  const value = row?.ecg_sqi;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function prune(env: Env): Promise<number> {
  const now = Date.now();
  let removed = 0;

  const statements: Array<[string, number]> = [
    // Split by provenance: the continuous hardware trace keeps its short window,
    // while synced wearable buckets are the only copy of a watch's history and
    // have to survive long enough for a 30-day report to mean anything.
    [`DELETE FROM sensor_readings WHERE ts < ?1 AND source != 'wearable'`, now - RETENTION_MS.readings],
    [`DELETE FROM sensor_readings WHERE ts < ?1 AND source = 'wearable'`, now - RETENTION_MS.wearableReadings],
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

/** How long an unacknowledged high-severity alert waits before a second person is told. */
const DEFAULT_ESCALATE_AFTER_MS = 5 * 60 * 1000;

/** Bounded so one tick cannot fan out an unbounded number of calls. */
const MAX_ESCALATIONS_PER_PASS = 5;

interface UnacknowledgedRow {
  id: number;
  patient_id: string;
  device_id: string;
  kind: string;
  message: string;
  value: number | null;
  baseline: number | null;
  z_score: number | null;
  call_status: string | null;
}

/** A floor of one minute, so the setting cannot be used to make escalation instant. */
function escalateAfterMs(env: Env): number {
  const parsed = Number(env.ESCALATE_AFTER_MS ?? '');
  return Number.isFinite(parsed) && parsed >= 60_000 ? parsed : DEFAULT_ESCALATE_AFTER_MS;
}

/**
 * Tell someone else when a high-severity alert goes unacknowledged.
 *
 * This is the half of the alerting loop that was missing. A call that nobody answers
 * previously produced nothing at all — the alert simply sat open, indistinguishable
 * from one where a person had heard it and was dealing with it. Now the call asks for
 * a keypress, and this pass treats silence as a finding in its own right.
 *
 * The alert is claimed with a conditional UPDATE before anything is sent, because the
 * pass runs every minute and a provider call can take seconds: without the claim, two
 * overlapping passes would both escalate the same alert and ring the same person
 * twice.
 */
async function escalateUnacknowledged(env: Env): Promise<number> {
  const now = Date.now();
  const cutoff = now - escalateAfterMs(env);

  const rows = await env.DB.prepare(
    `SELECT id, patient_id, device_id, kind, message, value, baseline, z_score, call_status
       FROM alerts
      WHERE resolved = 0
        AND severity = 'high'
        AND acknowledged_at IS NULL
        AND escalated_at IS NULL
        AND ts <= ?1
      ORDER BY ts ASC
      LIMIT ?2`,
  )
    .bind(cutoff, MAX_ESCALATIONS_PER_PASS)
    .all<UnacknowledgedRow>();

  let escalated = 0;

  for (const row of rows.results ?? []) {
    const claimed = await env.DB.prepare(
      `UPDATE alerts SET escalated_at = ?1
        WHERE id = ?2 AND escalated_at IS NULL AND acknowledged_at IS NULL`,
    )
      .bind(now, row.id)
      .run();

    if ((claimed.meta?.changes ?? 0) !== 1) continue;

    // A distinct kind, so this does not collide with the original alert's cooldown —
    // escalating is a new message to the same person, not a repeat of the old one.
    const callOutcome = row.call_status ? ` The call was ${row.call_status}.` : '';

    await dispatchAlert(env, {
      patientId: row.patient_id,
      deviceId: row.device_id,
      kind: `${row.kind}_unacknowledged`,
      severity: 'high',
      message: `Unacknowledged after ${Math.round(escalateAfterMs(env) / 60_000)} minutes: ${row.message}.${callOutcome}`,
      value: row.value ?? 0,
      baseline: row.baseline ?? 0,
      zScore: row.z_score ?? 0,
      // With no escalation contact configured this falls back to the primary
      // destination, which is still better than saying nothing.
      to: env.ALERT_ESCALATE_TO || undefined,
    }).catch((error) => console.error('[analysis] escalation dispatch failed:', error));

    escalated += 1;
  }

  return escalated;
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
): Promise<{
  devices: number;
  alerts: number;
  inferred: number;
  ecg: number;
  pruned: number;
  escalated: number;
}> {
  const devices = await env.DB.prepare(
    `SELECT d.device_id,
            d.kind,
            d.last_seen_ms,
            COALESCE(
              (SELECT r.patient_id FROM sensor_readings r
                WHERE r.device_id = d.device_id
                ORDER BY r.ts DESC LIMIT 1),
              (SELECT c.patient_id FROM device_connections c
                WHERE c.device_id = d.device_id AND c.disconnected_at IS NULL
                ORDER BY c.connected_at DESC LIMIT 1)
            ) AS patient_id
     FROM devices d
     ORDER BY d.last_seen_ms DESC
     LIMIT 200`,
  ).all<DeviceRow>();

  if (env.ECG_SCORE_DEMO_MODE === 'true') {
    let considered = 0;
    for (const device of devices.results ?? []) {
      if (!device.patient_id) continue;
      considered += 1;
      try {
        await analyseEcg(env, { ...device, patient_id: device.patient_id });
      } catch (error) {
        console.error(`[analysis] ${device.device_id} demo score failed:`, error);
      }
    }
    return { devices: considered, alerts: 0, inferred: 0, ecg: 0, pruned: 0, escalated: 0 };
  }

  let alerts = 0;
  let inferred = 0;
  let ecg = 0;
  let considered = 0;

  for (const device of devices.results ?? []) {
    if (!device.patient_id) continue; // never reported — nothing to analyse
    considered += 1;
    try {
      const result = await analyseDevice(env, { ...device, patient_id: device.patient_id });
      alerts += result.alerts;
      inferred += result.inferred;
      ecg += result.ecg;
    } catch (error) {
      console.error(`[analysis] ${device.device_id} failed:`, error);
    }
  }

  const pruned = await prune(env);

  // Runs after pruning so an alert resolved by a device coming back online is never
  // escalated on the same tick.
  let escalated = 0;
  try {
    escalated = await escalateUnacknowledged(env);
  } catch (error) {
    console.error('[analysis] escalation pass failed:', error);
  }

  return { devices: considered, alerts, inferred, ecg, pruned, escalated };
}
