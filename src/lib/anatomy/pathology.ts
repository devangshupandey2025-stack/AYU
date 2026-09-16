import type { VesselPathology } from '../physiology/stenosis';

export type { VesselPathology };

/**
 * How a vessel narrows, and how to draw it.
 *
 * **Atherosclerosis** is *focal*. Lipid accumulates in the intima at discrete points,
 * so a diseased artery is a normal vessel with one to three lesions in it, separated by
 * segments that are entirely healthy. Spreading the deposit along the whole length
 * would describe a different disease, and it makes the viewer read the vessel as
 * uniformly diseased — which is the opposite of what the lesion actually is.
 *
 * Each lesion therefore has its own centre and its own weight, tapers in and out
 * smoothly, and returns to nothing between lesions.
 *
 * **External compression** displaces the whole wall from outside; its mass never enters
 * the lumen. Same focal geometry, mirrored: one mass pressing on one segment.
 *
 * The deposit lives in the **wall**. It thickens the intima inward and is capped by
 * endothelium, so blood flows past it rather than through it. That distinction is what
 * separates a plaque from a thrombus, and the geometry enforces it.
 */

/** The lesions modelled along any one segment: three, at most one of them significant. */
export interface LesionSite {
  /** Centre along the vessel, 0..1. */
  centre: number;
  /** Severity relative to the vessel's nominal stenosis. */
  weight: number;
}

/**
 * Discrete sites, spaced so the gaps stay genuinely normal.
 *
 * A lesion's axial spread is 0.07, so it dies out well inside 0.2 either side. Set
 * 0.24 apart, the segments between these three are clean vessel — which is the whole
 * point of showing focal disease rather than a taper.
 */
export const LESION_SITES: LesionSite[] = [
  { centre: 0.24, weight: 0.24 },
  { centre: 0.5, weight: 1 },
  { centre: 0.76, weight: 0.38 },
];

/** Axial half-spread of a lesion. Small, so a lesion stays a lesion. */
const LESION_SPREAD = 0.06;

/** Where the deposit sits around the circumference. Back wall, so the cutaway shows it. */
export const PLAQUE_ANGLE = Math.PI / 2;

/** Angular half-span of the geometry drawn for a lesion, in radians. */
export const LESION_SPAN = Math.PI * 0.9;

/** Angular half-width of a deposit at a low grade, in radians. */
const PLAQUE_HALF_WIDTH_MIN = 0.5;

/** Severe lesions wrap further round — but never all the way, because an eccentric
    plaque leaves the opposite wall normal, and that is the feature worth seeing. */
const PLAQUE_HALF_WIDTH_WRAP = 0.7;

/** Floor on any radius, so a critical lesion still shows a channel. */
export const MIN_RADIUS_FRACTION = 0.045;

/** Lateral displacement of the whole tube at a full lesion, in lumen radii. */
const BEND_AMPLITUDE = 0.34;

/**
 * Residual lumen diameter at the peak of a lesion, as a fraction of normal.
 *
 * This is deliberately **not** a 1:1 rendering of the clinical percentage. A literal
 * eccentric plaque quoted at 50% takes the bore down to a crescent that reads on screen
 * as a closed vessel — alarming, and wrong. The mapping preserves the ordering and the
 * clinical bands while keeping the channel visible:
 *
 *   mild (s ≤ 0.3)      → 80–100 % of the normal bore
 *   moderate (s ≈ 0.5)  → ~68 %
 *   severe (s ≈ 0.8)    → ~48 %
 *   critical (s ≥ 0.95) → under 40 %
 *
 * The panel quotes the clinical reduction; this governs only how much of it is drawn.
 */
function residualDiameterFraction(stenosis: number): number {
  return Math.max(0.18, 1 - 0.65 * stenosis);
}

