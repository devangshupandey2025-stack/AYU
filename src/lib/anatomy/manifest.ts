/**
 * Anatomical asset manifest.
 *
 * Every model the application loads is declared here with its source, licence and
 * attribution, so provenance travels with the code and no unlicensed asset can be
 * dropped into `models/` unnoticed.
 *
 * Nothing in this file may be added without the licence being recorded first.
 * See `docs/anatomy-sources.md` for the full register and the install commands.
 */

export interface AnatomyAsset {
  id: string;
  label: string;
  /** Path under `public/`, served from the site root. */
  path: string;
  /** What it provides, so the UI can explain what is missing. */
  provides: string[];
  required: boolean;
  source: string;
  sourceUrl: string;
  licence: string;
  attribution: string;
  /** Commercial use permitted by the licence. */
  commercialUse: boolean;
  notes?: string;
}

export const ANATOMY_ASSETS: readonly AnatomyAsset[] = [
  {
    id: 'human-body',
    label: 'Full-body anatomical model',
    path: 'models/human-body.glb',
    provides: ['skin', 'muscles', 'skeleton', 'organs'],
    required: true,
    source: 'NOT YET INSTALLED — see docs/anatomy-sources.md',
    sourceUrl: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html',
    licence: 'Expected: CC BY-SA 2.1 Japan',
    attribution: 'Pending the licence decision recorded in docs/anatomy-sources.md',
    commercialUse: false,
    notes:
      'No full-body model is bundled. The scene renders an explicit missing-asset ' +
      'notice rather than a placeholder body: a procedural humanoid cannot be made ' +
      'to look like a real human and misrepresents the anatomy.',
  },
  {
    id: 'heart',
    label: 'Heart',
    path: 'models/VH_M_Heart.glb',
    provides: ['heart', 'chambers', 'valves'],
    required: false,
    source: 'UNTRACED',
    sourceUrl: '',
    licence: 'UNKNOWN',
    attribution: 'UNKNOWN',
    commercialUse: false,
    notes:
      'Provenance unresolved: the glTF asset block carries no copyright field, the ' +
      'binary contains no licence string, and the repository holds no attribution ' +
      'record. Mesh names use a VH_M_ prefix and extras carry UBERON ids, suggesting ' +
      'a Visible Human-derived dataset. Must be traced or replaced before public release.',
  },
];

export const ANATOMY_ASSET_BY_ID: Record<string, AnatomyAsset> = Object.fromEntries(
  ANATOMY_ASSETS.map((asset) => [asset.id, asset]),
);

export function assetPath(asset: AnatomyAsset): string {
  return `${import.meta.env.BASE_URL}${asset.path}`.replace(/([^:])\/\//g, '$1/');
}

/**
 * Anatomical layer a loaded mesh belongs to, inferred from its node name.
 *
 * Authoring conventions vary between datasets, so this matches on substrings
 * rather than exact names and falls back to `organs`.
 */
export type AnatomyLayer = 'skin' | 'muscles' | 'skeleton' | 'organs';

const LAYER_KEYWORDS: Array<[AnatomyLayer, string[]]> = [
  ['skin', ['skin', 'integument', 'dermis', 'epidermis', 'body', 'surface']],
  [
    'skeleton',
    ['bone', 'skeleton', 'skull', 'cranium', 'vertebra', 'rib', 'sternum', 'pelvis', 'femur', 'tibia', 'fibula', 'humerus', 'radius', 'ulna', 'scapula', 'clavicle', 'patella', 'carpal', 'tarsal', 'phalange', 'mandible'],
  ],
  [
    'muscles',
    ['muscle', 'musculus', 'diaphragm', 'pectoral', 'deltoid', 'biceps', 'triceps', 'quadriceps', 'gastrocnemius', 'trapezius', 'latissimus', 'gluteus', 'sartorius'],
  ],
];

export function layerForNodeName(name: string): AnatomyLayer {
  const needle = name.toLowerCase();
  for (const [layer, keywords] of LAYER_KEYWORDS) {
    if (keywords.some((keyword) => needle.includes(keyword))) return layer;
  }
  return 'organs';
}
