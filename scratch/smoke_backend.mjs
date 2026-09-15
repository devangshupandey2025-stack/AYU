const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const SECRET = process.argv[3] ?? 'local-dev-secret';
const ADMIN = process.argv[4] ?? 'local-admin-token';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function req(method, path, { body, headers = {}, raw = false } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  let parsed = text;
  if (contentType.includes('json')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text.slice(0, 120);
    }
  }
  return { status: response.status, body: parsed, contentType, headers: response.headers };
}

const device = { 'x-device-secret': SECRET };
const admin = { authorization: `Bearer ${ADMIN}` };

console.log('--- health & routing ---');
const health = await req('GET', '/api/health');
check('GET /api/health', health.status === 200 && health.body?.ok === true, JSON.stringify(health.body));

const spa = await req('GET', '/');
check(
  'GET / serves the built SPA',
  spa.status === 200 && spa.contentType.includes('text/html'),
  `status ${spa.status}`,
);

const missing = await req('GET', '/api/does-not-exist');
check(
  'unknown /api route 404s as JSON, not the SPA',
  missing.status === 404 && Boolean(missing.body?.error),
  JSON.stringify(missing.body),
);

console.log('--- auth ---');
const noSecret = await req('POST', '/ingest/vitals', { body: { deviceId: 'x', bpm: 70 } });
check('ingest rejects a missing device secret', noSecret.status === 401);

const wrongSecret = await req('POST', '/ingest/vitals', {
  body: { deviceId: 'x', bpm: 70 },
  headers: { 'x-device-secret': 'nope' },
});
check('ingest rejects a wrong device secret', wrongSecret.status === 401);

const noAdmin = await req('PUT', '/api/anatomy/assets/should/fail.json', {
  body: '{}',
  raw: true,
  headers: { 'content-type': 'application/json' },
});
check('anatomy upload rejects a missing admin token', noAdmin.status === 401);

console.log('--- schema validation ---');
const badRange = await req('POST', '/ingest/vitals', {
  body: { deviceId: 'esp32_001', bpm: 900 },
  headers: device,
});
check('rejects an out-of-range heart rate', badRange.status === 400, `status ${badRange.status}`);

const missingBpm = await req('POST', '/ingest/vitals', {
  body: { deviceId: 'esp32_001', spo2: 98 },
  headers: device,
});
check('rejects a frame with no heart rate', missingBpm.status === 400, `status ${missingBpm.status}`);

const badPressure = await req('POST', '/ingest/vitals', {
  body: { deviceId: 'esp32_001', bpm: 74, systolic: 80, diastolic: 120 },
  headers: device,
});
check('rejects systolic below diastolic', badPressure.status === 400, `status ${badPressure.status}`);

const badId = await req('POST', '/ingest/vitals', {
  body: { deviceId: 'bad id/with/slash', bpm: 74 },
  headers: device,
});
check('rejects an unsafe device id', badId.status === 400, `status ${badId.status}`);

console.log('--- ingest ---');
const vitals = await req('POST', '/ingest/vitals', {
  body: {
    deviceId: 'esp32_001',
    patientId: 'patient_001',
    bpm: 74,
    spo2: 97.8,
    systolic: 122,
    diastolic: 78,
    temperature: 36.8,
    respiratoryRate: 14,
    perfusion: 1.42,
    ppgAmplitude: 1.1,
    pulseTransitMs: 232,
    probeSite: 'finger',
  },
  headers: device,
});
check(
  'POST /ingest/vitals accepted and opened a session',
  vitals.status === 200 && Boolean(vitals.body?.sessionId),
  `session ${vitals.body?.sessionId}`,
);

const sessionId = vitals.body?.sessionId;

const beat = await req('POST', '/ingest/heartbeat', {
  body: { deviceId: 'esp32_001', patientId: 'patient_001', seq: 1, rrMs: 812, heartRate: 74, sqi: 0.93, rrValid: true },
  headers: device,
});
check('POST /ingest/heartbeat accepted', beat.status === 200);

