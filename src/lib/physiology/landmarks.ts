import type { Point3 } from './network';

export type Vec3 = readonly [number, number, number];

/**
 * Model-derived anatomical landmarks.
 *
 * These are **measured** from the BodyParts3D skeleton in `models/human-body.glb`,
 * not invented. Each value is a joint position in the model's own frame
 * (centimetres, Y-up, feet at y = 0), obtained by reading the bounds of the
 * identified bone meshes. Reproduce with `scratch/measure-landmarks.mjs`.
 *
 * Why this file exists
 * --------------------
 * The vascular centrelines in `vessels.ts` were authored against an idealised
 * 175 cm adult whose joints sat at invented heights. The actual model's joints sit
 * 7–11 cm lower and its limbs are ~25 % wider, so every vessel landed in the wrong
 * tissue plane — the "arteries beside the skeleton" symptom.
 *
 * `REGISTRATION` is a piecewise-linear fit between those two frames, derived from
 * measured correspondences rather than eyeballed offsets. It is applied once, when
 * the vascular graph is resolved, so the authored data stays readable in its own
 * frame and the correction lives in one auditable place.
 */

/** Measured bone bounds, model frame, centimetres. */
export const MODEL_BONES = {
  tibia: { minY: -0.6, maxY: 37.4, maxAbsX: 10.9, centreZ: 8.3 },
  femur: { minY: 36.8, maxY: 83.4, maxAbsX: 15.0, centreZ: 8.1 },
  hipBone: { minY: 75.2, maxY: 95.8, maxAbsX: 14.5, centreZ: 7.0 },
  sacrum: { minY: 78.3, maxY: 92.7, maxAbsX: 6.0, centreZ: 3.7 },
  vertebra: { minY: 90.5, maxY: 148.1, maxAbsX: 5.1, centreZ: 5.8 },
  sternum: { minY: 118.0, maxY: 129.0, maxAbsX: 2.4, centreZ: 18.9 },
  clavicle: { minY: 130.9, maxY: 135.5, maxAbsX: 14.5, centreZ: 10.1 },
  scapula: { minY: 118.4, maxY: 135.0, maxAbsX: 16.6, centreZ: 4.9 },
  humerus: { minY: 102.9, maxY: 133.7, maxAbsX: 24.1, centreZ: 7.6 },
  radius: { minY: 80.6, maxY: 103.5, maxAbsX: 28.0, centreZ: 9.4 },
  ulna: { minY: 80.5, maxY: 105.2, maxAbsX: 24.7, centreZ: 8.4 },
} as const;

/**
 * The model's real joints, derived from the bounds above.
 *
 * Where two bones meet, the joint is their shared boundary: the knee is the bottom
 * of the femur, the elbow the bottom of the humerus, and so on.
 */
export const MODEL_LANDMARKS = {
  floor: 0,
  ankle: 1.5,
  knee: 37.0,
  hip: 83.4,
  /** Top of the sacrum — the lumbar/abdominal boundary used for abdominal branch heights. */
  lumbarTop: 92.7,
  elbow: 103.0,
  wrist: 80.5,
  shoulder: 133.7,
  clavicle: 133.2,
  sternum: 123.5,
  /** Highest vertebra; the head sits above this. */
  neckTop: 148.1,
  headTop: 166,
} as const;

/**
 * Height remap: authored frame -> model frame.
 *
 * Control points are measured joint correspondences, `[authoredY, modelY]`. Linear
 * between them, clamped outside. The vertical error was the dominant one, and it
 * was also the most consistent — every joint was 7–11 cm too high.
 */
const HEIGHT_CONTROL: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [8, MODEL_LANDMARKS.ankle],
  [48, MODEL_LANDMARKS.knee],
  [92, MODEL_LANDMARKS.hip],
  [110, MODEL_LANDMARKS.elbow],
  [143, MODEL_LANDMARKS.shoulder],
  [175, MODEL_LANDMARKS.headTop],
];

/**
 * Lateral remap.
 *
 * The model's limbs are wider than the authored figure: the humerus reaches
 * |x| = 24.1 against an authored shoulder at 18, and the radius reaches 28.0
 * against an authored wrist at 23. Scaling is applied only outboard of the trunk
 * so the aorta and vena cava keep their positions on the midline.
 */
const LATERAL_START = 6;
const LATERAL_FULL = 20;
const LATERAL_GAIN = 0.28;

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

function remapLateral(x: number): number {
  const magnitude = Math.abs(x);
  if (magnitude <= LATERAL_START) return x;

  // Smooth ramp from the trunk out to the limbs, so joints do not kink.
  const t = Math.min(1, Math.max(0, (magnitude - LATERAL_START) / (LATERAL_FULL - LATERAL_START)));
  const eased = t * t * (3 - 2 * t);
  return Math.sign(x) * magnitude * (1 + LATERAL_GAIN * eased);
}

/**
 * Depth is left alone.
 *
 * Measured spherical alignment is already close once the runtime re-centres the
 * model on its bounding box (model vertebral column z = +5.8 raw, which becomes
 * -6.3 after centring, against an authored aortic plane near -4). Adding a depth
 * fudge here would be the guessing this file exists to replace.
 */
function remapDepth(z: number): number {
  return z;
}

/** Maps one authored centreline point into the model's anatomical frame. */
export function registerToModel([x, y, z]: Point3): Point3 {
  return [remapLateral(x), remapHeight(y), remapDepth(z)];
}

/** Diagnostic: expose the mapping so the debug overlay can show it. */
export function registrationSample(y: number): number {
  return remapHeight(y);
}

export const REGISTRATION_NOTE =
  'Vessel centrelines are authored in an idealised 175 cm frame and registered to the ' +
  'measured BodyParts3D skeleton by a piecewise-linear fit (see landmarks.ts). ' +
  'Vertical error before registration was 7-11 cm at every joint.';
