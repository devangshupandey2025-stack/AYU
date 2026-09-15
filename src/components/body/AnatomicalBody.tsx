import { Suspense, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { BODY } from '../../lib/physiology/index';
import {
  ANATOMY_ASSET_BY_ID,
  assetPath,
  layerForNodeName,
  type AnatomyLayer,
} from '../../lib/anatomy/manifest';

export type BodyAvailability = 'checking' | 'present' | 'missing';

interface AnatomicalBodyProps {
  layers: Record<AnatomyLayer, boolean>;
  /** Optional: the scene no longer surfaces a missing-model notice. */
  onAvailability?: (state: BodyAvailability) => void;
  /** Receive the loaded, normalised scene so vessels can be registered to it. */
  onModelReady?: (info: { heightCm: number; originOffset: number }) => void;
}

/** Per-layer surface treatment. Lit materials, no emissive wash. */
function layerMaterial(layer: AnatomyLayer): THREE.MeshPhysicalMaterial {
  switch (layer) {
    case 'skin':
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xc8a894),
        roughness: 0.62,
        metalness: 0,
        clearcoat: 0.25,
        clearcoatRoughness: 0.5,
        transparent: true,
        // Translucent enough to reveal the viscera, opaque enough to read as a body.
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    case 'muscles':
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x8f3b3b),
        roughness: 0.72,
        metalness: 0,
        clearcoat: 0.2,
        transparent: true,
        opacity: 0.9,
      });
    case 'skeleton':
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xe6dfd0),
        roughness: 0.55,
        metalness: 0,
        clearcoat: 0.3,
        transparent: true,
        opacity: 0.95,
      });
    default:
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xa06168),
        roughness: 0.6,
        metalness: 0,
        clearcoat: 0.35,
        transparent: true,
        opacity: 0.72,
      });
  }
}

/**
 * Loads the licensed full-body model and prepares it for the anatomy layers.
 *
 * The model is normalised into the **same centimetre frame the vascular network is
 * authored in** (feet at y = 0, stature = `BODY.heightCm`), which is what makes the
 * vessels register to the body rather than merely sit near it. A model of a
 * different stature is scaled to this one, so the fit is proportional rather than
 * per-subject — recorded as a limitation in docs/anatomy-sources.md.
 */
function BodyModel({ layers, onModelReady }: Omit<AnatomicalBodyProps, 'onAvailability'>) {
  const asset = ANATOMY_ASSET_BY_ID['human-body'];
  const { scene } = useGLTF(assetPath(asset));

  const { byLayer, normalisation } = useMemo(() => {
    const clone = scene.clone(true);

    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const centre = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(centre);

    // Scale so stature matches the network's reference frame, and drop the feet to y = 0.
    const scale = size.y > 0 ? BODY.heightCm / size.y : 1;

    clone.scale.setScalar(scale);
    clone.position.set(
      -centre.x * scale,
      -box.min.y * scale,
      -centre.z * scale,
    );
    clone.updateMatrixWorld(true);

    const buckets: Record<AnatomyLayer, THREE.Mesh[]> = {
      skin: [],
      muscles: [],
      skeleton: [],
      organs: [],
    };

    clone.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const name = child.name || child.parent?.name || '';
      buckets[layerForNodeName(name)].push(child);
    });

    return {
      byLayer: buckets,
      normalisation: { scale, heightCm: size.y * scale },
    };
  }, [scene]);

  useEffect(() => {
    onModelReady?.({ heightCm: normalisation.heightCm, originOffset: 0 });
  }, [normalisation, onModelReady]);

  const materials = useMemo(
    () => ({
      skin: layerMaterial('skin'),
      muscles: layerMaterial('muscles'),
      skeleton: layerMaterial('skeleton'),
      organs: layerMaterial('organs'),
    }),
    [],
  );

  useEffect(
    () => () => {
      for (const material of Object.values(materials)) material.dispose();
    },
    [materials],
  );

  // Assign the layer material to each mesh, leaving visibility to the layer toggles.
  useEffect(() => {
    for (const [layer, meshes] of Object.entries(byLayer) as Array<[AnatomyLayer, THREE.Mesh[]]>) {
      for (const mesh of meshes) {
        mesh.material = materials[layer];
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    }
  }, [byLayer, materials]);

  return (
    <group name="AnatomicalBody" scale={1}>
      {(Object.keys(byLayer) as AnatomyLayer[]).map((layer) =>
        layers[layer]
          ? byLayer[layer].map((mesh) => <primitive key={mesh.uuid} object={mesh} />)
          : null,
      )}
    </group>
  );
}

/**
 * Availability check.
 *
 * A plain status check is not enough: dev servers commonly answer unmatched paths
 * with the SPA fallback, so a missing model returns `200 text/html` and the GLTF
 * loader then fails while parsing HTML as JSON. The only reliable test is the
 * file's own signature — a binary glTF starts with the ASCII magic `glTF`.
 */
async function isBinaryGltf(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { headers: { Range: 'bytes=0-3' } });
    if (!response.ok) return false;

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) return false;

    const head = new Uint8Array(await response.arrayBuffer());
    if (head.byteLength < 4) return false;

    // 'g' 'l' 'T' 'F'
    return head[0] === 0x67 && head[1] === 0x6c && head[2] === 0x54 && head[3] === 0x46;
  } catch {
    return false;
  }
}

export function AnatomicalBody({ layers, onAvailability, onModelReady }: AnatomicalBodyProps) {
  const asset = ANATOMY_ASSET_BY_ID['human-body'];
  const [availability, setAvailability] = useState<BodyAvailability>('checking');

  useEffect(() => {
    let cancelled = false;
    isBinaryGltf(assetPath(asset)).then((ok) => {
      if (!cancelled) setAvailability(ok ? 'present' : 'missing');
    });
    return () => {
      cancelled = true;
    };
  }, [asset]);

  useEffect(() => {
    onAvailability?.(availability);
  }, [availability, onAvailability]);

  if (availability !== 'present') return null;

  return (
    <Suspense fallback={null}>
      <BodyModel layers={layers} onModelReady={onModelReady} />
    </Suspense>
  );
}