const ecg = await req('POST', '/ingest/ecg', {
  body: { deviceId: 'esp32_001', patientId: 'patient_001', sampleRateHz: 250, samples: [0.1, 0.9, -0.2, 0.05] },
  headers: device,
});
check('POST /ingest/ecg accepted', ecg.status === 200 && ecg.body?.samples === 4, JSON.stringify(ecg.body));

const tooBig = await req('POST', '/ingest/ecg', {
  body: { deviceId: 'esp32_001', patientId: 'patient_001', samples: new Array(6000).fill(0.1) },
  headers: device,
});
check('rejects an oversized ECG batch', tooBig.status === 400 || tooBig.status === 413, `status ${tooBig.status}`);

const status = await req('POST', '/ingest/status', {
  body: { deviceId: 'esp32_001', patientId: 'patient_001', online: true },
  headers: device,
});
check('POST /ingest/status accepted', status.status === 200);

console.log('--- reads ---');
const patients = await req('GET', '/api/patients');
const row = patients.body?.patients?.[0];
check(
  'GET /api/patients joins patient, device and latest reading',
  patients.status === 200 && row?.id === 'patient_001' && row?.heart_rate_bpm === 74,
  JSON.stringify(row),
);

const live = await req('GET', '/api/patients/patient_001/live');
check(
  'live state reflects ingest',
  live.status === 200 && live.body?.live?.heartRateBpm === 74,
  JSON.stringify(live.body?.live),
);

const history = await req('GET', '/api/patients/patient_001/history?minutes=10');
check(
  'history returns measurements',
  history.status === 200 && (history.body?.samples?.length ?? 0) >= 1,
  `${history.body?.samples?.length ?? 0} samples`,
);

check('history rejects an out-of-range window', (await req('GET', '/api/patients/patient_001/history?minutes=99999')).status === 400);

const flow = await req('GET', '/api/patients/patient_001/flow');
const kidney = flow.body?.organs?.['left-kidney'];
check(
  'flow solves the circulation from the measured rate',
  flow.status === 200 && flow.body?.source === 'measured' && Boolean(kidney),
  kidney ? `HR ${flow.body.heartRateBpm}, kidney ${kidney.flowMlMin.toFixed(0)} mL/min` : 'no organs',
);

console.log('--- blockages ---');
const putBlock = await req('PUT', '/api/patients/patient_001/blockages/left-superficial-femoral-artery', {
  body: { blockagePercent: 80, segmentFraction: 0.4, note: 'smoke test' },
});
check('PUT blockage accepted', putBlock.status === 200, `status ${putBlock.status}`);

const listed = await req('GET', '/api/patients/patient_001/blockages');
check(
  'GET blockages lists the manual entry',
  listed.status === 200 && listed.body?.blockages?.[0]?.source === 'manual',
  JSON.stringify(listed.body?.blockages?.[0] ?? {}),
);

const flowBlocked = await req('GET', '/api/patients/patient_001/flow');
const legBefore = flow.body?.organs?.['left-lower-limb']?.flowMlMin ?? 0;
const legAfter = flowBlocked.body?.organs?.['left-lower-limb']?.flowMlMin ?? 0;
check(
  'blockage reduces downstream limb flow',
  legAfter < legBefore * 0.9,
  `left limb ${legBefore.toFixed(0)} -> ${legAfter.toFixed(0)} mL/min`,
);

check(
  'blockage is reported as a critical finding',
  (flowBlocked.body?.criticalFindings ?? []).some((f) => f.vesselId === 'left-superficial-femoral-artery'),
  (flowBlocked.body?.criticalFindings ?? []).map((f) => `${f.name} ${(f.deprivation * 100).toFixed(0)}%`).join(', ') || 'none',
);

check('rejects a blockage above 100%', (await req('PUT', '/api/patients/patient_001/blockages/aorta', { body: { blockagePercent: 140 } })).status === 400);

const delBlock = await req('DELETE', '/api/patients/patient_001/blockages/left-superficial-femoral-artery');
const flowRestored = await req('GET', '/api/patients/patient_001/flow');
const legRestored = flowRestored.body?.organs?.['left-lower-limb']?.flowMlMin ?? 0;
check(
  'DELETE blockage restores flow',
  delBlock.status === 200 && legRestored > legAfter * 1.5,
  `left limb ${legAfter.toFixed(0)} -> ${legRestored.toFixed(0)} mL/min`,
);

