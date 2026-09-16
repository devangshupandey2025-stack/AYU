import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { flowVelocity, wrapPhase, type CardiacClockState } from './cardiac';

/**
 * A vessel reduced to what the flow renderer needs.
 *
 * Structural rather than nominal so the same renderer serves both the twin's
 * arterial tree and the full-body vascular graph, which use different types.
 */
export interface FlowVessel {
  key: string;
  curve: THREE.CatmullRomCurve3;
  /** Proximal and distal radii, in the scene's own units. */
  radius: number;
  radiusEnd: number;
  length: number;
  /** Pulse arrival at the proximal end, ms after the R-peak. */
  onsetMs: number;
  particleCount: number;
  oxygenation: 'oxygenated' | 'deoxygenated' | 'pulmonary';
}

const POLYLINE_SAMPLES = 44;

interface VesselFlowProps {
  vessel: FlowVessel;
  clockRef: React.RefObject<CardiacClockState>;
  particleTexture: THREE.Texture;
  enabled: boolean;
  /** Centreline speed at peak ejection, in scene units per second. */
  peakUnitsPerSecond?: number;
  particleSize?: number;
}

/**
 * The moving column of blood. Particles advance along the vessel's own centreline
 * at a velocity derived from the cardiac cycle, so flow surges during ejection and
 * stalls through the dicrotic notch instead of gliding at a constant rate.
 *
 * Travel is always from the polyline's start to its end. That is flow order by
 * construction — venous centrelines are authored from the capillary bed back to the
 * heart — so no per-vessel direction flag is needed, and the one that used to live
 * here ran venous blood the wrong way.
 */
export function VesselFlow({
  vessel,
  clockRef,
  particleTexture,
  enabled,
  peakUnitsPerSecond = 1.75,
  particleSize = 0.03,
}: VesselFlowProps) {
  const { geometry, positions, state } = useMemo(() => {
    const count = vessel.particleCount;
    const buffer = new Float32Array(count * 3);
    const bufferGeometry = new THREE.BufferGeometry();
    bufferGeometry.setAttribute('position', new THREE.BufferAttribute(buffer, 3));

    const points = vessel.curve.getSpacedPoints(POLYLINE_SAMPLES);

    // A stable perpendicular basis per sample, so particles fill the lumen rather
    // than collapsing onto the centreline.
    const frames: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const rising = new THREE.Vector3(0, 1, 0);
    const fallback = new THREE.Vector3(1, 0, 0);
    for (let i = 0; i <= POLYLINE_SAMPLES; i++) {
      const tangent = points[Math.min(POLYLINE_SAMPLES, i + 1)]
        .clone()
        .sub(points[Math.max(0, i - 1)])
        .normalize();
      const reference = Math.abs(tangent.y) < 0.9 ? rising : fallback;
      const u = new THREE.Vector3().crossVectors(tangent, reference).normalize();
      const v = new THREE.Vector3().crossVectors(tangent, u).normalize();
      frames.push([u, v]);
    }

    const s = new Float32Array(count);
    const angle = new Float32Array(count);
    const radial = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      s[i] = (i + Math.random() * 0.6) / count;
      angle[i] = Math.random() * Math.PI * 2;
      radial[i] = 0.25 + Math.random() * 0.5;
    }

    return {
      geometry: bufferGeometry,
      positions: buffer,
      state: { count, s, angle, radial, points, frames },
    };
  }, [vessel]);

  const material = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: new THREE.Color(
          vessel.oxygenation === 'oxygenated'
            ? 0xffd7dd
            : vessel.oxygenation === 'pulmonary'
              ? 0xc6daff
              : 0xd2e2ff,
        ),
        size: particleSize,
        map: particleTexture,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    [vessel, particleTexture, particleSize],
  );

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useFrame((_state, delta) => {
    const clock = clockRef.current;
    const dt = Math.min(delta, 0.05);
    const localPhase = wrapPhase(clock.phase - vessel.onsetMs / clock.rrMs);
    const velocity = enabled ? flowVelocity(localPhase) : 0;
    const travel =
      (velocity * peakUnitsPerSecond) / Math.max(0.02, vessel.length);

    const { count, s, angle, radial, points, frames } = state;

    for (let i = 0; i < count; i++) {
      s[i] = wrapPhase(s[i] + travel * dt);

      const f = s[i] * POLYLINE_SAMPLES;
      const i0 = Math.min(POLYLINE_SAMPLES, Math.floor(f));
      const i1 = Math.min(POLYLINE_SAMPLES, i0 + 1);
      const frac = f - i0;

      const a = points[i0];
      const b = points[i1];
      const radius = (vessel.radius + (vessel.radiusEnd - vessel.radius) * s[i]) * radial[i];
      const cos = Math.cos(angle[i]);
      const sin = Math.sin(angle[i]);
      const [u, v] = frames[i0];

      positions[i * 3] = a.x + (b.x - a.x) * frac + (u.x * cos + v.x * sin) * radius;
      positions[i * 3 + 1] = a.y + (b.y - a.y) * frac + (u.y * cos + v.y * sin) * radius;
      positions[i * 3 + 2] = a.z + (b.z - a.z) * frac + (u.z * cos + v.z * sin) * radius;
    }

    geometry.attributes.position.needsUpdate = true;
    material.opacity = 0.16 + 0.84 * Math.min(1, Math.max(0, velocity * 1.45));
  });

  return (
    <points
      geometry={geometry}
      material={material}
      renderOrder={4}
      frustumCulled={false}
      raycast={() => null}
    />
  );
}
