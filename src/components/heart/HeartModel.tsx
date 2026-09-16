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
import {
  CHAMBER_MOTION_CONFIG,
  DEFAULT_STORY_TIMING,
  DIRECT_FOCUS_VISUAL_CONFIG,
  getExploreScrollY,
  INTERNAL_DISSOLVE_CONFIG,
  HERO_TOP_EPSILON,
  isAtHeroTop,
} from './heartScrollConfig';
import {
  calculateCardScreenAnchor,
  cubicBezierVector,
  getDetachProgress,
  getTravelProgress,
  inverseLerpSafe,
  screenToWorldTarget,
  smoothstep,
} from './heartScrollMath';
import { HeartScrollDebug } from './HeartScrollDebug';
import { validateChamberTrajectories } from './heartCollisionValidator';

const MODEL_URL = `${import.meta.env.BASE_URL}models/VH_M_Heart.glb`;

const BASE_INTERNAL_COLOR = new THREE.Color(0x3d0b16);
const BLACK_INTERNAL_COLOR = new THREE.Color(0x000000);

interface RegisteredChamber {
  id: ChamberId;
  solidMesh: THREE.Mesh;
  chamberFadeUniform?: { value: number };
  rimMesh?: THREE.Mesh;
  rimMaterial?: THREE.ShaderMaterial;
  linesMaterialRef?: React.MutableRefObject<THREE.LineBasicMaterial | null>;
  nodesMaterialRef?: React.MutableRefObject<THREE.PointsMaterial | null>;
  overlayGroupRef?: React.MutableRefObject<THREE.Group | null>;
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
  assembledAnchorLocal: THREE.Vector3;
  metadata: ChamberMetadata;
}