console.log('--- sessions ---');
const created = await req('POST', '/api/patients/patient_001/sessions', {
  body: { patientId: 'patient_001', mode: 'simulation', note: 'smoke test' },
});
check('POST session created in simulation mode', created.status === 201 && created.body?.mode === 'simulation');

const ended = await req('PATCH', `/api/patients/patient_001/sessions/${created.body?.sessionId}`, {
  body: {},
});
check('PATCH session ends it', ended.status === 200 && ended.body?.ended === true);

check(
  'ending an unknown session 404s',
  (await req('PATCH', '/api/patients/patient_001/sessions/does-not-exist', { body: {} })).status === 404,
);

console.log('--- anatomy (R2) ---');
const versions = await req('GET', '/api/anatomy');
check(
  'GET /api/anatomy lists layers and the current version',
  versions.status === 200 && (versions.body?.layers?.length ?? 0) === 7,
  `${versions.body?.layers?.join(',')}`,
);

const payload = JSON.stringify({ probe: 'r2 round trip', timestamp: Date.now() });
const upload = await req('PUT', '/api/anatomy/assets/test/round-trip.json?layer=organs&label=Round%20trip', {
  body: payload,
  raw: true,
  headers: { ...admin, 'content-type': 'application/json' },
});
check('PUT anatomy asset uploads to R2', upload.status === 200, JSON.stringify(upload.body));

const fetched = await req('GET', '/api/anatomy/assets/test/round-trip.json');
const roundTripped = JSON.stringify(fetched.body) === payload;
check(
  'GET anatomy asset streams the same bytes back from R2',
  fetched.status === 200 && roundTripped,
  roundTripped ? 'byte-identical' : `mismatch: ${JSON.stringify(fetched.body).slice(0, 80)}`,
);
check(
  'asset response is immutable-cacheable',
  (fetched.headers.get('cache-control') ?? '').includes('immutable'),
  fetched.headers.get('cache-control') ?? '',
);

const registry = await req('GET', '/api/anatomy/assets?layer=organs');
check(
  'asset is registered in D1 under the right layer',
  registry.status === 200 &&
    (registry.body?.assets ?? []).some((a) => a.object_key === 'test/round-trip.json'),
  JSON.stringify(registry.body?.assets ?? []),
);

check('unknown layer is rejected', (await req('GET', '/api/anatomy/assets?layer=brains')).status === 400);
check(
  'unknown asset 404s',
  (await req('GET', '/api/anatomy/assets/test/nope.json')).status === 404,
);

console.log('--- websocket ---');
const wsResult = await new Promise((resolve) => {
  const socket = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/patients/patient_ws/stream`);
  const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 8000);
  socket.addEventListener('open', async () => {
    await req('POST', '/ingest/vitals', {
      body: { deviceId: 'esp32_ws', patientId: 'patient_ws', bpm: 88 },
      headers: device,
    });
  });
  socket.addEventListener('message', (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (payload?.type === 'live' && payload.live?.heartRateBpm === 88) {
        clearTimeout(timer);
        socket.close();
        resolve({ ok: true });
      }
    } catch {
      /* ignore */
    }
  });
  socket.addEventListener('error', () => {
    clearTimeout(timer);
    resolve({ ok: false, reason: 'error' });
  });
});
check('WebSocket receives live fan-out from the Durable Object', wsResult.ok, wsResult.reason ?? 'received bpm 88');

console.log('--- security headers ---');
const secured = await req('GET', '/api/health');
check(
  'X-Frame-Options is SAMEORIGIN (the landing page frames legacy.html)',
  secured.headers.get('x-frame-options') === 'SAMEORIGIN',
  secured.headers.get('x-frame-options') ?? 'absent',
);
check(
  'X-Content-Type-Options nosniff is set',
  secured.headers.get('x-content-type-options') === 'nosniff',
  secured.headers.get('x-content-type-options') ?? 'absent',
);

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('FAILURES:', failed.map((result) => result.name).join(' | '));
  process.exit(1);
}
