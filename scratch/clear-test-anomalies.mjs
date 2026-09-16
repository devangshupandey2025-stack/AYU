/**
 * Remove synthetic and probe anomalies from the deployment.
 *
 * `anomalies:clearAnomaliesForDevice` is an internal mutation, so it can only be
 * reached through the Convex CLI. Invoking it from PowerShell mangles the JSON
 * argument (PowerShell strips the double quotes, and the CLI then reports
 * "Failed to parse arguments as JSON"). Spawning the CLI from Node with an argv
 * array skips the shell's quoting rules completely.
 *
 * Keeps `esp32_001`, which is the real hardware.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const CLOUD = 'https://fleet-canary-548.convex.cloud';
const KEEP = new Set(['esp32_001']);

/**
 * Run the CLI's own script under node.
 *
 * Spawning `npx.cmd` fails with EINVAL — node no longer starts .cmd/.bat without
 * a shell — and going through a shell reintroduces the quoting problem this
 * script exists to avoid. node.exe is a real executable, so this is clean.
 */
const CLI = ['node_modules/convex/bin/main.js', 'node_modules/convex/dist/cli.bundle.cjs'].find(
  (candidate) => existsSync(candidate),
);
if (!CLI) throw new Error('could not find the convex CLI inside node_modules');

async function query(path, args) {
  const response = await fetch(`${CLOUD}/api/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, args, format: 'json' }),
  });
  const body = await response.json();
  return body.status === 'success' ? body.value : null;
}

async function deviceIds() {
  const rows = (await query('anomalies:listRecentAnomalies', { limit: 200 })) || [];
  return { total: rows.length, ids: [...new Set(rows.map((row) => row.deviceId))].sort() };
}

const before = await deviceIds();
const targets = before.ids.filter((id) => !KEEP.has(id));

console.log(`before: ${before.total} anomalies across ${before.ids.length} devices`);
console.log(`clearing ${targets.length} device(s), keeping ${[...KEEP].join(', ')}\n`);

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
for (const deviceId of targets) {
  try {
    const out = execFileSync(
      process.execPath,
      [CLI, 'run', 'anomalies:clearAnomaliesForDevice', JSON.stringify({ deviceId })],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    console.log(`  cleared ${deviceId.padEnd(24)} -> ${out.trim()}`);
  } catch (error) {
    const detail = String(error.stdout || error.stderr || error.message).trim();
    console.log(`  FAILED  ${deviceId.padEnd(24)} -> ${detail.slice(0, 150)}`);
  }
}

const after = await deviceIds();
console.log(`\nafter: ${after.total} anomalies across ${after.ids.length} devices`);
console.log('  remaining devices:', after.ids.join(', ') || '(none)');
