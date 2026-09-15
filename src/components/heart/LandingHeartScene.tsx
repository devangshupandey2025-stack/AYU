import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEFAULT_STORY_TIMING, HERO_TOP_EPSILON, getExploreScrollY, isAtHeroTop, type LandingScrollSnapshot, type LayoutSnapshot } from './heartScrollConfig';
import { interpolateShortestAngle, screenToWorldTarget, smoothstep } from './heartScrollMath';

interface LandingHeartSceneProps {
  autoRotate?: boolean;
  resetToken?: number;
  scrollSnapshotRef?: React.RefObject<LandingScrollSnapshot>;
  introHeartDockRef?: React.RefObject<HTMLDivElement | null>;
  presentationProgress?: number;
  presentationTransitionStart?: number;
  children?: React.ReactNode;
}

// Canonical view parameters from authoritative config
const CANONICAL_ROTATION: [number, number, number] = [0.10, 1.39, -1.05];
const CAMERA_DEFAULT_POS = new THREE.Vector3(0.0, 0.1, 4.8);
const CONTROLS_DEFAULT_TARGET = new THREE.Vector3(0.0, 0.0, 0.0);
const IDENTITY_QUATERNION = new THREE.Quaternion();
const INTRO_WORLD_ROTATION = new THREE.Euler(
  THREE.MathUtils.degToRad(5),
  THREE.MathUtils.degToRad(-10),
  THREE.MathUtils.degToRad(-55)
);
const INTRO_ROTATION_SPEED = 0.18;
const INTRO_SCALE = 0.78;

// Canonical spherical coordinates relative to CONTROLS_DEFAULT_TARGET
const CANONICAL_RADIUS = Math.hypot(0.0, 0.1, 4.8); // ~4.80104 units
const LOCKED_POLAR_ANGLE = Math.acos(0.1 / CANONICAL_RADIUS); // ~1.54997 rad
const CANONICAL_THETA = 0.0; // Azimuth pointing down +z axis

