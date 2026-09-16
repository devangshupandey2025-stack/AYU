import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { BODY } from '../../lib/physiology/index';
import {
  ANATOMY_ASSET_BY_ID,
  assetPath,
  layerForNodeName,
  type AnatomyLayer,
} from '../../lib/anatomy/manifest';

export type BodyAvailability = 'checking' | 'present' | 'missing';

/**
 * Skeleton enlargement. **Now 1.0 — no enlargement.**
 *
 * This was 1.05, applied about the skeleton's own centre so the bones would not
 * drift down from the floor. It bought a little visual weight but cost registration:
 * a similarity transform about an interior pivot moves every bone by up to 9 cm at
 * the extremities (the feet and skull moved ~4 cm each, the hands more), and the
 * vessels received none of it. Bones and vessels were therefore in different spaces
 * by construction.
 *
 * Vessel calibre is exaggerated independently in `bodyGeometry.ts`, so the bones
 * never needed the help. Exact registration is worth more than the 5 %.
 *
 * If this is ever set above 1 again, the same matrix must be applied to the vessel
 * group in `BodyScene` — `landmarks.ts:toBodyFrame` is the other half of the pair.
 */
const SKELETON_SCALE = 1;

interface AnatomicalBodyProps {
  layers: Record<AnatomyLayer, boolean>;
  /** Optional: the scene no longer surfaces a missing-model notice. */
  onAvailability?: (state: BodyAvailability) => void;
  /** Receive the loaded, normalised scene so vessels can be registered to it. */
  onModelReady?: (info: { heightCm: number; originOffset: number }) => void;
  /** Mesh name of the selected bone, e.g. `"Left femur [FJ3259]"`. */
  selectedStructure?: string | null;
  onSelectStructure?: (meshName: string | null) => void;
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
function BodyModel({
  layers,
  onModelReady,
  selectedStructure,
  onSelectStructure,
}: Omit<AnatomicalBodyProps, 'onAvailability'>) {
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

    // The normalisation is baked into each mesh rather than set on `clone`.
    //
    // The meshes are rendered individually through <primitive>, which re-parents
    // them out of the clone and silently drops any transform set there. Left on
    // the clone it does nothing at all: the body then renders at raw scale, with
    // its feet below the floor, while the vascular tree is authored against the
    // corrected frame — a registration error of centimetres rather than the
    // millimetres you would expect from a modelling mistake.
    const normalise = new THREE.Matrix4()
      .makeTranslation(-centre.x * scale, -box.min.y * scale, -centre.z * scale)
      .multiply(new THREE.Matrix4().makeScale(scale, scale, scale));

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

    for (const meshes of Object.values(buckets)) {
      for (const mesh of meshes) mesh.applyMatrix4(normalise);
    }

    // Grow the skeleton about its own centre, so the bones expand in place rather
    // than drifting down from the floor. Measured after normalisation, using each
    // mesh's own matrix, because the geometry sits in absolute model coordinates.
    const skeletonBounds = new THREE.Box3();
    for (const mesh of buckets.skeleton) {
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) {
        skeletonBounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrix));
      }
    }

    if (!skeletonBounds.isEmpty()) {
      const pivot = skeletonBounds.getCenter(new THREE.Vector3());
      const grow = new THREE.Matrix4()
        .makeTranslation(pivot.x, pivot.y, pivot.z)
        .multiply(
          new THREE.Matrix4().makeScale(SKELETON_SCALE, SKELETON_SCALE, SKELETON_SCALE),
        )
        .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
      for (const mesh of buckets.skeleton) mesh.applyMatrix4(grow);
    }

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
      /**
       * The picked bone. Emissive rather than a flat colour swap, so the bone
       * keeps its own shading and reads as lit from within rather than repainted.
       */
      selectedBone: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xf2e6cc),
        roughness: 0.45,
        metalness: 0,
        emissive: new THREE.Color(0xffa63d),
        emissiveIntensity: 0.5,
      }),
    }),
    [],
  );

  useEffect(
    () => () => {
      for (const material of Object.values(materials)) material.dispose();
    },
    [materials],
  );

  // Assign the layer material to each mesh, leaving visibility to the layer
  // toggles, and give the picked bone its highlight.
  useEffect(() => {
    for (const [layer, meshes] of Object.entries(byLayer) as Array<[AnatomyLayer, THREE.Mesh[]]>) {
      for (const mesh of meshes) {
        const isSelected = layer === 'skeleton' && mesh.name === selectedStructure;
        mesh.material = isSelected ? materials.selectedBone : materials[layer];
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    }
  }, [byLayer, materials, selectedStructure]);

  const dragStart = useRef<{ x: number; y: number } | null>(null);

  const beginDrag = useCallback((event: ThreeEvent<PointerEvent>) => {
    dragStart.current = { x: event.clientX, y: event.clientY };
  }, []);

  const endDrag = useCallback(
    (event: ThreeEvent<PointerEvent>, mesh: THREE.Mesh) => {
      const start = dragStart.current;
      dragStart.current = null;
      // A pointer that travelled was an orbit drag, not a selection.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      event.stopPropagation();
      onSelectStructure?.(mesh.name || null);
    },
    [onSelectStructure],
  );

  const setCursor = useCallback((pointer: boolean) => {
    document.body.style.cursor = pointer ? 'pointer' : '';
  }, []);

  return (
    <group name="AnatomicalBody" scale={1}>
      {(Object.keys(byLayer) as AnatomyLayer[]).map((layer) => {
        if (!layers[layer]) return null;

        // Only the skeleton is pickable. Bones are the structures that can be
        // named individually and looked up; making the organs and skin pickable
        // as well would turn most of the body into a selection target for nothing.
        return byLayer[layer].map((mesh) =>
          layer === 'skeleton' ? (
            <primitive
              key={mesh.uuid}
              object={mesh}
              onPointerDown={beginDrag}
              onPointerUp={(event: ThreeEvent<PointerEvent>) => endDrag(event, mesh)}
              onPointerOver={() => setCursor(true)}
              onPointerOut={() => setCursor(false)}
            />
          ) : (
            <primitive key={mesh.uuid} object={mesh} />
          ),
        );
      })}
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

export function AnatomicalBody({
  layers,
  onAvailability,
  onModelReady,
  selectedStructure,
  onSelectStructure,
}: AnatomicalBodyProps) {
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
      <BodyModel
        layers={layers}
        onModelReady={onModelReady}
        selectedStructure={selectedStructure}
        onSelectStructure={onSelectStructure}
      />
    </Suspense>
  );
}
