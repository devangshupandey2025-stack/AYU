/**
 * Client for the local model services.
 *
 * Three rules, all of which matter more than they look:
 *
 *  - every call is bounded by a timeout,
 *  - every failure returns `null` rather than throwing, and
 *  - the heads are never blended.
 *
 * A model service being down, slow, or returning nonsense must never fail an
 * analysis pass. The rule-based alerts still have to run, and the pass runs on a
 * cron that cannot afford to be blocked by a wedged HTTP connection.
 *
 * On not blending: the CNN reads the raw waveform, the GBM reads engineered
 * features. They are different models making related-but-not-identical claims,
 * and they disagree in ways worth keeping — on a paced record the CNN ranked
 * Paced seventh at 0.350 while the GBM caught it at 0.588. A single averaged
 * score would delete the only evidence that record produced.
 */

import type { Env } from '../env';

const DEFAULT_TIMEOUT_MS = 1500;
const MANIFEST_TTL_MS = 5 * 60 * 1000;

/**
 * Used only when /manifest cannot be reached. Kept deliberately narrow: these
 * are the targets with a defensible operating point, and the same list the
 * services report.
 */
const FALLBACK_SHIPPED = ['STEMI', 'OMI', 'Paced', 'VF_VT', 'AMI'];

export type EcgHead = 'cnn' | 'gbm' | 'anomaly';

/** Which env var holds each head's base URL. */
export const HEAD_URL: Record<EcgHead, keyof Env> = {
  cnn: 'ECG_MODEL_URL',
  gbm: 'GBM_MODEL_URL',
  anomaly: 'ANOMALY_MODEL_URL',
};

/** The twelve leads the territory model was trained on. All of them, or nothing. */
export const REGION_LEADS = [
  'I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6',
] as const;

export interface HeadScore {
  head: string;
  model: string;
  modelVersion: string;
  label: string | null;
  risk: number;
  scores: Record<string, number>;
  /**
   * The head's own verdict against its own threshold.
   *
   * Only the anomaly detector sets this. Its threshold (0.0936) is a different
   * kind of number from the detection heads' operating points — it separates
   * "abnormal strip" from "normal strip", not "this pathology" from "not this
   * pathology" — so it must not be compared against `ECG_ESCALATE_THRESHOLD`.
   */
  flagged?: boolean;
}

export interface OperatingPoint {
  auprc: number | null;
  sensAtSpec90: number | null;
  prevalence: number | null;
}

export interface ModelManifest {
  shippedTargets: string[];
  operatingPoints: Record<string, OperatingPoint>;
}

export interface RegionPrediction {
  primary: string;
  display: string;
  confidence: number;
  margin: number;
  probabilities: Record<string, number>;
  meshLabels: string[];
  color: string;
  lowConfidence: boolean;
}

let manifestCache: { at: number; url: string; value: ModelManifest } | null = null;

function durationMs(env: Env, key: keyof Env, fallback: number): number {
  const raw = env[key];
  const parsed = typeof raw === 'string' ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function numOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function baseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  return raw.replace(/\/+$/, '');
}

function isLoopbackUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Auth header for a model service, when one is configured.
 *
 * Empty by default, because the services run open unless `MODEL_SECRET` is set on
 * them. Sending it whenever the Worker has it avoids the trap where a
 * secret-protected service 401s every call and the pipeline simply looks quiet.
 */
function modelAuth(env: Env): Record<string, string> {
  return env.MODEL_SECRET ? { authorization: `Bearer ${env.MODEL_SECRET}` } : {};
}

async function fetchJson(url: string, init: RequestInit, ms: number): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    // Timeout, DNS failure, connection refused, malformed JSON — all the same
    // to the caller: no score this pass.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toScores(raw: unknown): Record<string, number> {
  const scores: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const [label, value] of Object.entries(raw as Record<string, unknown>)) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) scores[label] = parsed;
    }
  }
  return scores;
}

/**
 * The measured operating points, read from the service rather than hardcoded,
 * so the numbers travel with the weights they describe.
 */