export function LandingHeartScene({
  autoRotate = false,
  resetToken = 0,
  scrollSnapshotRef,
  introHeartDockRef,
  presentationProgress = 0,
  presentationTransitionStart = 0,
  children,
}: LandingHeartSceneProps) {
  const { gl, scene, camera, size } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const masterPresentationRef = useRef<THREE.Group>(null);
  const introRotationAngle = useRef(0);
  const introDockLayout = useRef<LayoutSnapshot>({
    documentTop: 0,
    documentLeft: 0,
    width: 0,
    height: 0,
  });

  const introCompensationQuaternion = useMemo(() => {
    const canonicalQuaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...CANONICAL_ROTATION)
    );
    const desiredWorldQuaternion = new THREE.Quaternion().setFromEuler(INTRO_WORLD_ROTATION);
    return desiredWorldQuaternion.multiply(canonicalQuaternion.invert());
  }, []);

  // Check prefers-reduced-motion media query to prioritize accessibility
  const [prefersReducedMotion, setPrefersReducedMotion] = React.useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  useLayoutEffect(() => {
    const dock = introHeartDockRef?.current;
    if (!dock || typeof window === 'undefined') return;

    const measureDock = () => {
      const rect = dock.getBoundingClientRect();
      introDockLayout.current = {
        documentTop: rect.top + window.scrollY,
        documentLeft: rect.left + window.scrollX,
        width: rect.width,
        height: rect.height,
      };
    };

    measureDock();
    const resizeObserver = new ResizeObserver(measureDock);
    resizeObserver.observe(dock);
    window.addEventListener('resize', measureDock, { passive: true });
    window.addEventListener('orientationchange', measureDock, { passive: true });
    void document.fonts?.ready.then(measureDock);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', measureDock);
      window.removeEventListener('orientationchange', measureDock);
    };
  }, [introHeartDockRef]);

  // Story camera handoff state refs (captured once upon leaving hero)
  const entryRadius = useRef<number>(CANONICAL_RADIUS);
  const entryTheta = useRef<number>(CANONICAL_THETA);
  const entryCaptured = useRef<boolean>(false);
  const hasWarnedRadius = useRef<boolean>(false);

  // Preallocated scratch objects for zero-allocation useFrame loop
  const scratch = useMemo(
    () => ({
      offset: new THREE.Vector3(),
      spherical: new THREE.Spherical(),
      entrySpherical: new THREE.Spherical(),
      introPlane: new THREE.Plane(),
      introPlaneNormal: new THREE.Vector3(),
      introWorldTarget: new THREE.Vector3(),
      introRaycaster: new THREE.Raycaster(),
      introSpinQuaternion: new THREE.Quaternion(),
      introFinalQuaternion: new THREE.Quaternion(),
    }),
    []
  );

  // Centralized frame loop for deterministic camera handoff & OrbitControls ownership
  useFrame((_, delta) => {
    const scrollY =
      scrollSnapshotRef?.current?.scrollY ??
      (typeof window !== 'undefined' ? window.scrollY : 0);
    const exploreOffset = scrollSnapshotRef?.current?.ready
      ? scrollSnapshotRef.current.hero.documentTop
      : 0;
    const exploreScrollY = getExploreScrollY(scrollY, exploreOffset);
    const effectivePresentationProgress = prefersReducedMotion
      ? scrollY < exploreOffset
        ? 0
        : 1
      : presentationProgress;
    const presentationComplete = effectivePresentationProgress >= 1;

    const atHeroTop = isAtHeroTop(scrollY, exploreOffset);

    if (controlsRef.current) {
      controlsRef.current.enableZoom = false;
      controlsRef.current.enablePan = false;

      if (!presentationComplete) {
        entryCaptured.current = false;
        hasWarnedRadius.current = false;
        controlsRef.current.enabled = false;
        controlsRef.current.enableRotate = false;
        controlsRef.current.autoRotate = false;
        controlsRef.current.target.copy(CONTROLS_DEFAULT_TARGET);
        camera.position.copy(CAMERA_DEFAULT_POS);
        camera.lookAt(CONTROLS_DEFAULT_TARGET);
      } else if (atHeroTop) {
        // HERO MODE: OrbitControls owns camera orientation completely.
        // DO NOT write to camera.position every frame — allows manual drag & auto-rotate to persist!
        entryCaptured.current = false;
        hasWarnedRadius.current = false;
        controlsRef.current.enabled = true;
        controlsRef.current.enableRotate = true;
        controlsRef.current.autoRotate = autoRotate && !prefersReducedMotion;
        controlsRef.current.update();
      } else {
        // STORY MODE: Deterministic story camera owns camera.
        controlsRef.current.enableRotate = false;
        controlsRef.current.autoRotate = false;
        controlsRef.current.target.copy(CONTROLS_DEFAULT_TARGET);
        controlsRef.current.update();

        // Capture hero camera spherical coordinates ONCE upon crossing HERO_TOP_EPSILON
        if (!entryCaptured.current) {
          scratch.offset.copy(camera.position).sub(CONTROLS_DEFAULT_TARGET);
          scratch.entrySpherical.setFromVector3(scratch.offset);
          entryRadius.current =
            scratch.entrySpherical.radius > 0.1 ? scratch.entrySpherical.radius : CANONICAL_RADIUS;
          entryTheta.current = scratch.entrySpherical.theta;
          entryCaptured.current = true;
          hasWarnedRadius.current = false;
        }

        const handoffProgress = smoothstep(
          HERO_TOP_EPSILON,
          DEFAULT_STORY_TIMING.handoffEndScroll,
          exploreScrollY
        );

        if (handoffProgress < 1.0) {
          // ORBITAL INTERPOLATION: Preserve constant radius and locked polar angle; interpolate azimuth only
          const currentTheta = interpolateShortestAngle(
            entryTheta.current,
            CANONICAL_THETA,
            handoffProgress
          );

          scratch.spherical.set(entryRadius.current, LOCKED_POLAR_ANGLE, currentTheta);
          camera.position.setFromSpherical(scratch.spherical).add(CONTROLS_DEFAULT_TARGET);
          camera.lookAt(CONTROLS_DEFAULT_TARGET);
        } else {
          camera.position.copy(CAMERA_DEFAULT_POS);
          camera.lookAt(CONTROLS_DEFAULT_TARGET);
        }

        // Development-only distance invariant verification
        if (import.meta.env.DEV) {
          const actualRadius = camera.position.distanceTo(CONTROLS_DEFAULT_TARGET);
          const radiusError = Math.abs(actualRadius - entryRadius.current);
          if (radiusError > 0.01 && !hasWarnedRadius.current) {
            hasWarnedRadius.current = true;
            console.warn(
              `[HeartCamera] Camera radius changed during orbital handoff. Expected: ${entryRadius.current.toFixed(4)}, Actual: ${actualRadius.toFixed(4)}`
            );
          }
        }
      }
    }

    const masterPresentation = masterPresentationRef.current;
    if (masterPresentation) {
      if (!presentationComplete && camera instanceof THREE.PerspectiveCamera) {
        const dock = introDockLayout.current;
        const viewportWidth = size.width;
        const viewportHeight = size.height;
        const screenX = dock.documentLeft - (scrollSnapshotRef?.current?.scrollX ?? window.scrollX) + dock.width * 0.5;
        const dockProjectionScrollY =
          effectivePresentationProgress > 0
            ? Math.min(presentationTransitionStart, dock.documentTop)
            : scrollY;
        const screenY = dock.documentTop - dockProjectionScrollY + dock.height * 0.5;

        camera.getWorldDirection(scratch.introPlaneNormal);
        scratch.introPlane.setFromNormalAndCoplanarPoint(
          scratch.introPlaneNormal,
          CONTROLS_DEFAULT_TARGET
        );

        if (
          dock.width > 0 &&
          dock.height > 0 &&
          screenToWorldTarget(
            screenX,
            screenY,
            viewportWidth,
            viewportHeight,
            camera,
            scratch.introPlane,
            scratch.introRaycaster,
            scratch.introWorldTarget
          )
        ) {
          masterPresentation.position
            .copy(scratch.introWorldTarget)
            .multiplyScalar(1 - effectivePresentationProgress);
        }

        if (!prefersReducedMotion && effectivePresentationProgress < 1) {
          introRotationAngle.current =
            (introRotationAngle.current + Math.min(delta, 0.05) * INTRO_ROTATION_SPEED) %
            (Math.PI * 2);
        }
        scratch.introSpinQuaternion.setFromAxisAngle(
          THREE.Object3D.DEFAULT_UP,
          introRotationAngle.current
        );
        scratch.introFinalQuaternion
          .copy(scratch.introSpinQuaternion)
          .multiply(introCompensationQuaternion);
        masterPresentation.quaternion
          .copy(scratch.introFinalQuaternion)
          .slerp(IDENTITY_QUATERNION, effectivePresentationProgress);
        masterPresentation.scale.setScalar(
          THREE.MathUtils.lerp(INTRO_SCALE, 1, effectivePresentationProgress)
        );
      } else {
        masterPresentation.position.set(0, 0, 0);
        masterPresentation.quaternion.identity();
        masterPresentation.scale.set(1, 1, 1);
      }

    }
  });

  const effectiveAutoRotate = autoRotate && !prefersReducedMotion;

  // 1. Dynamic responsive FOV matching legacy breakpoints
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;

    if (size.height < 500 && size.width > size.height) {
      camera.fov = 60; // Landscape phone (height < 500px): comfortable clearance in short viewport
    } else if (size.width < 360) {
      camera.fov = 63; // Small phone (< 360px, e.g. 320x568)
    } else if (size.width < 390) {
      camera.fov = 62; // Standard phone (360px–389px, e.g. 368x899, 375x812, 360x800)
    } else if (size.width < 430) {
      camera.fov = 59; // Mid phone (390px–429px, e.g. 390x844, 412x915)
    } else if (size.width <= 480) {
      camera.fov = 56; // Large phone (430px–480px, e.g. 430x932)
    } else if (size.width < 640) {
      camera.fov = 48; // Phablet / small tablet (481px–639px)
    } else if (size.width < 1024) {
      camera.fov = 44; // Tablet (640px–1023px, UNCHANGED)
    } else {
      camera.fov = 40; // Desktop canonical (>= 1024px, UNCHANGED)
    }
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height]);

  // 2. Immediate PMREM Environment generation & helper disposal
  useEffect(() => {
    let envMap: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const roomEnv = new RoomEnvironment();
      envMap = pmrem.fromScene(roomEnv, 0.04).texture;
      scene.environment = envMap;
      roomEnv.dispose();
      pmrem.dispose(); // Immediate disposal of temporary helper
    } catch (e) {
      if (import.meta.env.DEV) {
        console.warn('PMREM environment generation failed:', e);
      }
    }

    return () => {
      scene.environment = null;
      if (envMap) {
        envMap.dispose();
      }
    };
  }, [gl, scene]);

  // 3. Reset view handler via resetToken
  useEffect(() => {
    if (resetToken === 0) return;
    camera.position.copy(CAMERA_DEFAULT_POS);
    entryTheta.current = CANONICAL_THETA;
    entryRadius.current = CANONICAL_RADIUS;
    entryCaptured.current = false;
    hasWarnedRadius.current = false;
    if (controlsRef.current) {
      controlsRef.current.target.copy(CONTROLS_DEFAULT_TARGET);
      controlsRef.current.update();
    }
  }, [resetToken, camera]);

  return (
    <>
      {/* Interactive OrbitControls - Rotation ONLY (Zoom & Pan strictly disabled) */}
      <OrbitControls
        ref={controlsRef}
        enableRotate={true}
        enableZoom={false}
        enablePan={false}
        enableDamping
        dampingFactor={0.05}
        autoRotate={effectiveAutoRotate}
        autoRotateSpeed={2.1}
        minPolarAngle={LOCKED_POLAR_ANGLE}
        maxPolarAngle={LOCKED_POLAR_ANGLE}
        minAzimuthAngle={-Infinity}
        maxAzimuthAngle={Infinity}
      />

      {/* Lighting Rig matching Lighting.js */}
      <group name="LightingRig">
        {/* 1. Ambient Baseline (Hemisphere Light) */}
        <hemisphereLight
          args={[0xffffff, 0x1e293b, 0.9]}
          position={[0, 6, 0]}
        />

        {/* 2. Key Light (Upper-Right Anterior) */}
        <directionalLight
          color={0xffffff}
          intensity={2.8}
          position={[3.2, 3.6, 3.6]}
        />

        {/* 3. Fill Light (Upper-Left Anterior) */}
        <directionalLight
          color={0xf1f5f9}
          intensity={1.4}
          position={[-3.2, 1.6, 2.6]}
        />

        {/* 4. Rim / Silhouette Light (Posterior Inferior) */}
        <directionalLight
          color={0xffffff}
          intensity={2.6}
          position={[0.0, 2.0, -3.8]}
        />

        {/* 5. Subtle Inferior Bounce Light */}
        <directionalLight
          color={0xe2e8f0}
          intensity={0.7}
          position={[0.0, -3.0, 1.0]}
        />
      </group>

      <group ref={masterPresentationRef} name="MasterPresentationGroup">
        {/* Canonical Landing Anterior Presentation Group */}
        <group name="LandingPresentationGroup" rotation={CANONICAL_ROTATION}>
          {children}
        </group>
      </group>
    </>
  );
}
