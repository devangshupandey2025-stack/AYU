/**
 * Voice acknowledgement and escalation smoke test.
 *
 * Run the Worker with the scheduled handler exposed, the dev auth bypass on, and the
 * notification providers blank:
 *
 *   npx wrangler dev --test-scheduled \
 *     --var ENVIRONMENT:development --var DEV_AUTH_BYPASS:true \
 *     --var RESEND_API_KEY: --var TWILIO_ACCOUNT_SID: --var TWILIO_AUTH_TOKEN: \
 *     --var TWILIO_FROM_NUMBER:
 *   node scratch/smoke_voice.mjs
 *
 * Blanking the providers is not optional. This test drives a high-severity alert to
 * the point of escalation, and escalation fans out to email, SMS and a phone call.
 * With `.dev.vars` supplying live Resend and Twilio credentials, running it would
 * contact a real person about a patient who does not exist.
 *
 * `TOKEN_ENCRYPTION_KEY` must be set, because the webhook tokens are signed with a
 * key derived from it. The value in `.dev.vars` is mirrored here so the test can
 * produce a valid signature; change one and you must change the other.
 */

import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const ROOT_KEY = process.argv[3] ?? '8fJ2mQvT3xLpR7dNwYzKcVhB6sAqE1uG0iXoMnPbD4k=';

const ACKED_ALERT = 900001;
const SILENT_ALERT = 900002;
const PATIENT = 'patient_voice_smoke';

const TMP = mkdtempSync(join(tmpdir(), 'voice-smoke-'));
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
let seedFile = 0;

const results = [];
let failures = 0;

