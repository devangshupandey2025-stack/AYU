import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getVascularNetwork, type ResolvedVessel } from '../../lib/physiology/index';

/**
 * Vascular geometry, authored in the same anatomy centimetres as the physiology
 * model (`src/lib/physiology`), so the body shell, organs and vessels cannot drift
 * out of alignment — they are literally the same coordinate frame.
 *
 * Scene units: the root group is scaled by `CM_TO_UNITS`, so 1 unit = 50 cm and the
 * figure stands ~3.5 units tall.
 *
 * **Honesty boundary.** Vessel centrelines are authored from published anatomy and
 * their calibres are real, apart from the small-vessel exaggeration documented on
 * `exaggerateRadius`. The body shell, skeleton and organ volumes are *schematic*
 * primitives that enclose the anatomy at the correct position and scale — they are
 * not scan-derived and are labelled as schematic in the UI.
 */

export const CM_TO_UNITS = 0.02;

const TUBULAR_PER_CM = 0.55;
const MAX_TUBULAR = 220;

/**
 * Radii below ~2 mm are sub-pixel at full-body zoom, so small vessels are scaled
 * up to stay legible. This is a deliberate visual exaggeration, not anatomy, and
 * the ratio is reported in the vessel panel so the true calibre is always visible.
 */
export function exaggerateRadius(radiusCm: number): number {
  const THRESHOLD = 0.25;
  if (radiusCm >= THRESHOLD) return radiusCm;
  // Exponent below 1 lifts the smallest calibres hardest, which is what stops
  // distal vessels reading as hairlines that look disconnected from the tree.
  return THRESHOLD * Math.pow(radiusCm / THRESHOLD, 0.5);
}

function radialSegments(radiusCm: number): number {
  if (radiusCm > 1.2) return 18;
  if (radiusCm > 0.5) return 12;
  if (radiusCm > 0.25) return 8;
  return 6;
}

function vectorPoints(points: ReadonlyArray<readonly [number, number, number]>): THREE.Vector3[] {
  return points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
}

export type VesselGroup = 'arteries' | 'veins' | 'lungs';

export function vesselGroup(vessel: ResolvedVessel): VesselGroup {
  if (vessel.kind === 'vein') return 'veins';
  // The pulmonary arteries carry deoxygenated blood towards the lungs, so they are
  // drawn with the venous palette even though they are arteries.
  if (vessel.territory.startsWith('pulmonary')) return 'lungs';
  return 'arteries';
}

/**
 * One vessel as a tapered tube with its pulse timing baked per vertex.
 *
 * `aDelayMs` holds `onsetMs + t * travelMs`, so consecutive rings carry later
 * arrival times and the pressure wave sweeps the vessel with no per-vessel
 * uniform — the technique that lets the whole tree merge into a few draw calls.
 */
export function buildVesselTube(vessel: ResolvedVessel, shrink = 1): THREE.BufferGeometry {
  const points = vessel.points.map((p) => [p[0], p[1], p[2]] as [number, number, number]);
  const curve = new THREE.CatmullRomCurve3(vectorPoints(points), false, 'catmullrom', 0.5);

  const tubular = Math.max(
    6,
    Math.min(MAX_TUBULAR, Math.round(Math.max(0.5, vessel.lengthCm) * TUBULAR_PER_CM)),
  );

  const radiusStart = exaggerateRadius(vessel.diameterMm / 20) * shrink;
  const radiusEnd = exaggerateRadius(vessel.diameterEndMm / 20) * shrink;

  const geometry = new THREE.TubeGeometry(curve, tubular, 1, radialSegments(radiusStart), false);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const count = position.count;

  const delay = new Float32Array(count);
  const amplitude = new Float32Array(count);
  const longitudinal = new Float32Array(count);

  const centre = new THREE.Vector3();
  const radial = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const t = uv.getX(i);
    const radius = radiusStart + (radiusEnd - radiusStart) * t;

    curve.getPointAt(t, centre);
    radial.set(position.getX(i), position.getY(i), position.getZ(i)).sub(centre);
    position.setXYZ(
      i,
      centre.x + radial.x * radius,
      centre.y + radial.y * radius,
      centre.z + radial.z * radius,
    );

    delay[i] = vessel.onsetMs + t * vessel.travelMs;
    // Venous pulsatility is minimal — the wall barely moves.
    amplitude[i] = radius * (vessel.kind === 'artery' ? 0.07 : 0.012);
    longitudinal[i] = t;
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.setAttribute('aDelayMs', new THREE.BufferAttribute(delay, 1));
  geometry.setAttribute('aPulseAmp', new THREE.BufferAttribute(amplitude, 1));
  geometry.setAttribute('aLong', new THREE.BufferAttribute(longitudinal, 1));
  geometry.deleteAttribute('uv');

  return geometry;
}

/**
 * A sphere at a vessel's proximal end.
 *
 * Child tubes are mathematically snapped onto their parent's centreline, but the
 * cylinders do not share vertices, so a branch reads as two touching tubes with a
 * visible seam — the "disconnected segments" look. A sphere of the branch's own
 * calibre at the junction closes it, which is standard practice when rendering a
 * tube tree.
 *
 * The junction is given the vessel's own pulse timing so it dilates with the branch
 * rather than staying rigid while the tube around it moves.
 */
