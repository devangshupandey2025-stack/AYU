/**
 * Wearable integration smoke test.
 *
 * Run the Worker with the scheduled handler exposed, the dev auth bypass on, and the
 * notification providers **blank**:
 *
 *   npx wrangler dev --test-scheduled \
 *     --var ENVIRONMENT:development --var DEV_AUTH_BYPASS:true \
 *     --var RESEND_API_KEY: --var TWILIO_ACCOUNT_SID: --var TWILIO_AUTH_TOKEN: \
 *     --var GOOGLE_HEALTH_CLIENT_ID:smoke-client-id \
 *     --var GOOGLE_HEALTH_BASE_URL:http://127.0.0.1:9999
 *   node scratch/smoke_wearable.mjs
 *
 * Blanking the providers matters. This test seeds a deliberately stale continuous
 * device so the offline-alert path is provably alive, and `dispatchAlert` fans a
 * medium-severity alert out to email and SMS. With `.dev.vars` supplying live Resend
 * and Twilio credentials, running this would send a real message to a real person.
 * An unconfigured channel is skipped, so blanking them makes the pass side-effect free.
 *
 * The Google endpoints are never contacted: this covers the parts that can be
 * exercised without a Google Cloud project — auth gating, single-use OAuth state,
 * retention, the alert exemption, and the report's wearable section. The provider
 * response mapping is not covered here and cannot be, which is exactly why every
 * daily row keeps the raw payload it came from.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const SECRET = process.argv[3] ?? 'local-dev-secret';
const PATIENT = 'patient_wearable';
const WEARABLE_DEVICE = `wearable_${PATIENT}`;
const STALE_DEVICE = 'esp32_wearable_stale';
const DEV_USER = 'user_smoke_wearable';

/** Populated once, so every call does not create another temp directory. */
const TMP = mkdtempSync(join(tmpdir(), 'wearable-smoke-'));
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
let seedFile = 0;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

const device = { 'x-device-secret': SECRET };
const asUser = { 'x-dev-user': DEV_USER };

async function req(method, path, { body, headers = {}, redirect = 'follow' } = {}) {
  const init = {
    method,
    redirect,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };

  /**
   * Retry connection-level failures.
   *
   * Running `wrangler d1 execute` alongside `wrangler dev` disturbs the dev server,
   * so the first request after a read is sometimes reset before it reaches the
   * Worker. That is an artefact of the harness reading D1 out of process, not
   * something the Worker does — a direct probe a moment later succeeds.
   */
  let response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(`${BASE}${path}`, init);
      break;
    } catch (error) {
      const reset = error?.cause?.code === 'ECONNRESET';
      if (!reset || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  let parsed = text;
  if (contentType.includes('json')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text.slice(0, 160);
    }
  }
  return { status: response.status, body: parsed, text, contentType };
}

/**
 * Run SQL against the local D1. Used only for seeding and for tables that have no
 * route. The SQL goes through a file rather than `--command`, because a multi-line
 * statement passed as a shell argument gets mangled on Windows.
 */