function check(name, ok, detail) {
  if (!ok) failures++;
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

function d1(sql) {
  const file = join(TMP, `seed-${seedFile++}.sql`);
  writeFileSync(file, sql, 'utf8');
  const stdout = execFileSync(
    NPX,
    ['wrangler', 'd1', 'execute', 'cardiosentinel', '--local', '--json', '--file', `"${file}"`],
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

/** Mirrors worker/voiceToken.ts — derive a labelled subkey, then HMAC the payload. */
const subkey = createHmac('sha256', Buffer.from(ROOT_KEY, 'base64'))
  .update('occlusense:voice-token:v1')
  .digest();

function sign(alertId, ttlMs = 3_600_000) {
  const payload = Buffer.from(
    JSON.stringify({ alertId, exp: Date.now() + ttlMs }),
  ).toString('base64url');
  return `${payload}.${createHmac('sha256', subkey).update(payload).digest('base64url')}`;
}

/**
 * Fetch with a retry on connection-level failures.
 *
 * Reading D1 spawns a second `wrangler` process, which disturbs the dev server, so
 * the first request after a read is sometimes reset before it reaches the Worker.
 * That is an artefact of the harness reading D1 out of process, not Worker behaviour.
 */
async function apiFetch(path, init) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(`${BASE}${path}`, init);
    } catch (error) {
      if (error?.cause?.code !== 'ECONNRESET' || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

async function get(path) {
  const r = await apiFetch(path);
  return { status: r.status, text: await r.text() };
}

async function postForm(path, fields) {
  const r = await apiFetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: r.status, text: await r.text() };
}

console.log('--- seeding ---');
const now = Date.now();
d1(`
  DELETE FROM notification_log WHERE patient_id = '${PATIENT}';
  DELETE FROM alerts WHERE id IN (${ACKED_ALERT}, ${SILENT_ALERT});

  INSERT INTO alerts (id, device_id, patient_id, kind, severity, message, value, baseline, z_score, ts, resolved, call_attempts)
    VALUES (${ACKED_ALERT}, 'esp32_voice_smoke', '${PATIENT}', 'heart_rate_deviation', 'high',
            'Heart rate 88 vs baseline 62', 88, 62, 3.1, ${now - 600000}, 0, 0);
  INSERT INTO alerts (id, device_id, patient_id, kind, severity, message, value, baseline, z_score, ts, resolved, call_attempts)
    VALUES (${SILENT_ALERT}, 'esp32_voice_smoke', '${PATIENT}', 'heart_rate_deviation', 'high',
            'Heart rate 91 vs baseline 62', 91, 62, 3.4, ${now - 600000}, 0, 0);
`);

console.log('--- call script ---');
const token = sign(ACKED_ALERT);
const script = await get(`/api/voice/${token}`);
check('the webhook is reachable without a session', script.status === 200, `status ${script.status}`);
check('it gathers a single keypress', script.text.includes('<Gather numDigits="1"'));
check('silence still posts back, so one route handles both outcomes', script.text.includes('actionOnEmptyResult="true"'));
check(
  'no <Say> carries the voice attribute — refused on a trial account',
  !/<Say[^>]+voice=/.test(script.text),
);

console.log('--- acknowledgement stops escalation ---');
const ack = await postForm(`/api/voice/${token}/ack`, { Digits: '1', From: '+919831210329' });
check('pressing 1 acknowledges', ack.status === 200 && ack.text.includes('acknowledged'));
check('a second call is not asked again', (await get(`/api/voice/${token}`)).text.includes('already been acknowledged'));

console.log('--- silence does not ---');
const silent = await postForm(`/api/voice/${sign(SILENT_ALERT)}/ack`, {});
check('an empty result is not an acknowledgement', silent.text.includes('<Redirect'));
check('the repeat prompt asks again', (await get(`/api/voice/${sign(SILENT_ALERT)}?again=1`)).text.includes('No response received'));

console.log('--- status callback ---');
const status = await postForm(`/api/voice/status/${sign(SILENT_ALERT)}`, {
  CallStatus: 'completed',
  CallSid: 'CA_smoke_test_1234',
});
check('Twilio status is accepted', status.status === 200);

console.log('--- token security ---');
check('a tampered signature is rejected', (await get(`/api/voice/${sign(ACKED_ALERT).replace(/.$/, 'X')}`)).text.includes('no longer valid'));
check('an expired token is rejected', (await get(`/api/voice/${sign(SILENT_ALERT, -1000)}`)).text.includes('no longer valid'));
check('a missing token is rejected', (await get('/api/voice/nonsense')).text.includes('no longer valid'));

const forged = Buffer.from(JSON.stringify({ alertId: SILENT_ALERT, exp: Date.now() + 3600_000 })).toString('base64url');
check(
  'a payload re-signed with a different body is rejected',
  (await get(`/api/voice/${forged}.${sign(ACKED_ALERT).split('.')[1]}`)).text.includes('no longer valid'),
);

console.log('--- escalation pass ---');
const runCron = async () => {
  const response = await apiFetch(`/__scheduled?cron=${encodeURIComponent('*/1 * * * *')}`);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  return response.status;
};

check('the scheduled handler runs', (await runCron()) === 200);

const state = d1(`
  SELECT
    (SELECT acknowledged_at IS NOT NULL FROM alerts WHERE id = ${ACKED_ALERT}) AS acked_acked,
    (SELECT escalated_at IS NOT NULL FROM alerts WHERE id = ${ACKED_ALERT}) AS acked_escalated,
    (SELECT escalated_at IS NOT NULL FROM alerts WHERE id = ${SILENT_ALERT}) AS silent_escalated,
    (SELECT call_attempts FROM alerts WHERE id = ${SILENT_ALERT}) AS silent_attempts,
    (SELECT COUNT(*) FROM notification_log
      WHERE patient_id = '${PATIENT}' AND kind = 'heart_rate_deviation_unacknowledged') AS escalations;
`);

const row = state?.[0]?.results?.[0] ?? {};
check('the acknowledged alert is never escalated', row.acked_escalated === 0, JSON.stringify(row));
check('the silent alert is escalated', row.silent_escalated === 1);
check('escalation fans out to every channel', row.escalations === 3, `rows ${row.escalations}`);
check(
  'the silent call recorded a repeat attempt',
  row.silent_attempts === 1,
  `attempts ${row.silent_attempts}`,
);

await runCron();
const after = d1(`
  SELECT COUNT(*) AS n FROM notification_log
   WHERE patient_id = '${PATIENT}' AND kind = 'heart_rate_deviation_unacknowledged';
`);
check(
  'a second pass does not escalate the same alert again',
  (after?.[0]?.results?.[0]?.n ?? -1) === 3,
  `rows ${after?.[0]?.results?.[0]?.n}`,
);

console.log(`\n${results.length - failures}/${results.length} checks passed`);
if (failures > 0) {
  console.log('FAILURES:', results.filter((r) => !r.ok).map((r) => r.name).join(' | '));
  process.exit(1);
}
