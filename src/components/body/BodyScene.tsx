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
  getVascularNetwork,
  solveHaemodynamics,
  type HaemodynamicResult,
  type StenosisState,
} from '../../lib/physiology/index';
import { clamp, flowVelocity, type CardiacClockState } from '../twin/cardiac';

export type BodyLayer = 'skeleton' | 'organs' | 'arteries' | 'veins' | 'flow';

export const DEFAULT_LAYERS: Record<BodyLayer, boolean> = {
  // Only the layers the model actually contains. `skin` and `muscles` were removed
  // rather than left as toggles that control nothing: the GLB ships skeleton and
  // heart only, with the skin surface and reproductive organs excluded by design.
  skeleton: true,
  organs: true,
  arteries: true,
  veins: true,
  flow: true,
};

export const BODY_LAYER_LABELS: Record<BodyLayer, string> = {
  skeleton: 'Skeleton',
  organs: 'Organs',
  arteries: 'Arteries',
  veins: 'Veins',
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

/**
 * How many packet-lengths the blood column advances per beat.
 *
 * `flowVelocity` integrates to roughly 0.2 over one cycle — systolic ejection
 * minus the early diastolic reversal — so five puts the pattern about one band
 * forward per beat: fast enough to read as flow, slow enough that individual
 * packets stay legible rather than blurring into a scroll.
 */
const FLOW_CYCLES_PER_BEAT = 5;

/**
 * How much the invisible pick proxies are inflated over the drawn vessels.
 *
 * Chosen against the actual geometry: at full-body zoom the aorta is a couple of
 * pixels across and a digital artery is a fraction of one, so ray-casting the
 * drawn tubes makes most of the tree unclickable — which defeats the point of
 * being able to select a vessel at all. At this scale the proxies overlap slightly
 * at neighbouring branches, which is the right trade: picking a vessel you aimed
 * at beats missing it entirely.
 */
const PICK_RADIUS_SCALE = 2.6;

interface BodySceneProps {
  cameraRef: React.RefObject<THREE.PerspectiveCamera | null>;
  clockRef: React.RefObject<CardiacClockState>;
  layers: Record<BodyLayer, boolean>;
  preset: CameraPreset;
  resetToken: number;
  selectedVesselId: string | null;
  onSelectVessel: (vesselId: string | null) => void;
  /** Mesh name of the selected bone, e.g. `"Left femur [FJ3259]"`. */
  selectedStructure?: string | null;
  onSelectStructure?: (meshName: string | null) => void;
  stenoses: Record<string, StenosisState>;
  /**
   * Current heart rate, from live hardware when a device is connected. The solver
   * derives cardiac output from it, so every flow and pressure in the vessel panel
   * scales with the patient's actual rate rather than a textbook resting value.
   */
  heartRateBpm?: number;
  pulseEnabled?: boolean;
  onHaemodynamics: (result: HaemodynamicResult) => void;
  onBodyAvailability?: (state: BodyAvailability) => void;
}

export function BodyScene({
  cameraRef,
  clockRef,
  layers,
  preset,
  resetToken,
  selectedVesselId,
  onSelectVessel,
  selectedStructure,
  onSelectStructure,
  stenoses,
  heartRateBpm,
  pulseEnabled = true,
  onHaemodynamics,
  onBodyAvailability,
}: BodySceneProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const { gl, scene, camera, size } = useThree();

  const network = useMemo(() => getVascularNetwork(), []);
  const vascular = useMemo(() => buildVascularGeometry(), []);
  // The same tree, fattened and never drawn. Built from the same network walk, so
  // its vessel ids line up index-for-index with the visible set.
  const pickVascular = useMemo(() => buildVascularGeometry(PICK_RADIUS_SCALE), []);
  const particleTexture = useMemo(() => createCircleParticleTexture(32), []);
  const uniforms = useMemo(() => createArterialUniforms(), []);

  const bodyLayers = useMemo<Record<AnatomyLayer, boolean>>(
    () => ({
      // The scene has no skin or muscle meshes; these stay false for the loader,
      // which still understands all four anatomical layers.
      skin: false,
      muscles: false,
      skeleton: layers.skeleton,
      organs: layers.organs,
    }),
    [layers.skeleton, layers.organs],
  );

  const materials = useMemo(
    () => ({
      arteryWall: createArterialWallMaterial(uniforms, {
        color: 0x7a1220,
        glow: 0xff3555,
        opacity: 0.95,
      }),
      arteryLumen: createArterialLumenMaterial(uniforms, {
        core: 0x8e0f26,
        glow: 0xff5a72,
        strength: 0.5,
        bands: 3.4,
        base: 0.07,
        pulseAmount: 1,
      }),
      veinWall: createArterialWallMaterial(uniforms, {
        color: 0x1b2a5e,
        glow: 0x4d7cff,
        opacity: 0.95,
      }),
      // Venous flow is steadier and slower. It does *not* need reversing: venous
      // polylines are authored from the capillary bed toward the heart, so blood
      // already travels start -> end. Only the fill gradient inverts.
      veinLumen: createArterialLumenMaterial(uniforms, {
        core: 0x16306b,
        glow: 0x6f9dff,
        strength: 0.46,
        bands: 2.4,
        base: 0.06,
        pulseAmount: 0.3,
        heartAtFarEnd: true,
      }),
      // Invisible hit-target for the pick proxies: draws nothing (colorWrite off)
      // while staying fully raycastable.
      pick: new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        transparent: true,
        opacity: 0,
      }),
      highlight: new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffe066),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    }),
    [uniforms, particleTexture],
  );

  useEffect(
    () => () => {
      disposeVascularGeometry(vascular);
      disposeVascularGeometry(pickVascular);
      for (const material of Object.values(materials)) material.dispose();
      particleTexture.dispose();
    },
    [vascular, pickVascular, materials, particleTexture],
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
  // Re-solved when the rate changes by a whole beat per minute or a blockage is
  // set, rather than on every readout tick.
  const haemodynamics = useMemo(
    () => solveHaemodynamics({ stenoses, heartRateBpm }),
    [stenoses, heartRateBpm],
  );
  useEffect(() => {
    onHaemodynamics(haemodynamics);
  }, [haemodynamics, onHaemodynamics]);

  // Blood does not scroll at a constant rate. It advances with the instantaneous
  // flow velocity, so the column surges during systolic ejection and settles —
  // briefly reversing, as it genuinely does in the aorta — between beats. The
  // step is a fraction of a beat rather than a fixed number of seconds, so the
  // visible rate tracks the patient's own heart rate.
  const flowPhase = useRef(0);

  useFrame((_, delta) => {
    const clock = clockRef.current;
    uniforms.uPhase.value = clock.phase;
    uniforms.uRrMs.value = clock.rrMs;
    uniforms.uExpansion.value = pulseEnabled ? 1 : 0;
    uniforms.uGlowStrength.value = pulseEnabled ? 0.3 : 0.14;

    const velocity = flowVelocity(clock.phase);
    const beatFraction = (delta * 1000) / Math.max(1, clock.rrMs);
    flowPhase.current += velocity * beatFraction * FLOW_CYCLES_PER_BEAT;
    uniforms.uFlowPhase.value = flowPhase.current;
    uniforms.uFlowSpeed.value = clamp(Math.abs(velocity), 0, 1.4);
  });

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
        oxygenation:
          vessel.kind === 'vein' || vessel.territory.startsWith('pulmonary')
            ? 'deoxygenated'
            : 'oxygenated',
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
      const vesselId = index === undefined ? null : (vascular.vesselIds[index] ?? null);

      // Stop the event once a vessel is picked. The scene also carries a
      // full-screen backdrop that clears the selection on pointer-up, and without
      // this it receives the same event immediately afterwards and undoes the
      // selection — which is why clicking an artery appeared to do nothing.
      if (vesselId) event.stopPropagation();

      onSelectVessel(vesselId);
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
        <AnatomicalBody
          layers={bodyLayers}
          onAvailability={onBodyAvailability}
          selectedStructure={selectedStructure}
          onSelectStructure={onSelectStructure}
        />

        {/* Drawn vessels. They no longer ray-cast: hit-testing goes through the
            pick proxies below, and letting the drawn tubes intercept the ray as
            well would only produce misses. */}
        {layers.arteries && vascular.arteries && (
          <>
            <mesh
              ref={arteryRef}
              name="artery-wall"
              geometry={vascular.arteries}
              material={materials.arteryWall}
              renderOrder={2}
              raycast={() => null}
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
              raycast={() => null}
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
              raycast={() => null}
            />
            <mesh
              geometry={vascular.lungs}
              material={materials.veinLumen}
              renderOrder={3}
              raycast={() => null}
            />
          </>
        )}

        {/* Invisible, fattened copies of the same tree, drawn with colorWrite off.
            These exist purely so a vessel can be clicked at full-body zoom. */}
        {layers.arteries && pickVascular.arteries && (
          <mesh
            name="artery-pick"
            geometry={pickVascular.arteries}
            material={materials.pick}
            onPointerDown={beginDrag}
            onPointerUp={(event) => selectFromEvent(event, pickVascular.arteryFaceMap)}
          />
        )}

        {layers.veins && pickVascular.veins && (
          <mesh
            name="vein-pick"
            geometry={pickVascular.veins}
            material={materials.pick}
            onPointerDown={beginDrag}
            onPointerUp={(event) => selectFromEvent(event, pickVascular.veinFaceMap)}
          />
        )}

        {layers.veins && pickVascular.lungs && (
          <mesh
            name="lung-pick"
            geometry={pickVascular.lungs}
            material={materials.pick}
            onPointerDown={beginDrag}
            onPointerUp={(event) => selectFromEvent(event, pickVascular.lungFaceMap)}
          />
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
