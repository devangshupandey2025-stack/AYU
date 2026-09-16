import type { Point3 } from './network';

export type Vec3 = readonly [number, number, number];

/**
 * Model-derived anatomical landmarks, and the frame the vessels are drawn in.
 *
 * Everything here is **measured** from the BodyParts3D skeleton in
 * `models/human-body.glb`, never invented. Reproduce with
 * `scratch/measure-landmarks.mjs` (joints) and `scratch/measure-arm.mjs` (per-side
 * arm and hand, the numbers `MODEL_HAND` and `HEIGHT_CONTROL` are built from).
 *
 * Why this file exists
 * --------------------
 * The vascular centrelines in `vessels.ts` were authored against an idealised
 * 175 cm adult whose joints sat at invented heights. The model's joints sit 7–11 cm
 * lower, so every vessel landed in the wrong tissue plane — the "arteries beside
 * the skeleton" symptom.
 *
 * There are two separate corrections, and conflating them is what made this file
 * hard to trust:
 *
 *  1. **Anatomical registration** (`HEIGHT_CONTROL`, `remapLateral`) — a
 *     piecewise-linear fit from the authored frame onto the measured joints. This
 *     fixes *where the joints are*.
 *  2. **The body frame** (`toBodyFrame`) — the transform the loader applies to the
 *     skeleton to bring the GLB into a 175 cm, feet-at-zero frame. Vessels must
 *     receive the same transform, or they sit in a different space from the bones
 *     no matter how good the joint fit is. That was worth 6–13 cm, worst at the
 *     hands, and it was the actual reason the two never lined up.
 */

/** Measured bone bounds, GLB vertex frame (raw), centimetres. */
export const MODEL_BONES = {
  tibia: { minY: -0.6, maxY: 37.4, maxAbsX: 10.9, centreZ: 8.3 },
  femur: { minY: 36.8, maxY: 83.4, maxAbsX: 15.0, centreZ: 8.1 },
  hipBone: { minY: 75.2, maxY: 95.8, maxAbsX: 14.5, centreZ: 7.0 },
  sacrum: { minY: 78.3, maxY: 92.7, maxAbsX: 6.0, centreZ: 3.7 },
  vertebra: { minY: 90.5, maxY: 148.1, maxAbsX: 5.1, centreZ: 5.8 },
  sternum: { minY: 118.0, maxY: 129.0, maxAbsX: 2.4, centreZ: 18.9 },
  clavicle: { minY: 130.9, maxY: 135.5, maxAbsX: 14.5, centreZ: 10.1 },
  scapula: { minY: 118.4, maxY: 135.0, maxAbsX: 16.6, centreZ: 4.9 },
  humerus: { minY: 102.9, maxY: 133.7, maxAbsX: 24.1, centreZ: 7.6, centreX: -19.0 },
  radius: { minY: 80.6, maxY: 103.5, maxAbsX: 28.0, centreZ: 9.4, centreX: -25.0 },
  ulna: { minY: 80.5, maxY: 105.2, maxAbsX: 24.7, centreZ: 8.4, centreX: -22.2 },
} as const;

/**
 * The right hand, measured per bone in the raw frame.
 *
 * Recorded because the hand is what the vessels got most wrong: the authored hand
 * spanned just 7.4 cm from wrist to fingertip against a measured 15.2, so no
 * registration could ever have put a digital vessel on a finger.
 */
export const MODEL_HAND = {
  wristY: 80.5,
  metacarpals: {
    thumb: { centreX: -29.1, minY: 76.0, maxY: 79.7, centreZ: 13.9 },
    index: { centreX: -27.7, minY: 71.9, maxY: 78.7, centreZ: 13.0 },
    middle: { centreX: -26.2, minY: 72.1, maxY: 78.5, centreZ: 12.8 },
    ring: { centreX: -24.8, minY: 72.5, maxY: 78.5, centreZ: 12.9 },
    little: { centreX: -23.5, minY: 73.2, maxY: 78.7, centreZ: 13.2 },
  },
  /** Distal phalanx: the vessel terminus. `tipY` is the free end of the finger. */
  fingertips: {
    thumb: { centreX: -31.7, tipY: 71.9, centreZ: 16.5 },
    index: { centreX: -30.6, tipY: 66.2, centreZ: 17.8 },
    middle: { centreX: -27.6, tipY: 65.3, centreZ: 18.7 },
    ring: { centreX: -24.9, tipY: 66.5, centreZ: 18.7 },
    little: { centreX: -22.3, tipY: 67.7, centreZ: 17.5 },
  },
} as const;

