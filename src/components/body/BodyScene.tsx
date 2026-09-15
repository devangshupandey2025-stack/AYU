import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CM_TO_UNITS,
  buildVascularGeometry,
  buildVesselTube,
  disposeVascularGeometry,
} from './bodyGeometry';
import { AnatomicalBody, type BodyAvailability } from './AnatomicalBody';
import type { AnatomyLayer } from '../../lib/anatomy/manifest';
import {
  createArterialLumenMaterial,
  createArterialUniforms,
  createArterialWallMaterial,
} from '../twin/arterialShader';
import { VesselFlow, type FlowVessel } from '../twin/VesselFlow';
import { createCircleParticleTexture } from '../heart/HeartNetworkGenerator';
import {
  BODY,
  ORGANS,
  getVascularNetwork,
  solveHaemodynamics,
  type HaemodynamicResult,
  type StenosisState,
} from '../../lib/physiology/index';
import type { CardiacClockState } from '../twin/cardiac';

export type BodyLayer =
  | 'skin'
  | 'muscles'
  | 'skeleton'
  | 'organs'
  | 'arteries'
  | 'veins'
  | 'capillaries'
  | 'flow';

export const DEFAULT_LAYERS: Record<BodyLayer, boolean> = {
  skin: true,
  muscles: false,
  skeleton: false,
  organs: true,
  arteries: true,
  veins: true,
  capillaries: true,
  flow: true,
};

export const BODY_LAYER_LABELS: Record<BodyLayer, string> = {
  skin: 'Skin',
  muscles: 'Muscles',
  skeleton: 'Skeleton',
  organs: 'Organs',
  arteries: 'Arteries',
  veins: 'Veins',
  capillaries: 'Capillaries',
  flow: 'Blood flow',
};

export type CameraPreset =
  | 'full-body'
  | 'head'
  | 'chest'
  | 'heart'
  | 'abdomen'
  | 'left-arm'
  | 'right-arm'
  | 'left-leg'
  | 'right-leg'
  | 'feet';

interface PresetView {
  /** Look-at point, body centimetres. */
  target: [number, number, number];
  /** Camera distance, body centimetres. */
  distance: number;
}

export const CAMERA_PRESETS: Record<CameraPreset, PresetView> = {
  'full-body': { target: [0, 92, 0], distance: 330 },
  head: { target: [0, 166, 2], distance: 72 },
  chest: { target: [0, 128, 0], distance: 110 },
  heart: { target: [1.5, 124, 2], distance: 58 },
  abdomen: { target: [0, 112, 0], distance: 105 },
  'left-arm': { target: [21, 115, 0], distance: 110 },
  'right-arm': { target: [-21, 115, 0], distance: 110 },
  'left-leg': { target: [8, 52, 0], distance: 125 },
  'right-leg': { target: [-8, 52, 0], distance: 125 },
  feet: { target: [0, 8, 3], distance: 82 },
};

export const PRESET_LABELS: Record<CameraPreset, string> = {
  'full-body': 'Full body',
  head: 'Head',
  chest: 'Chest',
  heart: 'Heart',
  abdomen: 'Abdomen',
  'left-arm': 'Left arm',
  'right-arm': 'Right arm',
  'left-leg': 'Left leg',
  'right-leg': 'Right leg',
  feet: 'Feet',
};

/** Major conduits that get an animated flow column; the rest rely on the wave. */
const FLOW_VESSEL_IDS = [
  'aorta',
  'right-common-carotid-artery',
  'left-common-carotid-artery',
  'right-brachial-artery',
  'left-brachial-artery',
  'right-common-femoral-artery',
  'left-common-femoral-artery',
  'right-superficial-femoral-artery',
  'left-superficial-femoral-artery',
  'superior-mesenteric-artery',
  'right-renal-artery',
  'left-renal-artery',
  'inferior-vena-cava',
  'superior-vena-cava',
  'portal-vein',
  'right-common-femoral-vein',
  'left-common-femoral-vein',
];

