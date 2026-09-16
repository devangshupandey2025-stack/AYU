/**
 * What lies inside a bone, and what supplies it.
 *
 * Selecting a bone should answer two questions: which artery is deep to it, and
 * which cells are actually there. The supply answer comes from the vascular
 * network (see `supply.ts`), because that is the model's own source of truth and
 * the vessels it names are the ones that exist on screen. The tissue and cell
 * answer lives here.
 *
 * Bone histology is remarkably uniform, so the tissue layers are defined once and
 * shared; what varies region to region is the arterial pedicle, the perfusion bed
 * and the clinical note. The exception worth stating plainly is cartilage —
 * articular cartilage and the intervertebral disk are **avascular**, so there is
 * no artery buried in them to reveal. That is reported as the finding rather than
 * papered over with a nearby vessel.
 */

export interface CellPopulation {
  name: string;
  role: string;
}

export interface TissueLayer {
  name: string;
  detail: string;
  cells: CellPopulation[];
}

export interface SkeletalRegion {
  id: string;
  /** Tested against the mesh's anatomical name, most specific pattern first. */
  match: RegExp;
  /** Where this bone is, in plain language. */
  region: string;
  /**
   * Vessel `territory` this region's supply is drawn from. One of the values used
   * in `vessels.ts`: lower-limb, upper-limb, cerebral, cervical, pelvic,
   * splanchnic, coronary, renal, pulmonary, systemic.
   */
  territory: string;
  /** Perfusion beds (`beds.ts` organ ids) fed by the vessels serving this bone. */
  beds: string[];
  tissues: TissueLayer[];
  /**
   * True when no vessel penetrates the tissue at all — cartilage is fed by
   * diffusion, so there is no artery to show even though the region has a
   * territory for context.
   */
  avascular?: boolean;
  /** The one thing worth knowing about this bone's blood supply. */
  note: string;
}

// ---------------------------------------------------------------------------
// Tissue layers, shared because bone histology does not vary by site
// ---------------------------------------------------------------------------

const PERIOSTEUM: TissueLayer = {
  name: 'Periosteum',
  detail:
    'The fibrous sheath on the bone surface. The inner cambium layer carries the osteoprogenitor pool, and perforating fibres bind tendon and ligament to bone.',
  cells: [
    { name: 'Osteoprogenitor cells', role: 'Divide into new osteoblasts during growth and repair' },
    { name: 'Osteoblasts', role: 'Secrete osteoid, the unmineralised collagen matrix' },
    { name: 'Periosteal fibroblasts', role: 'Form the outer fibrous layer' },
  ],
};

const CORTICAL_BONE: TissueLayer = {
  name: 'Cortical (compact) bone',
  detail:
    'Dense lamellae arranged into osteons — Haversian systems — each with a central canal carrying a capillary, and interstitial lamellae filling the gaps between generations of remodelling.',
  cells: [
    { name: 'Osteocytes', role: 'Mature osteoblasts entombed in lacunae, sensing load through canaliculi' },
    { name: 'Osteoblasts', role: 'Line the endosteal and periosteal surfaces, laying down new bone' },
    { name: 'Osteoclasts', role: 'Multinucleated resorbers that tunnel the cutting cones of remodelling' },
  ],
};

const TRABECULAR_BONE: TissueLayer = {
  name: 'Trabecular (spongy) bone',
  detail:
    'A lattice of plates and struts aligned to the lines of principal stress. High surface area, which is why a vertebral body is mostly trabecular and fractures early in osteoporosis.',
  cells: [
    { name: 'Osteocytes', role: 'Mechanosensors distributed through the trabecular network' },
    { name: 'Bone-lining cells', role: 'Quiescent flattened osteoblasts on inactive surfaces' },
    { name: 'Osteoclasts', role: 'Resorb trabecular surfaces in the rapid phase of turnover' },
  ],
};

const MARROW: TissueLayer = {
  name: 'Bone marrow',
  detail:
    'Fills the medullary cavity between trabeculae. Highly vascular — the marrow is the reason a fractured long bone bleeds so freely and why the fat embolism risk exists.',
  cells: [
    { name: 'Haematopoietic stem cells', role: 'Seed every blood lineage from one self-renewing pool' },
    { name: 'Erythroblasts', role: 'Produce red cells, clustered around marrow macrophages' },
    { name: 'Megakaryocytes', role: 'Shed platelets directly into the marrow sinusoids' },
    { name: 'Granulocyte precursors', role: 'Neutrophil and monocyte production' },
    { name: 'Adipocytes', role: 'Yellow marrow — the fat depot that replaces red marrow with age' },
  ],
};

const ARTICULAR_CARTILAGE: TissueLayer = {
  name: 'Articular cartilage',
  detail:
    'Hyaline cartilage over the joint surface. Avascular, aneural and alymphatic — it is fed by synovial fluid through diffusion, which is why it repairs so poorly.',
  cells: [
    { name: 'Chondrocytes', role: 'Maintain type II collagen and aggrecan, embedded in lacunae' },
  ],
};

