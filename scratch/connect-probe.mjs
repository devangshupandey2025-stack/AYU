/**
 * Connectivity probe for the backend endpoints.
 *
 * Checks that Convex (.cloud and .site) and the MQTT broker are reachable and
 * that the ingest secret is accepted. Reports status only — never prints secrets.
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const envPath = path.join(process.cwd(), 'backend', '.env');
const env = {};
for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}

const redact = (v) => (v ? `${v.slice(0, 4)}…(${v.length} chars)` : '(unset)');
console.log('loaded backend/.env');
console.log(`  CONVEX_URL       ${env.CONVEX_URL}`);
console.log(`  CONVEX_SITE_URL  ${env.CONVEX_SITE_URL}`);
console.log(`  MQTT_URL         ${env.MQTT_URL}`);
console.log(`  MQTT_USERNAME    ${env.MQTT_USERNAME}`);
console.log(`  MQTT_PASSWORD    ${redact(env.MQTT_PASSWORD)}`);
console.log(`  INGEST_SECRET    ${redact(env.INGEST_SECRET)}`);

function tcpProbe(host, port, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done({ ok: true }));
    socket.on('timeout', () => done({ ok: false, reason: 'timeout' }));
    socket.on('error', (e) => done({ ok: false, reason: e.code ?? e.message }));
  });
}

// --- Convex ------------------------------------------------------------------
console.log('\n=== Convex ===');
for (const [label, base] of [
  ['cloud (queries)', env.CONVEX_URL],
  ['site (http actions)', env.CONVEX_SITE_URL],
]) {
  try {
    const response = await fetch(base, { method: 'GET', redirect: 'manual' });
    console.log(`  ${label.padEnd(20)} reachable — HTTP ${response.status}`);
  } catch (error) {
    console.log(`  ${label.padEnd(20)} UNREACHABLE — ${error.cause?.code ?? error.message}`);
  }
}

// --- MQTT broker -------------------------------------------------------------
console.log('\n=== MQTT broker ===');
const broker = new URL(env.MQTT_URL);
const port = Number(broker.port || 8883);
const tcp = await tcpProbe(broker.hostname, port);
console.log(
  `  ${broker.hostname}:${port}  ${tcp.ok ? 'TCP reachable' : `NOT reachable — ${tcp.reason}`}`,
);

// --- ingest auth -------------------------------------------------------------
console.log('\n=== ingest endpoint ===');
if (!env.CONVEX_SITE_URL || !env.INGEST_SECRET) {
  console.log('  skipped — missing CONVEX_SITE_URL or INGEST_SECRET');
} else {
  const probe = { deviceId: '__probe__', patientId: '__probe__', seq: 0, rrMs: 800, heartRate: 75, sqi: 1, rrValid: true };
  try {
    const noAuth = await fetch(`${env.CONVEX_SITE_URL}/ingest/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(probe),
    });
    console.log(`  without secret -> HTTP ${noAuth.status} ${noAuth.status === 401 ? '(correctly rejected)' : '(UNEXPECTED — should be 401)'}`);
  } catch (error) {
    console.log(`  without secret -> UNREACHABLE — ${error.cause?.code ?? error.message}`);
  }

  try {
    const withAuth = await fetch(`${env.CONVEX_SITE_URL}/ingest/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-secret': env.INGEST_SECRET },
      body: JSON.stringify(probe),
    });
    const text = await withAuth.text();
    console.log(`  with secret    -> HTTP ${withAuth.status} ${text.slice(0, 120)}`);
  } catch (error) {
    console.log(`  with secret    -> UNREACHABLE — ${error.cause?.code ?? error.message}`);
  }
}

// --- read path ---------------------------------------------------------------
console.log('\n=== read path (what the UI queries) ===');
try {
  const response = await fetch(`${env.CONVEX_URL}/api/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'monitor:listDevices', args: {}, format: 'json' }),
  });
  const body = await response.json().catch(() => null);
  if (body?.status === 'error') {
    console.log(`  monitor:listDevices -> ERROR: ${body.errorMessage}`);
  } else {
    const devices = body?.value ?? [];
    console.log(`  monitor:listDevices -> HTTP ${response.status}, ${Array.isArray(devices) ? devices.length : '?'} device(s)`);
    for (const device of (devices ?? []).slice(0, 5)) {
      console.log(`     ${device.deviceId}  patient ${device.patientId}  online ${device.online}  hr ${device.heartRate ?? '—'}  lastSeen ${device.lastSeenMs ?? '—'}`);
    }
  }
} catch (error) {
  console.log(`  monitor:listDevices -> UNREACHABLE — ${error.cause?.code ?? error.message}`);
}
