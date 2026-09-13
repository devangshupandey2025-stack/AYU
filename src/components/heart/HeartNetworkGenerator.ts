import * as THREE from 'three';
import type { ChamberId } from './types';

export interface GeneratedNetworkData {
  // Global parity arrays (CP6A)
  globalLinePositions: Float32Array;
  globalNodePositions: Float32Array;
  totalEdges: number;
  totalNodes: number;

  // Chamber-partitioned arrays (CP6B, in ChamberScrollGroup local space)
  chamberLines: Record<ChamberId, Float32Array>;
  chamberNodes: Record<ChamberId, Float32Array>;
  chamberEdgeCounts: Record<ChamberId, number>;
  chamberNodeCounts: Record<ChamberId, number>;
}

export function generateHeartNetwork(
  outerMeshes: Array<{
    mesh: THREE.Mesh;
    chamberId: ChamberId;
    baseTransformMatrix: THREE.Matrix4;
  }>,
  cellSize = 0.32,
  sampleRate = 0.14,
  scaleFactor = 1,
  positionOffset = new THREE.Vector3()
): GeneratedNetworkData {
  const cellMap = new Map<string, number>();
  const globalNodes: number[] = [];
  const edgeSet = new Set<string>();
  const globalLinePositions: number[] = [];

  // Track which chambers reference which global node index
  const nodeReferencingChambers = new Map<number, Set<ChamberId>>();

  // Intermediate storage for chamber-partitioned lines
  const chamberLinePositions: Record<ChamberId, number[]> = {
    'right-atrium': [],
    'right-ventricle': [],
    'left-atrium': [],
    'left-ventricle': [],
  };

  const chamberEdgeCounts: Record<ChamberId, number> = {
    'right-atrium': 0,
    'right-ventricle': 0,
    'left-atrium': 0,
    'left-ventricle': 0,
  };

  const v = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  // 1. Process vertices across all outer meshes using global spatial hashing
  outerMeshes.forEach(({ mesh, chamberId, baseTransformMatrix }) => {
    const geom = mesh.geometry;
    const posAttr = geom.attributes.position;
    if (!posAttr) return;

    const idxAttr = geom.index;
    const localRemap = new Int32Array(posAttr.count);

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      // Transform into ChamberScrollGroup local space via baseTransformMatrix
      v.applyMatrix4(baseTransformMatrix);

      // Compute normalized coordinate matching legacy world space for spatial hashing
      vNorm.copy(v).multiplyScalar(scaleFactor).add(positionOffset);

      const gx = Math.round(vNorm.x / cellSize);
      const gy = Math.round(vNorm.y / cellSize);
      const gz = Math.round(vNorm.z / cellSize);
      const key = `${gx}_${gy}_${gz}`;

      let nodeIndex: number;
      if (!cellMap.has(key)) {
        nodeIndex = globalNodes.length / 3;
        cellMap.set(key, nodeIndex);
        globalNodes.push(v.x, v.y, v.z);
      } else {
        nodeIndex = cellMap.get(key)!;
      }

      localRemap[i] = nodeIndex;

      // Track chamber association for node duplication in CP6B
      let refSet = nodeReferencingChambers.get(nodeIndex);
      if (!refSet) {
        refSet = new Set<ChamberId>();
        nodeReferencingChambers.set(nodeIndex, refSet);
      }
      refSet.add(chamberId);
    }

    // 2. Build edges per triangle, tagged by source chamber
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
    for (let t = 0; t < triCount; t++) {
      const a = localRemap[idxAttr ? idxAttr.getX(t * 3) : t * 3];
      const b = localRemap[idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1];
      const c = localRemap[idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2];

      if (a !== b && b !== c && c !== a) {
        const addEdge = (p1: number, p2: number) => {
          const edgeKey = p1 < p2 ? `${p1}_${p2}` : `${p2}_${p1}`;
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);

            const x1 = globalNodes[p1 * 3];
            const y1 = globalNodes[p1 * 3 + 1];
            const z1 = globalNodes[p1 * 3 + 2];
            const x2 = globalNodes[p2 * 3];
            const y2 = globalNodes[p2 * 3 + 1];
            const z2 = globalNodes[p2 * 3 + 2];

            // Global parity array
            globalLinePositions.push(x1, y1, z1, x2, y2, z2);

            // Chamber-owned array
            chamberLinePositions[chamberId].push(x1, y1, z1, x2, y2, z2);
            chamberEdgeCounts[chamberId]++;
          }
        };

        addEdge(a, b);
        addEdge(b, c);
        addEdge(c, a);
      }
    }
  });

  // 3. Sample glowing node points using deterministic sinusoidal PRNG
  const totalGlobalVerts = globalNodes.length / 3;
  const globalNodePositions: number[] = [];
  const chamberNodePositions: Record<ChamberId, number[]> = {
    'right-atrium': [],
    'right-ventricle': [],
    'left-atrium': [],
    'left-ventricle': [],
  };
  const chamberNodeCounts: Record<ChamberId, number> = {
    'right-atrium': 0,
    'right-ventricle': 0,
    'left-atrium': 0,
    'left-ventricle': 0,
  };

  for (let i = 0; i < totalGlobalVerts; i++) {
    // Exact legacy formula from HeartNetwork.js:352-353
    const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const rand = h - Math.floor(h);

    if (rand < sampleRate) {
      const nx = globalNodes[i * 3];
      const ny = globalNodes[i * 3 + 1];
      const nz = globalNodes[i * 3 + 2];

      globalNodePositions.push(nx, ny, nz);

      // CP6B rule: Duplicate shared boundary nodes into each referencing chamber
      const referencingChambers = nodeReferencingChambers.get(i);
      if (referencingChambers) {
        for (const cid of referencingChambers) {
          chamberNodePositions[cid].push(nx, ny, nz);
          chamberNodeCounts[cid]++;
        }
      }
    }
  }

  return {
    globalLinePositions: new Float32Array(globalLinePositions),
    globalNodePositions: new Float32Array(globalNodePositions),
    totalEdges: edgeSet.size,
    totalNodes: globalNodePositions.length / 3,

    chamberLines: {
      'right-atrium': new Float32Array(chamberLinePositions['right-atrium']),
      'right-ventricle': new Float32Array(chamberLinePositions['right-ventricle']),
      'left-atrium': new Float32Array(chamberLinePositions['left-atrium']),
      'left-ventricle': new Float32Array(chamberLinePositions['left-ventricle']),
    },
    chamberNodes: {
      'right-atrium': new Float32Array(chamberNodePositions['right-atrium']),
      'right-ventricle': new Float32Array(chamberNodePositions['right-ventricle']),
      'left-atrium': new Float32Array(chamberNodePositions['left-atrium']),
      'left-ventricle': new Float32Array(chamberNodePositions['left-ventricle']),
    },
    chamberEdgeCounts,
    chamberNodeCounts,
  };
}

/**
 * Procedural circular particle texture for glowing point nodes matching legacy
 */
export function createCircleParticleTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const center = size / 2;
  const radius = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dist = Math.hypot(x - center, y - center);

      if (dist <= radius) {
        const falloff = Math.max(0, 1 - dist / radius);
        const alpha = Math.floor(Math.pow(falloff, 1.8) * 255);
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = alpha;
      } else {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      }
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}
