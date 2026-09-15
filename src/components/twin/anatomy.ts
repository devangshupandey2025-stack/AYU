import * as THREE from 'three';

export type Vec3 = readonly [number, number, number];

/**
 * Anatomy space
 * -------------
 * Every coordinate below lives in the same frame as the normalised heart that
 * `HeartModel` produces: max dimension 2.2 units, centred on the origin.
 *
 * At the model's real scale one unit is ≈ 4.5 cm, so the calibres here are close
 * to true luminal diameters — the ascending aorta is ≈ 2.7 cm across, the common
 * carotid ≈ 7 mm, the MCA ≈ 4 mm, the vertebral ≈ 4 mm. Those ratios are what
 * make the tree read as anatomy rather than as generic tubing.
 *
 * Axes: +x = patient's left, +y = superior, +z = anterior.
 *
 * The great-vessel anchors were derived from the valve centroids in
 * `docs/audit/asset-inventory.json`, pushed through the identical scale/offset
 * `HeartModel` applies to the GLB, so the aorta and pulmonary trunk emerge from
 * the true aortic and pulmonary roots rather than from an eyeballed position.
 */
export const AORTIC_ROOT: Vec3 = [-0.211, 0.409, -0.317];
export const PULMONARY_ROOT: Vec3 = [-0.027, 0.573, -0.076];

/** Superior extent of the heart mesh — the base the great vessels leave from. */
export const HEART_BASE_Y = 0.933;

/**
 * Pulse-wave velocity expressed as milliseconds of transit delay per unit of
 * length, tuned so the wave reaches the circle of Willis roughly 140 ms after
 * the R-peak — the physiological order of magnitude for carotid–cerebral transit.
 */
export const PULSE_WAVE_MS_PER_UNIT = 26;

/** Translucent cerebral envelope the intracranial arteries are suspended within. */
export const BRAIN = {
  center: [0, 2.62, 0.02] as Vec3,
  radii: [1.15, 0.86, 1.35] as Vec3,
};

/** Cerebellum: posterior-inferior to the cerebrum, behind the brainstem. */
export const CEREBELLUM = {
  center: [0, 1.92, -0.74] as Vec3,
  radii: [0.5, 0.3, 0.38] as Vec3,
};

/** Midbrain → pons → medulla, with the calibre of each segment. */
export const BRAINSTEM = {
  points: [
    [0, 1.4, -0.4],
    [0, 1.62, -0.45],
    [0, 1.88, -0.46],
    [0, 2.12, -0.43],
    [0, 2.3, -0.38],
  ] as Vec3[],
  radii: [0.1, 0.155, 0.185, 0.15, 0.115],
};

export type VesselSide = 'right' | 'left' | 'midline';
export type VesselTier = 'central' | 'cervical' | 'intracranial';
export type BloodOxygenation = 'oxygenated' | 'deoxygenated';

export interface VesselDef {
  /** Base identifier, without the side prefix. */
  id: string;
  /** Display name without the side prefix. */
  label: string;
  /** Short clinical abbreviation for the compact legend. */
  abbr: string;
  side: VesselSide;
  tier: VesselTier;
  oxygenation: BloodOxygenation;
  /** Right-sided vessels flagged here are also emitted mirrored to the left. */
  mirrored?: boolean;
  /** Proximal wall radius, in anatomy units. */
  radius: number;
  /** Distal wall radius; defaults to `radius`. */
  radiusEnd?: number;
  /** Pulse-wave arrival at the proximal end, in ms after the R-peak. */
  onsetMs: number;
  /** Centreline control points. */
  points: Vec3[];
  /** Tissue perfused — surfaced in the HUD legend. */
  territory: string;
  /** Flow particles per unit of length; omit to skip the stream for this vessel. */
  flowDensity?: number;
  /** Listed in the HUD legend. Mirrored cortical twigs stay out of it. */
  primary?: boolean;
}