export async function loadModelManifest(env: Env): Promise<ModelManifest | null> {
  const base = baseUrl(env.ECG_MODEL_URL);
  if (!base) return null;

  const now = Date.now();
  if (manifestCache && manifestCache.url === base && now - manifestCache.at < MANIFEST_TTL_MS) {
    return manifestCache.value;
  }

  const body = await fetchJson(
    `${base}/manifest`,
    { method: 'GET', headers: modelAuth(env) },
    durationMs(env, 'ECG_MODEL_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
  );
  if (!body || typeof body !== 'object') return null;

  const operatingPoints: Record<string, OperatingPoint> = {};
  const rawPoints = (body as Record<string, unknown>).operating_points;
  if (rawPoints && typeof rawPoints === 'object') {
    for (const [target, metrics] of Object.entries(rawPoints as Record<string, any>)) {
      operatingPoints[target] = {
        auprc: numOrNull(metrics?.auprc),
        sensAtSpec90: numOrNull(metrics?.sens_at_spec90),
        prevalence: numOrNull(metrics?.prevalence),
      };
    }
  }

  const shipped = (body as Record<string, unknown>).shipped_targets;
  const value: ModelManifest = {
    shippedTargets:
      Array.isArray(shipped) && shipped.every((t) => typeof t === 'string')
        ? (shipped as string[])
        : FALLBACK_SHIPPED,
    operatingPoints,
  };

  manifestCache = { at: now, url: base, value };
  return value;
}

/** Score one head over a 2500-sample window. Null on any failure or implausible value. */
export async function scoreHead(
  env: Env,
  head: EcgHead,
  samples: number[],
): Promise<HeadScore | null> {
  const base = baseUrl(env[HEAD_URL[head]] as string | undefined);
  if (!base) return null;

  const body = await fetchJson(
    `${base}/predict`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...modelAuth(env) },
      body: JSON.stringify({ samples }),
    },
    durationMs(env, 'ECG_MODEL_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
  );
  if (!body || typeof body !== 'object') return null;

  const risk = Number((body as Record<string, unknown>).risk);
  // A score outside [0,1] is a broken service, not a finding. Refuse it rather
  // than storing something the alert table and the console cannot render.
  if (!Number.isFinite(risk) || risk < 0 || risk > 1) return null;

  const record = body as Record<string, unknown>;
  return {
    head: typeof record.service === 'string' ? record.service : head,
    model: typeof record.model === 'string' ? record.model : 'unknown',
    modelVersion: typeof record.modelVersion === 'string' ? record.modelVersion : 'unknown',
    label: typeof record.label === 'string' ? record.label : null,
    risk,
    scores: toScores(record.scores),
    ...(typeof record.flagged === 'boolean' ? { flagged: record.flagged } : {}),
  };
}

/**
 * Score every configured head concurrently.
 *
 * Concurrently because the pass is on a schedule: three sequential 1.5 s
 * timeouts would be a 4.5 s worst case for no benefit. Each head fails
 * independently — one service down still yields the others' scores.
 */
export async function scoreHeads(
  env: Env,
  samples: number[],
): Promise<{
  cnn: HeadScore | null;
  gbm: HeadScore | null;
  anomaly: HeadScore | null;
}> {
  if (env.ECG_SCORE_DEMO_MODE === 'true') {
    const gbmRequest =
      env.ECG_SCORE_DEMO_GBM === 'true' && isLoopbackUrl(env.GBM_MODEL_URL)
        ? scoreHead(env, 'gbm', samples)
        : Promise.resolve(null);
    const [gbm, anomaly] = await Promise.all([
      gbmRequest,
      scoreHead(env, 'anomaly', samples),
    ]);
    return {
      cnn: null,
      gbm,
      anomaly,
    };
  }

  const [cnn, gbm, anomaly] = await Promise.all([
    scoreHead(env, 'cnn', samples),
    scoreHead(env, 'gbm', samples),
    scoreHead(env, 'anomaly', samples),
  ]);
  return { cnn, gbm, anomaly };
}

/**
 * Culprit territory, from all twelve leads.
 *
 * Returns null when any required lead is missing, and that is deliberate rather
 * than defensive. Reconstructing twelve leads from one is a deterministic
 * function of that lead, so it cannot add information about which artery is
 * occluded — the "region" it produced would be invented anatomy. The service
 * answers 422 in the same case; this mirrors that locally so a caller cannot
 * accidentally treat a partial payload as a region.
 */
export async function predictRegion(
  env: Env,
  leads: Partial<Record<string, number[]>>,
): Promise<RegionPrediction | null> {
  const base = baseUrl(env.REGION_MODEL_URL);
  if (!base) return null;

  const missing = REGION_LEADS.filter((lead) => !leads[lead] || leads[lead]!.length === 0);
  if (missing.length > 0) return null;

  const body = await fetchJson(
    `${base}/predict/region`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...modelAuth(env) },
      body: JSON.stringify({ leads }),
    },
    durationMs(env, 'ECG_MODEL_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
  );
  if (!body || typeof body !== 'object') return null;

  const region = (body as Record<string, unknown>).region;
  if (!region || typeof region !== 'object') return null;

  const record = region as Record<string, unknown>;
  const primary = typeof record.primary === 'string' ? record.primary : null;
  const confidence = Number(record.confidence);
  if (primary === null || !Number.isFinite(confidence)) return null;

  return {
    primary,
    display: typeof record.display === 'string' ? record.display : primary,
    confidence,
    margin: Number.isFinite(Number(record.margin)) ? Number(record.margin) : 0,
    probabilities: toScores(record.probabilities),
    meshLabels: Array.isArray(record.mesh_labels)
      ? record.mesh_labels.filter((label): label is string => typeof label === 'string')
      : [],
    color: typeof record.color === 'string' ? record.color : '#888888',
    lowConfidence: record.low_confidence === true,
  };
}
