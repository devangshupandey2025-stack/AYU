import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEFAULT_STORY_TIMING, HERO_TOP_EPSILON, isAtHeroTop, type LandingScrollSnapshot } from './heartScrollConfig';
import { smoothstep } from './heartScrollMath';

interface LandingHeartSceneProps {
  autoRotate?: boolean;
  resetToken?: number;
  scrollSnapshotRef?: React.RefObject<LandingScrollSnapshot>;
  children?: React.ReactNode;
}

// Canonical view parameters from authoritative config
const CANONICAL_ROTATION: [number, number, number] = [0.10, 1.39, -1.05];
const CAMERA_DEFAULT_POS = new THREE.Vector3(0.0, 0.1, 4.8);
const CONTROLS_DEFAULT_TARGET = new THREE.Vector3(0.0, 0.0, 0.0);

// Locked polar angle at default elevation: arccos(0.1 / sqrt(0.01 + 23.04)) = ~1.54997 rad
const LOCKED_POLAR_ANGLE = Math.acos(0.1 / Math.hypot(0.1, 4.8));

export function LandingHeartScene({
  autoRotate = false,
  resetToken = 0,
  scrollSnapshotRef,
  children,
}: LandingHeartSceneProps) {
  const { gl, scene, camera, size } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);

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

  // Story camera handoff state refs
  const entryCameraPos = useRef<THREE.Vector3>(new THREE.Vector3().copy(CAMERA_DEFAULT_POS));
  const entryCaptured = useRef<boolean>(false);

  // Centralized frame loop for deterministic camera handoff & OrbitControls ownership
  useFrame(() => {
    const scrollY =
      scrollSnapshotRef?.current?.scrollY ??
      (typeof window !== 'undefined' ? window.scrollY : 0);

    const atHeroTop = isAtHeroTop(scrollY);

    if (controlsRef.current) {
      controlsRef.current.enableZoom = false;
      controlsRef.current.enablePan = false;

      if (atHeroTop) {
        // HERO MODE: OrbitControls owns camera orientation completely.
        // DO NOT write to camera.position every frame — allows manual drag & auto-rotate to persist!
        entryCaptured.current = false;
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

        // Capture hero camera position once upon crossing HERO_TOP_EPSILON
        if (!entryCaptured.current) {
          entryCameraPos.current.copy(camera.position);
          entryCaptured.current = true;
        }

        const handoffProgress = smoothstep(
          HERO_TOP_EPSILON,
          DEFAULT_STORY_TIMING.handoffEndScroll,
          scrollY
        );

        if (handoffProgress < 1.0) {
          camera.position.lerpVectors(entryCameraPos.current, CAMERA_DEFAULT_POS, handoffProgress);
        } else {
          camera.position.copy(CAMERA_DEFAULT_POS);
        }
      }
    }
  });

  const effectiveAutoRotate = autoRotate && !prefersReducedMotion;

  // 1. Dynamic responsive FOV matching legacy breakpoints
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;

    if (size.width < 640) {
      camera.fov = 48; // Mobile
    } else if (size.width < 1024) {
      camera.fov = 44; // Tablet
    } else {
      camera.fov = 40; // Desktop
    }
    camera.updateProjectionMatrix();
  }, [camera, size.width]);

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

      {/* Canonical Landing Anterior Presentation Group */}
      <group name="LandingPresentationGroup" rotation={CANONICAL_ROTATION}>
        {children}
      </group>
    </>
  );
}
