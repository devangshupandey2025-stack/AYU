import * as THREE from 'three';
import { BRAIN, BRAINSTEM, CEREBELLUM } from './anatomy';
import { fbm3 } from './noise';

function sampleProfile(profile: readonly number[], t: number): number {
  const scaled = Math.min(0.9999, Math.max(0, t)) * (profile.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(profile.length - 1, i0 + 1);
  return profile[i0] + (profile[i1] - profile[i0]) * (scaled - i0);
}

/**
 * The cerebral envelope.
 *
 * An icosahedron is shaped into a cerebral ellipsoid, then displaced along its
 * own radial direction by layered value noise (coarse sulci over finer secondary
 * folds) with a deep interhemispheric fissure carved down the mid-sagittal plane.
 */
export function buildCerebrumGeometry(detail = 5): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const [rx, ry, rz] = BRAIN.radii;
  const [cx, cy, cz] = BRAIN.center;

  const vertex = new THREE.Vector3();
  const radial = new THREE.Vector3();

  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    radial.copy(vertex).normalize();

    const coarse = fbm3(vertex.x * 3 + 11.2, vertex.y * 3 - 4.7, vertex.z * 3 + 7.9, 4, 2.1, 0.52);
    const fine = fbm3(vertex.x * 8.4 - 2.3, vertex.y * 8.4 + 5.1, vertex.z * 8.4 - 9.4, 3, 2, 0.5);
    const relief = (coarse - 0.5) * 0.1 + (fine - 0.5) * 0.032;

    // Longitudinal fissure separating the two hemispheres.
    const fissure = 0.19 * Math.exp(-Math.pow(vertex.x / 0.085, 2));

    // The cranial base is flatter than a pure ellipsoid.
    const flattening = Math.max(0, -vertex.y) * 0.09;

    const displacement = relief - fissure - flattening;

    position.setXYZ(
      i,
      cx + vertex.x * rx + radial.x * displacement,
      cy + vertex.y * ry + radial.y * displacement,
      cz + vertex.z * rz + radial.z * displacement,
    );
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Cerebellar hemispheres, ridged by folia rather than gyri. */
export function buildCerebellumGeometry(detail = 4): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const [rx, ry, rz] = CEREBELLUM.radii;
  const [cx, cy, cz] = CEREBELLUM.center;

  const vertex = new THREE.Vector3();
  const radial = new THREE.Vector3();

  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    radial.copy(vertex).normalize();

    const folia = Math.sin(vertex.y * 30) * 0.018;
    const relief = (fbm3(vertex.x * 5 + 3.1, vertex.y * 5 - 8.4, vertex.z * 5 + 1.7, 3, 2, 0.5) - 0.5) * 0.022;
    const vermis = -0.055 * Math.exp(-Math.pow(vertex.x / 0.07, 2));

    const displacement = folia + relief + vermis;

    position.setXYZ(
      i,
      cx + vertex.x * rx + radial.x * displacement,
      cy + vertex.y * ry + radial.y * displacement,
      cz + vertex.z * rz + radial.z * displacement,
    );
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Midbrain, pons and medulla, tapering to the spinal cord. */
export function buildBrainstemGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    BRAINSTEM.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    false,
    'catmullrom',
    0.5,
  );

  const segments = 56;
  const geometry = new THREE.TubeGeometry(curve, segments, 1, 14, false);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;

  const centre = new THREE.Vector3();
  const radial = new THREE.Vector3();

  for (let i = 0; i < position.count; i++) {
    const t = uv.getX(i);
    const radius = sampleProfile(BRAINSTEM.radii, t);

    curve.getPointAt(t, centre);
    radial.set(position.getX(i), position.getY(i), position.getZ(i)).sub(centre);

    position.setXYZ(
      i,
      centre.x + radial.x * radius,
      centre.y + radial.y * radius,
      centre.z + radial.z * radius,
    );
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Expands a geometry about a point — used to build the silhouette shell. */
export function expandAbout(
  geometry: THREE.BufferGeometry,
  centre: readonly [number, number, number],
  factor: number,
): THREE.BufferGeometry {
  const expanded = geometry.clone();
  const position = expanded.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < position.count; i++) {
    position.setXYZ(
      i,
      centre[0] + (position.getX(i) - centre[0]) * factor,
      centre[1] + (position.getY(i) - centre[1]) * factor,
      centre[2] + (position.getZ(i) - centre[2]) * factor,
    );
  }

  position.needsUpdate = true;
  expanded.computeVertexNormals();
  return expanded;
}
