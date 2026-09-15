import * as THREE from 'three';
import { ARTERIAL_PULSE_GLSL } from './cardiac';

/**
 * Arterial shading
 * ----------------
 * Every vessel vertex carries its own pulse delay (`aDelayMs`), so a single
 * shared material can drive the whole merge-able vascular tree: the systolic
 * wavefront arrives at the aorta and at the circle of Willis at different times,
 * exactly as it does in the body, without one uniform per vessel.
 *
 * `aDelayMs` is baked as `onsetMs + u * travelMs`, where `u` is the arc-length
 * parameter along the tube. Because consecutive rings hold progressively larger
 * delays, the pressure band sweeps along the vessel on its own.
 */

export interface ArterialUniforms {
  uPhase: { value: number };
  uRrMs: { value: number };
  uExpansion: { value: number };
  uGlowStrength: { value: number };
}

export function createArterialUniforms(): ArterialUniforms {
  return {
    uPhase: { value: 0 },
    uRrMs: { value: 800 },
    uExpansion: { value: 1 },
    uGlowStrength: { value: 0.6 },
  };
}

const PULSE_VERTEX_PARS = /* glsl */ `
attribute float aDelayMs;
attribute float aPulseAmp;
uniform float uPhase;
uniform float uRrMs;
uniform float uExpansion;
varying float vPulse;
${ARTERIAL_PULSE_GLSL}
float vesselPulse() {
  float localPhase = fract(uPhase - aDelayMs / uRrMs + 1.0);
  return arterialPulse(localPhase);
}
`;

/** Radial expansion of the vessel wall as the pressure wave passes. */
const WALL_DISPLACE_GLSL = /* glsl */ `
#include <begin_vertex>
vPulse = vesselPulse();
transformed += objectNormal * (aPulseAmp * uExpansion * vPulse);
`;

export interface WallMaterialOptions {
  color: THREE.ColorRepresentation;
  glow: THREE.ColorRepresentation;
  opacity: number;
  roughness?: number;
}

/**
 * Tunica media stand-in: a glossy physical surface that visibly distends with
 * each systolic upstroke and blooms along the wavefront.
 */
export function createArterialWallMaterial(
  uniforms: ArterialUniforms,
  options: WallMaterialOptions,
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(options.color),
    roughness: options.roughness ?? 0.44,
    metalness: 0,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
    sheen: 0.7,
    sheenColor: new THREE.Color(options.glow),
    sheenRoughness: 0.55,
    transparent: true,
    opacity: options.opacity,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  const glowUniform = { value: new THREE.Color(options.glow) };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPhase = uniforms.uPhase;
    shader.uniforms.uRrMs = uniforms.uRrMs;
    shader.uniforms.uExpansion = uniforms.uExpansion;
    shader.uniforms.uGlowStrength = uniforms.uGlowStrength;
    shader.uniforms.uGlowColor = glowUniform;

    shader.vertexShader = `${PULSE_VERTEX_PARS}\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      WALL_DISPLACE_GLSL,
    );

    shader.fragmentShader = /* glsl */ `
uniform vec3 uGlowColor;
uniform float uGlowStrength;
varying float vPulse;
${shader.fragmentShader}
`.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += uGlowColor * (0.1 + uGlowStrength * vPulse);
`,
    );
  };

  return material;
}

/** The luminous column of blood inside the vessel. */
export function createArterialLumenMaterial(
  uniforms: ArterialUniforms,
  options: { core: THREE.ColorRepresentation; glow: THREE.ColorRepresentation; strength: number },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPhase: uniforms.uPhase,
      uRrMs: uniforms.uRrMs,
      uExpansion: uniforms.uExpansion,
      uStrength: { value: options.strength },
      uCore: { value: new THREE.Color(options.core) },
      uGlow: { value: new THREE.Color(options.glow) },
    },
    vertexShader: /* glsl */ `
attribute float aDelayMs;
attribute float aPulseAmp;
attribute float aLong;
uniform float uPhase;
uniform float uRrMs;
uniform float uExpansion;
varying float vPulse;
varying float vLong;
${ARTERIAL_PULSE_GLSL}
void main() {
  float localPhase = fract(uPhase - aDelayMs / uRrMs + 1.0);
  vPulse = arterialPulse(localPhase);
  vLong = aLong;
  vec3 transformed = position + normal * (aPulseAmp * 0.92 * uExpansion * vPulse);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`,
    fragmentShader: /* glsl */ `
uniform vec3 uCore;
uniform vec3 uGlow;
uniform float uStrength;
varying float vPulse;
varying float vLong;
void main() {
  // Flow is brighter and faster where the vessel is wide, i.e. proximally.
  float proximal = mix(1.0, 0.42, clamp(vLong, 0.0, 1.0));
  float intensity = (0.16 + 1.05 * vPulse) * proximal;
  vec3 color = mix(uCore, uGlow, clamp(vPulse * 1.35, 0.0, 1.0));
  gl_FragColor = vec4(color * uStrength, clamp(intensity, 0.0, 1.0));
}
`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}