export function HeartModel({
  bpm,
  heartbeatEnabled = true,
  phaseRefOverride,
  selectedChamber = null,
  hoveredChamber = null,
  onSelectChamber,
  onHoverChamber,
  scrollSnapshotRef,
}: HeartModelProps) {
  const { scene: gltfScene } = useGLTF(MODEL_URL);
  const { camera } = useThree();

  // Ref to internal anatomy group for fade and visibility control
  const internalGroupRef = useRef<THREE.Group>(null);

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

  // 3. Shared material for internal anatomy with seamless fragment shader dissolve
  const internalFadeUniform = useMemo(() => ({ value: 0.0 }), []);

  const internalMaterial = useMemo(() => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x3d0b16),
      roughness: 0.4,
      metalness: 0.02,
      transmission: 0.0,
      transparent: true,
      opacity: 1.0,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.internalFade = internalFadeUniform;
      shader.fragmentShader = `
        uniform float internalFade;
        ${shader.fragmentShader}
      `;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        #include <dithering_fragment>
        gl_FragColor.rgb *= (1.0 - clamp(internalFade, 0.0, 1.0));
        `
      );
    };

    return mat;
  }, [internalFadeUniform]);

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

  const handleRegisterChamber = (entry: {
    id: ChamberId;
    meshName: string;
    solidMesh: THREE.Mesh;
    chamberFadeUniform: { value: number };
    rimMesh: THREE.Mesh;
    rimMaterial: THREE.ShaderMaterial;
    linesMaterialRef: React.MutableRefObject<THREE.LineBasicMaterial | null>;
    nodesMaterialRef: React.MutableRefObject<THREE.PointsMaterial | null>;
    overlayGroupRef: React.MutableRefObject<THREE.Group | null>;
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
  }) => {
    const assembledAnchor = new THREE.Vector3()
      .copy(entry.localGeometryCenter)
      .multiply(entry.baseScale)
      .applyQuaternion(entry.baseQuaternion)
      .add(entry.basePosition);

    chamberRegistryRef.current.set(entry.id, {
      ...entry,
      assembledAnchorLocal: assembledAnchor,
    });
  };

  // 6. Development static trajectory collision check
  useEffect(() => {
    validateChamberTrajectories(scaleFactor);
  }, [scaleFactor]);

  // Continuous Phase & Kinematic State Refs
  const phaseRef = useRef<number>(0);
  const amplitudeRef = useRef<number>(0);

  // Stable direct-focus destination P3 cache to guarantee 100% reversible geometry
  const cachedDirectFocusP3Ref = useRef<Map<ChamberId, THREE.Vector3>>(new Map());
  const hasWarnedReturnAssembly = useRef<boolean>(false);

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
      blackColor: new THREE.Color(0x000000),
      // Scroll choreography preallocated objects
      storyPlane: new THREE.Plane(),
      storyPlaneNormal: new THREE.Vector3(),
      storyPlanePoint: new THREE.Vector3(0, 0, DEFAULT_STORY_TIMING.cardTargetDepthOffset),
      raycaster: new THREE.Raycaster(),
      cardScreenAnchor: { x: 0, y: 0 },
      cardWorldTarget: new THREE.Vector3(),
      cardLocalTarget: new THREE.Vector3(),
      cardStableWorldTarget: new THREE.Vector3(),
      cardStableLocalTarget: new THREE.Vector3(),
      canonicalCamera: new THREE.PerspectiveCamera(40, 1, 0.1, 1000),
      canonicalStoryPlane: new THREE.Plane(),
      canonicalPlaneNormal: new THREE.Vector3(0, 0, 1),
      canonicalPlanePoint: new THREE.Vector3(0, 0, DEFAULT_STORY_TIMING.cardTargetDepthOffset),
      bezierP0: new THREE.Vector3(),
      bezierP1: new THREE.Vector3(),
      bezierP2: new THREE.Vector3(),
      bezierP3: new THREE.Vector3(),
      bezierP3Stable: new THREE.Vector3(),
      bezierP3Live: new THREE.Vector3(),
      scratchCopyTarget: new THREE.Vector3(),
      detachLocal: new THREE.Vector3(),
      clearanceLocal: new THREE.Vector3(),
      clearanceControlLocal: new THREE.Vector3(),
      exitControlLocal: new THREE.Vector3(),
      approachControlLocal: new THREE.Vector3(),
      camWorldDir: new THREE.Vector3(),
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

    // BPM Handling: an external clock (when supplied) owns the phase outright so
    // contraction stays locked to the shared rhythm; otherwise integrate locally.
    const isBpmValid = typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0;
    const externalPhase = phaseRefOverride?.current;
    if (typeof externalPhase === 'number' && Number.isFinite(externalPhase)) {
      phaseRef.current = ((externalPhase % 1) + 1) % 1;
    } else if (isBpmValid && !prefersReducedMotion) {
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

    // Scroll state extraction
    const scrollY =
      scrollSnapshotRef?.current?.scrollY ??
      (typeof window !== 'undefined' ? window.scrollY : 0);
    const scrollX =
      scrollSnapshotRef?.current?.scrollX ??
      (typeof window !== 'undefined' ? window.scrollX : 0);
    const viewportWidth =
      scrollSnapshotRef?.current?.viewportWidth ??
      (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const viewportHeight =
      scrollSnapshotRef?.current?.viewportHeight ??
      (typeof window !== 'undefined' ? window.innerHeight : 800);
    const scrollSnapshot = scrollSnapshotRef?.current;
    const isSnapshotReady = Boolean(scrollSnapshot?.ready);
    const exploreOffset = scrollSnapshot?.ready ? scrollSnapshot.hero.documentTop : 0;
    const exploreScrollY = getExploreScrollY(scrollY, exploreOffset);

    // Story plane setup (facing camera through story target plane point)
    camera.getWorldDirection(scratch.camWorldDir);
    scratch.storyPlaneNormal.copy(scratch.camWorldDir).negate().normalize();
    scratch.storyPlanePoint.set(0, 0, DEFAULT_STORY_TIMING.cardTargetDepthOffset);
    scratch.storyPlane.setFromNormalAndCoplanarPoint(
      scratch.storyPlaneNormal,
      scratch.storyPlanePoint
    );

    // Canonical camera and plane setup (constant story-view parameters ensuring zero drift during direct focus)
    scratch.canonicalCamera.fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 40;
    scratch.canonicalCamera.aspect = viewportWidth / Math.max(1, viewportHeight);
    scratch.canonicalCamera.position.set(0.0, 0.1, 4.8);
    scratch.canonicalCamera.lookAt(0, 0, 0);
    scratch.canonicalCamera.updateMatrixWorld(true);
    scratch.canonicalCamera.updateProjectionMatrix();

    scratch.canonicalStoryPlane.setFromNormalAndCoplanarPoint(
      scratch.canonicalPlaneNormal.set(0, 0, 1),
      scratch.canonicalPlanePoint.set(0, 0, DEFAULT_STORY_TIMING.cardTargetDepthOffset)
    );

    // Update parent matrix world once per frame for accurate worldToLocal conversions
    const firstChamber = chamberRegistryRef.current.values().next().value;
    if (firstChamber?.scrollGroup.parent) {
      firstChamber.scrollGroup.parent.updateMatrixWorld();
    }

    // Navigation mode & focus state extraction
    const navigationMode =
      scrollSnapshotRef?.current?.navigationMode ?? 'natural-scroll';
    const focusedChamber = scrollSnapshotRef?.current?.focusedChamber ?? null;
    const focusStartScrollY = scrollSnapshotRef?.current?.focusStartScrollY ?? 0;
    const focusTargetScrollY = scrollSnapshotRef?.current?.focusTargetScrollY ?? 0;

    // Reset direct-focus cached paths if mode has returned to natural-scroll
    if (navigationMode !== 'direct-focus') {
      if (cachedDirectFocusP3Ref.current.size > 0) {
        cachedDirectFocusP3Ref.current.clear();
      }
      hasWarnedReturnAssembly.current = false;
    }

    // Direct focus progress and isolation progress
    const directFocusProgress =
      navigationMode === 'direct-focus'
        ? inverseLerpSafe(focusStartScrollY, focusTargetScrollY, scrollY)
        : 0;

    const directFocusIsolationProgress =
      navigationMode === 'direct-focus'
        ? (prefersReducedMotion
            ? (directFocusProgress > 0.05 ? 1.0 : 0.0)
            : smoothstep(
                DIRECT_FOCUS_VISUAL_CONFIG.isolationStart,
                DIRECT_FOCUS_VISUAL_CONFIG.isolationEnd,
                directFocusProgress
              ))
        : 0;

    // Internal anatomy appearance control (True see-through alpha transparency fade)
    if (internalGroupRef.current) {
      if (navigationMode === 'direct-focus') {
        // Direct focus: internal anatomy dissolves seamlessly into black background
        internalFadeUniform.value = directFocusIsolationProgress;
        internalMaterial.color.lerpColors(
          BASE_INTERNAL_COLOR,
          BLACK_INTERNAL_COLOR,
          directFocusIsolationProgress
        );
        internalMaterial.roughness = THREE.MathUtils.lerp(
          INTERNAL_DISSOLVE_CONFIG.baseRoughness,
          INTERNAL_DISSOLVE_CONFIG.dissolvedRoughness,
          directFocusIsolationProgress
        );
        internalMaterial.opacity = 1.0 - directFocusIsolationProgress;
        internalMaterial.depthWrite = directFocusIsolationProgress < 0.01;
        internalGroupRef.current.scale.set(1, 1, 1);
        // Cleanly hide when fully dissolved into background (>= 0.999)
        if (directFocusIsolationProgress >= 0.999) {
          internalGroupRef.current.visible = false;
        } else {
          internalGroupRef.current.visible = true;
        }
      } else {
        // Natural scroll: true see-through transparency fade
        if (prefersReducedMotion) {
          internalFadeUniform.value = 0.0;
          internalMaterial.color.copy(BASE_INTERNAL_COLOR);
          internalMaterial.opacity = 1.0;
          internalMaterial.depthWrite = true;
          internalMaterial.depthTest = true;
          internalMaterial.specularIntensity = 1.0;
          internalMaterial.roughness = INTERNAL_DISSOLVE_CONFIG.baseRoughness;
          internalMaterial.metalness = 0.02;
          internalGroupRef.current.scale.set(1, 1, 1);
          internalGroupRef.current.visible = true;
        } else {
          const rawProgress = inverseLerpSafe(
            INTERNAL_DISSOLVE_CONFIG.fadeStartScroll,
            INTERNAL_DISSOLVE_CONFIG.fadeEndScroll,
            exploreScrollY
          );
          const p = smoothstep(0, 1, rawProgress);
          const opacity = Math.max(0.0, Math.min(1.0, 1.0 - p));

          // 1. Color: preserve existing anatomical burgundy color (NO black lerp!)
          internalFadeUniform.value = 0.0;
          internalMaterial.color.copy(BASE_INTERNAL_COLOR);

          // 2. Alpha & Depth handling: true see-through transparency
          internalMaterial.opacity = opacity;
          internalMaterial.depthTest = true;

          // At hero/rest (opacity === 1), depthWrite is true for full solid occlusion
          // While fading (0 < opacity < 1), depthWrite is false so background and geometry behind show through
          if (opacity >= 0.999) {
            internalMaterial.depthWrite = true;
          } else {
            internalMaterial.depthWrite = false;
          }

          // 3. Specular / Roughness curve: gracefully scale specular highlight as opacity decreases
          internalMaterial.specularIntensity = Math.min(1.0, opacity * 1.25);
          internalMaterial.roughness = THREE.MathUtils.lerp(
            INTERNAL_DISSOLVE_CONFIG.baseRoughness,
            0.70,
            p
          );
          internalMaterial.metalness = THREE.MathUtils.lerp(0.02, 0.0, p);

          // 4. Stable scale at 1.0 (no distortion while see-through)
          internalGroupRef.current.scale.set(1, 1, 1);

          // 5. Clean draw-call elimination once fully transparent
          if (opacity <= 0.001) {
            internalGroupRef.current.visible = false;
          } else {
            internalGroupRef.current.visible = true;
          }
        }
      }
    }

    // Interaction fade: hover and selection offsets gracefully fade to 0 when story is active
    const interactionFactor =
      1.0 - smoothstep(HERO_TOP_EPSILON, DEFAULT_STORY_TIMING.handoffEndScroll, exploreScrollY);

    // Update each registered chamber
    for (const chamber of chamberRegistryRef.current.values()) {
      const isSelected = selectedChamber === chamber.id;
      const isHovered = hoveredChamber === chamber.id;
      const isDimmed = selectedChamber !== null && !isSelected;

      // --- 1. Hover / Selection displacement offset (fades to 0 during scroll) ---
      chamber.solidMesh.getWorldPosition(scratch.chamberWorldPos);
      scratch.worldDir.copy(scratch.cameraWorldPos).sub(scratch.chamberWorldPos).normalize();

      scratch.parentWorldRot.extractRotation(chamber.hoverGroup.parent!.matrixWorld);
      scratch.invParentRot.copy(scratch.parentWorldRot).invert();
      scratch.localDir.copy(scratch.worldDir).transformDirection(scratch.invParentRot);

      // In direct-focus mode, the chamber's transform is exclusively owned by scrollGroup.
      // Do NOT apply hover or selection displacement to hoverGroup during direct focus.
      const isDirectFocusMode = navigationMode === 'direct-focus';
      const emphasis =
        (isDirectFocusMode ? 0.0 : (isSelected ? 0.24 : isHovered ? 0.035 : 0.0)) *
        interactionFactor;
      scratch.targetHoverOffset.copy(scratch.localDir).multiplyScalar(emphasis);
      chamber.hoverGroup.position.lerp(scratch.targetHoverOffset, motionSmoothing);

      // --- 2. Systolic contraction around localGeometryCenter (preserved during travel) ---
      const phase = (phaseRef.current + chamber.metadata.phaseOffset) % 1;
      const systole =
        amplitudeRef.current * Math.pow(Math.max(0, Math.sin(phase * Math.PI)), 5);
      const beatScale = 1.0 - systole * chamber.metadata.contractionFactor;
      chamber.scaleGroup.scale.setScalar(beatScale);

      // --- 3. Material Emissive Highlight, Rim Emphasis & Visual Isolation Fade ---
      const mat = chamber.solidMesh.material;
      const isNonFocusedInDirectMode =
        navigationMode === 'direct-focus' && chamber.id !== focusedChamber;

      if (isNonFocusedInDirectMode) {
        // Direct-Focus Non-Focused Chamber: smoothly dissolve into black background
        const nonFocusedVis = Math.max(0, 1.0 - directFocusIsolationProgress);

        if (chamber.chamberFadeUniform) {
          chamber.chamberFadeUniform.value = directFocusIsolationProgress;
        }

        if (mat instanceof THREE.MeshPhysicalMaterial) {
          mat.color.lerpColors(
            scratch.normalColor,
            scratch.blackColor,
            directFocusIsolationProgress
          );
          mat.emissiveIntensity = 0.0;
        }

        if (chamber.rimMaterial) {
          chamber.rimMaterial.uniforms.uSilhouetteOpacity.value = 0.40 * nonFocusedVis;
        }

        if (chamber.linesMaterialRef?.current) {
          chamber.linesMaterialRef.current.opacity = 0.14 * nonFocusedVis;
        }

        if (chamber.nodesMaterialRef?.current) {
          chamber.nodesMaterialRef.current.opacity = 0.78 * nonFocusedVis;
        }

        const isFullyHidden = directFocusIsolationProgress >= 0.999;
        chamber.solidMesh.visible = !isFullyHidden;
        if (chamber.rimMesh) chamber.rimMesh.visible = !isFullyHidden;
        if (chamber.overlayGroupRef?.current) {
          chamber.overlayGroupRef.current.visible = !isFullyHidden;
        }
      } else {
        // Focused Chamber OR Natural Scroll: fully visible, standard material & rim response
        if (chamber.chamberFadeUniform) {
          chamber.chamberFadeUniform.value = 0.0;
        }

        chamber.solidMesh.visible = true;
        if (chamber.rimMesh) chamber.rimMesh.visible = true;
        if (chamber.overlayGroupRef?.current) {
          chamber.overlayGroupRef.current.visible = true;
        }

        if (chamber.linesMaterialRef?.current) {
          chamber.linesMaterialRef.current.opacity = 0.14;
        }

        if (chamber.nodesMaterialRef?.current) {
          chamber.nodesMaterialRef.current.opacity = 0.78;
        }

        if (mat instanceof THREE.MeshPhysicalMaterial) {
          const targetEmissiveIntensity =
            (isSelected ? 0.04 : isHovered ? 0.02 : 0.0) * interactionFactor;
          mat.emissive.setHex(isSelected || isHovered ? 0x2dd4bf : 0x000000);
          mat.emissiveIntensity = THREE.MathUtils.lerp(
            mat.emissiveIntensity,
            targetEmissiveIntensity,
            motionSmoothing
          );

          // Visual dimming contrast: unselected chambers deepen slightly to darker red
          const targetColor = isDimmed ? scratch.dimmedColor : scratch.normalColor;
          mat.color.lerp(targetColor, motionSmoothing);
        }

        // Edge rim emphasis on hover / selection without washing out chamber surface
        if (chamber.rimMaterial) {
          const rimBoost = isSelected ? 0.45 : isHovered ? 0.25 : 0.0;
          const targetRimOpacity = 0.40 + rimBoost * interactionFactor;
          chamber.rimMaterial.uniforms.uSilhouetteOpacity.value = THREE.MathUtils.lerp(
            chamber.rimMaterial.uniforms.uSilhouetteOpacity.value,
            targetRimOpacity,
            motionSmoothing
          );
        }
      }

      // --- 4. Scroll-Driven Chamber Choreography (Deterministic Multi-Segment Transform) ---
      if (prefersReducedMotion || (isAtHeroTop(scrollY, exploreOffset) && directFocusProgress <= 0.001)) {
        chamber.scrollGroup.position.set(0, 0, 0);
        chamber.scrollGroup.quaternion.identity();
        chamber.scrollGroup.scale.set(1, 1, 1);
      } else if (navigationMode === 'direct-focus') {
        // Direct Focus Mode: ONLY the focusedChamber travels. All other chambers stay strictly at identity.
        if (chamber.id !== focusedChamber) {
          chamber.scrollGroup.position.set(0, 0, 0);
          chamber.scrollGroup.quaternion.identity();
          chamber.scrollGroup.scale.set(1, 1, 1);
        } else {
          chamber.scrollGroup.quaternion.identity();
          chamber.scrollGroup.scale.set(1, 1, 1);

          const motionConfig = CHAMBER_MOTION_CONFIG[chamber.id];
          scratch.detachLocal
            .copy(motionConfig.directFocusDetachOffset ?? motionConfig.detachOffset)
            .divideScalar(scaleFactor);
          scratch.clearanceLocal.copy(motionConfig.clearanceOffset).divideScalar(scaleFactor);
          scratch.clearanceControlLocal
            .copy(
              motionConfig.directFocusClearanceControlOffset ??
                motionConfig.clearanceControlOffset
            )
            .divideScalar(scaleFactor);
          scratch.exitControlLocal.copy(motionConfig.exitControlOffset).divideScalar(scaleFactor);
          scratch.approachControlLocal.copy(motionConfig.approachControlOffset).divideScalar(scaleFactor);

          const dockSnapshot =
            scrollSnapshotRef?.current?.docks?.[chamber.id] ??
            scrollSnapshotRef?.current?.cards?.[chamber.id];

          // 1. Stable destination P3 computation (using canonical camera to guarantee zero drift when scene camera rotates)
          let stableP3 = cachedDirectFocusP3Ref.current.get(chamber.id);

          if (!stableP3 && isSnapshotReady && dockSnapshot && dockSnapshot.height > 0) {
            calculateCardScreenAnchor(
              dockSnapshot,
              motionConfig.dockAnchor,
              focusTargetScrollY,
              scrollX,
              scratch.cardScreenAnchor
            );

            const hasStableTarget = screenToWorldTarget(
              scratch.cardScreenAnchor.x,
              scratch.cardScreenAnchor.y,
              viewportWidth,
              viewportHeight,
              scratch.canonicalCamera,
              scratch.canonicalStoryPlane,
              scratch.raycaster,
              scratch.cardStableWorldTarget
            );

            if (hasStableTarget && chamber.scrollGroup.parent) {
              scratch.scratchCopyTarget.copy(scratch.cardStableWorldTarget);
              chamber.scrollGroup.parent.worldToLocal(scratch.scratchCopyTarget);
              const p3 = scratch.scratchCopyTarget.sub(chamber.assembledAnchorLocal).clone();
              cachedDirectFocusP3Ref.current.set(chamber.id, p3);
              stableP3 = p3;
            }
          }

          const targetP3 = stableP3 ?? scratch.clearanceLocal;
          const isReturning = scrollY < focusTargetScrollY - 2;

          if (directFocusProgress <= 0.12) {
            // Phase 1: selected chamber pop-out (0 -> 0.12)
            const popProgress = smoothstep(0, 0.12, directFocusProgress);
            chamber.scrollGroup.position.copy(scratch.detachLocal).multiplyScalar(popProgress);
          } else if (directFocusProgress <= 0.30) {
            // Phase 2: transition to safe clearance corridor (0.12 -> 0.30)
            const clearProgress = smoothstep(0.12, 0.30, directFocusProgress);
            scratch.bezierP0.copy(scratch.detachLocal);
            scratch.bezierP1.copy(scratch.detachLocal).add(scratch.clearanceControlLocal);
            scratch.bezierP2.copy(scratch.clearanceLocal).add(
              scratch.camWorldDir.set(0, 0, motionConfig.laneDepth / scaleFactor)
            );
            scratch.bezierP3.copy(scratch.clearanceLocal);

            cubicBezierVector(
              chamber.scrollGroup.position,
              scratch.bezierP0,
              scratch.bezierP1,
              scratch.bezierP2,
              scratch.bezierP3,
              clearProgress
            );
          } else if (directFocusProgress < 0.95 || isReturning) {
            // Phase 3: Bézier flight toward stable dock destination P3 (0.30 -> 0.95 outbound or reverse)
            scratch.bezierP0.copy(scratch.clearanceLocal);
            scratch.bezierP1.copy(scratch.bezierP0).add(scratch.exitControlLocal);
            scratch.bezierP2.copy(targetP3).add(scratch.approachControlLocal);

            const travelProgress = smoothstep(0.30, 0.95, Math.min(0.95, directFocusProgress));
            cubicBezierVector(
              chamber.scrollGroup.position,
              scratch.bezierP0,
              scratch.bezierP1,
              scratch.bezierP2,
              targetP3,
              travelProgress
            );
          } else {
            // Phase 4: live dock tracking (at stationary destination scrollY >= focusTargetScrollY - 2)
            if (isSnapshotReady && dockSnapshot && dockSnapshot.height > 0) {
              calculateCardScreenAnchor(
                dockSnapshot,
                motionConfig.dockAnchor,
                scrollY,
                scrollX,
                scratch.cardScreenAnchor
              );

              const hasLiveTarget = screenToWorldTarget(
                scratch.cardScreenAnchor.x,
                scratch.cardScreenAnchor.y,
                viewportWidth,
                viewportHeight,
                camera,
                scratch.storyPlane,
                scratch.raycaster,
                scratch.cardWorldTarget
              );

              if (hasLiveTarget && chamber.scrollGroup.parent) {
                scratch.scratchCopyTarget.copy(scratch.cardWorldTarget);
                chamber.scrollGroup.parent.worldToLocal(scratch.scratchCopyTarget);
                scratch.bezierP3Live.copy(scratch.scratchCopyTarget).sub(chamber.assembledAnchorLocal);
                if (!cachedDirectFocusP3Ref.current.has(chamber.id)) {
                  cachedDirectFocusP3Ref.current.set(chamber.id, scratch.bezierP3Live.clone());
                }
              } else {
                scratch.bezierP3Live.copy(targetP3);
              }
            } else {
              scratch.bezierP3Live.copy(targetP3);
            }

            chamber.scrollGroup.position.copy(scratch.bezierP3Live);
          }

          // Development invariant check at hero (Section 30)
          if (import.meta.env.DEV && isAtHeroTop(scrollY, exploreOffset) && directFocusProgress <= 0.001) {
            const posErr = chamber.scrollGroup.position.length();
            const quatErr = Math.abs(1.0 - chamber.scrollGroup.quaternion.w);
            const scaleErr = chamber.scrollGroup.scale.distanceTo(scratch.targetHoverOffset.set(1, 1, 1));
            if ((posErr > 0.001 || quatErr > 0.001 || scaleErr > 0.001) && !hasWarnedReturnAssembly.current) {
              hasWarnedReturnAssembly.current = true;
              console.warn('[DirectFocus] Selected chamber did not return to assembled transform.');
            }
          }
        }
      } else {
        // Natural Scroll Mode: full 4-chamber multi-segment choreography
        chamber.scrollGroup.quaternion.identity();
        chamber.scrollGroup.scale.set(1, 1, 1);

        const motionConfig = CHAMBER_MOTION_CONFIG[chamber.id];
        scratch.detachLocal.copy(motionConfig.detachOffset).divideScalar(scaleFactor);
        scratch.clearanceLocal.copy(motionConfig.clearanceOffset).divideScalar(scaleFactor);
        scratch.clearanceControlLocal.copy(motionConfig.clearanceControlOffset).divideScalar(scaleFactor);
        scratch.exitControlLocal.copy(motionConfig.exitControlOffset).divideScalar(scaleFactor);
        scratch.approachControlLocal.copy(motionConfig.approachControlOffset).divideScalar(scaleFactor);

        // Stage 2: Pop-out / Detach
        const detachProgress = prefersReducedMotion
          ? 0
          : getDetachProgress(
              exploreScrollY,
              DEFAULT_STORY_TIMING.detachStartScroll,
              DEFAULT_STORY_TIMING.detachEndScroll
            );

        // Stage 3: Clearance Corridor
        const clearanceProgress = prefersReducedMotion
          ? 0
          : smoothstep(
              DEFAULT_STORY_TIMING.clearanceStartScroll,
              DEFAULT_STORY_TIMING.clearanceEndScroll,
              exploreScrollY
            );

        // Stage 4 & 5: Wait State & Travel toward Chamber Dock
        const dockSnapshot =
          scrollSnapshotRef?.current?.docks?.[chamber.id] ??
          scrollSnapshotRef?.current?.cards?.[chamber.id];

        let travelProgress = 0;

        if (isSnapshotReady && dockSnapshot && dockSnapshot.height > 0) {
          const dockDocTop = dockSnapshot.documentTop;
          const rawTravelStart = dockDocTop - viewportHeight * motionConfig.travelStartFactor;
          const travelStartScroll = Math.max(
            exploreOffset + DEFAULT_STORY_TIMING.clearanceEndScroll,
            rawTravelStart
          );
          let travelEndScroll = dockDocTop - viewportHeight * motionConfig.travelEndFactor;
          if (travelEndScroll <= travelStartScroll + DEFAULT_STORY_TIMING.minTravelDistance) {
            travelEndScroll = travelStartScroll + DEFAULT_STORY_TIMING.minTravelDistance;
          }

          travelProgress = getTravelProgress(scrollY, travelStartScroll, travelEndScroll);

          calculateCardScreenAnchor(
            dockSnapshot,
            motionConfig.dockAnchor,
            scrollY,
            scrollX,
            scratch.cardScreenAnchor
          );

          const hasTarget = screenToWorldTarget(
            scratch.cardScreenAnchor.x,
            scratch.cardScreenAnchor.y,
            viewportWidth,
            viewportHeight,
            camera,
            scratch.storyPlane,
            scratch.raycaster,
            scratch.cardWorldTarget
          );

          if (hasTarget && chamber.scrollGroup.parent) {
            scratch.scratchCopyTarget.copy(scratch.cardWorldTarget);
            chamber.scrollGroup.parent.worldToLocal(scratch.scratchCopyTarget);
            scratch.bezierP3.copy(scratch.scratchCopyTarget).sub(chamber.assembledAnchorLocal);
          } else {
            scratch.bezierP3.copy(scratch.clearanceLocal);
          }
        } else {
          scratch.bezierP3.copy(scratch.clearanceLocal);
        }

        // Multi-segment piecewise kinematics:
        if (detachProgress < 1.0) {
          // Stage 2: Anatomical pop-out
          chamber.scrollGroup.position.copy(scratch.detachLocal).multiplyScalar(detachProgress);
        } else if (clearanceProgress < 1.0) {
          // Stage 3: Transition into dedicated 3D safe lane
          scratch.bezierP0.copy(scratch.detachLocal);
          scratch.bezierP1.copy(scratch.detachLocal).add(scratch.clearanceControlLocal);
          scratch.bezierP2.copy(scratch.clearanceLocal).add(
            scratch.camWorldDir.set(0, 0, motionConfig.laneDepth / scaleFactor)
          );
          scratch.bezierP3.copy(scratch.clearanceLocal);

          cubicBezierVector(
            chamber.scrollGroup.position,
            scratch.bezierP0,
            scratch.bezierP1,
            scratch.bezierP2,
            scratch.bezierP3,
            clearanceProgress
          );
        } else if (travelProgress <= 0) {
          // Stage 4: Wait state parked in clearance corridor
          chamber.scrollGroup.position.copy(scratch.clearanceLocal);
        } else if (travelProgress < 1.0) {
          // Stage 5: 3D Cubic Bézier flight from clearance corridor to dock
          scratch.bezierP0.copy(scratch.clearanceLocal);
          scratch.bezierP1.copy(scratch.bezierP0).add(scratch.exitControlLocal);
          scratch.bezierP2.copy(scratch.bezierP3).add(scratch.approachControlLocal);

          cubicBezierVector(
            chamber.scrollGroup.position,
            scratch.bezierP0,
            scratch.bezierP1,
            scratch.bezierP2,
            scratch.bezierP3,
            travelProgress
          );
        } else {
          // Stage 6: Dock tracking
          chamber.scrollGroup.position.copy(scratch.bezierP3);
        }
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
      <group ref={internalGroupRef} name="InternalAnatomyGroup">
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

      {/* Visual Debugger (Active only with ?heartDebug=1 in dev) */}
      <HeartScrollDebug
        scrollSnapshotRef={scrollSnapshotRef}
        scaleFactor={scaleFactor}
        chamberRegistryRef={chamberRegistryRef}
      />
    </group>
  );
}

// Preload the model asset
useGLTF.preload(MODEL_URL);
