/**
 * Terminal beds.
 *
 * The flow distribution is **authored**, not inferred. Deriving a bed from a
 * vessel's `serves` field looked reasonable until it silently routed every gram
 * of muscle through one femoral artery and left the brachial artery carrying no
 * flow at all. Naming each bed explicitly keeps the shares summing to exactly 1
 * and makes an unperfused conduit immediately obvious.
 *
 * `share` is a fraction of resting cardiac output. The totals follow the standard
 * resting distribution: splanchnic ~27 %, kidneys 20 %, muscle 15 %, brain 13 %,
 * skin 9 %, bone 5 %, coronary 4 %.
 *
 * A vessel may appear more than once — `right-internal-iliac-artery` carries both
 * the pelvic bed and the marrow bed — which is why beds are keyed individually
 * rather than by vessel or organ.
 */

export interface BedDef {
  /** Unique key for this bed. */
  key: string;
  /** Terminal vessel supplying it. */
  vesselId: string;
  /** Organ or region it perfuses. */
  organId: string;
  /** Fraction of resting cardiac output. */
  share: number;
}

export const BEDS: readonly BedDef[] = [
  // ---- cerebral: three feeders, which is why occluding one ICA is survivable
  { key: 'brain-rica', vesselId: 'right-internal-carotid', organId: 'brain', share: 0.048 },
  { key: 'brain-lica', vesselId: 'left-internal-carotid', organId: 'brain', share: 0.048 },
  { key: 'brain-basilar', vesselId: 'basilar-artery', organId: 'brain', share: 0.034 },

  { key: 'eyes-r', vesselId: 'right-ophthalmic-artery', organId: 'eyes', share: 0.001 },
  { key: 'eyes-l', vesselId: 'left-ophthalmic-artery', organId: 'eyes', share: 0.001 },

  { key: 'thyroid-r', vesselId: 'right-superior-thyroid-artery', organId: 'thyroid', share: 0.0025 },
  { key: 'thyroid-l', vesselId: 'left-superior-thyroid-artery', organId: 'thyroid', share: 0.0025 },

  // ---- coronary: three territories with distinct clinical personalities
  { key: 'heart-lad', vesselId: 'left-anterior-descending', organId: 'heart', share: 0.018 },
  { key: 'heart-lcx', vesselId: 'left-circumflex-artery', organId: 'heart', share: 0.012 },
  { key: 'heart-rca', vesselId: 'right-coronary-artery', organId: 'heart', share: 0.01 },

  // ---- bronchial (nutritive) supply; the pulmonary circuit is separate
  { key: 'lung-r', vesselId: 'right-bronchial-artery', organId: 'right-lung', share: 0.006 },
  { key: 'lung-l', vesselId: 'left-bronchial-artery', organId: 'left-lung', share: 0.005 },

  // ---- splanchnic
  { key: 'liver', vesselId: 'right-hepatic-artery', organId: 'liver', share: 0.065 },
  { key: 'spleen', vesselId: 'splenic-artery', organId: 'spleen', share: 0.012 },
  { key: 'pancreas', vesselId: 'splenic-artery', organId: 'pancreas', share: 0.01 },
  { key: 'stomach', vesselId: 'left-gastric-artery', organId: 'stomach', share: 0.015 },
  {
    key: 'small-intestine',
    vesselId: 'superior-mesenteric-artery',
    organId: 'small-intestine',
    share: 0.08,
  },
  {
    key: 'large-intestine',
    vesselId: 'inferior-mesenteric-artery',
    organId: 'large-intestine',
    share: 0.03,
  },

  // ---- renal: 20 % of cardiac output for 0.4 % of body mass
  { key: 'kidney-r', vesselId: 'right-renal-artery', organId: 'right-kidney', share: 0.1 },
  { key: 'kidney-l', vesselId: 'left-renal-artery', organId: 'left-kidney', share: 0.1 },
  { key: 'adrenal-r', vesselId: 'right-suprarenal-artery', organId: 'right-adrenal', share: 0.0025 },
  { key: 'adrenal-l', vesselId: 'left-suprarenal-artery', organId: 'left-adrenal', share: 0.0025 },

  // ---- pelvis
  { key: 'bladder-r', vesselId: 'right-superior-vesical-artery', organId: 'bladder', share: 0.001 },
  { key: 'bladder-l', vesselId: 'left-superior-vesical-artery', organId: 'bladder', share: 0.001 },
  { key: 'pelvis-r', vesselId: 'right-internal-iliac-artery', organId: 'pelvis', share: 0.0015 },
  { key: 'pelvis-l', vesselId: 'left-internal-iliac-artery', organId: 'pelvis', share: 0.0015 },
  {
    key: 'marrow-r',
    vesselId: 'right-internal-iliac-artery',
    organId: 'bone-marrow',
    share: 0.025,
  },
  {
    key: 'marrow-l',
    vesselId: 'left-internal-iliac-artery',
    organId: 'bone-marrow',
    share: 0.025,
  },

  // ---- limbs
  { key: 'skin-r', vesselId: 'right-external-carotid', organId: 'skin', share: 0.008 },
  { key: 'skin-l', vesselId: 'left-external-carotid', organId: 'skin', share: 0.008 },
  {
    key: 'muscle-r',
    vesselId: 'right-common-femoral-artery',
    organId: 'skeletal-muscle',
    share: 0.025,
  },
  {
    key: 'muscle-l',
    vesselId: 'left-common-femoral-artery',
    organId: 'skeletal-muscle',
    share: 0.025,
  },
  {
    key: 'arm-r',
    vesselId: 'right-brachial-artery',
    organId: 'right-upper-limb',
    share: 0.026,
  },
  {
    key: 'hand-r',
    vesselId: 'right-deep-palmar-arch',
    organId: 'right-upper-limb',
    share: 0.012,
  },
  { key: 'arm-l', vesselId: 'left-brachial-artery', organId: 'left-upper-limb', share: 0.026 },
  { key: 'hand-l', vesselId: 'left-deep-palmar-arch', organId: 'left-upper-limb', share: 0.012 },
  {
    key: 'leg-r',
    vesselId: 'right-anterior-tibial-artery',
    organId: 'right-lower-limb',
    share: 0.024,
  },
  {
    key: 'calf-r',
    vesselId: 'right-posterior-tibial-artery',
    organId: 'right-lower-limb',
    share: 0.036,
  },
  {
    key: 'foot-r',
    vesselId: 'right-dorsalis-pedis-artery',
    organId: 'right-lower-limb',
    share: 0.008,
  },
  {
    key: 'leg-l',
    vesselId: 'left-anterior-tibial-artery',
    organId: 'left-lower-limb',
    share: 0.024,
  },
  {
    key: 'calf-l',
    vesselId: 'left-posterior-tibial-artery',
    organId: 'left-lower-limb',
    share: 0.036,
  },
  {
    key: 'foot-l',
    vesselId: 'left-dorsalis-pedis-artery',
    organId: 'left-lower-limb',
    share: 0.008,
  },

  // ---- remainder
  {
    key: 'other-r',
    vesselId: 'right-external-iliac-artery',
    organId: 'other-tissue',
    share: 0.031,
  },
  { key: 'other-l', vesselId: 'left-external-iliac-artery', organId: 'other-tissue', share: 0.031 },
];

/** Sum of every bed share — asserted at build time so the model cannot drift. */
export const TOTAL_BED_SHARE = BEDS.reduce((sum, bed) => sum + bed.share, 0);
