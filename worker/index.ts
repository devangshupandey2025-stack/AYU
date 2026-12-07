import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './env';
import { actorFrom, adminAuthorized } from './auth';
import { audit } from './db';
import { convexApiBase, convexQuery } from './convexApi';
import ingestRoutes from './routes/ingest';
import anatomyRoutes from './routes/anatomy';
import patientRoutes from './routes/patients';
import reportRoutes from './routes/reports';
import { integrationRoutes, meRoutes } from './routes/integrations';
import { alertRoutes } from './routes/alerts';
import voiceRoutes from './routes/voice';
import { runAnalysisPass } from './analysis';
import { runHealthSyncPass } from './health/sync';

// Re-exported so wrangler can resolve the Durable Object class named in wrangler.jsonc.
export { PatientSession } from './patientSession';

const DEFAULT_DEV_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173';

/** `/api/patients/:id/stream` */
const STREAM_PATH = /^\/api\/patients\/([^/]+)\/stream$/;

const app = new Hono<{ Bindings: Env }>();

/**
 * In production the API shares an origin with the SPA, so CORS is unnecessary and
 * the allow-list is empty by default. It exists for the split local-dev setup,
 * where Vite serves the app on :5173 and the Worker on :8787.
 */
app.use('/api/*', async (c, next) => {
  const configured = (c.env.ALLOWED_ORIGINS ?? DEFAULT_DEV_ORIGINS)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return cors({
    origin: (origin) => (configured.includes(origin) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['content-type', 'x-device-secret', 'authorization'],
    maxAge: 600,
  })(c, next);
});

app.use('*', async (c, next) => {
  // SAMEORIGIN, not DENY: the landing page frames legacy.html from the same origin.
  return secureHeaders({ xFrameOptions: 'SAMEORIGIN' })(c, next);
});

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    environment: c.env.ENVIRONMENT ?? 'development',
    anatomyVersion: c.env.ANATOMY_VERSION ?? null,
    time: Date.now(),
  }),
);

/**
 * Run the scheduled analysis pass now.
 *
 * The every-minute cron is the normal trigger. This exists because there is
 * otherwise no way to exercise the pass on demand: `wrangler dev
 * --test-scheduled` does not intercept `/__scheduled` in this toolchain (the
 * request falls through to the SPA) and `/cdn-cgi/handler/scheduled` answers
 * 500 — so the pass could not be run locally at all. It is equally useful after
 * a config change in production, where waiting a minute to find out whether a
 * threshold change worked is the wrong loop.
 *
 * Guarded by ADMIN_TOKEN, the same privileged credential anatomy uploads use.
 * A detection raised here can fan out to SMS and phone calls, so an
 * unauthenticated version would let anyone drive the notification path.
 */
app.post('/api/admin/analysis-pass', async (c) => {
  if (!adminAuthorized(c.req.raw, c.env)) {
    c.executionCtx.waitUntil(
      audit(c.env, actorFrom(c.req.raw), 'admin', c.req.path, 'denied', 'bad admin token'),
    );
    return c.json({ error: 'unauthorized' }, 401);
  }

  try {
    const result = await runAnalysisPass(c.env);
    console.log('[admin] analysis pass', result);
    return c.json({ ok: true, result });
  } catch (error) {
    console.error('[admin] analysis pass failed:', error);
    return c.json({ ok: false, error: 'analysis pass failed' }, 500);
  }
});

app.route('/ingest', ingestRoutes);
app.route('/api/anatomy', anatomyRoutes);

/**
 * Model detections, for the console.
 *
 * Proxied through the Worker rather than fetched from the browser directly:
 * Convex's function API is a different origin from the SPA, and a direct
 * cross-origin call is exactly what left the reports page stuck on "Failed to
 * fetch".
 *
 * Reads the deployment's own `anomalies` and `aiAssessments` and joins them, so
 * one response carries both the detection and the validator's verdict on it.
 * Every metric the row holds is returned — the eight scalar scores, the model
 * identity, and the assessment's decision, severity, reasoning and evidence.
 *
 * NOTE: unauthenticated, matching the current posture of the other /api reads.
 * Detections name patients, so this wants a session check before real use.
 */
