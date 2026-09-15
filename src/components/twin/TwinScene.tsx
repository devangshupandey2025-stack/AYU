import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HeartModel } from '../heart/HeartModel';
import { VascularTree } from './VascularTree';
import { BrainModel } from './BrainModel';
import { useCardiacRhythm } from '../../hooks/useCardiacRhythm';
import type { CardiacClockState } from './cardiac';

/**
 * The composition centres on the space between the aortic root and the circle of
 * Willis, so the heart sits low and the cerebral circulation high — the same
 * relationship the vessels actually have.
 */
export const TWIN_CAMERA_TARGET = new THREE.Vector3(0, 1.05, 0);
export const TWIN_CAMERA_POSITION = new THREE.Vector3(0, 1.2, 8.6);

const MIN_POLAR_ANGLE = 1.15;
const MAX_POLAR_ANGLE = 1.85;

function LightingRig() {
  return (
    <group name="LightingRig">
      <hemisphereLight args={[0xffffff, 0x1e293b, 0.9]} position={[0, 6, 0]} />
      <directionalLight color={0xffffff} intensity={2.8} position={[3.2, 3.6, 3.6]} />
      <directionalLight color={0xf1f5f9} intensity={1.4} position={[-3.2, 1.6, 2.6]} />
      <directionalLight color={0xffffff} intensity={2.6} position={[0.0, 2.0, -3.8]} />
      <directionalLight color={0xe2e8f0} intensity={0.7} position={[0.0, -3.0, 1.0]} />
      {/* Low acetate fill so the cerebral arteries stay legible inside the brain. */}
      <pointLight color={0x7fd4ff} intensity={9} distance={6} position={[0, 2.9, 1.8]} />
    </group>
  );
}

/** Publishes the live cardiac phase onto a plain numeric ref for the myocardium. */
function ClockBridge({
  clockRef,
  phaseRef,
}: {
  clockRef: React.RefObject<CardiacClockState>;
  phaseRef: React.RefObject<number>;
}) {
  useFrame(() => {
    phaseRef.current = clockRef.current.phase;
  }, -100);
  return null;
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

interface TwinSceneProps {
  cameraRef: React.RefObject<THREE.PerspectiveCamera | null>;
  showHeart?: boolean;
  showVessels?: boolean;
  showBrain?: boolean;
  showFlow?: boolean;
  autoRotate?: boolean;
  pulseEnabled?: boolean;
  /** Bumping this snaps the camera back to the canonical framing. */
  resetToken?: number;
}

export function TwinScene({
  cameraRef,
  showHeart = true,
  showVessels = true,
  showBrain = true,
  showFlow = true,
  autoRotate = true,
  pulseEnabled = true,
  resetToken = 0,
}: TwinSceneProps) {
  const { clockRef, readout } = useCardiacRhythm();
  const phaseRef = useRef(0);
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { gl, scene, camera, size } = useThree();

  // Image-based lighting, matching the landing page's clinical studio setup.
  useEffect(() => {
    let envMap: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const roomEnvironment = new RoomEnvironment();
      envMap = pmrem.fromScene(roomEnvironment, 0.04).texture;
      scene.environment = envMap;
      roomEnvironment.dispose();
      pmrem.dispose();

      // A near-black with a trace of blue reads deeper than flat black and keeps
      // the vessel glow from clipping against the background.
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
    camera.fov = size.width < 640 ? 50 : size.width < 1024 ? 44 : 38;
    camera.updateProjectionMatrix();
  }, [camera, size.width]);

  // Canonical framing. OrbitControls re-derives its spherical state from the
  // camera position on every update, so assigning here is enough to re-home it.
  useEffect(() => {
    camera.position.copy(TWIN_CAMERA_POSITION);
    if (camera instanceof THREE.PerspectiveCamera) camera.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.copy(TWIN_CAMERA_TARGET);
      controlsRef.current.update();
    }
  }, [camera, resetToken]);

  return (
    <>
      <ClockBridge clockRef={clockRef} phaseRef={phaseRef} />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={TWIN_CAMERA_TARGET}
        enableRotate
        enableZoom
        enablePan={false}
        enableDamping
        dampingFactor={0.06}
        autoRotate={autoRotate}
        autoRotateSpeed={0.6}
        minDistance={3.5}
        maxDistance={16}
        minPolarAngle={MIN_POLAR_ANGLE}
        maxPolarAngle={MAX_POLAR_ANGLE}
      />

      <LightingRig />

      {showHeart && (
        <HeartModel
          bpm={readout.bpm}
          heartbeatEnabled={pulseEnabled}
          phaseRefOverride={phaseRef}
        />
      )}

      {showVessels && (
        <VascularTree
          clockRef={clockRef}
          showFlow={showFlow}
          pulseEnabled={pulseEnabled}
        />
      )}

      {showBrain && <BrainModel clockRef={clockRef} pulseEnabled={pulseEnabled} />}

      <CameraBridge cameraRef={cameraRef} />
    </>
  );
}