const DISK_TISSUE: TissueLayer = {
  name: 'Fibrocartilage',
  detail:
    'Annulus fibrosus and nucleus pulposus. Avascular except at the outermost annulus — nutrition reaches the centre only by diffusion from the vertebral endplates.',
  cells: [
    { name: 'Fibrochondrocytes', role: 'Lay down the concentric collagen lamellae of the annulus' },
    { name: 'Nucleus pulposus cells', role: 'Glycosaminoglycan-rich remnants of the notochord' },
  ],
};

/** Long and flat bones share the same deep structure, so they share a palette. */
const BONE_TISSUES = [PERIOSTEUM, CORTICAL_BONE, TRABECULAR_BONE, MARROW];

// ---------------------------------------------------------------------------
// Regions
//
// Order matters: `skeletalRegionFor` returns the first match, so the specific
// patterns come before the broad ones (a "left femur" must not be caught by a
// generic bone test).
// ---------------------------------------------------------------------------

const REGION_DEFS: SkeletalRegion[] = [
  {
    id: 'intervertebral-disk',
    match: /intervertebral disk|articular disk/i,
    region: 'Intervertebral joint',
    territory: 'systemic',
    beds: [],
    tissues: [DISK_TISSUE],
    avascular: true,
    note: 'Avascular. No artery penetrates the disk — the nearest vessels sit in the vertebral body above and below, and the disk is fed by diffusion across the endplate. This is why a torn annulus cannot heal.',
  },
  {
    id: 'cranium',
    match: /frontal|parietal|temporal|occipital|sphenoid|ethmoid|zygomatic|lacrimal|palatine|nasal bone|vomer|inferior nasal concha|maxilla|pneumatized/i,
    region: 'Skull',
    territory: 'cervical',
    beds: ['bone-marrow'],
    tissues: [PERIOSTEUM, CORTICAL_BONE, MARROW],
    note: 'Supplied by the external carotid branches — superficial temporal, occipital and maxillary. The skull is a flat bone sandwiching diploë, so a middle meningeal tear bleeds extradurally and expands inward, not outward.',
  },
  {
    id: 'mandible',
    match: /\bmandible\b/i,
    region: 'Jaw',
    territory: 'cervical',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Fed chiefly by the inferior alveolar artery running inside the bony canal with the nerve, which is the structure a dental block targets.',
  },
  {
    id: 'hyoid',
    match: /\bhyoid\b/i,
    region: 'Neck',
    territory: 'cervical',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'The only bone with no direct articulation. Supplied by the superior thyroid and lingual arteries; its fracture is a classic marker of strangulation.',
  },
  {
    id: 'cervical-spine',
    match: /cervical vertebra|intervertebral disk of (first|second|third|fourth|fifth|sixth|seventh) cervical/i,
    region: 'Cervical spine',
    territory: 'cervical',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Vertebral and ascending cervical arteries. The cervical cord sits with a generous canal, so stenosis here often needs a large disc protrusion before it causes myelopathy.',
  },
  {
    id: 'thoracic-spine',
    match: /thoracic vertebra|intervertebral disk of (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) thoracic/i,
    region: 'Thoracic spine',
    territory: 'systemic',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Each vertebra is fed by its own segmental pair, one per level — the same segmental plan that forms the intercostal arteries. The canal is narrowest here, so this is where cord compression appears first.',
  },
  {
    id: 'lumbar-spine',
    match: /lumbar vertebra|intervertebral disk of (first|second|third|fourth|fifth) lumbar/i,
    region: 'Lumbar spine',
    territory: 'systemic',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Lumbar and iliolumbar arteries, again segmentally. Large trabecular mass and heavy load, so osteoporotic collapse is commonest here.',
  },
  {
    id: 'ribs',
    match: /\brib\b/i,
    region: 'Chest wall',
    territory: 'systemic',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'A nutrient artery runs in the costal groove with the intercostal neurovascular bundle, which is why the bundle is vulnerable to a rib fracture and why chest drains are placed above the rib below.',
  },
  {
    id: 'sternum',
    match: /sternum|manubrium/i,
    region: 'Chest wall',
    territory: 'systemic',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Internal thoracic arteries on both sides. The marrow here is a common sternal puncture site precisely because it is so vascular.',
  },
  {
    id: 'pelvis',
    match: /sacrum|hip bone|coccyx|pubis|ilium|ischium/i,
    region: 'Pelvis',
    territory: 'pelvic',
    beds: ['bone-marrow', 'pelvis'],
    tissues: BONE_TISSUES,
    note: 'Internal iliac branches — iliolumbar, lateral sacral, obturator, superior gluteal. A pelvic fracture can bleed catastrophically into the retroperitoneum, where the volume is large and there is nothing to tamponade it.',
  },
  {
    id: 'shoulder-girdle',
    match: /scapula|clavicle/i,
    region: 'Shoulder girdle',
    territory: 'upper-limb',
    beds: ['bone-marrow'],
    tissues: BONE_TISSUES,
    note: 'Suprascapular and thoracoacromial branches. The clavicle is the most commonly fractured bone in the body, and the subclavian vessels run immediately deep to its medial third.',
  },
  {
    id: 'humerus',
    match: /humerus/i,
    region: 'Upper arm',
    territory: 'upper-limb',
    beds: ['bone-marrow', 'right-upper-limb'],
    tissues: BONE_TISSUES,
    note: 'A single dominant nutrient artery enters the mid-shaft, with the profunda brachii spiralling around it in the radial groove — the reason a mid-shaft fracture can injure the radial nerve and the vessel together.',
  },
  {
    id: 'forearm',
    match: /radius|ulna/i,
    region: 'Forearm',
    territory: 'upper-limb',
    beds: ['bone-marrow', 'right-upper-limb'],
    tissues: BONE_TISSUES,
    note: 'Interosseous arteries run in the membrane between them, so both bones survive on one supply — which is why a forearm fracture rarely causes avascular necrosis, unlike the scaphoid.',
  },
  {
    id: 'hand',
    match: /carpal|metacarpal|phalanx of (left|right) (thumb|index|middle|ring|little)/i,
    region: 'Hand',
    territory: 'upper-limb',
    beds: ['bone-marrow', 'right-upper-limb'],
    tissues: BONE_TISSUES,
    note: 'Deep and superficial palmar arches, fed from both ulnar and radial sides. The scaphoid is the exception that proves the rule — retrograde supply, so a waist fracture risks avascular necrosis of the proximal pole.',
  },
  {
    id: 'femur',
    match: /\bfemur\b/i,
    region: 'Thigh',
    territory: 'lower-limb',
    beds: ['bone-marrow', 'right-lower-limb'],
    tissues: BONE_TISSUES,
    note: 'The profunda femoris perforators supply the shaft, but the femoral head has a separate and precarious supply — the medial circumflex femoral, retrograde through the neck. That single fact is why displaced neck-of-femur fractures in the elderly so often need replacing.',
  },
  {
    id: 'patella',
    match: /patella/i,
    region: 'Knee',
    territory: 'lower-limb',
    beds: ['bone-marrow', 'right-lower-limb'],
    tissues: BONE_TISSUES,
    note: 'A sesamoid within the quadriceps tendon, fed by the geniculate anastomosis around the knee — a rich ring of vessels, which is why the knee bleeds so readily.',
  },
  {
    id: 'leg',
    match: /tibia|fibula/i,
    region: 'Lower leg',
    territory: 'lower-limb',
    beds: ['bone-marrow', 'right-lower-limb'],
    tissues: BONE_TISSUES,
    note: 'The tibia has a single nutrient artery from the posterior tibial, entering high on the shaft. The distal third has poor soft-tissue cover and poor supply together, which is why open tibial fractures are notorious for non-union.',
  },
  {
    id: 'foot',
    match: /tarsal|metatarsal|calcaneus|talus|navicular|cuboid|cuneiform|sesamoid|phalanx of (left|right).*(toe)|big toe/i,
    region: 'Foot',
    territory: 'lower-limb',
    beds: ['bone-marrow', 'right-lower-limb'],
    tissues: BONE_TISSUES,
    note: 'Dorsalis pedis and posterior tibial supply a dense arch network. The talus is almost entirely articular cartilage with no muscular attachment, so unlike the calcaneus it has a retrograde supply — the reason a talar neck fracture can necrose.',
  },
];

