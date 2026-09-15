const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const SECRET = process.argv[3] ?? 'local-dev-secret';
const PATIENT = 'patient_cron';
const DEVICE = 'esp32_cron';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function post(path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-secret': SECRET },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// 1. Ten normal frames so the analysis pass has enough samples to build a baseline.
for (let i = 0; i < 10; i++) {
  const result = await post('/ingest/vitals', {
    deviceId: DEVICE,
    patientId: PATIENT,
    bpm: 72 + (i % 3),
    spo2: 97.5,
    ppgAmplitude: 1.0,
    perfusion: 1.4,
    pulseTransitMs: 205,
    probeSite: 'finger',
  });
  if (result.status !== 200) {
    console.log('FAIL  seeding vitals', result.status, JSON.stringify(result.body));
    process.exit(1);
  }
}
console.log('seeded 10 baseline frames');

// 2. A damped, poorly perfused frame with a prolonged transit time — the pattern
//    the perfusion heuristic is meant to notice.
await post('/ingest/vitals', {
  deviceId: DEVICE,
  patientId: PATIENT,
  bpm: 74,
  spo2: 97.4,
  ppgAmplitude: 0.4,
  perfusion: 0.7,
  pulseTransitMs: 320,
  probeSite: 'finger',
});
console.log('posted one damped frame');

// 3. Trigger the cron. Requires `wrangler dev --test-scheduled`.
// The handler defers its work through ctx.waitUntil, so the endpoint returns
// before the pass has finished — allow it to settle before asserting.
async function runCron() {
  const response = await fetch(`${BASE}/__scheduled?cron=${encodeURIComponent('*/1 * * * *')}`);
  const text = await response.text();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  return { status: response.status, text };
}

const cron = await runCron();
check(
  'scheduled handler runs without error',
  cron.status === 200,
  `status ${cron.status}, ${cron.text.slice(0, 100)}`,
);

// 4. The pass should have written a baseline and an inferred blockage.
const blockages = await fetch(`${BASE}/api/patients/${PATIENT}/blockages`).then((r) => r.json());
const inferred = (blockages.blockages ?? []).filter((b) => b.source === 'inferred');

check(
  'analysis wrote an inferred blockage with confidence and rationale',
  inferred.length > 0,
  inferred.map((b) => `${b.vessel_id} ${b.blockage_percent}% conf ${b.confidence}`).join(', ') || 'none',
);

check(
  'inferred rows are labelled as suspicions, not diagnoses',
  inferred.every((b) => typeof b.note === 'string' && b.note.toLowerCase().includes('not a diagnosis')),
  inferred[0]?.note ?? 'none',
);

// 5. A manual entry must survive the next analysis pass.
await fetch(`${BASE}/api/patients/${PATIENT}/blockages/right-common-carotid-artery`, {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ blockagePercent: 65, note: 'clinician override' }),
});

await runCron();

const after = await fetch(`${BASE}/api/patients/${PATIENT}/blockages`).then((r) => r.json());
const manual = (after.blockages ?? []).find((b) => b.vessel_id === 'right-common-carotid-artery');
check(
  'a manual blockage survives an analysis pass (inference must not overwrite it)',
  manual?.source === 'manual' && manual?.blockage_percent === 65,
  JSON.stringify(manual ?? {}),
);

// 6. The flow endpoint should now reflect the manual blockage.
const flowResponse = await fetch(`${BASE}/api/patients/${PATIENT}/flow`);
const flow = await flowResponse.json();
console.log('flow status', flowResponse.status);
console.log('flow source', flow.source, 'HR', flow.heartRateBpm);
console.log(
  'organs affected:',
  Object.values(flow.organs ?? {})
    .filter((o) => o.flowRatio < 0.99)
    .map((o) => `${o.name} ${(o.flowRatio * 100).toFixed(0)}%`)
    .join(', ') || 'none',
);
console.log('critical:', JSON.stringify(flow.criticalFindings ?? []).slice(0, 400));

check(
  'flow reflects the manual blockage',
  (flow.criticalFindings ?? []).some((f) => f.vesselId === 'right-common-carotid-artery'),
  (flow.criticalFindings ?? []).map((f) => `${f.name} ${(f.deprivation * 100).toFixed(0)}%`).join(', ') || 'none',
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('FAILURES:', failed.map((r) => r.name).join(' | '));
  process.exit(1);
}
