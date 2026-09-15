import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ResolvedVessel } from './anatomy';

/** Segments along the centreline per unit of length. */
const TUBULAR_SEGMENTS_PER_UNIT = 26;
const MAX_TUBULAR_SEGMENTS = 240;

/** Around the circumference, scaled to the vessel's calibre. */
function radialSegments(radius: number): number {
  if (radius > 0.2) return 18;
  if (radius > 0.09) return 12;
  if (radius > 0.045) return 9;
  return 6;
}

function buildVesselGeometry(vessel: ResolvedVessel, lumen: boolean): THREE.BufferGeometry {
  const tubular = Math.max(
    6,
    Math.min(MAX_TUBULAR_SEGMENTS, Math.round(vessel.length * TUBULAR_SEGMENTS_PER_UNIT)),
  );
  const radial = radialSegments(vessel.radius);
  const shrink = lumen ? 0.6 : 1;

  // Built at unit radius: every ring is then pushed out to its true calibre, which
  // is how the taper is expressed (TubeGeometry only supports a constant radius).
  const geometry = new THREE.TubeGeometry(vessel.curve, tubular, 1, radial, false);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const count = position.count;

  const delay = new Float32Array(count);
  const amplitude = new Float32Array(count);
  const longitudinal = new Float32Array(count);

  const centre = new THREE.Vector3();
  const radialDir = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const t = uv.getX(i);
    const radius = (vessel.radius + (vessel.radiusEnd - vessel.radius) * t) * shrink;

    vessel.curve.getPointAt(t, centre);
    radialDir.set(position.getX(i), position.getY(i), position.getZ(i)).sub(centre);
    position.setXYZ(
      i,
      centre.x + radialDir.x * radius,
      centre.y + radialDir.y * radius,
      centre.z + radialDir.z * radius,
    );

    delay[i] = vessel.onsetMs + t * vessel.travelMs;
    amplitude[i] = radius * 0.085;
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

export interface VascularGroupGeometry {
  wall: THREE.BufferGeometry;
  lumen: THREE.BufferGeometry;
}

export interface VascularGeometry {
  oxygenated: VascularGroupGeometry | null;
  deoxygenated: VascularGroupGeometry | null;
}

function mergeGroup(vessels: ResolvedVessel[]): VascularGroupGeometry | null {
  if (vessels.length === 0) return null;

  const walls = vessels.map((v) => buildVesselGeometry(v, false));
  const lumens = vessels.map((v) => buildVesselGeometry(v, true));

  const wall = mergeGeometries(walls, false);
  const lumen = mergeGeometries(lumens, false);

  // The per-vessel sources are only used to produce the merged buffers.
  for (const geometry of [...walls, ...lumens]) geometry.dispose();

  if (!wall || !lumen) return null;
  return { wall, lumen };
}

/**
 * Turns the authored vessel list into two merged pairs of geometries, one pair
 * per blood oxygenation — four draw calls for the entire arterial system, with
 * each vertex still carrying its own pulse-arrival time.
 */
export function buildVascularGeometry(vessels: ResolvedVessel[]): VascularGeometry {
  return {
    oxygenated: mergeGroup(vessels.filter((v) => v.oxygenation === 'oxygenated')),
    deoxygenated: mergeGroup(vessels.filter((v) => v.oxygenation === 'deoxygenated')),
  };
}

export function disposeVascularGeometry(geometry: VascularGeometry): void {
  geometry.oxygenated?.wall.dispose();
  geometry.oxygenated?.lumen.dispose();
  geometry.deoxygenated?.wall.dispose();
  geometry.deoxygenated?.lumen.dispose();
}