app.get('/api/detections', async (c) => {
  const raw = Number(c.req.query('limit') ?? '');
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.round(raw), 100) : 40;
  const demoMode = c.env.ECG_SCORE_DEMO_MODE === 'true';
  const convexConfigured = convexApiBase(c.env) !== null;

  let modelScores: Array<{
    deviceId: string;
    patientId: string;
    scoredAt: number;
    signalQuality: number | null;
    windowStartedAt: number;
    windowEndedAt: number;
    verifiedBy: string;
    heads: unknown[];
  }> = [];
  let modelFlags: Array<{
    deviceId: string;
    patientId: string;
    raisedAt: number;
    lastSeenAt: number;
    risk: number;
    signalQuality: number | null;
  }> = [];
  if (c.env.ECG_SCORE_DEMO_MODE === 'true') {
    try {
      const rows = await c.env.DB.prepare(
        `SELECT device_id, patient_id, scored_at, signal_quality,
                window_started_at, window_ended_at, verified_by, heads
         FROM ecg_model_scores ORDER BY scored_at DESC LIMIT ?1`,
      )
        .bind(limit)
        .all<{
          device_id: string;
          patient_id: string;
          scored_at: number;
          signal_quality: number | null;
          window_started_at: number;
          window_ended_at: number;
          verified_by: string;
          heads: string;
        }>();

      modelScores = (rows.results ?? []).flatMap((row) => {
        try {
          const heads: unknown = JSON.parse(row.heads);
          if (!Array.isArray(heads)) throw new Error('heads is not an array');
          return [{
            deviceId: row.device_id,
            patientId: row.patient_id,
            scoredAt: row.scored_at,
            signalQuality: row.signal_quality,
            windowStartedAt: row.window_started_at,
            windowEndedAt: row.window_ended_at,
            verifiedBy: row.verified_by,
            heads,
          }];
        } catch (error) {
          console.error(`[detections] unreadable demo scores for ${row.device_id}:`, error);
          return [];
        }
      });

      const flags = await c.env.DB.prepare(
        `SELECT device_id, patient_id, raised_at, last_seen_at, risk, signal_quality
         FROM ecg_demo_flags
         WHERE last_seen_at >= ?1
         ORDER BY last_seen_at DESC LIMIT ?2`,
      )
        .bind(Date.now() - 5 * 60 * 1000, limit)
        .all<{
          device_id: string;
          patient_id: string;
          raised_at: number;
          last_seen_at: number;
          risk: number;
          signal_quality: number | null;
        }>();
      modelFlags = (flags.results ?? []).map((flag) => ({
        deviceId: flag.device_id,
        patientId: flag.patient_id,
        raisedAt: flag.raised_at,
        lastSeenAt: flag.last_seen_at,
        risk: flag.risk,
        signalQuality: flag.signal_quality,
      }));
    } catch (error) {
      console.error(
        '[detections] demo model scores unavailable:',
        error instanceof Error ? error.message : error,
      );
      return c.json({ error: 'Local model-score storage is unavailable; apply Worker D1 migrations.' }, 502);
    }
  }

  let anomalies: unknown[] = [];
  let assessments: unknown[] = [];
  let convexError: string | undefined;

  if (convexConfigured && !demoMode) {
    const [anomalyResult, assessmentResult] = await Promise.all([
      convexQuery(c.env, 'anomalies:listRecentAnomalies', { limit }),
      convexQuery(c.env, 'assessments:listRecent', { limit }),
    ]);

    if (!Array.isArray(anomalyResult) || !Array.isArray(assessmentResult)) {
      if (modelScores.length === 0) {
        return c.json({ error: 'Could not read detections from Convex.' }, 502);
      }
      convexError = 'Convex detections are unavailable; showing local demo model scores only.';
    } else {
      anomalies = anomalyResult;
      assessments = assessmentResult;
    }
  }

  const byAnomaly = new Map<string, unknown>();
  for (const assessment of assessments) {
    const id = (assessment as { anomalyId?: unknown }).anomalyId;
    if (typeof id === 'string') byAnomaly.set(id, assessment);
  }

  /**
   * The per-head breakdown, which Convex has nowhere to store.
   *
   * `anomalies` carries one score per concept and no per-head field, and that
   * schema cannot be changed from this repository. So the Worker keeps the
   * breakdown in its own D1 table, keyed by the `clusterId` the ingest mutation
   * returned, and it is joined here. Best-effort: a missing table (migration not
   * applied) degrades to "no breakdown" rather than failing the whole page.
   */
  const headsByCluster = new Map<string, unknown>();
  try {
    const rows = await c.env.DB.prepare(
      `SELECT cluster_id, heads FROM ecg_detections ORDER BY created_at DESC LIMIT ?1`,
    )
      .bind(limit)
      .all<{ cluster_id: string; heads: string }>();

    for (const row of rows.results ?? []) {
      try {
        headsByCluster.set(row.cluster_id, JSON.parse(row.heads));
      } catch {
        console.error(`[detections] unreadable head detail for ${row.cluster_id}`);
      }
    }
  } catch (error) {
    console.error(
      '[detections] per-head detail unavailable:',
      error instanceof Error ? error.message : error,
    );
  }

  const detections = anomalies.map((anomaly) => {
    const record = anomaly as { _id?: unknown; clusterId?: unknown };
    const assessment =
      typeof record._id === 'string' ? (byAnomaly.get(record._id) ?? null) : null;
    const heads =
      typeof record.clusterId === 'string'
        ? (headsByCluster.get(record.clusterId) ?? null)
        : null;
    return { anomaly, assessment, heads };
  });

  return c.json({
    detections,
    modelScores,
    modelFlags,
    convexConfigured,
    demoMode,
    ...(convexError ? { convexError } : {}),
  });
});