/**
 * Measured bounds of the whole GLB, raw frame.
 *
 * The loader computes its normalisation from these at runtime; they are recorded
 * here so the vessel transform can be derived from the same numbers rather than
 * guessed, and so a mismatch is detectable if the asset is ever replaced.
 */
export const GLB_BOUNDS = {
  min: [-33.4, -7.8, -4.5],
  max: [33.3, 164.1, 24.7],
} as const;

/** Stature the authored data and the loader both target. */
const STATURE_CM = 175;

/** Scale that takes the raw model to 175 cm: 175 / 171.9 = 1.01803. */
const FRAME_SCALE = STATURE_CM / (GLB_BOUNDS.max[1] - GLB_BOUNDS.min[1]);

/**
 * Translation that puts the model's x and z centres on zero and its feet on y = 0.
 *
 * This mirrors `BodyModel`'s normalisation exactly. If the loader's transform and
 * this one ever diverge, the vessels slide out of the skeleton by the difference —
 * which is precisely the bug this constant exists to prevent.
 */
export const FRAME_OFFSET: Vec3 = [
  -((GLB_BOUNDS.min[0] + GLB_BOUNDS.max[0]) / 2) * FRAME_SCALE,
  -GLB_BOUNDS.min[1] * FRAME_SCALE,
  -((GLB_BOUNDS.min[2] + GLB_BOUNDS.max[2]) / 2) * FRAME_SCALE,
];

/**
 * Raw model coordinates -> the frame the skeleton is drawn in.
 *
 * Vessels pass through this, so vessel space and bone space are the same space.
 */
export function toBodyFrame([x, y, z]: Vec3): Vec3 {
  return [
    x * FRAME_SCALE + FRAME_OFFSET[0],
    y * FRAME_SCALE + FRAME_OFFSET[1],
    z * FRAME_SCALE + FRAME_OFFSET[2],
  ];
}

/** Convenience: the rendered height of a raw-frame height. */
function frameY(rawY: number): number {
  return rawY * FRAME_SCALE + FRAME_OFFSET[1];
}

function frameX(rawX: number): number {
  return rawX * FRAME_SCALE + FRAME_OFFSET[0];
}

/**
 * The model's real joints **in the drawn frame**.
 *
 * Where two bones meet, the joint is their shared boundary: the knee is the bottom
 * of the femur, the elbow the bottom of the humerus, and the wrist the bottom of the
 * ulna (which reaches 1 mm lower than the radius).
 */
export const MODEL_LANDMARKS = {
  floor: 0,
  ankle: frameY(MODEL_BONES.tibia.minY),
  knee: frameY(MODEL_BONES.femur.minY),
  hip: frameY(MODEL_BONES.femur.maxY),
  /** Top of the sacrum — the lumbar/abdominal boundary used for abdominal branch heights. */
  lumbarTop: frameY(MODEL_BONES.sacrum.maxY),
  wrist: frameY(MODEL_BONES.ulna.minY),
  elbow: frameY(MODEL_BONES.humerus.minY),
  shoulder: frameY(MODEL_BONES.humerus.maxY),
  clavicle: frameY(MODEL_BONES.clavicle.maxY),
  sternum: frameY(MODEL_BONES.sternum.minY),
  /** Highest vertebra; the head sits above this. */
  neckTop: frameY(MODEL_BONES.vertebra.maxY),
  headTop: frameY(GLB_BOUNDS.max[1]),
} as const;

