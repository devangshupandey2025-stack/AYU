/**
 * Detections client.
 *
 * Reads `/api/detections` on the Worker, which joins the deployment's
 * `anomalies` with the validator's `aiAssessments`. It is deliberately not a
 * direct Convex call: the function API lives on a different origin, and a
 * cross-origin fetch is what left the reports page stuck on "Failed to fetch".
 */

export interface DetectionAnomaly {
  _id: string;
  deviceId: string;
  patientId: string;
  sessionId?: string;
  timestamp: number;
  type: string;
  source: string;
  model: string;
  modelVersion: string;
  score: number;
  confidence: number;
  durationMs: number;
  status: string;
  clusterId?: string;
  assessmentId?: string;
  ecgScore?: number;
  heartRateScore?: number;
  spo2Score?: number;
  hrvScore?: number;
  signalQuality?: number;
  baselineDeviation?: number;
  temporalScore?: number;
  multimodalScore?: number;
}

export interface DetectionAssessment {
  _id: string;
  anomalyId: string;
  decision: string;
  severity: string;
  confidence: number;
  summary: string;
  reasoning: string;
  evidence: string[];
  signalQualityAssessment: string;
  temporalAssessment: string;
  baselineAssessment: string;
  multimodalAssessment: string;
  artifactLikelihood: number;
  recommendedAction: string;
  modelName: string;
  modelVersion: string;
  promptVersion: string;
  latencyMs?: number;
  aiUnavailable?: boolean;
  timestamp: number;
}

export interface DetectionHead {
  head: string;
  model: string;
  modelVersion: string;
  label: string | null;
  risk: number;
  scores: Record<string, number>;
  /** Set by the anomaly detector: its own verdict against its own threshold. */
  flagged?: boolean;
}

export interface Detection {
  anomaly: DetectionAnomaly;
  assessment: DetectionAssessment | null;
  /**
   * Every head that answered, from the Worker's own table.
   *
   * Null when the Worker has no record for this cluster — an older detection, or
   * a deployment where the migration has not been applied.
   */
  heads: DetectionHead[] | null;
}

export interface EcgModelScore {
  deviceId: string;
  patientId: string;
  scoredAt: number;
  signalQuality: number | null;
  windowStartedAt: number;
  windowEndedAt: number;
  verifiedBy: 'seq' | 'timestamp';
  heads: DetectionHead[];
}

export interface DemoModelFlag {
  deviceId: string;
  patientId: string;
  raisedAt: number;
  lastSeenAt: number;
  risk: number;
  signalQuality: number | null;
}

export interface DetectionsResponse {
  detections: Detection[];
  modelScores: EcgModelScore[];
  modelFlags: DemoModelFlag[];
  /** False when the Worker has no Convex deployment configured. */
  convexConfigured: boolean;
  demoMode: boolean;
  convexError?: string;
}

function isDetectionsResponse(value: unknown): value is DetectionsResponse {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as {
    detections?: unknown;
    modelScores?: unknown;
    modelFlags?: unknown;
    convexConfigured?: unknown;
    demoMode?: unknown;
    convexError?: unknown;
  };
  return (
    Array.isArray(body.detections) &&
    Array.isArray(body.modelScores) &&
    Array.isArray(body.modelFlags) &&
    typeof body.convexConfigured === 'boolean' &&
    typeof body.demoMode === 'boolean' &&
    (body.convexError === undefined || typeof body.convexError === 'string')
  );
}

export async function fetchDetections(limit = 40): Promise<DetectionsResponse> {
  const response = await fetch(`/api/detections?limit=${encodeURIComponent(limit)}`);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    const detail = typeof body?.error === 'string' ? `: ${body.error}` : '';
    throw new Error(`${response.status} ${response.statusText}${detail}`);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!isDetectionsResponse(body)) {
    throw new Error('The detections API returned an invalid response.');
  }
  return body;
}

export interface MetricRow {
  label: string;
  value: number;
  /** True for the fields our ECG models fill; false for the rule engine's. */
  fromEcgModels: boolean;
}

/**
 * Every score the row carries.
 *
 * Which of these are ours matters when reading it: `score` and `ecgScore` come
 * from the ECG models, while heart-rate, SpO2, HRV, baseline and the temporal /
 * multimodal aggregates are the rule engine's own normalised z-scores. They live
 * on different scales and must not be compared to each other.
 */
export function anomalyMetrics(anomaly: DetectionAnomaly): MetricRow[] {
  const rows: MetricRow[] = [];
  const push = (label: string, value: number | undefined, fromEcgModels: boolean) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      rows.push({ label, value, fromEcgModels });
    }
  };

  push('Overall score', anomaly.score, true);
  push('ECG', anomaly.ecgScore, true);
  push('Signal quality', anomaly.signalQuality, true);
  push('Heart rate', anomaly.heartRateScore, false);
  push('SpO2', anomaly.spo2Score, false);
  push('HRV', anomaly.hrvScore, false);
  push('Temporal', anomaly.temporalScore, false);
  push('Multimodal', anomaly.multimodalScore, false);
  push('Baseline deviation', anomaly.baselineDeviation, false);

  return rows;
}
