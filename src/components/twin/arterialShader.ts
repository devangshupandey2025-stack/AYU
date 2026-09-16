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
 *
 * Two separate ideas are animated, and conflating them is what makes a vessel
 * look like a neon tube:
 *
 *   The pressure wave (`uPhase`, from the cardiac clock) is a *standing* wave in
 *   time — the wall distends and brightens as it passes, and every point on a
 *   vessel is lit at once, delayed only by its arrival time.
 *
 *   The blood column (`uFlowPhase`) is *travelling*. Packets of blood advance
 *   along the vessel at the instantaneous flow velocity, so they surge during
 *   systolic ejection and stall — briefly reversing, as they really do in the
 *   aorta's early diastole — between beats.
 *
 * A steady glow has neither, which is why it reads as a glowing pipe rather than
 * as blood moving through one.
 */

export interface ArterialUniforms {
  uPhase: { value: number };
  uRrMs: { value: number };
  uExpansion: { value: number };
  uGlowStrength: { value: number };
  /** Accumulated flow phase, in band-lengths. Advanced by the instantaneous flow rate. */
  uFlowPhase: { value: number };
  /** Instantaneous |flow velocity|, 0..~1.4, used to brighten a moving column. */
  uFlowSpeed: { value: number };
}

export function createArterialUniforms(): ArterialUniforms {
  return {
    uPhase: { value: 0 },
    uRrMs: { value: 800 },
    uExpansion: { value: 1 },
    uGlowStrength: { value: 0.3 },
    uFlowPhase: { value: 0 },
    uFlowSpeed: { value: 0 },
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
 * each systolic upstroke and catches the light along the wavefront.
 *
 * The emissive term is deliberately pulse-only. A constant emissive floor (the
 * old `0.1 +`) lit every vessel permanently, which is what turned the tree into
 * a uniform glow; here the wall is lit tissue that flashes as the wave passes.
 */
export function createArterialWallMaterial(
  uniforms: ArterialUniforms,
  options: WallMaterialOptions,
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(options.color),
    roughness: options.roughness ?? 0.52,
    metalness: 0,
    clearcoat: 0.32,
    clearcoatRoughness: 0.4,
    sheen: 0.5,
    sheenColor: new THREE.Color(options.glow),
    sheenRoughness: 0.6,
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
// A trace floor keeps the tree readable in a dark scene without glowing; the
// pulse does the rest.
totalEmissiveRadiance += uGlowColor * (0.035 + uGlowStrength * vPulse);
`,
    );
  };

  return material;
}

export interface LumenOptions {
  /** Colour of still blood. */
  core: THREE.ColorRepresentation;
  /** Colour of the leading edge of a packet. */
  glow: THREE.ColorRepresentation;
  strength: number;
  /** How many packets are visible along a vessel's length. */
  bands?: number;
  /** Brightness between packets — the vessel's resting fill. */
  base?: number;
  /** How strongly the systolic wave brightens a packet. Veins are barely pulsatile. */
  pulseAmount?: number;
  /**
   * Set when the vessel's heart end is the *far* end of its polyline.
   *
   * Vessels are authored in flow order, so blood always travels from `vLong = 0` to
   * `vLong = 1` — arteries and veins alike, because a vein's polyline starts at the
   * capillary bed. What differs is which end is proximal, and only the fill gradient
   * needs that.
   *
   * This replaced a `reverse` flag that flipped the *travel* direction as well. Since
   * venous geometry is already authored travelling toward the heart, that flag sent
   * every vein's blood the wrong way and brightened its distal end. One boolean, two
   * jobs, both done backwards.
   */
  heartAtFarEnd?: boolean;
}

/**
 * The column of blood inside the vessel.
 *
 * Modelled as discrete packets rather than a continuous tint: a packet has a soft
 * leading edge and a sharper trailing edge, which is what makes the eye read
 * *movement* along the tube. Packet position is offset by the vessel's own pulse
 * arrival time, so blood reaches the hand after it reaches the shoulder, and the
 * packet's travel rate is the instantaneous flow velocity — the column surges in
 * systole and settles between beats.
 */
export function createArterialLumenMaterial(
  uniforms: ArterialUniforms,
  options: LumenOptions,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPhase: uniforms.uPhase,
      uRrMs: uniforms.uRrMs,
      uExpansion: uniforms.uExpansion,
      uFlowPhase: uniforms.uFlowPhase,
      uFlowSpeed: uniforms.uFlowSpeed,
      uStrength: { value: options.strength },
      uCore: { value: new THREE.Color(options.core) },
      uGlow: { value: new THREE.Color(options.glow) },
      uBands: { value: options.bands ?? 3.0 },
      uBase: { value: options.base ?? 0.06 },
      uPulseAmount: { value: options.pulseAmount ?? 1.0 },
      uHeartAtFar: { value: options.heartAtFarEnd ? 1 : 0 },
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
varying float vArrival;
${ARTERIAL_PULSE_GLSL}
void main() {
  float localPhase = fract(uPhase - aDelayMs / uRrMs + 1.0);
  vPulse = arterialPulse(localPhase);
  vLong = aLong;
  // Where this vertex sits within the cardiac cycle, 0..1 — the same delay the
  // pressure wave uses, reused to stagger the arrival of the blood packets.
  vArrival = aDelayMs / uRrMs;
  vec3 transformed = position + normal * (aPulseAmp * 0.92 * uExpansion * vPulse);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`,
    fragmentShader: /* glsl */ `
uniform vec3 uCore;
uniform vec3 uGlow;
uniform float uStrength;
uniform float uFlowPhase;
uniform float uFlowSpeed;
uniform float uBands;
uniform float uBase;
uniform float uPulseAmount;
uniform float uHeartAtFar;
varying float vPulse;
varying float vLong;
varying float vArrival;

void main() {
  // Packets always advance from vLong 0 to 1: that is flow order, for veins too.
  // uHeartAtFar only decides which end the column should look fullest at.
  float travel = vLong * uBands - (uFlowPhase - vArrival);
  float band = fract(travel);

  // A bolus: soft leading edge, brisk trailing edge. A plain sine here reads as
  // a scrolling texture; the asymmetry is what reads as discrete blood.
  float streak = smoothstep(0.0, 0.26, band) * (1.0 - smoothstep(0.38, 0.90, band));

  // Packets brighten as the pressure wave passes, and more when flow is fast.
  float moving = streak * (0.40 + 0.80 * uPulseAmount * vPulse);
  float intensity = uBase + moving * mix(0.50, 1.25, clamp(uFlowSpeed, 0.0, 1.0));

  // The column is fullest at the heart end and thins toward the periphery. For a
  // vein that is the far end of the polyline, so the gradient flips.
  float fromHeart = uHeartAtFar > 0.5 ? 1.0 - vLong : vLong;
  float proximal = mix(1.0, 0.58, clamp(fromHeart, 0.0, 1.0));

  vec3 color = mix(uCore, uGlow, clamp(streak * 1.45, 0.0, 1.0));
  gl_FragColor = vec4(color * uStrength, clamp(intensity * proximal, 0.0, 1.0));
}
`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}
