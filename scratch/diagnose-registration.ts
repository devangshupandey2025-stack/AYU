import fs from 'node:fs';
import { getVascularNetwork, BODY } from '../src/lib/physiology/index';

// --- model bounds -------------------------------------------------------------
const glb = fs.readFileSync('models/human-body.glb');
const jsonLength = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));

let mMin = [Infinity, Infinity, Infinity];
let mMax = [-Infinity, -Infinity, -Infinity];
for (const accessor of gltf.accessors) {
  if (accessor.type !== 'VEC3' || !accessor.min || !accessor.max) continue;
  for (let i = 0; i < 3; i++) {
    mMin[i] = Math.min(mMin[i], accessor.min[i]);
    mMax[i] = Math.max(mMax[i], accessor.max[i]);
  }
}

// The runtime normalises the model to BODY.heightCm with feet at y = 0.
const modelHeight = mMax[1] - mMin[1];
const normalise = BODY.heightCm / modelHeight;
const toBody = (v) => v * normalise;

console.log('=== anatomical model (as shipped, cm) ===');
console.log('  raw  min', mMin.map((v) => v.toFixed(1)).join(', '));
console.log('  raw  max', mMax.map((v) => v.toFixed(1)).join(', '));
console.log(`  height ${modelHeight.toFixed(1)} cm -> normalised x${normalise.toFixed(3)} to ${BODY.heightCm} cm`);

const bodyMin = mMin.map(toBody);
const bodyMax = mMax.map(toBody);
// After normalisation the model is centred on x/z and the feet sit at y = 0.
const bodySpanX = [-(bodyMax[0] - bodyMin[0]) / 2, (bodyMax[0] - bodyMin[0]) / 2];
console.log(
  `  in body frame: x ${bodySpanX[0].toFixed(1)} .. ${bodySpanX[1].toFixed(1)}  ` +
    `y 0 .. ${(bodyMax[1] - bodyMin[1]).toFixed(1)}  ` +
    `z ${bodyMin[2].toFixed(1)} .. ${bodyMax[2].toFixed(1)}`,
);

// --- vascular network bounds --------------------------------------------------
const network = getVascularNetwork();
let vMin = [Infinity, Infinity, Infinity];
let vMax = [-Infinity, -Infinity, -Infinity];
for (const vessel of network.vessels.values()) {
  for (const p of vessel.points) {
    for (let i = 0; i < 3; i++) {
      vMin[i] = Math.min(vMin[i], p[i]);
      vMax[i] = Math.max(vMax[i], p[i]);
    }
  }
}

console.log('\n=== vascular network (authored, cm) ===');
console.log('  min', vMin.map((v) => v.toFixed(1)).join(', '));
console.log('  max', vMax.map((v) => v.toFixed(1)).join(', '));
console.log(`  span x ${(vMax[0] - vMin[0]).toFixed(1)}  y ${(vMax[1] - vMin[1]).toFixed(1)}  z ${(vMax[2] - vMin[2]).toFixed(1)}`);

console.log('\n=== fit: vessels vs body envelope ===');
const rows = [
  ['x left  (patient left)', vMin[0], bodySpanX[1]],
  ['x right (patient right)', vMax[0], bodySpanX[0]],
  ['y lowest', vMin[1], 0],
  ['y highest', vMax[1], bodyMax[1] - bodyMin[1]],
  ['z posterior', vMin[2], bodyMin[2]],
  ['z anterior', vMax[2], bodyMax[2]],
];
for (const [label, vesselEdge, bodyEdge] of rows) {
  const overshoot = vesselEdge > bodyEdge ? vesselEdge - bodyEdge : bodyEdge - vesselEdge;
  const inside = Math.abs(overshoot) < 3;
  console.log(
    `  ${label.padEnd(24)} vessel ${String(vesselEdge.toFixed(1)).padStart(7)}  body ${String(bodyEdge.toFixed(1)).padStart(7)}  ${inside ? 'inside' : `OUTSIDE by ${overshoot.toFixed(1)} cm`}`,
  );
}

// --- key landmarks vs authored joints ----------------------------------------
console.log('\n=== authored joint landmarks (what the network was built against) ===');
for (const [name, point] of Object.entries(BODY.joints)) {
  console.log(`  ${name.padEnd(10)} ${point.map((v) => v.toFixed(1)).join(', ')}`);
}

console.log('\n=== body centre line check ===');
console.log(`  model x-centre after normalising: ${((bodySpanX[0] + bodySpanX[1]) / 2).toFixed(2)} (should be ~0)`);
console.log(
  `  vessel x extremes: ${vMin[0].toFixed(1)} / ${vMax[0].toFixed(1)} -> vessel centre ${((vMin[0] + vMax[0]) / 2).toFixed(2)}`,
);
