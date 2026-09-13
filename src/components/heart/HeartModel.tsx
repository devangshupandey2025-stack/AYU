import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  CHAMBER_DEFINITIONS,
  type ChamberId,
  type ChamberMetadata,
  type ChamberMeshName,
  type HeartModelProps,
} from './types';
import { HeartChamber } from './HeartChamber';
import {
  generateHeartNetwork,
  createCircleParticleTexture,
  type GeneratedNetworkData,
} from './HeartNetworkGenerator';
import { HeartVisualOverlays } from './HeartVisualOverlays';

const MODEL_URL = `${import.meta.env.BASE_URL}models/VH_M_Heart.glb`;

interface RegisteredChamber {
  id: ChamberId;
  solidMesh: THREE.Mesh;
  scrollGroup: THREE.Group;
  hoverGroup: THREE.Group;
  baseGroup: THREE.Group;
  pivotGroup: THREE.Group;
  scaleGroup: THREE.Group;
  offsetGroup: THREE.Group;
  localGeometryCenter: THREE.Vector3;
  basePosition: THREE.Vector3;
  baseQuaternion: THREE.Quaternion;
  baseScale: THREE.Vector3;
  metadata: ChamberMetadata;
}

export function HeartModel({
  bpm,
  heartbeatEnabled = true,
  selectedChamber = null,
  hoveredChamber = null,
  onSelectChamber,
  onHoverChamber,
}: HeartModelProps) {
  const { scene: gltfScene } = useGLTF(MODEL_URL);
  const { camera } = useThree();

  // Mode for network: defaults to scroll-ready 'chamber' (CP6B), supports 'global' (CP6A)
  const [networkMode] = useState<'chamber' | 'global'>('chamber');

  // Clone scene to avoid mutating Drei cached scene
  const clonedScene = useMemo(() => gltfScene.clone(true), [gltfScene]);

  // 1. Normalization calculation (target max dimension = 2.2 units)
  const { scaleFactor, positionOffset } = useMemo(() => {
    clonedScene.position.set(0, 0, 0);
    clonedScene.scale.set(1, 1, 1);
    clonedScene.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(clonedScene);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z);
    const sFactor = maxDim > 0 ? 2.2 / maxDim : 1;
    const pOffset = center.clone().multiplyScalar(-sFactor);

    return { scaleFactor: sFactor, positionOffset: pOffset };
  }, [clonedScene]);

  // 2. Separate chamber meshes from internal anatomy meshes
  const { chamberMeshes, internalMeshes } = useMemo(() => {
    const chambers: Array<{
      mesh: THREE.Mesh;
      metadata: ChamberMetadata;
    }> = [];
    const internal: THREE.Mesh[] = [];

    clonedScene.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        const meta = CHAMBER_DEFINITIONS[child.name as ChamberMeshName];
        if (meta) {
          chambers.push({ mesh: child, metadata: meta });
        } else {
          internal.push(child);
        }
      }
    });

    return { chamberMeshes: chambers, internalMeshes: internal };
  }, [clonedScene]);

  // 3. Shared material for internal anatomy (valves, septum, papillary muscles)
  const internalMaterial = useMemo(() => {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x3d0b16),
      roughness: 0.4,
      metalness: 0.02,
      transmission: 0.0,
      transparent: false,
      opacity: 1.0,
      depthWrite: true,
      side: THREE.FrontSide,
    });
  }, []);

  useEffect(() => {
    internalMeshes.forEach((mesh) => {
      mesh.material = internalMaterial;
      mesh.visible = true;
    });
    return () => {
      internalMaterial.dispose();
    };
  }, [internalMeshes, internalMaterial]);

  // 4. Procedural particle texture for glowing nodes
  const particleTexture = useMemo(() => createCircleParticleTexture(64), []);
  useEffect(() => {
    return () => {
      particleTexture.dispose();
    };
  }, [particleTexture]);

  // 5. Generate Wireframe & Node Network (CP6A and CP6B)
  const networkData = useMemo<GeneratedNetworkData>(() => {
    const outerMeshEntries = chamberMeshes.map(({ mesh, metadata }) => ({
      mesh,
      chamberId: metadata.id,
      baseTransformMatrix: mesh.matrix.clone(),
    }));

    return generateHeartNetwork(
      outerMeshEntries,
      0.32,
      0.14,
      scaleFactor,
      positionOffset
    );
  }, [chamberMeshes, scaleFactor, positionOffset]);

  // Chamber registry for kinematic frame loop
  const chamberRegistryRef = useRef<Map<ChamberId, RegisteredChamber>>(new Map());

  const handleRegisterChamber = (entry: RegisteredChamber) => {
    chamberRegistryRef.current.set(entry.id, entry);
  };

  // 6. Continuous Phase & Kinematic State Refs
  const phaseRef = useRef<number>(0);
  const amplitudeRef = useRef<number>(0);

  // Pre-allocated scratch vectors for zero per-frame heap allocations
  const scratch = useMemo(
    () => ({
      cameraWorldPos: new THREE.Vector3(),
      chamberWorldPos: new THREE.Vector3(),
      worldDir: new THREE.Vector3(),
      localDir: new THREE.Vector3(),
      targetHoverOffset: new THREE.Vector3(),
      parentWorldRot: new THREE.Matrix4(),
      invParentRot: new THREE.Matrix4(),
      dimmedColor: new THREE.Color(0x7a1724).multiplyScalar(0.78),
      normalColor: new THREE.Color(0x7a1724),
    }),
    []
  );

  // Pointer drag discrimination refs
  const dragRef = useRef({
    startX: 0,
    startY: 0,
    hasDragged: false,
    downChamberId: null as ChamberId | null,
  });

  const handlePointerDownChamber = (e: ThreeEvent<PointerEvent>, id: ChamberId) => {
    dragRef.current.startX = e.clientX;
    dragRef.current.startY = e.clientY;
    dragRef.current.hasDragged = false;
    dragRef.current.downChamberId = id;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dist = Math.hypot(
        moveEvent.clientX - dragRef.current.startX,
        moveEvent.clientY - dragRef.current.startY
      );
      if (dist > 6) {
        dragRef.current.hasDragged = true;
      }
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  const handlePointerUpChamber = (_e: ThreeEvent<PointerEvent>, id: ChamberId) => {
    if (
      !dragRef.current.hasDragged &&
      dragRef.current.downChamberId === id &&
      onSelectChamber
    ) {
      onSelectChamber(id);
    }
    dragRef.current.downChamberId = null;
  };

  // 7. Centralized Kinematic useFrame Controller
  useFrame((_state, delta) => {
    // Respect prefers-reduced-motion
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const boundedDelta = Math.min(delta, 0.1);

    // BPM Handling: If valid positive number, advance phase
    const isBpmValid = typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0;
    if (isBpmValid && !prefersReducedMotion) {
      phaseRef.current = (phaseRef.current + boundedDelta * (bpm / 60)) % 1;
    }

    // Amplitude smoothing: Lerp toward 1.0 (if enabled & valid) or 0.0
    const targetAmplitude = heartbeatEnabled && isBpmValid && !prefersReducedMotion ? 1.0 : 0.0;
    const ampSmoothing = prefersReducedMotion ? 1.0 : 1.0 - Math.exp(-boundedDelta * 4.5);
    amplitudeRef.current = THREE.MathUtils.lerp(
      amplitudeRef.current,
      targetAmplitude,
      ampSmoothing
    );

    // Camera world position for hover vector calculations
    camera.getWorldPosition(scratch.cameraWorldPos);
    const motionSmoothing = prefersReducedMotion ? 1.0 : 1.0 - Math.exp(-boundedDelta * 5.5);

    // Update each registered chamber
    for (const chamber of chamberRegistryRef.current.values()) {
      const isSelected = selectedChamber === chamber.id;
      const isHovered = hoveredChamber === chamber.id;
      const isDimmed = selectedChamber !== null && !isSelected;

      // --- 1. Hover / Selection displacement offset ---
      chamber.solidMesh.getWorldPosition(scratch.chamberWorldPos);
      scratch.worldDir.copy(scratch.cameraWorldPos).sub(scratch.chamberWorldPos).normalize();

      scratch.parentWorldRot.extractRotation(chamber.hoverGroup.parent!.matrixWorld);
      scratch.invParentRot.copy(scratch.parentWorldRot).invert();
      scratch.localDir.copy(scratch.worldDir).transformDirection(scratch.invParentRot);

      const emphasis = isSelected ? 0.24 : isHovered ? 0.035 : 0.0;
      scratch.targetHoverOffset.copy(scratch.localDir).multiplyScalar(emphasis);
      chamber.hoverGroup.position.lerp(scratch.targetHoverOffset, motionSmoothing);

      // --- 2. Systolic contraction around localGeometryCenter ---
      const phase = (phaseRef.current + chamber.metadata.phaseOffset) % 1;
      const systole =
        amplitudeRef.current * Math.pow(Math.max(0, Math.sin(phase * Math.PI)), 5);
      const beatScale = 1.0 - systole * chamber.metadata.contractionFactor;
      chamber.scaleGroup.scale.setScalar(beatScale);

      // --- 3. Material Emissive Highlight & Visual Dimming ---
      const mat = chamber.solidMesh.material;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        const targetEmissiveIntensity = isSelected ? 0.65 : isHovered ? 0.28 : 0.0;
        mat.emissive.setHex(isSelected || isHovered ? 0x2dd4bf : 0x000000);
        mat.emissiveIntensity = THREE.MathUtils.lerp(
          mat.emissiveIntensity,
          targetEmissiveIntensity,
          motionSmoothing
        );

        // Visual dimming contrast without depth sorting artifacts
        const targetColor = isDimmed ? scratch.dimmedColor : scratch.normalColor;
        mat.color.lerp(targetColor, motionSmoothing);
      }
    }
  });

  return (
    <group
      name="HeartModel_NormalizationGroup"
      position={positionOffset}
      scale={scaleFactor}
    >
      {/* CP6A Global Network Overlays (rendered if mode is 'global') */}
      {networkMode === 'global' && (
        <HeartVisualOverlays
          networkData={networkData}
          mode="global"
          particleTexture={particleTexture}
        />
      )}

      {/* Internal Anatomy Meshes (Valves, Septum, Papillary Muscles) */}
      <group name="InternalAnatomyGroup">
        {internalMeshes.map((mesh) => (
          <primitive key={mesh.uuid} object={mesh} dispose={null} />
        ))}
      </group>

      {/* 4 Interactive Chambers */}
      <group name="ChambersGroup">
        {chamberMeshes.map(({ mesh, metadata }) => (
          <HeartChamber
            key={metadata.id}
            chamberMesh={mesh}
            metadata={metadata}
            networkData={networkData}
            particleTexture={particleTexture}
            isGlobalOverlayMode={networkMode === 'global'}
            onSelectChamber={onSelectChamber}
            onHoverChamber={onHoverChamber}
            onPointerDownChamber={handlePointerDownChamber}
            onPointerUpChamber={handlePointerUpChamber}
            onRegisterChamberRefs={handleRegisterChamber}
          />
        ))}
      </group>
    </group>
  );
}

// Preload the model asset
useGLTF.preload(MODEL_URL);
