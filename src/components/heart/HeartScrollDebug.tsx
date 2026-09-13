import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { ChamberId } from './types';
import { CHAMBER_MOTION_CONFIG, DEFAULT_STORY_TIMING, type LandingScrollSnapshot } from './heartScrollConfig';
import { calculateCardScreenAnchor, cubicBezierVector, screenToWorldTarget } from './heartScrollMath';

interface HeartScrollDebugProps {
  scrollSnapshotRef?: React.RefObject<LandingScrollSnapshot>;
  scaleFactor: number;
  chamberRegistryRef: React.RefObject<Map<ChamberId, any>>;
}

const SAMPLE_COUNT = 24;

export function HeartScrollDebug({
  scrollSnapshotRef,
  scaleFactor,
  chamberRegistryRef,
}: HeartScrollDebugProps) {
  const isDebug =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('heartDebug') === '1';

  const { camera } = useThree();

  // Scratch objects for debug math
  const scratch = useMemo(
    () => ({
      storyPlane: new THREE.Plane(),
      storyPlaneNormal: new THREE.Vector3(),
      storyPlanePoint: new THREE.Vector3(0, 0, DEFAULT_STORY_TIMING.cardTargetDepthOffset),
      raycaster: new THREE.Raycaster(),
      cardScreenAnchor: { x: 0, y: 0 },
      cardWorldTarget: new THREE.Vector3(),
      cardLocalTarget: new THREE.Vector3(),
      p0: new THREE.Vector3(),
      p1: new THREE.Vector3(),
      p2: new THREE.Vector3(),
      p3: new THREE.Vector3(),
      samplePoint: new THREE.Vector3(),
      detachLocal: new THREE.Vector3(),
      exitControlLocal: new THREE.Vector3(),
      approachControlLocal: new THREE.Vector3(),
      camWorldDir: new THREE.Vector3(),
    }),
    []
  );

  const lineGeometries = useMemo(() => {
    const map = new Map<ChamberId, THREE.BufferGeometry>();
    const ids: ChamberId[] = ['right-atrium', 'right-ventricle', 'left-atrium', 'left-ventricle'];
    for (const id of ids) {
      const positions = new Float32Array((SAMPLE_COUNT + 1) * 3);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      map.set(id, geom);
    }
    return map;
  }, []);

  const debugMaterials = useMemo(() => {
    return {
      'right-atrium': new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.8 }),
      'right-ventricle': new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.8 }),
      'left-atrium': new THREE.LineBasicMaterial({ color: 0xf472b6, transparent: true, opacity: 0.8 }),
      'left-ventricle': new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.8 }),
    };
  }, []);

  useEffect(() => {
    return () => {
      lineGeometries.forEach((g) => g.dispose());
      Object.values(debugMaterials).forEach((m) => m.dispose());
    };
  }, [lineGeometries, debugMaterials]);

  useFrame(() => {
    if (!isDebug || !scrollSnapshotRef?.current?.ready) return;

    const snapshot = scrollSnapshotRef.current;
    const scrollY = snapshot.scrollY;
    const scrollX = snapshot.scrollX;
    const viewportWidth = snapshot.viewportWidth;
    const viewportHeight = snapshot.viewportHeight;

    camera.getWorldDirection(scratch.camWorldDir);
    scratch.storyPlaneNormal.copy(scratch.camWorldDir).negate().normalize();
    scratch.storyPlane.setFromNormalAndCoplanarPoint(
      scratch.storyPlaneNormal,
      scratch.storyPlanePoint
    );

    const ids: ChamberId[] = ['right-atrium', 'right-ventricle', 'left-atrium', 'left-ventricle'];

    for (const id of ids) {
      const chamber = chamberRegistryRef.current?.get(id);
      const geom = lineGeometries.get(id);
      if (!chamber || !geom || !chamber.scrollGroup.parent) continue;

      const motionConfig = CHAMBER_MOTION_CONFIG[id];
      scratch.detachLocal.copy(motionConfig.detachOffset).divideScalar(scaleFactor);
      scratch.exitControlLocal.copy(motionConfig.exitControlOffset).divideScalar(scaleFactor);
      scratch.approachControlLocal.copy(motionConfig.approachControlOffset).divideScalar(scaleFactor);

      const cardSnapshot = snapshot.cards[id];
      calculateCardScreenAnchor(cardSnapshot, motionConfig.dockAnchor ?? motionConfig.cardAnchor ?? { x: 0.5, y: 0.5 }, scrollY, scrollX, scratch.cardScreenAnchor);

      const hit = screenToWorldTarget(
        scratch.cardScreenAnchor.x,
        scratch.cardScreenAnchor.y,
        viewportWidth,
        viewportHeight,
        camera,
        scratch.storyPlane,
        scratch.raycaster,
        scratch.cardWorldTarget
      );

      if (hit) {
        scratch.cardLocalTarget.copy(scratch.cardWorldTarget);
        chamber.scrollGroup.parent.worldToLocal(scratch.cardLocalTarget);
        scratch.p3.copy(scratch.cardLocalTarget).sub(chamber.assembledAnchorLocal);
      } else {
        scratch.p3.copy(scratch.detachLocal);
      }

      scratch.p0.copy(scratch.detachLocal);
      scratch.p1.copy(scratch.p0).add(scratch.exitControlLocal);
      scratch.p2.copy(scratch.p3).add(scratch.approachControlLocal);

      const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;

      for (let i = 0; i <= SAMPLE_COUNT; i++) {
        const t = i / SAMPLE_COUNT;
        cubicBezierVector(scratch.samplePoint, scratch.p0, scratch.p1, scratch.p2, scratch.p3, t);
        // Visual debug curve rendered in chamber.scrollGroup.parent coordinate frame
        // Visual anchor offset added to show where chamber center will be
        const ax = scratch.samplePoint.x + chamber.assembledAnchorLocal.x;
        const ay = scratch.samplePoint.y + chamber.assembledAnchorLocal.y;
        const az = scratch.samplePoint.z + chamber.assembledAnchorLocal.z;
        arr[i * 3] = ax;
        arr[i * 3 + 1] = ay;
        arr[i * 3 + 2] = az;
      }
      posAttr.needsUpdate = true;
    }
  });

  if (!isDebug) return null;

  return (
    <group name="HeartScrollDebugGroup">
      {(['right-atrium', 'right-ventricle', 'left-atrium', 'left-ventricle'] as ChamberId[]).map(
        (id) => {
          const geom = lineGeometries.get(id);
          const mat = debugMaterials[id];
          if (!geom || !mat) return null;
          return <primitive key={id} object={new THREE.Line(geom, mat)} />;
        }
      )}
    </group>
  );
}
