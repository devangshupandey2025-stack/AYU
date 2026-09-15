const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const SECRET = process.argv[3] ?? 'local-dev-secret';
const PATIENT = 'patient_ws';

const wsUrl = `${BASE.replace(/^http/, 'ws')}/api/patients/${PATIENT}/stream`;
const socket = new WebSocket(wsUrl);

const received = [];
let finished = false;

function done(ok, message) {
  if (finished) return;
  finished = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  for (const message of received) console.log('        received:', JSON.stringify(message));
  try {
    socket.close();
  } catch {
    /* already closed */
  }
  process.exit(ok ? 0 : 1);
}

const timeout = setTimeout(() => done(false, 'timed out waiting for a broadcast'), 12_000);

socket.addEventListener('open', async () => {
  console.log('connected to', wsUrl);

  // Prime a heartbeat so the Durable Object has state, then publish vitals and
  // wait for the fan-out.
  await fetch(`${BASE}/ingest/status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-secret': SECRET },
    body: JSON.stringify({ deviceId: 'esp32_ws', patientId: PATIENT, online: true }),
  });

  await fetch(`${BASE}/ingest/vitals`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-secret': SECRET },
    body: JSON.stringify({ deviceId: 'esp32_ws', patientId: PATIENT, bpm: 88, spo2: 96.4 }),
  });
});

socket.addEventListener('message', (event) => {
  let payload = null;
  try {
    payload = JSON.parse(typeof event.data === 'string' ? event.data : '{}');
  } catch {
    payload = { raw: String(event.data).slice(0, 60) };
  }
  if (payload?.type === 'live' && payload.live) received.push(payload);

  if (received.some((message) => message.live.bpm === 88)) {
    clearTimeout(timeout);
    const latest = received[received.length - 1];
    done(
      true,
      `WebSocket received live fan-out (bpm ${latest.live.bpm}, spo2 ${latest.live.spo2}, online ${latest.live.online})`,
    );
  }
});

socket.addEventListener('error', () => done(false, 'websocket error'));
socket.addEventListener('close', () => {
  if (!finished) done(false, 'socket closed before a broadcast arrived');
});

// Snapshot request should also be answered by the Durable Object.
socket.addEventListener('open', () => {
  setTimeout(() => {
    if (!finished) socket.send('snapshot');
  }, 1500);
});
