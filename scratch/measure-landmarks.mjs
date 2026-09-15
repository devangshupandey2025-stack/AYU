/**
 * Measure the anatomical model's real joint positions.
 *
 * This is the missing foundation: the vessel network was authored against invented
 * landmarks, so it cannot sit in the right tissue planes. Before regenerating
 * anything, the model's own bone positions have to be measured.
 *
 * Bones are identified through the BodyParts3D ontology (concept name -> element
 * id), because the mesh files themselves are named by opaque id.
 */

import fs from 'node:fs';
import path from 'node:path';

const ONTOLOGY = process.argv[2];
const OBJ_DIR = process.argv[3];

function flag(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const ontologyPath = flag('--ontology') ?? ONTOLOGY;
const objDir = flag('--obj') ?? OBJ_DIR;

// --- ontology: concept name -> element ids -----------------------------------
// Unlike the mesh classifier, we deliberately search the WHOLE ontology for a
// specific concept, rather than taking the first concept listed for a mesh.
const idToNames = new Map();
for (const line of fs.readFileSync(ontologyPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(FMA\d+)\s+(.+?)\s+(FJ\d+)\s*$/);
  if (!m) continue;
  const [, conceptId, name, elementId] = m;
  if (!idToNames.has(elementId)) idToNames.set(elementId, []);
  idToNames.get(elementId).push({ conceptId, name: name.trim() });
}

function findMeshes(pattern) {
  const hits = [];
  for (const [elementId, names] of idToNames) {
    const match = names.find((n) => pattern.test(n.name));
    if (match) hits.push({ elementId, ...match });
  }
  return hits;
}

// --- OBJ bounds, converted to the app frame (cm, Y-up, feet at 0) ------------
function objBounds(file) {
  const text = fs.readFileSync(file, 'utf8');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (const line of text.split(/\r?\n/)) {
    if (line.charCodeAt(0) !== 118 || line[1] !== ' ') continue;
    const p = line.split(/\s+/);
    const x = Number(p[1]);
    const y = Number(p[2]);
    const z = Number(p[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    // Same conversion build-body.mjs bakes in: mm Z-up -> cm Y-up.
    const v = [x * 0.1, z * 0.1, -y * 0.1];
    for (let i = 0; i < 3; i++) {
      if (v[i] < min[i]) min[i] = v[i];
      if (v[i] > max[i]) max[i] = v[i];
    }
  }
  return { min, max, centre: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] };
}

const TARGETS = [
  ['skull', /^skull$|neurocranium|calvaria/i],
  ['hip bone', /hip bone|pelvis|ilium/i],
  ['femur', /^femur$|femoral bone/i],
  ['tibia', /^tibia$/i],
  ['humerus', /^humerus$/i],
  ['radius', /^radius$/i],
  ['ulna', /^ulna$/i],
  ['clavicle', /^clavicle$/i],
  ['scapula', /^scapula$/i],
  ['sacrum', /^sacrum$/i],
  ['sternum', /^sternum$|body of sternum/i],
  ['vertebra', /^vertebra$/i],
];

console.log('=== bone meshes found in the ontology ===');
const measurements = [];
for (const [label, pattern] of TARGETS) {
  const meshes = findMeshes(pattern).filter((m) => fs.existsSync(path.join(objDir, `${m.elementId}.obj`)));
  if (meshes.length === 0) {
    console.log(`  ${label.padEnd(10)} NOT present in the extracted set`);
    continue;
  }

  const all = meshes.map((m) => ({ ...m, bounds: objBounds(path.join(objDir, `${m.elementId}.obj`)) }));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of all) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], m.bounds.min[i]);
      max[i] = Math.max(max[i], m.bounds.max[i]);
    }
  }
  const centre = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  measurements.push({ label, count: all.length, min, max, centre });

  console.log(
    `  ${label.padEnd(10)} ${String(all.length).padStart(3)} mesh(es)  ` +
      `y ${min[1].toFixed(1).padStart(6)} .. ${max[1].toFixed(1).padStart(6)}   ` +
      `x ${min[0].toFixed(1).padStart(6)} .. ${max[0].toFixed(1).padStart(6)}   ` +
      `z ${min[2].toFixed(1).padStart(6)} .. ${max[2].toFixed(1).padStart(6)}   ` +
      `centre (${centre.map((v) => v.toFixed(1)).join(', ')})`,
  );
}

console.log('\n=== measured vs authored landmarks ===');
const authored = {
  shoulder: [18, 143, 0],
  elbow: [21, 110, 0],
  wrist: [23, 88, 0],
  hip: [9, 92, 0],
  knee: [8, 48, 0],
  ankle: [7, 8, 0],
};

const get = (label) => measurements.find((m) => m.label === label);

const skull = get('skull');
const humerus = get('humerus');
const femur = get('femur');
const tibia = get('tibia');
const hipBone = get('hip bone');
const sacrum = get('sacrum');
const sternum = get('sternum');

const rows = [
  ['head top', skull ? skull.max[1] : null, 175, 'authored head top is BODY.heightCm = 175'],
  ['shoulder line', humerus ? humerus.max[1] : null, authored.shoulder[1], 'humerus top'],
  ['elbow', humerus ? humerus.min[1] : null, authored.elbow[1], 'humerus bottom'],
  ['hip joint', femur ? femur.max[1] : null, authored.hip[1], 'femur top'],
  ['knee', femur ? femur.min[1] : null, authored.knee[1], 'femur bottom'],
  ['ankle', tibia ? tibia.min[1] : null, authored.ankle[1], 'tibia bottom'],
  ['pelvis centre y', hipBone ? hipBone.centre[1] : null, 92, 'authored hip joint height'],
  ['pelvis centre z', hipBone ? hipBone.centre[2] : null, 0, 'authored vessels assume z=0 midline'],
  ['femur centre x (right)', femur ? femur.centre[0] : null, -9, 'authored hip at x=±9'],
  ['humerus centre x (right)', humerus ? humerus.centre[0] : null, -18, 'authored shoulder at x=±18'],
];

for (const [label, measured, auth, note] of rows) {
  if (measured === null) {
    console.log(`  ${label.padEnd(24)} measured: NOT FOUND`);
    continue;
  }
  const delta = typeof auth === 'number' ? measured - auth : NaN;
  console.log(
    `  ${label.padEnd(24)} model ${measured.toFixed(1).padStart(7)}   authored ${String(auth).padStart(7)}   ` +
      `${Number.isFinite(delta) ? `diff ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}` : ''}   (${note})`,
  );
}