app.route('/api/patients', patientRoutes);
// Mounted at /api (not /api/patients): it serves both the patient-scoped
// generation route and the standalone /api/reports/:id address.
app.route('/api', reportRoutes);
// Per-user surface. Both require a verified Clerk session, except the OAuth
// callback, which authenticates on a single-use state row instead.
app.route('/api/me', meRoutes);
app.route('/api/integrations', integrationRoutes);
// Alert-channel diagnostics and test sends. Clerk-gated: the responses disclose which
// providers are configured, and a test can place a real phone call.
app.route('/api/alerts', alertRoutes);
/**
 * Voice webhooks. Deliberately unauthenticated: Twilio fetches the TwiML and posts
 * the keypad result with no Clerk session and no device secret. The signed token in
 * the path is the credential — it names one alert and expires.
 */
app.route('/api/voice', voiceRoutes);

/**
 * Unknown API paths must 404 rather than fall through to the SPA fallback.
 * Serving index.html with a 200 would make a mistyped fetch look like success and
 * then fail while parsing HTML as JSON.
 */
app.notFound(async (c) => {
  const url = new URL(c.req.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ingest/')) {
    return c.json({ error: `no route for ${c.req.method} ${url.pathname}` }, 404);
  }

  const response = await c.env.ASSETS.fetch(c.req.raw);

  // Responses from the assets binding carry immutable headers, and the security
  // middleware above writes to them. Rebuild the response over a mutable header
  // set, preserving status and body.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
});

app.onError((error, c) => {
  const url = new URL(c.req.url);
  // Always logged server-side. Never returned: error text can disclose schema and
  // internal structure, and the detail is available in the `wrangler dev` terminal.
  console.error(`[worker] ${c.req.method} ${url.pathname} failed:`, error);
  return c.json({ error: 'internal error' }, 500);
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const match = STREAM_PATH.exec(url.pathname);
    const upgrade = request.headers.get('upgrade');

    /**
     * WebSocket upgrades are handled before Hono.
     *
     * A 101 response must not be passed through middleware that post-processes
     * headers — the handshake requires exact headers, and mutating a 101 is not
     * permitted. Resolving the Durable Object directly keeps it untouched.
     */
    if (match && upgrade?.toLowerCase() === 'websocket') {
      const patientId = decodeURIComponent(match[1]);
      const stub = env.PATIENT_SESSION.get(env.PATIENT_SESSION.idFromName(patientId));
      return stub.fetch('https://patient-session/stream', request);
    }

    return app.fetch(request, env, ctx);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      runAnalysisPass(env)
        .then((result) => console.log('[cron] analysis pass', result))
        .catch((error) => console.error('[cron] analysis pass failed:', error)),
    );

    /**
     * The wearable sync shares this cron but gates itself to one pull per
     * connection per 15 minutes, so the every-minute trigger costs a single query
     * on most passes. It runs separately from the analysis pass so a provider
     * outage cannot hold up alerting.
     */
    ctx.waitUntil(
      runHealthSyncPass(env)
        .then((result) => console.log('[cron] health sync pass', result))
        .catch((error) => console.error('[cron] health sync pass failed:', error)),
    );
  },
};
