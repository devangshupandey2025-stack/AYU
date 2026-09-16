/**
 * Alert rate-limit smoke test.
 *
 * Run the Worker with the scheduled handler exposed and the dev auth bypass on:
 *
 *   npx wrangler dev --test-scheduled \
 *     --var ENVIRONMENT:development --var DEV_AUTH_BYPASS:true \
 *     --var RESEND_API_KEY: --var TWILIO_ACCOUNT_SID: --var TWILIO_AUTH_TOKEN: \
 *     --var TWILIO_FROM_NUMBER:
 *   node scratch/smoke_limits.mjs
 *
 * Blanking the providers is what makes this safe, and it also makes the point: the
 * durable ceiling is checked *before* the provider call, so it stops traffic that a
 * blanked or broken provider would otherwise still incur.
 *
 * Three limits exist in `worker/notifications.ts`, and they catch different failures:
 *
 *   - cooldown       per (patient, kind), 10 min, durable
 *   - in-memory      per channel, per minute, per isolate — a runaway-loop guard
 *   - hourly ceiling per channel, durable, shared by every isolate
 *
 * The hourly ceiling is the one that matters for the failure that actually happened: a
 * test harness created a dozen synthetic patients, and since the cooldown is keyed per
 * patient, each cleared it independently. This checks the ceiling refuses a send once a
 * channel's budget is spent.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const DEVICE = 'esp32_cap_probe';
const PATIENT = 'patient_cap_probe';
const CAP = 20; // the code default for email

const TMP = mkdtempSync(join(tmpdir(), 'cap-probe-'));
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
  const s = stdout.indexOf('[');
  const e = stdout.lastIndexOf(']');
  if (s === -1 || e === -1) return null;
  try {
    return JSON.parse(stdout.slice(s, e + 1));
  } catch {
    return null;
  }
}

async function apiFetch(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(`${BASE}${path}`);
    } catch (error) {
      if (error?.cause?.code !== 'ECONNRESET' || attempt >= 3) throw error;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

/** Attempts that actually reached the provider — what the ceiling is counting. */
const OUTBOUND =
  `SELECT COUNT(*) AS n FROM notification_log WHERE channel='email' AND outcome IN ('sent','failed');`;

const now = Date.now();

console.log('--- seeding ---');
d1(`
  DELETE FROM notification_log WHERE patient_id IN ('${PATIENT}', 'cap_probe');
  DELETE FROM alerts WHERE patient_id = '${PATIENT}';
  DELETE FROM sensor_readings WHERE patient_id = '${PATIENT}';
  DELETE FROM devices WHERE device_id = '${DEVICE}';
  DELETE FROM patients WHERE id = '${PATIENT}';

  INSERT INTO patients (id, display_code, created_at) VALUES ('${PATIENT}', '${PATIENT}', ${now});
  -- Quiet for an hour, so the analysis pass raises device_offline and dispatches it.
  INSERT INTO devices (device_id, kind, profile, created_at, last_seen_ms)
    VALUES ('${DEVICE}', 'esp32', 'default', ${now}, ${now - 3600000});
  INSERT INTO sensor_readings (device_id, patient_id, ts, heart_rate_bpm, source)
    VALUES ('${DEVICE}', '${PATIENT}', ${now - 3600000}, 74, 'device');

  -- Spend the email budget.
  INSERT INTO notification_log (patient_id, kind, severity, channel, outcome, ts)
  SELECT 'cap_probe', 'filler', 'medium', 'email', 'sent', ${now} - (n * 1000)
    FROM (WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n < ${CAP}) SELECT n FROM c);
`);

const before = d1(OUTBOUND)?.[0]?.results?.[0]?.n ?? -1;

console.log('--- driving a real alert through dispatchAlert ---');
check('the scheduled handler runs', (await apiFetch('/__scheduled?cron=' + encodeURIComponent('*/1 * * * *'))).status === 200);
await new Promise((r) => setTimeout(r, 5000));

const rows =
  d1(`
    SELECT outcome, COALESCE(error_message,'') AS msg, COUNT(*) AS n
      FROM notification_log
     WHERE patient_id = '${PATIENT}' AND channel = 'email'
     GROUP BY outcome, msg;
  `)?.[0]?.results ?? [];

const throttled = rows.find((r) => r.outcome === 'throttled');

check('the alert was raised and dispatched', rows.length > 0, JSON.stringify(rows));
check('email was refused rather than attempted', Boolean(throttled), throttled?.msg ?? 'no throttled row');
check(
  'the refusal names the ceiling',
  Boolean(throttled && new RegExp(`hourly ceiling of ${CAP}`).test(throttled.msg)),
  throttled?.msg ?? '',
);

const after = d1(OUTBOUND)?.[0]?.results?.[0]?.n ?? -1;
check(
  'no outbound email attempt was made once the budget was full',
  after === before && before > 0,
  `sent+failed rows: ${before} -> ${after}`,
);

/**
 * Clean up after itself.
 *
 * Not just tidiness. The ceiling counts the last hour, so the 20 seeded rows this test
 * writes would block *real* email for a full hour after it finished — a test that breaks
 * the thing it is testing. The rows are deleted before the assertions are reported so a
 * failure still cleans up.
 */
d1(`
  DELETE FROM notification_log WHERE kind = 'filler';
  DELETE FROM notification_log WHERE patient_id = '${PATIENT}';
  DELETE FROM alerts WHERE patient_id = '${PATIENT}';
  DELETE FROM sensor_readings WHERE patient_id = '${PATIENT}';
  DELETE FROM devices WHERE device_id = '${DEVICE}';
  DELETE FROM patients WHERE id = '${PATIENT}';
`);
console.log('cleaned up seeded rows');

console.log(`\n${results.length - failures}/${results.length} checks passed`);
if (failures > 0) {
  console.log('FAILURES:', results.filter((r) => !r.ok).map((r) => r.name).join(' | '));
  process.exit(1);
}
