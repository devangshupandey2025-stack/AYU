import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './env';
import ingestRoutes from './routes/ingest';
import anatomyRoutes from './routes/anatomy';
import patientRoutes from './routes/patients';
import { runAnalysisPass } from './analysis';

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

app.route('/ingest', ingestRoutes);
app.route('/api/anatomy', anatomyRoutes);
app.route('/api/patients', patientRoutes);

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
  },
};
