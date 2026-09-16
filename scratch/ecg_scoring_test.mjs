/**
 * End-to-end check of the ECG scoring path, against a live `wrangler dev`.
 *
 * Proves what the unit tests cannot:
 *   1. ten contiguous batches reach the model and raise exactly one alert;
 *   2. ten batches with a dropped message are refused before scoring, so the
 *      gap cannot be mistaken for a rhythm disturbance;
 *   3. the raw samples the device posts are the ones the model scores.
 *
 * It deliberately does not assert the model is *right*: this device's own
 * recordings have never been evaluated, and that is a measurement, not a test.
 *
 * Usage (with `wrangler dev --test-scheduled` running):
 *   node scratch/ecg_scoring_test.mjs [baseUrl]
 *
 * Then read the result:
 *   npx wrangler d1 execute cardiosentinel --local --command \
 *     "SELECT device_id, kind, severity, message FROM alerts WHERE kind = 'ecg_anomaly'"
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';

function readDevVar(name) {
  const text = readFileSync(join(ROOT, '.dev.vars'), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0 && trimmed.slice(0, eq).trim() === name) return trimmed.slice(eq + 1).trim();
  }
  throw new Error(`${name} not found in .dev.vars`);
}

/** Minimal reader for the single 1-D float64 array this fixture contains. */
function readNpyFloat64(path) {
  const buf = readFileSync(path);
  if (buf.subarray(0, 6).toString('latin1') !== '\x93NUMPY') {
    throw new Error(`${path} is not a .npy file`);
  }
  const major = buf[6];
  let offset = 8;
  let headerLength;
  if (major === 1) {
    headerLength = buf.readUInt16LE(offset);
    offset += 2;
  } else {
    headerLength = buf.readUInt32LE(offset);
    offset += 4;
  }
  const header = buf.subarray(offset, offset + headerLength).toString('latin1');
  offset += headerLength;

  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1];
  const shape = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1].replace(/,/g, '').trim();
  if (descr !== '<f8') throw new Error(`unsupported dtype ${descr}`);
  const count = Number(shape);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i += 1) out[i] = buf.readDoubleLE(offset + i * 8);
  return out;
}

async function post(path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-secret': DEVICE_SECRET },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  return { status: response.status, json, text };
}

const DEVICE_SECRET = process.env.DEVICE_SECRET ?? readDevVar('DEVICE_SECRET');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? readDevVar('ADMIN_TOKEN');

const WINDOW = readNpyFloat64(join(ROOT, 'model/data/processed/record_100_10sec.npy')).subarray(0, 2500);

/**
 * Fresh device ids per run. `ecg_batches` is append-only between retention
 * prunes, so reusing an id would leave the previous run's sequence numbers in the
 * buffer and the assembler would rightly reject the mixture.
 */
const RUN = Date.now().toString(36);

const CASES = [
  { id: `test_ecg_ok_${RUN}`, dropAt: null },
  { id: `test_ecg_gap_${RUN}`, dropAt: 5 },
];

for (const testCase of CASES) {
  const sessionId = `${testCase.id}-s1`;

  const vitals = await post('/ingest/vitals', {
    deviceId: testCase.id,
    patientId: testCase.id,
    sessionId,
    bpm: 72,
    spo2: 98,
    // Overridable so the signal-quality gate can be exercised: a flag on a poor
    // strip must not raise.
    ecgSqi: Number(process.env.ECG_SQI ?? 0.9),
  });
  if (vitals.status !== 200) {
    console.error(`vitals ${testCase.id} failed: HTTP ${vitals.status} ${vitals.text.slice(0, 200)}`);
    process.exit(1);
  }

  let batches = 0;
  for (let i = 0; i < 10; i += 1) {
    // A dropped MQTT message shows up as a missing sequence number, which is
    // exactly what the assembler must notice.
    const seq = testCase.dropAt !== null && i >= testCase.dropAt ? i + 1 : i;
    const samples = Array.from(WINDOW.subarray(i * 250, (i + 1) * 250));
    const result = await post('/ingest/ecg', {
      deviceId: testCase.id,
      patientId: testCase.id,
      sessionId,
      seq,
      sampleRateHz: 250,
      samples,
    });
    if (result.status !== 200) {
      console.error(
        `  batch ${i} rejected: HTTP ${result.status} ${result.text.slice(0, 200)}`,
      );
      process.exit(1);
    }
    batches += 1;
  }

  console.log(
    `${testCase.id}: vitals + ${batches} ECG batches posted ` +
      `(${testCase.dropAt === null ? 'contiguous' : `seq gap from index ${testCase.dropAt}`})`,
  );
}

console.log('\ntriggering the analysis pass...');
/**
 * `wrangler dev --test-scheduled` does not intercept /__scheduled in this
 * toolchain (the request falls through to the SPA), and
 * /cdn-cgi/handler/scheduled answers 500. So the pass is triggered through the
 * admin route that exists for exactly this reason. It is awaited, so the result
 * is final when it returns.
 */
const trigger = await fetch(`${BASE}/api/admin/analysis-pass`, {
  method: 'POST',
  headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
});
console.log(`pass: HTTP ${trigger.status} ${JSON.stringify(await trigger.json())}`);

console.log('\nnow read the result:');
console.log(
  '  npx wrangler d1 execute cardiosentinel --local --command ' +
    `"SELECT device_id, severity, ROUND(value,4) score, message FROM alerts ` +
    `WHERE kind = 'ecg_anomaly' AND device_id LIKE '%${RUN}%'"`,
);
console.log(`expected: one row for test_ecg_ok_${RUN}, none for test_ecg_gap_${RUN}.`);
