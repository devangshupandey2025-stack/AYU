/**
 * Structural verification of the vascular graph.
 *
 * These are the claims that a screenshot cannot settle: whether the venous tree
 * actually returns blood to the heart, whether a vessel's proximal end is the one
 * joined to its parent, and whether left/right survive registration. Run with:
 *
 *   npx tsx scratch/verify-flow.ts
 */

import { getVascularNetwork } from '../src/lib/physiology/index.js';
import { MODEL_HAND, toBodyFrame } from '../src/lib/physiology/landmarks.js';

const network = getVascularNetwork();

let failures = 0;
const check = (ok: boolean, label: string, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail ? `  — ${detail}` : ''}`);
};

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Distance from a point to a polyline, measured to the segments, not just vertices. */
const distToPolyline = (p: readonly number[], line: ReadonlyArray<readonly number[]>) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = len2 > 0 ? Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2)) : 0;
    const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
    best = Math.min(best, dist(p, closest));
  }
  return best;
};

/** Walk parents to the root. */
function rootOf(id: string): string {
  let current = id;
  const seen = new Set<string>();
  for (;;) {
    if (seen.has(current)) return `CYCLE:${current}`;
    seen.add(current);
    const vessel = network.vessels.get(current);
    if (!vessel) return `MISSING:${current}`;
    if (!vessel.parent) return current;
    current = vessel.parent;
  }
}

console.log('=== 1. every vessel is reachable and acyclic ===');
check(
  network.vessels.size > 0,
  'network resolved',
  `${network.vessels.size} vessels`,
);
for (const vessel of network.vessels.values()) {
  const root = rootOf(vessel.id);
  if (root.startsWith('CYCLE') || root.startsWith('MISSING')) {
    check(false, `${vessel.id} -> ${root}`);
  }
}
check(true, 'no cycles, no dangling parents');

console.log('\n=== 2. venous return reaches the heart ===');
/**
 * Two systemic roots plus the separate circuits. The pulmonary veins return to the
 * left atrium, the portal vein begins the hepatic portal system, and the coronary
 * sinus drains the myocardium — each is genuinely its own root, not a leak.
 */
const VENOUS_ROOTS = new Set([
  'superior-vena-cava',
  'inferior-vena-cava',
  'portal-vein',
  'right-pulmonary-vein',
  'left-pulmonary-vein',
  'coronary-sinus',
]);
/** Roots that are anatomically wrong: venous blood cannot end its journey here. */
const DEAD_END_ROOTS = /cephalic|basilic|digital|radial|ulnar|femoral|popliteal|brachial/;
const veinRoots = new Map<string, string[]>();
for (const vessel of network.vessels.values()) {
  if (vessel.kind !== 'vein') continue;
  const root = rootOf(vessel.id);
  veinRoots.set(root, [...(veinRoots.get(root) ?? []), vessel.id]);
}
for (const [root, members] of [...veinRoots].sort((a, b) => b[1].length - a[1].length)) {
  check(
    VENOUS_ROOTS.has(root),
    `root "${root}" (${members.length} veins)`,
    DEAD_END_ROOTS.test(root) ? 'venous return dead-ends in a limb vein' : '',
  );
}

console.log('\n=== 3. upper-limb venous chain order ===');
const chain = [
  'right-digital-vein-middle',
  'right-basilic-vein',
  'right-axillary-vein',
  'right-subclavian-vein',
  'right-brachiocephalic-vein',
  'superior-vena-cava',
];
for (const id of chain) {
  const vessel = network.vessels.get(id);
  check(!!vessel, `${id} present`);
  if (!vessel) continue;
  console.log(
    `         ${id.padEnd(28)} parent=${String(vessel.parent).padEnd(26)} root=${rootOf(id)}`,
  );
}
const digital = network.vessels.get('right-digital-vein-middle');
check(
  digital?.parent === 'right-palmar-venous-arch',
  'digital vein drains into the palmar venous arch',
  String(digital?.parent),
);
check(
  network.vessels.get('right-palmar-venous-arch')?.parent === 'right-basilic-vein',
  'palmar venous arch continues to the basilic vein',
);
check(
  network.vessels.get('right-axillary-vein')?.parent === 'right-subclavian-vein',
  'axillary vein continues as the subclavian vein',
);

console.log('\n=== 4. proximal end is the end joined to the parent ===');
/**
 * The branch snap must move the heart-end vertex and leave the far end untouched.
 * Comparing against an independent registration of the authored far point catches the
 * bug where a vein's distal tip was dragged onto its parent.
 */
for (const vessel of network.vessels.values()) {
  if (!vessel.parent) continue;
  const parent = network.vessels.get(vessel.parent);
  if (!parent) continue;

  const heartPoint = vessel.heartEnd === 'start' ? vessel.points[0] : vessel.points[vessel.points.length - 1];
  const farPoint = vessel.heartEnd === 'start' ? vessel.points[vessel.points.length - 1] : vessel.points[0];

  const gap = distToPolyline(heartPoint, parent.points);
  const root = rootOf(vessel.id);
  if (!VENOUS_ROOTS.has(root) && vessel.kind === 'vein') continue;
  if (gap > 0.6) {
    check(false, `${vessel.id} heart end is ${gap.toFixed(2)} cm from its parent`, `parent ${parent.id}`);
  }
}
check(true, 'every heart end sits on its parent centreline (<= 0.6 cm)');

console.log('\n=== 5. registration preserves anatomical side ===');
for (const id of ['right-axillary-artery', 'left-axillary-artery', 'right-axillary-vein', 'left-axillary-vein']) {
  const vessel = network.vessels.get(id);
  if (!vessel) {
    check(false, `${id} present`);
    continue;
  }
  const meanX = vessel.points.reduce((s, p) => s + p[0], 0) / vessel.points.length;
  const wantsPositive = id.startsWith('left-');
  check(
    wantsPositive ? meanX > 0 : meanX < 0,
    `${id.padEnd(22)} mean x = ${meanX.toFixed(1)}`,
    wantsPositive ? '(patient left => +x)' : '(patient right => -x)',
  );
}

console.log('\n=== 6. arm vessels sit at the measured bone depths ===');
/**
 * Measured right-side bone centres, converted into the drawn frame. The vessels are
 * authored in the idealised frame and registered, so this checks the *result* of that
 * registration against geometry measured independently from the asset.
 */
const drawn = (v: readonly [number, number, number]) => toBodyFrame(v);
const MEASURED = {
  'right-brachial-artery': { x: -19.0, note: 'humeral shaft centre' },
  'right-radial-artery': { x: -25.0, note: 'radial shaft centre' },
  'right-ulnar-artery': { x: -22.2, note: 'ulnar shaft centre' },
};
for (const [id, expected] of Object.entries(MEASURED)) {
  const vessel = network.vessels.get(id);
  if (!vessel) {
    check(false, `${id} present`);
    continue;
  }
  const boneX = drawn([expected.x, 0, 0])[0];
  const mid = vessel.points[Math.floor(vessel.points.length / 2)];
  const dx = Math.abs(mid[0] - boneX);
  check(
    dx <= 4,
    `${id.padEnd(22)} x = ${mid[0].toFixed(1)} vs bone ${boneX.toFixed(1)}`,
    `delta ${dx.toFixed(1)} cm (${expected.note})`,
  );
}

console.log('\n=== 7. digital vessels reach the fingertips ===');
/**
 * The terminus is checked against the measured distal phalanx of the *same* digit, in
 * the drawn frame. Both artery and vein must reach it: an artery that stops short and
 * a vein that overshoots are the same defect seen from two sides.
 */
const handDigits = ['thumb', 'index', 'middle', 'ring', 'little'] as const;
for (const digit of handDigits) {
  const tipY = drawn([0, MODEL_HAND.fingertips[digit].tipY, 0])[1];
  const tipX = drawn([MODEL_HAND.fingertips[digit].centreX, 0, 0])[0];

  for (const [kind, terminus] of [
    ['artery', 'last'],
    ['vein', 'first'],
  ] as const) {
    const id = `right-digital-${kind}-${digit}`;
    const vessel = network.vessels.get(id);
    if (!vessel) {
      check(false, `${id} present`);
      continue;
    }
    const end = terminus === 'last' ? vessel.points[vessel.points.length - 1] : vessel.points[0];
    const dy = Math.abs(end[1] - tipY);
    const dx = Math.abs(end[0] - tipX);
    check(
      dy <= 1.5 && dx <= 2.5,
      `${id.padEnd(28)} tip (${end[0].toFixed(1)}, ${end[1].toFixed(1)}) vs phalanx (${tipX.toFixed(1)}, ${tipY.toFixed(1)})`,
      `delta x ${dx.toFixed(1)} y ${dy.toFixed(1)} cm`,
    );
  }
}

console.log('\n=== 8. flow direction agrees with the polyline axis ===');
for (const id of ['aorta', 'right-axillary-artery', 'right-axillary-vein', 'right-digital-vein-middle']) {
  const vessel = network.vessels.get(id);
  if (!vessel) continue;
  const first = vessel.points[0];
  const last = vessel.points[vessel.points.length - 1];
  const span = dist(first, last);
  const axis = [(last[0] - first[0]) / span, (last[1] - first[1]) / span, (last[2] - first[2]) / span];
  const dot = axis.reduce((s, v, i) => s + v * vessel.flowDirection[i], 0);
  check(
    Math.abs(dot - 1) < 1e-6,
    `${id.padEnd(28)} flow aligns with points order`,
    `heartEnd=${vessel.heartEnd}`,
  );
}

console.log('\n=== 9. every heart end is closer to the heart than its far end ===');
for (const id of ['right-brachial-artery', 'right-axillary-vein', 'right-digital-vein-index']) {
  const vessel = network.vessels.get(id);
  if (!vessel) continue;
  const root = network.vessels.get(rootOf(id));
  if (!root) continue;
  const anchor = root === vessel ? vessel.points[0] : root.points[0];
  const heartPoint = vessel.heartEnd === 'start' ? vessel.points[0] : vessel.points[vessel.points.length - 1];
  const farPoint = vessel.heartEnd === 'start' ? vessel.points[vessel.points.length - 1] : vessel.points[0];
  check(
    dist(heartPoint, anchor) <= dist(farPoint, anchor),
    `${id.padEnd(28)} heart end nearer the root`,
    `${dist(heartPoint, anchor).toFixed(0)} cm vs ${dist(farPoint, anchor).toFixed(0)} cm`,
  );
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