function buildJunctionSphere(vessel: ResolvedVessel): THREE.BufferGeometry {
  const radius = exaggerateRadius(vessel.diameterMm / 20);
  const [x, y, z] = vessel.points[0];

  const geometry = new THREE.SphereGeometry(radius, 8, 6);
  geometry.translate(x, y, z);

  const count = geometry.attributes.position.count;
  geometry.setAttribute(
    'aDelayMs',
    new THREE.BufferAttribute(new Float32Array(count).fill(vessel.onsetMs), 1),
  );
  geometry.setAttribute(
    'aPulseAmp',
    new THREE.BufferAttribute(
      new Float32Array(count).fill(radius * (vessel.kind === 'artery' ? 0.07 : 0.012)),
      1,
    ),
  );
  geometry.setAttribute('aLong', new THREE.BufferAttribute(new Float32Array(count), 1));
  geometry.deleteAttribute('uv');

  return geometry;
}

export interface VascularGeometrySet {
  /** Merged wall geometry per circulation. */
  arteries: THREE.BufferGeometry | null;
  veins: THREE.BufferGeometry | null;
  lungs: THREE.BufferGeometry | null;
  /** Face index -> index into `vesselIds`, so a merged mesh can still be picked. */
  arteryFaceMap: Int32Array;
  veinFaceMap: Int32Array;
  lungFaceMap: Int32Array;
  /** Vessel ids in face-map index order. */
  vesselIds: string[];
  /** Vessel centres and extents in cm space, for camera framing. */
  bounds: THREE.Box3;
}

/**
 * Build every vessel in the graph, grouped by circulation.
 *
 * Faces are merged for draw-call reasons, so picking needs a face -> vessel map.
 * It is assembled here, where per-vessel face counts are still known, rather than
 * reconstructed later from a merged buffer.
 *
 * `radiusScale` inflates every tube, which is how the pick proxies are built. At
 * full-body zoom the aorta is only a couple of pixels wide and the digital
 * arteries are well under one, so ray-casting against the drawn geometry makes
 * most of the tree unclickable. A separate, invisible set is built at a workable
 * calibre and used only for hit-testing.
 */
export function buildVascularGeometry(radiusScale = 1): VascularGeometrySet {
  const network = getVascularNetwork();

  interface Entry {
    vesselIndex: number;
    geometry: THREE.BufferGeometry;
    faces: number;
  }

  const vesselIds: string[] = [];
  const groups: Record<VesselGroup, Entry[]> = { arteries: [], veins: [], lungs: [] };
  const bounds = new THREE.Box3();

  for (const vessel of network.vessels.values()) {
    const vesselIndex = vesselIds.length;
    vesselIds.push(vessel.id);

    const geometry = buildVesselTube(vessel, radiusScale);
    const faces = (geometry.index?.count ?? 0) / 3;

    for (const point of vessel.points) bounds.expandByPoint(new THREE.Vector3(point[0], point[1], point[2]));

    const entries = groups[vesselGroup(vessel)];
    entries.push({ vesselIndex, geometry, faces });

    // Weld the branch. Junctions are pickable as part of the vessel they belong to.
    // A pick proxy skips them: at its exaggerated calibre the tubes already overlap
    // across a branch, so the spheres would add surface without adding reach.
    if (vessel.parent && radiusScale === 1) {
      const junction = buildJunctionSphere(vessel);
      const junctionFaces = (junction.index?.count ?? 0) / 3;
      entries.push({ vesselIndex, geometry: junction, faces: junctionFaces });
    }
  }

  const merge = (entries: Entry[]): { geometry: THREE.BufferGeometry | null; faceMap: Int32Array } => {
    if (entries.length === 0) return { geometry: null, faceMap: new Int32Array(0) };

    const totalFaces = entries.reduce((sum, entry) => sum + entry.faces, 0);
    const faceMap = new Int32Array(totalFaces);
    let cursor = 0;
    for (const entry of entries) {
      for (let i = 0; i < entry.faces; i++) faceMap[cursor++] = entry.vesselIndex;
    }

    const geometry = mergeGeometries(
      entries.map((entry) => entry.geometry),
      false,
    );
    for (const entry of entries) entry.geometry.dispose();

    return { geometry, faceMap };
  };

  const arteries = merge(groups.arteries);
  const veins = merge(groups.veins);
  const lungs = merge(groups.lungs);

  return {
    arteries: arteries.geometry,
    veins: veins.geometry,
    lungs: lungs.geometry,
    arteryFaceMap: arteries.faceMap,
    veinFaceMap: veins.faceMap,
    lungFaceMap: lungs.faceMap,
    vesselIds,
    bounds,
  };
}

export function disposeVascularGeometry(set: VascularGeometrySet): void {
  set.arteries?.dispose();
  set.veins?.dispose();
  set.lungs?.dispose();
}


// ---------------------------------------------------------------------------
// Body shell, skeleton and organs have been removed.
//
// They were procedural primitives (lofted tubes, ellipsoids, boxes) and did not
// read as human anatomy. The body is loaded from a licensed anatomical GLB by
// AnatomicalBody.tsx; see src/lib/anatomy/manifest.ts and docs/anatomy-sources.md.
// ---------------------------------------------------------------------------
