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

  /**
   * Local model services (FastAPI, run under `model/deploy/*`).
   *
   * Unset disables scoring for that head. That default is deliberate: a
   * deployment that has not been pointed at a model must not behave as though it
   * has one, and a missing URL should be a quiet no-op rather than a per-pass
   * connection error.
   */
  ECG_MODEL_URL?: string;
  GBM_MODEL_URL?: string;
  REGION_MODEL_URL?: string;
  /**
   * The single-lead anomaly detector (tCNN, ONNX). A different job from the other
   * two: it says only whether a strip is abnormal, in 5-second windows with its
   * own threshold, and that threshold must never be compared against
   * `ECG_ESCALATE_THRESHOLD` — the two count different things.
   */
  ANOMALY_MODEL_URL?: string;
  /**
   * Local-only mode: score ECG for the demo console and skip alert/notification
   * work. The optional GBM demo head is separately opt-in and must use localhost.
   */
  ECG_SCORE_DEMO_MODE?: string;
  /** Opt in to single-lead GBM scores in local demo mode; requires a loopback URL. */
  ECG_SCORE_DEMO_GBM?: string;
  /**
   * Bearer token for the model services, when they are configured to require one.
   *
   * The services run open unless `MODEL_SECRET` is set on them. If it is set and
   * the Worker does not send it, every call returns 401 — and because the client
   * treats any failure as "no score this pass", the pipeline would look quiet
   * rather than broken. Sending it whenever it is configured removes that trap.
   */
  MODEL_SECRET?: string;
  /**
   * Probability above which a detection raises an alert.
   *
   * This is a starting point, not a calibrated operating point. The measured
   * sens@sens columns in the model manifest are the honest numbers; a threshold
   * has to be chosen against clinical cost, and this one is deliberately
   * conservative because the models have never been evaluated on this device's
   * own recordings.
   */
  ECG_ESCALATE_THRESHOLD?: string;
  /**
   * How long a detection holds an episode open before the pass is allowed to
   * resolve it. Without this, a score oscillating around the threshold resolves
   * and re-raises on consecutive minutes, and each raise is a notification.
   */
  ECG_EPISODE_HOLD_MS?: string;
  /**
   * Minimum device-reported ECG signal quality (0..1) before the anomaly
   * detector may raise anything. Below this the flag is logged and dropped: a
   * noisy strip cannot support "something is abnormal".
   */
  ECG_QUALITY_FLOOR?: string;
  /**
   * Whether the anomaly detector may raise an alert on its own. Off unless set
   * to "true".
   *
   * Off by default on measured evidence, not caution: swept against MIT-BIH -
   * the model's own training distribution - no threshold gets the record-level
   * false-alarm rate below 11%, and the sweep only reaches even that by giving up
   * two thirds of the detections. The head still scores and its score is still
   * recorded; it just does not page anyone, because an alarm that fires on most
   * clean recordings is one people learn to ignore.
   */
  ECG_ANOMALY_HEAD_ALERTS?: string;
  /** Per-call timeout for a model service. */
  ECG_MODEL_TIMEOUT_MS?: string;

  /**
   * Convex deployment, so a model detection can be mirrored where the console
   * and the validator can see it. Unset disables the mirror: detections are still
   * raised locally, they just never reach a person.
   */
  CONVEX_SITE_URL?: string;
  /**
   * The secret Convex expects on its `/ingest/*` actions (its `INGEST_SECRET`).
   *
   * Deliberately separate from `DEVICE_SECRET`: they authenticate against two
   * different systems, and sharing one value would mean a leak in either place
   * authenticates against both.
   */
  CONVEX_INGEST_SECRET?: string;

  // Google Health API. Non-secret halves of the OAuth client; the client secret
  // is a Worker secret below.
  GOOGLE_HEALTH_CLIENT_ID?: string;
  GOOGLE_HEALTH_REDIRECT_URI?: string;
  /** Overridable so the smoke test can point the provider module at a local stub. */
  GOOGLE_HEALTH_BASE_URL?: string;

  // Clerk identity. The JWKS URL is fetched and cached to verify session tokens
  // locally, so no per-request round trip and no secret key is needed.
  CLERK_ISSUER?: string;
  CLERK_JWKS_URL?: string;
  /**
   * Development-only escape hatch that trusts an `x-dev-user` header instead of a
   * signed token. It only takes effect when ENVIRONMENT is also 'development', so
   * the default in wrangler.jsonc is 'false' and production cannot enable it by
   * omission.
   */
  DEV_AUTH_BYPASS?: string;

  // Secrets
  DEVICE_SECRET?: string;
  ADMIN_TOKEN?: string;
  GOOGLE_HEALTH_CLIENT_SECRET?: string;
  /** base64-encoded 32-byte AES-GCM key. */
  TOKEN_ENCRYPTION_KEY?: string;

  // Notification providers. All optional: an unconfigured channel is skipped
  // rather than treated as an error, so the pipeline runs before the accounts exist.
  RESEND_API_KEY?: string;
  ALERT_EMAIL_FROM?: string;
  ALERT_EMAIL_TO?: string;

  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM_NUMBER?: string;
  ALERT_SMS_TO?: string;
  ALERT_CALL_TO?: string;
  /**
   * Optional second contact. When set, an unacknowledged high-severity alert is sent
   * here as well; when unset, escalation falls back to the primary destinations,
   * which is still better than silence.
   */
  ALERT_ESCALATE_TO?: string;
  /** Milliseconds an alert may go unacknowledged before escalating. Minimum 60000. */
  ESCALATE_AFTER_MS?: string;

  /**
   * Per-channel ceiling on outbound provider calls per hour, counted durably from
   * `notification_log` so every isolate shares it. Defaults are 20 email, 10 sms and
   * 4 call. Set to `0` to silence a channel outright — the intended way to stop one
   * without deleting its credentials, so it can be switched back on with one change.
   */
  ALERT_EMAIL_HOURLY_CAP?: string;
  ALERT_SMS_HOURLY_CAP?: string;
  ALERT_CALL_HOURLY_CAP?: string;

  /**
   * Public origin of this Worker. Twilio fetches the call's TwiML from it and posts
   * the keypad result back, so without one the call channel is one-shot.
   */
  PUBLIC_BASE_URL?: string;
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
