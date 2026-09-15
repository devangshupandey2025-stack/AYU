/**
 * Body space and the organ table.
 *
 * Coordinates are in **centimetres** for a standing adult, y-up with the floor
 * at y = 0, +x toward the patient's left and +z anterior. Authoring in real
 * units is what lets vessel lengths and calibres feed the resistance model
 * directly, instead of needing a made-up scale factor.
 */

export type Vec3 = readonly [number, number, number];

export const BODY = {
  /** Stature the whole model is authored against. */
  heightCm: 175,
  weightKg: 70,
  /** Reference age, used for the pulse-wave-velocity lookup. */
  ageYears: 35,
  /** Sagittal and coronal half-widths used by the shell and the camera fit. */
  halfWidthCm: 30,
  landmarks: {
    floor: 0,
    toe: 2,
    ankle: 8,
    knee: 48,
    hip: 92,
    umbilicus: 108,
    xiphoid: 125,
    shoulder: 143,
    chin: 155,
    eyes: 165,
    vertex: 175,
  },
  /** Joint positions used to route the limb vessels. */
  joints: {
    shoulder: [18, 143, 0] as Vec3,
    elbow: [21, 110, 0] as Vec3,
    wrist: [23, 88, 0] as Vec3,
    fingers: [24, 78, 0] as Vec3,
    hip: [9, 92, 0] as Vec3,
    knee: [8, 48, 0] as Vec3,
    ankle: [7, 8, 0] as Vec3,
    toes: [7, 2, 6] as Vec3,
  },
} as const;

export type OrganShape = 'ellipsoid' | 'lobed' | 'tubular' | 'flat';

export interface OrganDef {
  id: string;
  name: string;
  abbr: string;
  /** Vascular territory this organ belongs to, used by the perfusion inference. */
  territory: string;
  massG: number;
  /**
   * Fraction of resting cardiac output carried by this organ's own artery.
   * Sums to 1 across the table. Shares follow the standard resting
   * distribution: splanchnic ~27 %, kidneys 20 %, muscle 15 %, brain 13 %,
   * skin 9 %, bone 5 %, coronary 4 %.
   */
  flowShare: number;
  position: Vec3;
  radii: Vec3;
  shape: OrganShape;
  /** Artery that feeds it. */
  arterialPedicle: string;
  /** Vein that drains it. */
  venousDrain: string;
  /** Secondary venous inflow — the portal vein makes the liver the one organ with two supplies. */
  secondaryInflow?: string;
  note?: string;
}