/**
 * Bones that form a synovial joint carry hyaline cartilage on their articular
 * surfaces; the flat bones of the skull and chest do not. Applied here rather
 * than repeated in every entry, so the distinction stays in one place.
 */
const APPENDICULAR = new Set([
  'shoulder-girdle',
  'humerus',
  'forearm',
  'hand',
  'femur',
  'patella',
  'leg',
  'foot',
]);

export const SKELETAL_REGIONS: SkeletalRegion[] = REGION_DEFS.map((region) =>
  APPENDICULAR.has(region.id)
    ? { ...region, tissues: [...region.tissues, ARTICULAR_CARTILAGE] }
    : region,
);

/**
 * Recover the anatomical name from a mesh name.
 *
 * The name that reaches the app is not the name written into the file: three.js's
 * GLTFLoader runs every node name through `PropertyBinding.sanitizeNodeName`,
 * which replaces whitespace with underscores and strips reserved characters. So
 * `"Twelfth thoracic vertebra [FJ3156]"` is loaded as
 * `"Twelfth_thoracic_vertebra_FJ3156"`, and matching against the file's spelling
 * silently fails for every structure.
 *
 * Both forms are handled here, so this keeps working whichever name arrives.
 */
export function normaliseStructureName(meshName: string): string {
  return meshName
    .replace(/_FJ\d+/i, '')
    .replace(/\[.*?\]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Identify the region a mesh belongs to, or null when the mesh is not a skeletal
 * structure we know about.
 */
export function skeletalRegionFor(meshName: string): SkeletalRegion | null {
  const cleaned = normaliseStructureName(meshName);
  for (const region of SKELETAL_REGIONS) {
    if (region.match.test(cleaned)) return region;
  }
  return null;
}

/** The display name for a mesh, without its element id or loader artefacts. */
export function structureLabel(meshName: string): string {
  return normaliseStructureName(meshName);
}
