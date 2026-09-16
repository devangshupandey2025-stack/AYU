/**
 * Per-side arm and hand measurements, right side only.
 *
 * The earlier pass merged every element sharing a BoneParts3D concept name, which
 * averaged the left and right bones together and destroyed the lateral data. That
 * corrupted average is what the 28 % lateral gain in `landmarks.ts` was fitted
 * against, so this script resolves one side at a time.
 *
 * Needs the BodyParts3D ontology and the extracted bone meshes, neither of which is
 * committed (the whole set is ~140 MB). Point it at a directory containing
 * `isa_element_parts.txt` and an `bp3d_internal/` of `FJ*.obj` files:
 *
 *   node scratch/measure-arm.mjs <dir>
 *
 * The numbers it prints feed `MODEL_BONES`, `MODEL_HAND` and `HEIGHT_CONTROL` in
 * `src/lib/physiology/landmarks.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';

const SCRATCH = process.argv[2];
const ONTO = path.join(SCRATCH, 'isa_element_parts.txt');
const OBJ_DIR = path.join(SCRATCH, 'bp3d_internal');

const byName = new Map();
for (const line of fs.readFileSync(ONTO, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(FMA\d+)\s+(.+?)\s+(FJ\d+)\s*$/);
  if (!m) continue;
  const name = m[2].trim().toLowerCase().replace(/\s+/g, ' ');
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push(m[3]);
}

function objBounds(file) {
  const text = fs.readFileSync(file, 'utf8');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const line of text.split(/\r?\n/)) {
    if (line.charCodeAt(0) !== 118 || line[1] !== ' ') continue;
    const p = line.split(/\s+/);
    const v = [Number(p[1]) * 0.1, Number(p[3]) * 0.1, -Number(p[2]) * 0.1];
    if (!v.every(Number.isFinite)) continue;
    for (let i = 0; i < 3; i++) {
      if (v[i] < min[i]) min[i] = v[i];
      if (v[i] > max[i]) max[i] = v[i];
    }
  }
  return { min, max };
}

/** First exact name that exists in the extracted set. Right-side names win. */
function firstAvailable(names) {
  for (const name of names) {
    for (const id of byName.get(name) ?? []) {
      const file = path.join(OBJ_DIR, `${id}.obj`);
      if (fs.existsSync(file)) return { id, name, bounds: objBounds(file) };
    }
  }
  return null;
}

const fmt = (v) => v.map((n) => n.toFixed(1).padStart(7)).join(' ');

const SPEC = [
  ['humerus', ['right humerus']],
  ['radius', ['right radius']],
  ['ulna', ['right ulna']],
  ['mc1', ['right first metacarpal bone']],
  ['mc2', ['right second metacarpal bone']],
  ['mc3', ['right third metacarpal bone']],
  ['mc4', ['right fourth metacarpal bone']],
  ['mc5', ['right fifth metacarpal bone']],
  ['thumb.dist', ['distal phalanx of right thumb']],
  ['index.prox', ['proximal phalanx of right index finger']],
  ['index.dist', ['distal phalanx of right index finger']],
  ['middle.prox', ['proximal phalanx of right middle finger']],
  ['middle.dist', ['distal phalanx of right middle finger']],
  ['ring.prox', ['proximal phalanx of right ring finger']],
  ['ring.dist', ['distal phalanx of right ring finger']],
  ['little.prox', ['proximal phalanx of right little finger']],
  ['little.dist', ['distal phalanx of right little finger']],
];

console.log('bone            id       x min..max            y min..max            z min..max');
const out = {};
for (const [label, names] of SPEC) {
  const m = firstAvailable(names);
  if (!m) {
    console.log(`${label.padEnd(13)} NOT FOUND`);
    continue;
  }
  out[label] = m;
  console.log(
    `${label.padEnd(13)} ${m.id}  ${fmt(m.bounds.min)} .. ${fmt(m.bounds.max)}`,
  );
}

console.log('\n=== right-side lateral (x) extents by part ===');
for (const [label, m] of Object.entries(out)) {
  const cx = (m.bounds.min[0] + m.bounds.max[0]) / 2;
  const cz = (m.bounds.min[2] + m.bounds.max[2]) / 2;
  console.log(`  ${label.padEnd(13)} xCentre ${cx.toFixed(1).padStart(7)}   zCentre ${cz.toFixed(1).padStart(7)}`);
}