export const ORGANS: readonly OrganDef[] = [
  // ---------------------------------------------------------------- head & neck
  {
    id: 'brain',
    name: 'Brain',
    abbr: 'BRN',
    territory: 'cerebral',
    massG: 1400,
    flowShare: 0.13,
    position: [0, 166, 2],
    radii: [7, 6.4, 8.6],
    shape: 'lobed',
    arterialPedicle: 'right-internal-carotid',
    venousDrain: 'right-internal-jugular-vein',
    note: 'Highest flow per gram after the kidney; autoregulates across 80-180 mmHg.',
  },
  {
    id: 'eyes',
    name: 'Eyes',
    abbr: 'EYE',
    territory: 'cerebral',
    massG: 15,
    flowShare: 0.002,
    position: [3, 163, 8.4],
    radii: [1.3, 1.3, 1.1],
    shape: 'ellipsoid',
    arterialPedicle: 'right-ophthalmic-artery',
    venousDrain: 'right-ophthalmic-vein',
  },
  {
    id: 'thyroid',
    name: 'Thyroid',
    abbr: 'THY',
    territory: 'cervical',
    massG: 20,
    flowShare: 0.005,
    position: [0, 151, 4.4],
    radii: [2.6, 2, 1.4],
    shape: 'lobed',
    arterialPedicle: 'right-superior-thyroid-artery',
    venousDrain: 'right-internal-jugular-vein',
  },

  // ------------------------------------------------------------------ thorax
  {
    id: 'heart',
    name: 'Heart',
    abbr: 'HRT',
    territory: 'coronary',
    massG: 300,
    flowShare: 0.04,
    position: [1.5, 122, 3],
    radii: [6.5, 6, 5],
    shape: 'lobed',
    arterialPedicle: 'left-coronary-artery',
    venousDrain: 'coronary-sinus',
    note: 'Supplies itself first — coronary flow is phasic and peaks in diastole.',
  },
  {
    id: 'right-lung',
    name: 'Right lung',
    abbr: 'RLG',
    territory: 'pulmonary-bronchial',
    massG: 550,
    flowShare: 0.006,
    position: [-9, 131, 0],
    radii: [7, 12, 8],
    shape: 'lobed',
    arterialPedicle: 'right-bronchial-artery',
    venousDrain: 'right-pulmonary-vein',
    note: 'Bronchial (nutritive) supply only; the pulmonary circuit handles gas exchange.',
  },
  {
    id: 'left-lung',
    name: 'Left lung',
    abbr: 'LLG',
    territory: 'pulmonary-bronchial',
    massG: 450,
    flowShare: 0.005,
    position: [9, 131, 0],
    radii: [6.4, 12, 8],
    shape: 'lobed',
    arterialPedicle: 'left-bronchial-artery',
    venousDrain: 'left-pulmonary-vein',
  },
  // -------------------------------------------------------------- abdomen
  {
    id: 'liver',
    name: 'Liver',
    abbr: 'LIV',
    territory: 'splanchnic',
    massG: 1500,
    flowShare: 0.065,
    position: [-8, 126, 4],
    radii: [11, 6.5, 8],
    shape: 'lobed',
    arterialPedicle: 'common-hepatic-artery',
    venousDrain: 'right-hepatic-vein',
    secondaryInflow: 'portal-vein',
    note: 'Dual supply: ~25 % hepatic artery, ~75 % portal vein from the gut.',
  },
  {
    id: 'spleen',
    name: 'Spleen',
    abbr: 'SPL',
    territory: 'splanchnic',
    massG: 150,
    flowShare: 0.015,
    position: [10, 128, -2],
    radii: [4, 4.4, 6],
    shape: 'ellipsoid',
    arterialPedicle: 'splenic-artery',
    venousDrain: 'splenic-vein',
  },
  {
    id: 'stomach',
    name: 'Stomach',
    abbr: 'STM',
    territory: 'splanchnic',
    massG: 150,
    flowShare: 0.015,
    position: [3, 126, 2],
    radii: [7, 4.6, 5],
    shape: 'tubular',
    arterialPedicle: 'left-gastric-artery',
    venousDrain: 'portal-vein',
  },
  {
    id: 'pancreas',
    name: 'Pancreas',
    abbr: 'PAN',
    territory: 'splanchnic',
    massG: 100,
    flowShare: 0.015,
    position: [-1, 128, 0],
    radii: [9, 2.4, 3],
    shape: 'tubular',
    arterialPedicle: 'splenic-artery',
    venousDrain: 'splenic-vein',
  },
  {
    id: 'small-intestine',
    name: 'Small intestine',
    abbr: 'SBI',
    territory: 'splanchnic',
    massG: 1000,
    flowShare: 0.08,
    position: [-4, 112, 2],
    radii: [9, 8.5, 7],
    shape: 'tubular',
    arterialPedicle: 'superior-mesenteric-artery',
    venousDrain: 'portal-vein',
    note: 'Largest single contributor to the portal circulation.',
  },
  {
    id: 'large-intestine',
    name: 'Large intestine',
    abbr: 'LBI',
    territory: 'splanchnic',
    massG: 600,
    flowShare: 0.03,
    position: [3, 112, 1],
    radii: [11, 8.5, 8],
    shape: 'tubular',
    arterialPedicle: 'inferior-mesenteric-artery',
    venousDrain: 'portal-vein',
  },
  {
    id: 'right-kidney',
    name: 'Right kidney',
    abbr: 'RKD',
    territory: 'renal',
    massG: 150,
    flowShare: 0.1,
    position: [-6.5, 125, -7],
    radii: [3, 5.4, 3],
    shape: 'lobed',
    arterialPedicle: 'right-renal-artery',
    venousDrain: 'right-renal-vein',
    note: 'Receives the highest flow per gram of any organ — ~400 mL/100 g/min.',
  },
  {
    id: 'left-kidney',
    name: 'Left kidney',
    abbr: 'LKD',
    territory: 'renal',
    massG: 150,
    flowShare: 0.1,
    position: [6.5, 125, -7],
    radii: [3, 5.4, 3],
    shape: 'lobed',
    arterialPedicle: 'left-renal-artery',
    venousDrain: 'left-renal-vein',
  },
  {
    id: 'right-adrenal',
    name: 'Right adrenal',
    abbr: 'RAD',
    territory: 'renal',
    massG: 6,
    flowShare: 0.0025,
    position: [-6.5, 130, -6],
    radii: [1.6, 1.1, 1.4],
    shape: 'flat',
    arterialPedicle: 'right-suprarenal-artery',
    venousDrain: 'right-renal-vein',
  },
  {
    id: 'left-adrenal',
    name: 'Left adrenal',
    abbr: 'LAD',
    territory: 'renal',
    massG: 6,
    flowShare: 0.0025,
    position: [6.5, 130, -6],
    radii: [1.6, 1.1, 1.4],
    shape: 'flat',
    arterialPedicle: 'left-suprarenal-artery',
    venousDrain: 'left-renal-vein',
  },
  {
    id: 'bladder',
    name: 'Bladder',
    abbr: 'BLD',
    territory: 'pelvic',
    massG: 50,
    flowShare: 0.002,
    position: [0, 100, 4],
    radii: [4, 3.4, 3.4],
    shape: 'ellipsoid',
    arterialPedicle: 'right-superior-vesical-artery',
    venousDrain: 'right-internal-iliac-vein',
  },
  {
    id: 'pelvis',
    name: 'Pelvic organs',
    abbr: 'PLV',
    territory: 'pelvic',
    massG: 100,
    flowShare: 0.003,
    position: [0, 98, 0],
    radii: [5, 4, 4],
    shape: 'ellipsoid',
    arterialPedicle: 'right-internal-iliac-artery',
    venousDrain: 'right-internal-iliac-vein',
  },

  // ------------------------------------------------- distal tissue beds
  {
    id: 'skin',
    name: 'Skin (head & trunk)',
    abbr: 'SKN',
    territory: 'cutaneous',
    massG: 2000,
    flowShare: 0.016,
    position: [0, 120, 0],
    radii: [26, 40, 12],
    shape: 'flat',
    arterialPedicle: 'right-external-carotid',
    venousDrain: 'superior-vena-cava',
    note: 'Largest vasomotor reserve — flow can vary 10-fold with thermoregulation.',
  },
  {
    id: 'skeletal-muscle',
    name: 'Axial muscle',
    abbr: 'MSL',
    territory: 'muscular',
    massG: 8000,
    flowShare: 0.05,
    position: [0, 90, 0],
    radii: [20, 30, 10],
    shape: 'flat',
    arterialPedicle: 'right-common-femoral-artery',
    venousDrain: 'inferior-vena-cava',
    note: 'Only ~3 mL/100 g/min at rest but up to 20-fold during exercise.',
  },
  {
    id: 'right-upper-limb',
    name: 'Right upper limb',
    abbr: 'RUL',
    territory: 'upper-limb',
    massG: 4000,
    flowShare: 0.038,
    position: [-22, 110, 0],
    radii: [4, 34, 4],
    shape: 'tubular',
    arterialPedicle: 'right-deep-palmar-arch',
    venousDrain: 'right-subclavian-vein',
  },
  {
    id: 'left-upper-limb',
    name: 'Left upper limb',
    abbr: 'LUL',
    territory: 'upper-limb',
    massG: 4000,
    flowShare: 0.038,
    position: [22, 110, 0],
    radii: [4, 34, 4],
    shape: 'tubular',
    arterialPedicle: 'left-deep-palmar-arch',
    venousDrain: 'left-subclavian-vein',
  },
  {
    id: 'right-lower-limb',
    name: 'Right lower limb',
    abbr: 'RLL',
    territory: 'lower-limb',
    massG: 10000,
    flowShare: 0.068,
    position: [-8, 50, 0],
    radii: [6, 46, 6],
    shape: 'tubular',
    arterialPedicle: 'right-dorsalis-pedis-artery',
    venousDrain: 'right-common-femoral-vein',
  },
  {
    id: 'left-lower-limb',
    name: 'Left lower limb',
    abbr: 'LLL',
    territory: 'lower-limb',
    massG: 10000,
    flowShare: 0.068,
    position: [8, 50, 0],
    radii: [6, 46, 6],
    shape: 'tubular',
    arterialPedicle: 'left-dorsalis-pedis-artery',
    venousDrain: 'left-common-femoral-vein',
  },
  {
    id: 'bone-marrow',
    name: 'Bone marrow',
    abbr: 'BMR',
    territory: 'skeletal',
    massG: 2000,
    flowShare: 0.05,
    position: [0, 85, 0],
    radii: [24, 85, 10],
    shape: 'flat',
    arterialPedicle: 'right-internal-iliac-artery',
    venousDrain: 'inferior-vena-cava',
  },
  {
    id: 'other-tissue',
    name: 'Other tissue',
    abbr: 'OTH',
    territory: 'systemic',
    massG: 18000,
    flowShare: 0.062,
    position: [0, 105, 0],
    radii: [26, 86, 13],
    shape: 'flat',
    arterialPedicle: 'right-external-iliac-artery',
    venousDrain: 'inferior-vena-cava',
    note: 'Connective tissue, fat and the remainder of the systemic bed.',
  },
];

export const ORGAN_BY_ID: Record<string, OrganDef> = Object.fromEntries(
  ORGANS.map((organ) => [organ.id, organ]),
);

/**
 * Perfusion rate in mL per 100 g per minute, derived from the organ's share of
 * cardiac output so the table can never disagree with itself.
 */
export function organPerfusion(organ: OrganDef, cardiacOutputMlMin: number): number {
  return ((organ.flowShare * cardiacOutputMlMin) / organ.massG) * 100;
}

/** Tissue masses that the flow shares were calibrated against. */
export const TOTAL_TISSUE_MASS_G = ORGANS.reduce((sum, organ) => sum + organ.massG, 0);
export const TOTAL_FLOW_SHARE = ORGANS.reduce((sum, organ) => sum + organ.flowShare, 0);