/**
 * Height remap: authored frame -> drawn frame.
 *
 * Control points are measured joint correspondences, `[authoredY, drawnY]`. Linear
 * between them, clamped outside.
 *
 * The **wrist** control point is load-bearing and was previously missing. Without it
 * the interval 48..92 spanned knee-to-hip in one straight line, so the forearm and
 * hand were interpolated along the thigh's slope and landed 7.7 cm below the real
 * wrist. One map serves both the arm and the leg, because the wrist and the upper
 * thigh genuinely sit at the same height — 3 cm below the hip joint, as in life.
 */
const HEIGHT_CONTROL: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [8, MODEL_LANDMARKS.ankle],
  [48, MODEL_LANDMARKS.knee],
  [82, MODEL_LANDMARKS.wrist],
  [92, MODEL_LANDMARKS.hip],
  [110, MODEL_LANDMARKS.elbow],
  [143, MODEL_LANDMARKS.shoulder],
  [175, MODEL_LANDMARKS.headTop],
];

/**
 * Lateral remap: the body-frame transform, nothing more.
 *
 * Authored x already matched the bones per side — the brachial vessels sit at
 * |x| = 20–21 against a measured humerus centre of 19.0, and the wrist vessels at 23
 * against a radius/ulna centre of 25.0/22.2 — so the only correction is the same
 * 1.8 % enlargement the skeleton receives.
 *
 * This previously applied a 28 % expansion outboard of |x| = 6, which pushed the
 * whole arm about 6 cm lateral of the bone. That gain was fitted against
 * `humerus.centre[0]`, which the measuring script computed by merging every element
 * sharing a BoneParts3D concept name — averaging the left and right humeri into a
 * meaningless number near the midline. The constant was fitted to a corrupted
 * statistic.
 */
export function remapLateral(x: number): number {
  return frameX(x);
}

function remapHeight(y: number): number {
  if (y <= HEIGHT_CONTROL[0][0]) return HEIGHT_CONTROL[0][1];
  const last = HEIGHT_CONTROL[HEIGHT_CONTROL.length - 1];
  if (y >= last[0]) return last[1];

  for (let i = 1; i < HEIGHT_CONTROL.length; i++) {
    const [a0, m0] = HEIGHT_CONTROL[i - 1];
    const [a1, m1] = HEIGHT_CONTROL[i];
    if (y <= a1) {
      const t = (y - a0) / (a1 - a0);
      return m0 + (m1 - m0) * t;
    }
  }
  return y;
}

/**
 * Depth is left alone, and deliberately.
 *
 * Unlike height and width, the authored z values were evidently written **in the
 * drawn frame already**: the aortic plane sits at z = -4 against a rendered
 * vertebral column at -4.4, which is a 0.4 cm match, not a coincidence that survives
 * another transform. Pushing z through `toBodyFrame` would drive the aorta to -14.4
 * and pull the whole trunk apart.
 *
 * The limbs are the exception, and they are handled by authoring them directly in
 * the drawn frame (`frame: 'model'` in `vessels.ts`) rather than by stretching this
 * trunk fit over data it was never fitted to. The measured hand sits at drawn
 * z = +2.7 to +8.8, against authored digital vessels at 0 to 2.4.
 */
function remapDepth(z: number): number {
  return z;
}

/** Maps one authored centreline point into the frame the skeleton is drawn in. */
export function registerToModel([x, y, z]: Point3): Point3 {
  return [remapLateral(x), remapHeight(y), remapDepth(z)];
}

/** Diagnostic: expose the mapping so the debug overlay can show it. */
export function registrationSample(y: number): number {
  return remapHeight(y);
}

export const REGISTRATION_NOTE =
  'Vessel centrelines are authored in an idealised 175 cm frame and registered to the ' +
  'measured BodyParts3D skeleton by a piecewise-linear joint fit, then passed through ' +
  'the same body-frame transform the loader applies to the bones (see landmarks.ts). ' +
  'Limb vessels are authored directly in the drawn frame instead.';
