/**
 * Worker bindings.
 *
 * Secrets are never read from source. They are provided as Worker secrets:
 *   wrangler secret put DEVICE_SECRET   — hardware ingest credential
 *   wrangler secret put ADMIN_TOKEN     — anatomy asset upload credential
 *
 * Locally they come from `.dev.vars`, which is git-ignored.
 */
export interface Env {
  // Storage
  DB: D1Database;
  ANATOMY: R2Bucket;
  ASSETS: Fetcher;

  // Real-time coordination
  PATIENT_SESSION: DurableObjectNamespace;

  // Configuration (non-secret)
  ENVIRONMENT?: string;
  ANATOMY_VERSION?: string;
  MAX_ECG_SAMPLES?: string;
  /** Comma-separated browser origins allowed to call /api/*. Empty in production. */
  ALLOWED_ORIGINS?: string;

  // Secrets
  DEVICE_SECRET?: string;
  ADMIN_TOKEN?: string;
}

/** Live state mirrored from the patient Durable Object. */
export interface LiveState {
  patientId: string;
  deviceId: string;
  sessionId?: string;
  online: boolean;
  lastSeenMs: number;
  heartRateBpm?: number;
  rrMs?: number;
  spo2Percent?: number;
  systolicMmHg?: number;
  diastolicMmHg?: number;
  perfusionIndex?: number;
  ppgAmplitude?: number;
  pulseTransitMs?: number;
  bloodFlowMlMin?: number;
  ecgSqi?: number;
  ppgSqi?: number;
  probeSite?: string;
  beatSeq?: number;
  lastBeatMs?: number;
  updatedAt: number;
}
