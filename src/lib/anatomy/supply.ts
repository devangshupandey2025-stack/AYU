/**
 * Connect a selected bone to the vessels that actually serve it.
 *
 * The vessel network is the source of truth here rather than a hand-written
 * table, for two reasons: the vessels it returns are the ones drawn on screen, so
 * selecting one from this panel can highlight real geometry; and the flow,
 * pressure and stenosis figures come from the same solver, so the panel cannot
 * drift out of step with the rest of the twin.
 */

import { BEDS, getVascularNetwork, type ResolvedVessel } from '../physiology/index';
import { skeletalRegionFor, structureLabel, type SkeletalRegion } from './skeletalRegions';

export interface PerfusedBed {
  id: string;
  label: string;
  /** Fraction of resting cardiac output, summed across sides. */
  share: number;
}

export interface StructureSupply {
  /** Display name, element id stripped. */
  label: string;
  region: SkeletalRegion;
  /** Principal feeding artery first, then the rest by calibre. */
  arteries: ResolvedVessel[];
  veins: ResolvedVessel[];
  beds: PerfusedBed[];
  /** Side inferred from the mesh name, when it names one. */
  side: 'left' | 'right' | null;
}

/** Enough to show the pattern without turning the panel into a list. */
const MAX_VESSELS = 5;

function humanise(id: string): string {
  const spaced = id.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** `"Left femur [FJ3259]"` -> `"left"`. */
function sideOf(label: string): 'left' | 'right' | null {
  if (/^left\b/i.test(label)) return 'left';
  if (/^right\b/i.test(label)) return 'right';
  return null;
}

/**
 * Build the perfusion beds for a region at a given side.
 *
 * `beds.ts` keys its regional beds by side (`left-lower-limb`,
 * `right-upper-limb`). The region table stores them for one side only, so they
 * are rewritten here — otherwise the left femur reports the right leg's share.
 */
function bedsFor(region: SkeletalRegion, side: 'left' | 'right' | null): PerfusedBed[] {
  const totals = new Map<string, number>();

  for (const bedId of region.beds) {
    const id = side ? bedId.replace(/^(left|right)-/, `${side}-`) : bedId;
    for (const bed of BEDS) {
      if (bed.organId !== id) continue;
      totals.set(id, (totals.get(id) ?? 0) + bed.share);
    }
  }

  return [...totals.entries()]
    .map(([id, share]) => ({ id, label: humanise(id), share }))
    .sort((a, b) => b.share - a.share);
}

/**
 * Resolve the supply for a mesh name, or null when the mesh is not a bone we
 * recognise — the caller should treat that as "nothing anatomical to show"
 * rather than inventing a region.
 */
export function resolveSupply(meshName: string): StructureSupply | null {
  const region = skeletalRegionFor(meshName);
  if (!region) return null;

  const label = structureLabel(meshName);
  const side = sideOf(label);
  const network = getVascularNetwork();

  const isTerminal = (id: string) => (network.children.get(id)?.length ?? 0) === 0;

  /**
   * A vessel belongs to the region if it shares the territory, and to the correct
   * side — otherwise selecting the left femur would show the right femoral artery
   * as an equal match.
   */
  const belongs = (vessel: ResolvedVessel) =>
    vessel.territory === region.territory &&
    (side === null || vessel.side === side || vessel.side === 'midline');

  /**
   * Rank by calibre, largest first.
   *
   * Calibre, not terminality, decides the principal supply: the femoral artery is
   * a conduit with many children, and ranking terminal vessels first put the
   * digital arteries of the toes ahead of it when the femur was selected.
   * Terminality only breaks ties, favouring a vessel that ends in tissue over one
   * that merely passes through.
   */
  const rank = (kind: ResolvedVessel['kind']) =>
    [...network.vessels.values()]
      .filter((vessel) => vessel.kind === kind && belongs(vessel))
      .sort((a, b) => {
        const byCalibre = b.diameterMm - a.diameterMm;
        if (Math.abs(byCalibre) > 0.01) return byCalibre;
        const aEnd = isTerminal(a.id) ? 0 : 1;
        const bEnd = isTerminal(b.id) ? 0 : 1;
        return aEnd - bEnd;
      })
      .slice(0, MAX_VESSELS);

  return {
    label,
    region,
    // Cartilage has no penetrating vessel, so reporting one would be false.
    arteries: region.avascular ? [] : rank('artery'),
    veins: region.avascular ? [] : rank('vein'),
    beds: bedsFor(region, side),
    side,
  };
}