interface BodySceneProps {
  cameraRef: React.RefObject<THREE.PerspectiveCamera | null>;
  clockRef: React.RefObject<CardiacClockState>;
  layers: Record<BodyLayer, boolean>;
  preset: CameraPreset;
  resetToken: number;
  selectedVesselId: string | null;
  onSelectVessel: (vesselId: string | null) => void;
  stenoses: Record<string, StenosisState>;
  pulseEnabled?: boolean;
  onHaemodynamics: (result: HaemodynamicResult) => void;
  onBodyAvailability: (state: BodyAvailability) => void;
}

export function BodyScene({
  cameraRef,
  clockRef,
  layers,
  preset,
  resetToken,
  selectedVesselId,
  onSelectVessel,
  stenoses,
  pulseEnabled = true,
  onHaemodynamics,
  onBodyAvailability,
}: BodySceneProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const { gl, scene, camera, size } = useThree();

  const network = useMemo(() => getVascularNetwork(), []);
  const vascular = useMemo(() => buildVascularGeometry(), []);
  const particleTexture = useMemo(() => createCircleParticleTexture(32), []);
  const uniforms = useMemo(() => createArterialUniforms(), []);

  const bodyLayers = useMemo<Record<AnatomyLayer, boolean>>(
    () => ({
      skin: layers.skin,
      muscles: layers.muscles,
      skeleton: layers.skeleton,
      organs: layers.organs,
    }),
    [layers.skin, layers.muscles, layers.skeleton, layers.organs],
  );

  const materials = useMemo(
    () => ({
      arteryWall: createArterialWallMaterial(uniforms, {
        color: 0x7a1220,
        glow: 0xff3555,
        opacity: 0.95,
      }),
      arteryLumen: createArterialLumenMaterial(uniforms, {
        core: 0xff2f55,
        glow: 0xffccd4,
        strength: 0.42,
      }),
      veinWall: createArterialWallMaterial(uniforms, {
        color: 0x1b2a5e,
        glow: 0x4d7cff,
        opacity: 0.95,
      }),
      veinLumen: createArterialLumenMaterial(uniforms, {
        core: 0x3f6bff,
        glow: 0xc6daff,
        strength: 0.38,
      }),
      highlight: new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffe066),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      capillary: new THREE.PointsMaterial({
        color: new THREE.Color(0xd94a63),
        size: 0.42,
        map: particleTexture,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    }),
    [uniforms, particleTexture],
  );

  useEffect(
    () => () => {
      disposeVascularGeometry(vascular);
      for (const material of Object.values(materials)) material.dispose();
      particleTexture.dispose();
    },
    [vascular, materials, particleTexture],
  );

  useEffect(() => {
    let envMap: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const room = new RoomEnvironment();
      envMap = pmrem.fromScene(room, 0.04).texture;
      scene.environment = envMap;
      room.dispose();
      pmrem.dispose();
      gl.setClearColor(0x04070d, 1);
      scene.background = new THREE.Color(0x04070d);
    } catch (error) {
      if (import.meta.env.DEV) console.warn('PMREM environment generation failed:', error);
    }
    return () => {
      scene.environment = null;
      envMap?.dispose();
    };
  }, [gl, scene]);

  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    camera.fov = size.width < 700 ? 48 : 38;
    camera.updateProjectionMatrix();
  }, [camera, size.width]);

  useEffect(() => {
    const view = CAMERA_PRESETS[preset];
    const target = new THREE.Vector3(...view.target).multiplyScalar(CM_TO_UNITS);
    const distance = view.distance * CM_TO_UNITS;

    camera.position.set(target.x, target.y + distance * 0.05, target.z + distance);
    camera.updateProjectionMatrix();

    if (controlsRef.current) {
      controlsRef.current.target.copy(target);
      controlsRef.current.update();
    }
  }, [camera, preset, resetToken]);

  // --- circulation -----------------------------------------------------------
  const haemodynamics = useMemo(() => solveHaemodynamics({ stenoses }), [stenoses]);
  useEffect(() => {
    onHaemodynamics(haemodynamics);
  }, [haemodynamics, onHaemodynamics]);

  useFrame(() => {
    const clock = clockRef.current;
    uniforms.uPhase.value = clock.phase;
    uniforms.uRrMs.value = clock.rrMs;
    uniforms.uExpansion.value = pulseEnabled ? 1 : 0;
    uniforms.uGlowStrength.value = pulseEnabled ? 0.6 : 0.26;
  });

  // --- capillary beds --------------------------------------------------------
  // A density field, not individual capillaries: real beds number in the billions
  // at ~5-10 um and cannot be drawn literally. Point count follows each organ's
  // share of cardiac output, so a well-perfused organ simply looks denser.
  const capillaryGeometry = useMemo(() => {
    const positions: number[] = [];
    for (const organ of ORGANS) {
      const count = Math.max(30, Math.round(organ.flowShare * 5200));
      const [cx, cy, cz] = organ.position;
      const [rx, ry, rz] = organ.radii;
      for (let i = 0; i < count; i++) {
        // Rejection-free sampling inside the ellipsoid via cube-root radius.
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = Math.cbrt(Math.random()) * 1.05;
        positions.push(
          cx + r * Math.sin(phi) * Math.cos(theta) * rx,
          cy + r * Math.cos(phi) * ry,
          cz + r * Math.sin(phi) * Math.sin(theta) * rz,
        );
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geometry;
  }, []);

  useEffect(() => () => capillaryGeometry.dispose(), [capillaryGeometry]);

  // --- flow columns ----------------------------------------------------------
  const flowVessels = useMemo<FlowVessel[]>(() => {
    const list: FlowVessel[] = [];
    for (const id of FLOW_VESSEL_IDS) {
      const vessel = network.vessels.get(id);
      if (!vessel) continue;
      const curve = new THREE.CatmullRomCurve3(
        vessel.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        false,
        'catmullrom',
        0.5,
      );
      list.push({
        key: vessel.id,
        curve,
        radius: vessel.diameterMm / 20,
        radiusEnd: vessel.diameterEndMm / 20,
        length: vessel.lengthCm,
        onsetMs: vessel.onsetMs,
        particleCount: Math.max(8, Math.min(40, Math.round(vessel.lengthCm * 0.5))),
        oxygenation: vessel.kind === 'vein' ? 'deoxygenated' : 'oxygenated',
        direction: vessel.kind === 'vein' ? -1 : 1,
      });
    }
    return list;
  }, [network]);

  // --- picking ---------------------------------------------------------------
  const arteryRef = useRef<THREE.Mesh>(null);
  const veinRef = useRef<THREE.Mesh>(null);

  const selectFromEvent = useCallback(
    (event: ThreeEvent<PointerEvent>, faceMap: Int32Array) => {
      const start = dragStart.current;
      dragStart.current = null;
      // A pointer that travelled was an orbit drag, not a selection.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;

      const face = event.faceIndex ?? -1;
      if (face < 0) {
        onSelectVessel(null);
        return;
      }
      const index = faceMap[face];
      onSelectVessel(index === undefined ? null : (vascular.vesselIds[index] ?? null));
    },
    [onSelectVessel, vascular.vesselIds],
  );

  const beginDrag = useCallback((event: ThreeEvent<PointerEvent>) => {
    dragStart.current = { x: event.clientX, y: event.clientY };
  }, []);

  const highlightGeometry = useMemo(() => {
    if (!selectedVesselId) return null;
    const vessel = network.vessels.get(selectedVesselId);
    return vessel ? buildVesselTube(vessel, 1.7) : null;
  }, [selectedVesselId, network]);

  useEffect(() => () => highlightGeometry?.dispose(), [highlightGeometry]);

  return (
    <>
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableRotate
        enableZoom
        enablePan
        enableDamping
        dampingFactor={0.08}
        minDistance={18 * CM_TO_UNITS}
        maxDistance={900 * CM_TO_UNITS}
      />

      {/* Clinical studio rig, scaled to the body's centimetre frame. */}
      <group name="BodyLightingRig">
        <hemisphereLight args={[0xffffff, 0x1e293b, 0.85]} position={[0, 600, 0]} />
        <directionalLight color={0xffffff} intensity={2.4} position={[320, 460, 380]} />
        <directionalLight color={0xf1f5f9} intensity={1.2} position={[-360, 220, 300]} />
        <directionalLight color={0xffffff} intensity={2.2} position={[0, 240, -420]} />
        <directionalLight color={0xe2e8f0} intensity={0.6} position={[0, -320, 140]} />
      </group>

      <CameraBridge cameraRef={cameraRef} />

      {/* Clicking empty space clears the selection. */}
      <mesh
        name="selection-backdrop"
        position={[0, 90 * CM_TO_UNITS, -220 * CM_TO_UNITS]}
        onPointerDown={beginDrag}
        onPointerUp={(event) => {
          const start = dragStart.current;
          dragStart.current = null;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
          onSelectVessel(null);
        }}
      >
        <planeGeometry args={[2400 * CM_TO_UNITS, 2400 * CM_TO_UNITS]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Whole body scaled once, so every child shares the anatomy frame. */}
      <group name="HumanBody" position={[0, -BODY.landmarks.floor * CM_TO_UNITS, 0]} scale={CM_TO_UNITS}>
        {/* Licensed anatomical model. Renders nothing until one is installed —
            a procedural humanoid cannot look like a real human. */}
        <AnatomicalBody layers={bodyLayers} onAvailability={onBodyAvailability} />

        {layers.capillaries && (
          <points
            geometry={capillaryGeometry}
            material={materials.capillary}
            renderOrder={4}
            raycast={() => null}
          />
        )}

        {layers.arteries && vascular.arteries && (
          <>
            <mesh
              ref={arteryRef}
              name="artery-wall"
              geometry={vascular.arteries}
              material={materials.arteryWall}
              renderOrder={2}
              onPointerDown={beginDrag}
              onPointerUp={(event) => selectFromEvent(event, vascular.arteryFaceMap)}
            />
            <mesh
              geometry={vascular.arteries}
              material={materials.arteryLumen}
              renderOrder={3}
              raycast={() => null}
            />
          </>
        )}

        {layers.veins && vascular.veins && (
          <>
            <mesh
              ref={veinRef}
              name="vein-wall"
              geometry={vascular.veins}
              material={materials.veinWall}
              renderOrder={2}
              onPointerDown={beginDrag}
              onPointerUp={(event) => selectFromEvent(event, vascular.veinFaceMap)}
            />
            <mesh
              geometry={vascular.veins}
              material={materials.veinLumen}
              renderOrder={3}
              raycast={() => null}
            />
          </>
        )}

        {vascular.lungs && (
          <>
            <mesh
              geometry={vascular.lungs}
              material={materials.veinWall}
              renderOrder={2}
              onPointerDown={beginDrag}
              onPointerUp={(event) => selectFromEvent(event, vascular.lungFaceMap)}
            />
            <mesh
              geometry={vascular.lungs}
              material={materials.veinLumen}
              renderOrder={3}
              raycast={() => null}
            />
          </>
        )}

        {layers.flow &&
          flowVessels.map((vessel) => (
            <VesselFlow
              key={vessel.key}
              vessel={vessel}
              clockRef={clockRef}
              particleTexture={particleTexture}
              enabled={pulseEnabled}
              peakUnitsPerSecond={34}
              particleSize={0.9}
            />
          ))}

        {highlightGeometry && (
          <mesh geometry={highlightGeometry} material={materials.highlight} renderOrder={6} raycast={() => null} />
        )}
      </group>
    </>
  );
}

function CameraBridge({
  cameraRef,
}: {
  cameraRef: React.RefObject<THREE.PerspectiveCamera | null>;
}) {
  const { camera } = useThree();
  useEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) cameraRef.current = camera;
  }, [camera, cameraRef]);
  return null;
}