function clampStenosis(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Smooth bump along the vessel, centred on one lesion; 1 at its centre, →0 away. */
export function axialBump(t: number, centre = 0.5, spread = LESION_SPREAD): number {
  const x = (t - centre) / spread;
  return Math.exp(-x * x);
}

/**
 * Total lesion severity at t — the sum of every site's contribution.
 *
 * Zero over most of the vessel, which is exactly what makes the disease focal.
 */
export function lesionLoad(t: number, stenosis: number): number {
  const s = clampStenosis(stenosis);
  if (s <= 0) return 0;
  return s * LESION_SITES.reduce((sum, site) => sum + site.weight * axialBump(t, site.centre), 0);
}

/**
 * Smooth bump around the circumference, centred on the deposit.
 *
 * `stenosis` widens the band: a fatty streak covers a narrow arc, a mature plaque has
 * grown further round — but never all the way, because an eccentric plaque leaves the
 * opposite wall normal, and that is the feature worth seeing.
 */
export function angularBump(theta: number, stenosis: number): number {
  let delta = theta - PLAQUE_ANGLE;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;

  const halfWidth = PLAQUE_HALF_WIDTH_MIN + clampStenosis(stenosis) * PLAQUE_HALF_WIDTH_WRAP;
  const x = delta / halfWidth;
  return Math.exp(-x * x * 1.9);
}

/**
 * How far the plaque pushes into the lumen at (t, theta), in lumen radii.
 *
 * The deposit eats into the *diameter*, so reaching a residual `r` needs a mound
 * `2(1 − r)` radii deep — and that mound exists only where a lesion sits.
 */
export function plaqueDepth(t: number, theta: number, stenosis: number): number {
  const load = lesionLoad(t, stenosis);
  if (load <= 0) return 0;

  const depth = 2 * (1 - residualDiameterFraction(clampStenosis(load)));
  return depth * angularBump(theta, load);
}

/**
 * How far an external mass pushes the wall inward, in lumen radii.
 *
 * Here the whole wall moves rather than thickens, so the intrusion is applied to every
 * radial station — but only along the segment the mass is pressing on.
 */
export function compressionDepth(t: number, theta: number, stenosis: number): number {
  const load = lesionLoad(t, stenosis);
  if (load <= 0) return 0;

  const depth = 1 - residualDiameterFraction(clampStenosis(load));
  return depth * angularBump(theta, Math.max(load, 0.5));
}

/** Uniform inward shift applied to every wall layer. Zero for atherosclerosis. */
export function wallShift(t: number, theta: number, stenosis: number, pathology: VesselPathology): number {
  if (pathology !== 'external_compression') return 0;
  return compressionDepth(t, theta, stenosis);
}

/**
 * Lumen radius at (t, theta), in units of the healthy lumen radius.
 *
 * The single boundary the blood can reach, built from whichever mechanism is at work —
 * so the cells, the endothelium and the panel all read from one number.
 */
export function lumenRadiusAt(
  t: number,
  theta: number,
  stenosis: number,
  pathology: VesselPathology,
): number {
  if (pathology === 'none') return 1;

  // An occlusion is closed by definition, not by arithmetic.
  if (pathology === 'occlusion') {
    const load = Math.min(1, lesionLoad(t, stenosis) / Math.max(0.001, clampStenosis(stenosis)));
    const depth = 2 * (1 - Math.min(0.1, residualDiameterFraction(1)));
    return Math.max(MIN_RADIUS_FRACTION, 1 - depth * load * angularBump(theta, 1));
  }

  const intrusion =
    pathology === 'external_compression'
      ? compressionDepth(t, theta, stenosis)
      : plaqueDepth(t, theta, stenosis);

  return Math.max(MIN_RADIUS_FRACTION, 1 - intrusion);
}

/** Lateral displacement of the centreline at t, in lumen radii. */
export function bendOffset(t: number, stenosis: number, pathology: VesselPathology): number {
  if (pathology === 'none') return 0;
  // Follows the lesion along the vessel, so the tube is displaced only where it matters.
  return lesionLoad(t, stenosis) * BEND_AMPLITUDE;
}

export function displacementMm(
  diameterMm: number,
  stenosis: number,
  pathology: VesselPathology,
): number {
  return lesionLoad(0.5, stenosis) * BEND_AMPLITUDE * (diameterMm / 2) * (pathology === 'none' ? 0 : 1);
}

/** Peak plaque depth at the worst lesion, in units of the healthy radius. */
export function peakPlaqueFraction(stenosis: number): number {
  return 2 * (1 - residualDiameterFraction(clampStenosis(stenosis)));
}

/**
 * Whether a deposit has grown around the lumen.
 *
 * An eccentric lesion leaves a channel past it; a concentric one does not — the same
 * percentage means different things in each case.
 */
export function plaqueMorphology(stenosis: number): 'eccentric' | 'concentric' {
  return clampStenosis(stenosis) >= 0.6 ? 'concentric' : 'eccentric';
}

/** Deposit thickness at its thickest, mm. */
export function plaqueThicknessMm(diameterMm: number, stenosis: number): number {
  return peakPlaqueFraction(stenosis) * (diameterMm / 2);
}

/** Narrowest residual bore, mm — taken from the drawn geometry, not the quote. */
export function residualLumenMm(diameterMm: number, stenosis: number): number {
  return diameterMm * residualDiameterFraction(clampStenosis(stenosis));
}

/** Which layer the deposit develops in. */
export function plaqueLayer(pathology: VesselPathology): string {
  return pathology === 'external_compression' ? 'Outside the adventitia' : 'Tunica intima';
}

// ---------------------------------------------------------------------------
// Pathology vocabulary
// ---------------------------------------------------------------------------

export const PATHOLOGY_ORDER: VesselPathology[] = [
  'none',
  'atherosclerotic_plaque',
  'external_compression',
  'occlusion',
];

export const PATHOLOGY_LABELS: Record<VesselPathology, string> = {
  none: 'Normal',
  atherosclerotic_plaque: 'Atherosclerotic plaque',
  external_compression: 'External compression',
  occlusion: 'Occlusion',
};

export const PATHOLOGY_ORIGIN: Record<VesselPathology, string> = {
  none: 'Nothing is narrowing this vessel.',
  atherosclerotic_plaque: 'Material inside the vessel wall',
  external_compression: 'Material outside the vessel wall',
  occlusion: 'Lumen closed',
};

export function pathologyOrigin(pathology: VesselPathology): string {
  return PATHOLOGY_ORIGIN[pathology];
}

/** Does this mechanism thicken the wall, or move it? */
export function isWallThickening(pathology: VesselPathology): boolean {
  return pathology === 'atherosclerotic_plaque' || pathology === 'occlusion';
}

/**
 * The clinical name for what is being shown.
 *
 * One word for every case would describe a plaque, a compressed vessel, a thrombus and
 * an embolus identically — and those are four different problems.
 */
export function pathologyTerm(pathology: VesselPathology, stenosis: number): string {
  if (pathology === 'occlusion' || stenosis >= 1) return 'Occlusion';
  if (pathology === 'none') return 'No narrowing';
  if (pathology === 'external_compression') return 'External compression';
  return 'Stenosis';
}

// ---------------------------------------------------------------------------
// Position along the vessel
// ---------------------------------------------------------------------------

export type SegmentCharacter = 'normal' | 'lesion-entry' | 'maximum-stenosis' | 'exit';

export interface SegmentReading {
  character: SegmentCharacter;
  /** Local load at this position, as a fraction of the nominal stenosis. */
  load: number;
  label: string;
}

/**
 * What the vessel is doing at a given position.
 *
 * Drives the cross-section and the marker in the longitudinal view, so moving along the
 * vessel shows the disease building, peaking and resolving rather than one fixed image.
 */
export function readSegment(t: number, stenosis: number, pathology: VesselPathology): SegmentReading {
  if (pathology === 'none' || stenosis <= 0) {
    return { character: 'normal', load: 0, label: 'Normal segment' };
  }

  // Against the worst site, so a position reads as a fraction of the vessel's own peak.
  const peak = Math.max(...LESION_SITES.map((site) => site.weight));
  const load = lesionLoad(t, stenosis) / Math.max(0.001, peak);
  const worst = LESION_SITES.reduce(
    (best, site) => (Math.abs(t - site.centre) < Math.abs(t - best.centre) ? site : best),
    LESION_SITES[0],
  );

  if (load < 0.06) return { character: 'normal', load, label: 'Normal segment' };

  const rising = t < worst.centre;
  const atPeak = Math.abs(t - worst.centre) <= LESION_SPREAD * 0.6;

  if (atPeak) return { character: 'maximum-stenosis', load, label: 'Maximum stenosis' };
  if (rising) return { character: 'lesion-entry', load, label: 'Plaque building' };
  return { character: 'exit', load, label: 'Plaque resolving' };
}

/** Where an occlusion has closed the vessel, for the longitudinal marker. */
export function hasOcclusion(stenosis: number, pathology: VesselPathology): boolean {
  return pathology === 'occlusion' || stenosis >= 1;
}