const DEFS: VesselDef[] = [
  // ---------------------------------------------------------------------------
  // Central great vessels
  // ---------------------------------------------------------------------------
  {
    id: 'aorta',
    label: 'Aorta',
    abbr: 'AO',
    side: 'midline',
    tier: 'central',
    oxygenation: 'oxygenated',
    radius: 0.3,
    radiusEnd: 0.2,
    onsetMs: 0,
    territory: 'Systemic circulation',
    flowDensity: 2,
    primary: true,
    points: [
      [-0.211, 0.42, -0.3],
      [-0.16, 0.72, -0.26],
      [-0.08, 0.98, -0.2],
      [0.04, 1.22, -0.12],
      [0.16, 1.36, -0.02],
      [0.26, 1.34, 0.1],
      [0.32, 1.16, 0.16],
      [0.35, 0.8, 0.15],
      [0.36, 0.2, 0.1],
      [0.37, -0.6, 0.04],
      [0.37, -1.45, 0.0],
    ],
  },
  {
    id: 'pulmonary-trunk',
    label: 'Pulmonary trunk',
    abbr: 'PT',
    side: 'midline',
    tier: 'central',
    oxygenation: 'deoxygenated',
    radius: 0.27,
    radiusEnd: 0.2,
    onsetMs: 0,
    territory: 'Pulmonary circulation',
    flowDensity: 2,
    primary: true,
    points: [
      [-0.027, 0.573, -0.076],
      [0.06, 0.86, 0.02],
      [0.14, 1.08, 0.06],
      [0.18, 1.2, 0.06],
    ],
  },
  {
    id: 'superior-vena-cava',
    label: 'Superior vena cava',
    abbr: 'SVC',
    side: 'right',
    tier: 'central',
    oxygenation: 'deoxygenated',
    radius: 0.2,
    radiusEnd: 0.19,
    onsetMs: 40,
    territory: 'Venous return',
    primary: true,
    points: [
      [-0.72, 1.3, 0.06],
      [-0.66, 1.05, 0.04],
      [-0.6, 0.86, 0.02],
      [-0.58, 0.78, 0.02],
    ],
  },
  {
    id: 'left-pulmonary-artery',
    label: 'Left pulmonary artery',
    abbr: 'LPA',
    side: 'left',
    tier: 'central',
    oxygenation: 'deoxygenated',
    radius: 0.17,
    radiusEnd: 0.1,
    onsetMs: 23,
    territory: 'Left lung',
    primary: true,
    points: [
      [0.18, 1.2, 0.06],
      [0.4, 1.16, 0.1],
      [0.64, 1.08, 0.12],
      [0.92, 0.98, 0.1],
    ],
  },
  {
    id: 'right-pulmonary-artery',
    label: 'Right pulmonary artery',
    abbr: 'RPA',
    side: 'right',
    tier: 'central',
    oxygenation: 'deoxygenated',
    radius: 0.17,
    radiusEnd: 0.1,
    onsetMs: 23,
    territory: 'Right lung',
    // Courses posterior to the ascending aorta, as in life.
    primary: true,
    points: [
      [0.18, 1.18, 0.02],
      [0.04, 1.24, -0.16],
      [-0.18, 1.22, -0.22],
      [-0.42, 1.16, -0.24],
      [-0.62, 1.06, -0.24],
    ],
  },

  // ---------------------------------------------------------------------------
  // Cervical and upper-limb vessels
  // ---------------------------------------------------------------------------
  {
    id: 'brachiocephalic-trunk',
    label: 'Brachiocephalic trunk',
    abbr: 'BCT',
    side: 'right',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.14,
    radiusEnd: 0.11,
    onsetMs: 34,
    territory: 'Right head, neck & arm',
    flowDensity: 1,
    primary: true,
    points: [
      [-0.05, 1.3, -0.2],
      [-0.15, 1.36, -0.19],
      [-0.23, 1.42, -0.17],
      [-0.27, 1.46, -0.16],
    ],
  },
  {
    id: 'common-carotid',
    label: 'Common carotid artery',
    abbr: 'CCA',
    side: 'right',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.085,
    radiusEnd: 0.075,
    onsetMs: 56,
    territory: 'Anterior & middle cerebral territories',
    primary: true,
    points: [
      [-0.27, 1.46, -0.16],
      [-0.27, 1.56, -0.11],
      [-0.26, 1.66, -0.05],
    ],
  },
  {
    id: 'common-carotid',
    label: 'Common carotid artery',
    abbr: 'CCA',
    side: 'left',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.085,
    radiusEnd: 0.075,
    onsetMs: 44,
    territory: 'Anterior & middle cerebral territories',
    primary: true,
    points: [
      [0.1, 1.34, -0.06],
      [0.18, 1.46, -0.06],
      [0.24, 1.56, -0.05],
      [0.26, 1.66, -0.05],
    ],
  },
  {
    id: 'subclavian-artery',
    label: 'Subclavian artery',
    abbr: 'SA',
    side: 'right',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.12,
    radiusEnd: 0.095,
    onsetMs: 56,
    territory: 'Right upper limb',
    primary: true,
    points: [
      [-0.27, 1.46, -0.16],
      [-0.4, 1.44, -0.22],
      [-0.52, 1.38, -0.24],
      [-0.64, 1.28, -0.26],
    ],
  },
  {
    id: 'subclavian-artery',
    label: 'Subclavian artery',
    abbr: 'SA',
    side: 'left',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.12,
    radiusEnd: 0.095,
    onsetMs: 46,
    territory: 'Left upper limb',
    primary: true,
    points: [
      [0.2, 1.3, 0.06],
      [0.34, 1.4, 0.02],
      [0.46, 1.44, -0.12],
      [0.56, 1.4, -0.22],
      [0.66, 1.28, -0.26],
    ],
  },
  {
    id: 'vertebral-artery',
    label: 'Vertebral artery',
    abbr: 'VA',
    side: 'right',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.042,
    radiusEnd: 0.038,
    onsetMs: 74,
    territory: 'Brainstem, cerebellum & posterior cerebrum',
    mirrored: true,
    primary: true,
    points: [
      [-0.46, 1.42, -0.24],
      [-0.36, 1.58, -0.3],
      [-0.24, 1.72, -0.33],
      [-0.12, 1.82, -0.32],
      [0.0, 1.86, -0.3],
    ],
  },
  {
    id: 'internal-carotid',
    label: 'Internal carotid artery',
    abbr: 'ICA',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.062,
    radiusEnd: 0.052,
    onsetMs: 88,
    territory: 'Anterior & middle cerebral territories',
    flowDensity: 1.6,
    mirrored: true,
    primary: true,
    // Includes the characteristic carotid siphon at the skull base.
    points: [
      [-0.26, 1.66, -0.05],
      [-0.23, 1.76, -0.01],
      [-0.24, 1.86, 0.03],
      [-0.21, 1.94, 0.06],
      [-0.23, 1.99, 0.05],
      [-0.2, 2.02, 0.06],
    ],
  },
  {
    id: 'external-carotid',
    label: 'External carotid artery',
    abbr: 'ECA',
    side: 'right',
    tier: 'cervical',
    oxygenation: 'oxygenated',
    radius: 0.05,
    radiusEnd: 0.038,
    onsetMs: 88,
    territory: 'Face & scalp',
    mirrored: true,
    primary: true,
    points: [
      [-0.26, 1.66, -0.05],
      [-0.32, 1.76, 0.03],
      [-0.4, 1.86, 0.11],
      [-0.48, 1.94, 0.18],
      [-0.56, 2.0, 0.24],
    ],
  },

  // ---------------------------------------------------------------------------
  // Intracranial — posterior circulation
  // ---------------------------------------------------------------------------
  {
    id: 'basilar-artery',
    label: 'Basilar artery',
    abbr: 'BA',
    side: 'midline',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.055,
    radiusEnd: 0.045,
    onsetMs: 104,
    territory: 'Brainstem, cerebellum & posterior cerebrum',
    flowDensity: 2.2,
    primary: true,
    points: [
      [0.0, 1.86, -0.3],
      [0.0, 1.96, -0.29],
      [0.0, 2.06, -0.28],
      [0.0, 2.14, -0.26],
    ],
  },
  {
    id: 'posterior-cerebral-artery',
    label: 'Posterior cerebral artery',
    abbr: 'PCA',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.042,
    radiusEnd: 0.028,
    onsetMs: 116,
    territory: 'Occipital lobe & inferior temporal lobe',
    mirrored: true,
    primary: true,
    points: [
      [0.0, 2.14, -0.26],
      [-0.16, 2.12, -0.32],
      [-0.34, 2.06, -0.36],
      [-0.54, 2.0, -0.34],
      [-0.74, 1.99, -0.24],
    ],
  },
  {
    id: 'superior-cerebellar-artery',
    label: 'Superior cerebellar artery',
    abbr: 'SCA',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.032,
    radiusEnd: 0.022,
    onsetMs: 116,
    territory: 'Superior cerebellum',
    mirrored: true,
    primary: true,
    points: [
      [0.0, 2.14, -0.26],
      [-0.14, 2.06, -0.38],
      [-0.28, 1.98, -0.48],
      [-0.4, 1.94, -0.56],
    ],
  },
  {
    id: 'posterior-communicating-artery',
    label: 'Posterior communicating artery',
    abbr: 'PComm',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.026,
    radiusEnd: 0.022,
    onsetMs: 108,
    territory: 'Circle of Willis anastomosis',
    mirrored: true,
    primary: true,
    points: [
      [-0.2, 2.02, 0.06],
      [-0.21, 2.05, -0.04],
      [-0.2, 2.09, -0.13],
      [-0.17, 2.13, -0.27],
    ],
  },

  // ---------------------------------------------------------------------------
  // Intracranial — anterior circulation
  // ---------------------------------------------------------------------------
  {
    id: 'middle-cerebral-artery',
    label: 'Middle cerebral artery',
    abbr: 'MCA',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.048,
    radiusEnd: 0.03,
    onsetMs: 120,
    territory: 'Lateral cerebral cortex',
    flowDensity: 1.4,
    mirrored: true,
    primary: true,
    points: [
      [-0.2, 2.02, 0.06],
      [-0.32, 2.12, 0.12],
      [-0.5, 2.2, 0.2],
      [-0.68, 2.24, 0.28],
      [-0.86, 2.22, 0.34],
    ],
  },
  {
    id: 'anterior-cerebral-artery',
    label: 'Anterior cerebral artery',
    abbr: 'ACA',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.042,
    radiusEnd: 0.028,
    onsetMs: 120,
    territory: 'Medial cerebral cortex',
    mirrored: true,
    primary: true,
    points: [
      [-0.2, 2.02, 0.06],
      [-0.14, 2.06, -0.02],
      [-0.08, 2.16, -0.08],
      [-0.04, 2.3, -0.12],
      [-0.02, 2.44, -0.14],
    ],
  },
  {
    id: 'anterior-communicating-artery',
    label: 'Anterior communicating artery',
    abbr: 'AComm',
    side: 'midline',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.026,
    onsetMs: 136,
    territory: 'Circle of Willis anastomosis',
    primary: true,
    points: [
      [0.02, 2.44, -0.14],
      [0.0, 2.45, -0.145],
      [-0.02, 2.44, -0.14],
    ],
  },

  // ---------------------------------------------------------------------------
  // Cortical twigs — present for richness, hidden from the legend
  // ---------------------------------------------------------------------------
  {
    id: 'mca-frontal-branch',
    label: 'Frontal MCA branch',
    abbr: 'M2',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.024,
    radiusEnd: 0.012,
    onsetMs: 136,
    territory: 'Lateral cerebral cortex',
    mirrored: true,
    points: [
      [-0.5, 2.2, 0.2],
      [-0.62, 2.34, 0.28],
      [-0.72, 2.46, 0.32],
    ],
  },
  {
    id: 'mca-temporal-branch',
    label: 'Temporal MCA branch',
    abbr: 'M3',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.022,
    radiusEnd: 0.011,
    onsetMs: 138,
    territory: 'Inferior temporal lobe',
    mirrored: true,
    points: [
      [-0.68, 2.24, 0.28],
      [-0.8, 2.16, 0.36],
      [-0.88, 2.16, 0.44],
    ],
  },
  {
    id: 'aca-callosal-branch',
    label: 'Callosomarginal branch',
    abbr: 'A2',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.022,
    radiusEnd: 0.011,
    onsetMs: 138,
    territory: 'Medial cerebral cortex',
    mirrored: true,
    points: [
      [-0.08, 2.16, -0.08],
      [-0.11, 2.32, -0.14],
      [-0.13, 2.48, -0.18],
    ],
  },
  {
    id: 'pericallosal-artery',
    label: 'Pericallosal artery',
    abbr: 'A3',
    side: 'midline',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.03,
    radiusEnd: 0.016,
    onsetMs: 140,
    territory: 'Medial cerebral cortex',
    primary: true,
    points: [
      [-0.02, 2.44, -0.14],
      [0.0, 2.72, -0.16],
      [0.0, 3.0, -0.14],
      [0.0, 3.22, -0.08],
    ],
  },
  {
    id: 'mca-frontoparietal-branch',
    label: 'Frontoparietal MCA branch',
    abbr: 'M2',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.026,
    radiusEnd: 0.013,
    onsetMs: 136,
    territory: 'Lateral cerebral cortex',
    mirrored: true,
    points: [
      [-0.5, 2.2, 0.2],
      [-0.6, 2.5, 0.24],
      [-0.68, 2.84, 0.18],
      [-0.72, 3.14, 0.06],
    ],
  },
  {
    id: 'mca-parietal-branch',
    label: 'Parietal MCA branch',
    abbr: 'M3',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.024,
    radiusEnd: 0.012,
    onsetMs: 138,
    territory: 'Lateral cerebral cortex',
    mirrored: true,
    points: [
      [-0.68, 2.24, 0.28],
      [-0.8, 2.52, 0.3],
      [-0.86, 2.84, 0.24],
      [-0.84, 3.06, 0.1],
    ],
  },
  {
    id: 'pca-calcarine-branch',
    label: 'Calcarine PCA branch',
    abbr: 'P3',
    side: 'right',
    tier: 'intracranial',
    oxygenation: 'oxygenated',
    radius: 0.024,
    radiusEnd: 0.012,
    onsetMs: 136,
    territory: 'Occipital lobe',
    mirrored: true,
    points: [
      [-0.54, 2.0, -0.34],
      [-0.66, 2.26, -0.34],
      [-0.7, 2.54, -0.3],
      [-0.68, 2.8, -0.2],
    ],
  },
];

