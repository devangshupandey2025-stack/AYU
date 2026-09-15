import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { BRAIN, CEREBELLUM } from './anatomy';
import { arterialPulse, type CardiacClockState } from './cardiac';
import {
  buildBrainstemGeometry,
  buildCerebellumGeometry,
  buildCerebrumGeometry,
  expandAbout,
} from './brainGeometry';

const RIM_VERTEX_SHADER = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewPosition;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPosition = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const RIM_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewPosition;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uPower;
void main() {
  float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), uPower);
  if (rim < 0.015) discard;
  gl_FragColor = vec4(uColor, rim * uOpacity);
}
`;

interface BrainModelProps {
  clockRef: React.RefObject<CardiacClockState>;
  visible?: boolean;
  /** Master opacity multiplier, driven by the HUD's brain layer control. */
  intensity?: number;
  pulseEnabled?: boolean;
}

/**
 * The cerebral envelope: a translucent cortex so the intracranial arteries stay
 * legible through it, a foliated cerebellum and a tapered brainstem. The whole
 * volume swells fractionally with each systolic upstroke, which is exactly what
 * intracranial pulsation looks like on a real time-resolved scan.
 */
export function BrainModel({
  clockRef,
  visible = true,
  intensity = 1,
  pulseEnabled = true,
}: BrainModelProps) {
  const groupRef = useRef<THREE.Group>(null);

  const cerebrum = useMemo(() => buildCerebrumGeometry(5), []);
  const cerebellum = useMemo(() => buildCerebellumGeometry(4), []);
  const brainstem = useMemo(() => buildBrainstemGeometry(), []);
  const rimShell = useMemo(
    () => expandAbout(cerebrum, BRAIN.center, 1.012),
    [cerebrum],
  );
  const cerebellumRim = useMemo(
    () => expandAbout(cerebellum, CEREBELLUM.center, 1.02),
    [cerebellum],
  );

  const cortexMaterial = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xa8b6cc),
        emissive: new THREE.Color(0x1b2b46),
        emissiveIntensity: 0.4,
        roughness: 0.5,
        metalness: 0,
        clearcoat: 0.65,
        clearcoatRoughness: 0.22,
        sheen: 1,
        sheenColor: new THREE.Color(0xc98a9a),
        sheenRoughness: 0.7,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
        // Both walls blend, which is what turns a single shell into something
        // that reads as a volume instead of a hollow outline.
        side: THREE.DoubleSide,
      }),
    [],
  );

  const rimMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(0x8fd8ff) },
          uOpacity: { value: 0.5 },
          uPower: { value: 3.4 },
        },
        vertexShader: RIM_VERTEX_SHADER,
        fragmentShader: RIM_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    [],
  );

  useEffect(() => {
    cortexMaterial.opacity = 0.17 * intensity;
    rimMaterial.uniforms.uOpacity.value = 0.5 * intensity;
  }, [intensity, cortexMaterial, rimMaterial]);

  useEffect(
    () => () => {
      cerebrum.dispose();
      cerebellum.dispose();
      brainstem.dispose();
      rimShell.dispose();
      cerebellumRim.dispose();
      cortexMaterial.dispose();
      rimMaterial.dispose();
    },
    [cerebrum, cerebellum, brainstem, rimShell, cerebellumRim, cortexMaterial, rimMaterial],
  );

  useFrame(() => {
    const group = groupRef.current;
    if (!group) return;

    // Intracranial pulsation: ~0.35 % of the volume, in phase with systole.
    const swell = pulseEnabled ? 1 + 0.0035 * arterialPulse(clockRef.current.phase) : 1;
    group.scale.setScalar(swell);
  });

  if (!visible) return null;

  return (
    <group ref={groupRef} name="BrainModel">
      <mesh geometry={cerebrum} material={cortexMaterial} renderOrder={1} raycast={() => null} />
      <mesh geometry={cerebellum} material={cortexMaterial} renderOrder={1} raycast={() => null} />
      <mesh geometry={brainstem} material={cortexMaterial} renderOrder={1} raycast={() => null} />

      <mesh geometry={rimShell} material={rimMaterial} renderOrder={5} raycast={() => null} />
      <mesh geometry={cerebellumRim} material={rimMaterial} renderOrder={5} raycast={() => null} />
    </group>
  );
}