function d1(sql) {
  const file = join(TMP, `seed-${seedFile++}.sql`);
  writeFileSync(file, sql, 'utf8');

  const stdout = execFileSync(
    NPX,
    ['wrangler', 'd1', 'execute', 'cardiosentinel', '--local', '--json', '--file', `"${file}"`],
    // A .cmd shim cannot be spawned directly on Windows without a shell. The SQL
    // itself is in a file, so nothing here is exposed to shell parsing.
    { encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(stdout.slice(start, end + 1));
  } catch {
    return null;
  }
}

const HOUR = 60 * 60 * 1000;
const now = Date.now();

console.log('--- seeding ---');
const today = new Date(now).toISOString().slice(0, 10);
const yesterday = new Date(now - 24 * HOUR).toISOString().slice(0, 10);

d1(`
  DELETE FROM alerts WHERE patient_id = '${PATIENT}';
  DELETE FROM sensor_readings WHERE patient_id = '${PATIENT}';
  DELETE FROM health_daily_metrics WHERE patient_id = '${PATIENT}';
  DELETE FROM health_connections WHERE patient_id = '${PATIENT}';
  DELETE FROM devices WHERE device_id IN ('${WEARABLE_DEVICE}', '${STALE_DEVICE}');

  INSERT INTO patients (id, display_code, created_at) VALUES ('${PATIENT}', '${PATIENT}', ${now})
    ON CONFLICT (id) DO NOTHING;

  INSERT INTO devices (device_id, kind, profile, created_at, last_seen_ms)
    VALUES ('${WEARABLE_DEVICE}', 'wearable', 'google_health', ${now}, ${now});

  -- A second device, starred and stale, so the offline-alert path is provably alive.
  INSERT INTO devices (device_id, kind, profile, created_at, last_seen_ms)
    VALUES ('${STALE_DEVICE}', 'esp32', 'default', ${now}, ${now - HOUR});
  INSERT INTO device_connections (device_id, patient_id, connected_at)
    VALUES ('${STALE_DEVICE}', '${PATIENT}', ${now - 2 * HOUR});

  -- Wearable rows: one inside the normal 6 h window, one well outside it but still
  -- inside the 24 h the history endpoint can ask for.
  INSERT INTO sensor_readings (device_id, patient_id, ts, heart_rate_bpm, probe_site, source)
    VALUES ('${WEARABLE_DEVICE}', '${PATIENT}', ${now - 2 * HOUR}, 68, 'wrist', 'wearable');
  INSERT INTO sensor_readings (device_id, patient_id, ts, heart_rate_bpm, probe_site, source)
    VALUES ('${WEARABLE_DEVICE}', '${PATIENT}', ${now - 12 * HOUR}, 71, 'wrist', 'wearable');

  -- A continuous reading outside its own 6 h retention window, as the control.
  INSERT INTO sensor_readings (device_id, patient_id, ts, heart_rate_bpm, probe_site, source)
    VALUES ('${STALE_DEVICE}', '${PATIENT}', ${now - 7 * HOUR}, 80, 'finger', 'device');
  INSERT INTO sensor_readings (device_id, patient_id, ts, heart_rate_bpm, probe_site, source)
    VALUES ('${STALE_DEVICE}', '${PATIENT}', ${now - 2 * HOUR}, 78, 'finger', 'device');

  INSERT INTO health_daily_metrics (patient_id, provider, metric_date, heart_rate_resting_bpm, hrv_rmssd_ms, spo2_avg_percent, sleep_minutes_asleep, steps, active_minutes, synced_at)
    VALUES ('${PATIENT}', 'google_health', '${today}', 58, 42.5, 96.4, 407, 11245, 46, ${now});
  INSERT INTO health_daily_metrics (patient_id, provider, metric_date, heart_rate_resting_bpm, hrv_rmssd_ms, spo2_avg_percent, sleep_minutes_asleep, steps, active_minutes, synced_at)
    VALUES ('${PATIENT}', 'google_health', '${yesterday}', 61, 38.1, 95.8, 366, 8430, 31, ${now});
`);

// A state row already spent, for the replay check below.
const replayedState = 'smoke-replayed-state';
d1(`
  DELETE FROM oauth_states WHERE state = '${replayedState}';
  INSERT INTO oauth_states (state, clerk_user_id, created_at, used_at)
    VALUES ('${replayedState}', '${DEV_USER}', ${now}, ${now});
`);

console.log('--- auth gating ---');
check('GET /api/me requires a session', (await req('GET', '/api/me')).status === 401);
check(
  'GET /api/integrations requires a session',
  (await req('GET', '/api/integrations')).status === 401,
);
check(
  'GET .../connect requires a session',
  (await req('GET', '/api/integrations/google-health/connect')).status === 401,
);
check(
  'POST .../sync requires a session',
  (await req('POST', '/api/integrations/google-health/sync')).status === 401,
);
check(
  'DELETE .../google-health requires a session',
  (await req('DELETE', '/api/integrations/google-health')).status === 401,
);
check(
  'GET .../daily requires a session',
  (await req('GET', '/api/integrations/google-health/daily')).status === 401,
);

const blocked = await req('GET', '/api/me', { headers: { authorization: 'Bearer not.a.token' } });
check('a malformed bearer token is rejected', blocked.status === 401, `status ${blocked.status}`);

console.log('--- authenticated surface ---');
const me = await req('GET', '/api/me', { headers: asUser });
check(
  'GET /api/me resolves the bypass principal',
  me.status === 200 && me.body?.userId === DEV_USER,
  JSON.stringify(me.body ?? {}),
);
check(
  'a user with no connection has no patient yet, and that is not an error',
  me.body?.patientId === null && Array.isArray(me.body?.connections),
  JSON.stringify({ patientId: me.body?.patientId, connections: me.body?.connections?.length }),
);

const daily = await req('GET', '/api/integrations/google-health/daily', { headers: asUser });
check(
  'daily metrics are empty for a user with no connection',
  daily.status === 200 && Array.isArray(daily.body?.days) && daily.body.days.length === 0,
  JSON.stringify(daily.body ?? {}),
);

const connect = await req('GET', '/api/integrations/google-health/connect', { headers: asUser });
check(
  'connect is either configured with a consent URL or explicitly unconfigured',
  connect.status === 503 || (connect.status === 200 && typeof connect.body?.url === 'string'),
  `status ${connect.status}`,
);
if (connect.status === 200) {
  const url = new URL(connect.body.url);
  check(
    'consent URL requests offline access with a state',
    url.searchParams.get('access_type') === 'offline' &&
      Boolean(url.searchParams.get('state')) &&
      (url.searchParams.get('scope') ?? '').includes('googlehealth'),
    url.searchParams.get('scope') ?? 'no scope',
  );
}

console.log('--- oauth callback ---');
const unknown = await req(
  'GET',
  '/api/integrations/google-health/callback?code=x&state=never-issued',
  { redirect: 'manual' },
);
check('callback rejects an unknown state', unknown.status === 400, `status ${unknown.status}`);

const replay = await req(
  'GET',
  `/api/integrations/google-health/callback?code=x&state=${replayedState}`,
  { redirect: 'manual' },
);
check('callback rejects a replayed state', replay.status === 400, `status ${replay.status}`);

const missing = await req('GET', '/api/integrations/google-health/callback?state=abc', {
  redirect: 'manual',
});
check('callback rejects a missing code', missing.status === 400, `status ${missing.status}`);

console.log('--- retention ---');
const history = await req(`GET`, `/api/patients/${PATIENT}/history?minutes=1440`);
const samples = history.body?.samples ?? [];
const wearableSamples = samples.filter((s) => s.source === 'wearable');
check(
  'a wearable reading older than the 6 h window is still present',
  wearableSamples.length >= 2,
  `${wearableSamples.length} wearable samples in the last 24 h`,
);
check(
  'wearable rows are labelled by provenance in the history feed',
  wearableSamples.every((s) => s.source === 'wearable'),
  [...new Set(samples.map((s) => s.source))].join(', '),
);

console.log('--- cron pass ---');
const cron = await fetch(`${BASE}/__scheduled?cron=${encodeURIComponent('*/1 * * * *')}`);
check('scheduled handler runs without error', cron.status === 200, `status ${cron.status}`);
// The handler defers through ctx.waitUntil, so let the pass settle.
await new Promise((resolve) => setTimeout(resolve, 4000));

const alertCounts = d1(`
  SELECT device_id, kind, COUNT(*) AS n FROM alerts
   WHERE patient_id = '${PATIENT}' GROUP BY device_id, kind;
`);

const rows = alertCounts?.[0]?.results ?? [];
const wearableAlerts = rows.filter((row) => row.device_id === WEARABLE_DEVICE);
const staleAlerts = rows.filter((row) => row.device_id === STALE_DEVICE);

check(
  'the analysis pass raises no alert for a synced wearable device',
  wearableAlerts.length === 0,
  wearableAlerts.map((r) => `${r.kind} x${r.n}`).join(', ') || 'none',
);
check(
  'the stale continuous device still raises device_offline',
  staleAlerts.some((row) => row.kind === 'device_offline'),
  staleAlerts.map((r) => `${r.kind} x${r.n}`).join(', ') || 'none',
);

const retained = d1(`
  SELECT
    (SELECT COUNT(*) FROM sensor_readings
      WHERE patient_id = '${PATIENT}' AND source = 'wearable' AND ts < ${now - 8 * HOUR}) AS wearable_kept,
    (SELECT COUNT(*) FROM sensor_readings
      WHERE patient_id = '${PATIENT}' AND source = 'device' AND ts < ${now - 6 * HOUR}) AS device_kept;
`);

const kept = retained?.[0]?.results?.[0] ?? {};
check(
  'prune keeps wearable history and drops the expired continuous trace',
  kept.wearable_kept === 1 && kept.device_kept === 0,
  JSON.stringify(kept),
);

console.log('--- report ---');
const created = await req('POST', `/api/patients/${PATIENT}/reports`, {
  body: { kind: 'cardiac', periodDays: 30 },
});
check('report generates for a wearable patient', created.status === 201, `status ${created.status}`);

if (created.status === 201) {
  const download = await req('GET', `/api/reports/${created.body.report.id}/download`);
  const html = download.text ?? '';

  check(
    'the report carries a wearable section',
    html.includes('Wearable data') && html.includes('Daily measure'),
    `${html.length} bytes`,
  );
  check(
    'the badge distinguishes wearable from hardware data',
    html.includes('HARDWARE + WEARABLE DATA'),
    (html.match(/class="badge [^"]*">([^<]+)/) ?? [])[1] ?? 'no badge',
  );
  check(
    'provenance spells out that the source was synced',
    html.includes('Wearable (synced)'),
    '',
  );
  check(
    'the daily figures are printed per day, not only averaged',
    html.includes(yesterday) && html.includes(today),
    '',
  );
  check(
    'the report states these are aggregates rather than continuous measurements',
    html.includes('device-computed daily aggregates'),
    '',
  );
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('FAILURES:', failed.map((result) => result.name).join(' | '));
  process.exit(1);
}