export interface ResolvedVessel {
  /** Unique key, e.g. `right-internal-carotid`. */
  key: string;
  id: string;
  /** Side-qualified display name. */
  name: string;
  abbr: string;
  side: VesselSide;
  tier: VesselTier;
  oxygenation: BloodOxygenation;
  territory: string;
  primary: boolean;
  radius: number;
  radiusEnd: number;
  onsetMs: number;
  /** Pulse transit across the vessel's own length, in ms. */
  travelMs: number;
  length: number;
  curve: THREE.CatmullRomCurve3;
  /** Label anchor, marginally past the midpoint so it clears junctions. */
  anchor: THREE.Vector3;
  /** Number of flow particles to allocate for this vessel. */
  particleCount: number;
}

function sideQualified(side: VesselSide, label: string): string {
  if (side === 'midline') return label;
  return `${side === 'right' ? 'Right' : 'Left'} ${label}`;
}

function buildVessel(def: VesselDef, mirror: boolean): ResolvedVessel {
  const flip = mirror ? -1 : 1;
  const side: VesselSide = mirror ? 'left' : def.side;

  const points = def.points.map((p) => new THREE.Vector3(p[0] * flip, p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const length = curve.getLength();

  return {
    key: `${side}-${def.id}`,
    id: def.id,
    name: sideQualified(side, def.label),
    abbr: def.abbr,
    side,
    tier: def.tier,
    oxygenation: def.oxygenation,
    territory: def.territory,
    primary: def.primary ?? false,
    radius: def.radius,
    radiusEnd: def.radiusEnd ?? def.radius,
    onsetMs: def.onsetMs,
    travelMs: length * PULSE_WAVE_MS_PER_UNIT,
    length,
    curve,
    anchor: curve.getPointAt(0.55),
    particleCount: def.flowDensity
      ? Math.max(3, Math.min(46, Math.round(length * def.flowDensity * 6)))
      : 0,
  };
}

/** Expands the authored right-sided definitions into the complete bilateral tree. */
export function buildVasculature(): ResolvedVessel[] {
  const vessels: ResolvedVessel[] = [];
  for (const def of DEFS) {
    vessels.push(buildVessel(def, false));
    if (def.mirrored) vessels.push(buildVessel(def, true));
  }
  return vessels;
}

/** The order the HUD legend groups vessels in. */
export const LEGEND_TIERS: VesselTier[] = ['central', 'cervical', 'intracranial'];

export const TIER_LABELS: Record<VesselTier, string> = {
  central: 'Great vessels',
  cervical: 'Cervical & upper limb',
  intracranial: 'Cerebral circulation',
};
