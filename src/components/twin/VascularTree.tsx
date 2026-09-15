import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { buildVasculature } from './anatomy';
import { buildVascularGeometry, disposeVascularGeometry } from './vascularGeometry';
import {
  createArterialLumenMaterial,
  createArterialUniforms,
  createArterialWallMaterial,
} from './arterialShader';
import { VesselFlow } from './VesselFlow';
import { createCircleParticleTexture } from '../heart/HeartNetworkGenerator';
import type { CardiacClockState } from './cardiac';

interface VascularTreeProps {
  clockRef: React.RefObject<CardiacClockState>;
  visible?: boolean;
  showFlow?: boolean;
  pulseEnabled?: boolean;
}

/**
 * The complete arterial system: aorta and arch branches, the cervical carotids
 * and vertebrals, and the circle of Willis with its cerebral branches.
 *
 * The whole tree renders as four draw calls. Per-vessel timing rides on baked
 * vertex attributes, so a single material covers every vessel while the pressure
 * wave still reaches the cerebral arteries ~140 ms after it leaves the heart.
 */
export function VascularTree({
  clockRef,
  visible = true,
  showFlow = true,
  pulseEnabled = true,
}: VascularTreeProps) {
  const vessels = useMemo(() => buildVasculature(), []);
  const geometry = useMemo(() => buildVascularGeometry(vessels), [vessels]);
  const uniforms = useMemo(() => createArterialUniforms(), []);
  const particleTexture = useMemo(() => createCircleParticleTexture(32), []);

  const materials = useMemo(
    () => ({
      oxygenatedWall: createArterialWallMaterial(uniforms, {
        color: 0x6d1020,
        glow: 0xff3555,
        opacity: 0.94,
      }),
      oxygenatedLumen: createArterialLumenMaterial(uniforms, {
        core: 0xff2f55,
        glow: 0xffc9d2,
        strength: 0.9,
      }),
      deoxygenatedWall: createArterialWallMaterial(uniforms, {
        color: 0x1c2554,
        glow: 0x4d7cff,
        opacity: 0.95,
      }),
      deoxygenatedLumen: createArterialLumenMaterial(uniforms, {
        core: 0x3f6bff,
        glow: 0xc4d8ff,
        strength: 0.82,
      }),
    }),
    [uniforms],
  );

  useEffect(
    () => () => {
      disposeVascularGeometry(geometry);
      materials.oxygenatedWall.dispose();
      materials.oxygenatedLumen.dispose();
      materials.deoxygenatedWall.dispose();
      materials.deoxygenatedLumen.dispose();
      particleTexture.dispose();
    },
    [geometry, materials, particleTexture],
  );

  useFrame(() => {
    const clock = clockRef.current;
    uniforms.uPhase.value = clock.phase;
    uniforms.uRrMs.value = clock.rrMs;
    uniforms.uExpansion.value = pulseEnabled ? 1 : 0;
    uniforms.uGlowStrength.value = pulseEnabled ? 0.62 : 0.24;
  });

  const flowVessels = useMemo(() => vessels.filter((v) => v.particleCount > 0), [vessels]);

  if (!visible) return null;

  return (
    <group name="VascularTree">
      {geometry.oxygenated && (
        <group name="SystemicArteries">
          <mesh
            geometry={geometry.oxygenated.wall}
            material={materials.oxygenatedWall}
            renderOrder={2}
            raycast={() => null}
          />
          <mesh
            geometry={geometry.oxygenated.lumen}
            material={materials.oxygenatedLumen}
            renderOrder={3}
            raycast={() => null}
          />
        </group>
      )}

      {geometry.deoxygenated && (
        <group name="PulmonaryArteries">
          <mesh
            geometry={geometry.deoxygenated.wall}
            material={materials.deoxygenatedWall}
            renderOrder={2}
            raycast={() => null}
          />
          <mesh
            geometry={geometry.deoxygenated.lumen}
            material={materials.deoxygenatedLumen}
            renderOrder={3}
            raycast={() => null}
          />
        </group>
      )}

      {showFlow &&
        flowVessels.map((vessel) => (
          <VesselFlow
            key={vessel.key}
            vessel={vessel}
            clockRef={clockRef}
            particleTexture={particleTexture}
            enabled={pulseEnabled}
          />
        ))}
    </group>
  );
}
