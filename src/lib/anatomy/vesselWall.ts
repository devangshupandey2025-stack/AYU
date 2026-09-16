/**
 * What you are looking at when you cut an artery open.
 *
 * A vessel is not a pipe. It is three concentric coats with different jobs, and
 * the reason each one matters clinically is different: the intima is where
 * atherosclerosis starts, the media sets how much the vessel can stretch (and how
 * it stiffens with age), and the adventitia carries the vessel's own blood supply
 * — which is why an aortic dissection that reaches the outer coat is a different
 * emergency from one that does not.
 *
 * The layers are returned as fractions of wall thickness rather than absolute
 * sizes, so the cutaway can scale each to the real calibre of the vessel being
 * examined and stay anatomically proportionate at any diameter.
 */

export interface WallCell {
  name: string;
  role: string;
}

export interface WallLayer {
  id: string;
  name: string;
  /** Fraction of total wall thickness, outermost first. */
  share: number;
  /** Colour for the cutaway, chosen to read as tissue rather than as a diagram. */
  color: string;
  detail: string;
  cells: WallCell[];
}

export const ARTERY_WALL: WallLayer[] = [
  {
    id: 'adventitia',
    name: 'Tunica adventitia',
    share: 0.34,
    color: '#8a6a52',
    detail:
      "Collagen and elastin that anchor the vessel to its surroundings and stop it over-stretching. In vessels wider than about 1 mm, the outer part is fed by the vasa vasorum — the artery's own little arteries, because the wall is too thick to survive on diffusion from the lumen alone.",
    cells: [
      { name: 'Fibroblasts', role: 'Lay down the type I collagen that carries wall tension' },
      { name: 'Vasa vasorum endothelium', role: 'Supplies the outer wall — the reason a dissection here tracks' },
      { name: 'Nervi vasorum', role: 'Sympathetic fibres setting resting tone' },
    ],
  },
  {
    id: 'media',
    name: 'Tunica media',
    share: 0.48,
    color: '#b5544e',
    detail:
      'The thickest coat in an artery: concentric smooth muscle with interspersed elastic lamellae. It is what generates vascular tone and what distends with every systolic upstroke. Elastin degrades and collagen accumulates with age, which is why arteries stiffen and pulse pressure widens.',
    cells: [
      { name: 'Vascular smooth muscle cells', role: 'Contract to set vessel calibre and resistance' },
      { name: 'Elastic lamellae', role: 'Store elastic recoil — the Windkessel that smooths flow in diastole' },
    ],
  },
  {
    id: 'intima',
    name: 'Tunica intima',
    share: 0.18,
    color: '#e8c9a0',
    detail:
      'A single layer of endothelium on a basement membrane, resting on the internal elastic lamina. It is the interface with the blood, and the place where almost all cardiovascular disease begins — the endothelium is where LDL enters and where a plaque first forms.',
    cells: [
      { name: 'Endothelial cells', role: 'Antithrombotic lining; sense shear and release nitric oxide' },
      { name: 'Internal elastic lamina', role: 'Elastic boundary that fenestrates with age' },
      { name: 'Intimal macrophages', role: 'Resident immune surveillance — the seed of a foam cell' },
    ],
  },
];

export const VEIN_WALL: WallLayer[] = [
  {
    id: 'adventitia',
    name: 'Tunica adventitia',
    share: 0.5,
    color: '#5b6a8f',
    detail:
      'The dominant coat in a vein — the proportions are inverted relative to an artery. Thin media means little to contract, so a vein holds far more blood at the same pressure, which is why roughly two-thirds of the blood volume sits in the venous system.',
    cells: [
      { name: 'Fibroblasts', role: 'Collagen that resists distension under venous pressure' },
      { name: 'Vasa vasorum endothelium', role: 'Supplies the outer wall' },
    ],
  },
  {
    id: 'media',
    name: 'Tunica media',
    share: 0.26,
    color: '#7d84a8',
    detail:
      'Thin, with little smooth muscle and few elastic fibres. Valves — folds of intima with a collagen core — break the column into segments so that calf muscle contraction can drive blood back toward the heart rather than letting it fall.',
    cells: [
      { name: 'Vascular smooth muscle cells', role: 'Sparse: veins are capacitance vessels, not resistance vessels' },
    ],
  },
  {
    id: 'intima',
    name: 'Tunica intima',
    share: 0.24,
    color: '#c9d3e8',
    detail:
      'Endothelium and basement membrane. Venous endothelium is the same lining that becomes the site of a deep vein thrombosis when flow becomes stagnant — the triad of stasis, endothelial injury and hypercoagulability.',
    cells: [
      { name: 'Endothelial cells', role: 'Thin barrier; the more permeable endothelium in the body' },
      { name: 'Valve interstitial cells', role: 'Maintain the collagen core of the venous valves' },
    ],
  },
];

/**
 * What is actually inside a stenosis.
 *
 * A plaque is not a build-up of fat sitting in the lumen — it is a lesion in the
 * wall that grows outward, and the cells involved are worth naming, because they
 * are why a plaque can rupture rather than merely narrow.
 */
export const PLAQUE_CELLS: WallCell[] = [
  { name: 'Foam cells', role: 'Macrophages engorged with oxidised LDL — the yellow streak you see' },
  { name: 'Migrated smooth muscle cells', role: 'Move from the media into the intima and form the fibrous cap' },
  { name: 'Lipid-laden necrotic core', role: 'Dead cell debris and cholesterol clefts beneath the cap' },
  { name: 'Neovascular endothelium', role: 'Fragile new vessels inside the plaque — the usual site of rupture' },
  { name: 'T cells', role: 'Inflammatory infiltrate that destabilises the cap' },
];

/** The coats of a vessel, by kind. */
export function vesselWallFor(kind: 'artery' | 'vein' | 'portal'): WallLayer[] {
  return kind === 'vein' || kind === 'portal' ? VEIN_WALL : ARTERY_WALL;
}
