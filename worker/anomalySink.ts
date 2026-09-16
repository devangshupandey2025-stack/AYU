/**
 * Submit a model detection to the Convex deployment.
 *
 * This calls the **deployed** `anomalies:ingestAnomaly` mutation. It deliberately
 * does not add an HTTP route of its own: the backend running this deployment is
 * not the one in this repository — the deployment carries ~45 functions across
 * modules (`ai`, `analytics`, `anomalies`, `assessments`, `context`, `retention`)
 * that this tree does not contain, so pushing anything from here would delete
 * them.
 *
 * So the argument set below is the *deployed contract*, read from the
 * deployment's own function spec rather than from a local source file:
 *
 *   deviceId, patientId, type, score              (required)
 *   sessionId, timestamp, source, model, modelVersion,
 *   confidence, durationMs, ecgScore, heartRateScore, spo2Score,
 *   hrvScore, temporalScore, multimodalScore,
 *   baselineDeviation, signalQuality               (optional)
 *
 * There is no field for per-head scores or for the head disagreement, so those
 * stay in the worker's own alert message. Carrying them into the validator's
 * context needs an edit to the deployed `context.ts`/`anomalies.ts`, which is not
 * in this repository.
 */

import { convexMutation } from './convexApi';
import type { Env } from './env';

export interface AnomalyPayload {
  deviceId: string;
  patientId: string;
  sessionId?: string;
  type: string;
  source?: string;
  model?: string;
  modelVersion?: string;
  score: number;
  confidence?: number;
  durationMs?: number;
  ecgScore?: number;
  heartRateScore?: number;
  spo2Score?: number;
  hrvScore?: number;
  temporalScore?: number;
  multimodalScore?: number;
  baselineDeviation?: number;
  signalQuality?: number;
}

/** The Convex `clusterId` when the detection was accepted, otherwise null. */
export async function submitAnomaly(env: Env, payload: AnomalyPayload): Promise<string | null> {
  const value = await convexMutation(env, 'anomalies:ingestAnomaly', {
    ...payload,
  });
  if (value === null || typeof value !== 'object') return null;

  // The mutation returns the cluster it filed the detection under. Handing it
  // back lets the caller key its own per-head record to the exact same episode,
  // instead of guessing a match from timestamps.
  const clusterId = (value as { clusterId?: unknown }).clusterId;
  return typeof clusterId === 'string' ? clusterId : null;
}
