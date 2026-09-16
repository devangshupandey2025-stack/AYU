import {
  BLOOD_DENSITY_KG_M3,
  STENOSIS_BANDS,
  stenosisBand,
  type StenosisBandId,
} from './reference';

/**
 * Stenosis haemodynamics.
 *
 * A lesion is described by its **diameter reduction** (the NASCET-style number a
 * clinician would quote). Turning that into a resistance needs two terms:
 *
 *  - a **linear** term from Poiseuille, which scales as 1/d⁴ — halving the
 *    diameter multiplies the segment's resistance sixteen-fold;
 *  - a **quadratic** term from convective acceleration and turbulence, which
 *    dominates in severe lesions and is why a critical stenosis can collapse flow
 *    even though Poiseuille alone predicts a modest drop.
 *
 * The absolute orifice calculation is not used directly: a 70 % *angiographic*
 * stenosis is not an abrupt 70 %-area orifice, and modelling it as one predicts a
 * flow collapse that does not happen. Instead the lesion resistance is expressed
 * relative to the bed it feeds, with the exponent kept so the 1/d⁴ behaviour stays
 * visible, and the single coefficient calibrated so the model reproduces the
 * accepted severity bands:
 *
 *   s < 0.50  → under ~10 % flow reduction   (haemodynamically silent at rest)
 *   s = 0.60  → ~20 % reduction
 *   s = 0.70  → ~35 % reduction and a PSV in the 200-300 cm/s range
 *   s = 0.90  → near-collapse
 *
 * These are modelled estimates for a teaching visualisation, not measured
 * clinical values.
 */

/** Calibrated so the severity bands above are reproduced. */
const STENOSIS_RESISTANCE_COEFFICIENT = 0.004;

/** Discharge coefficient for the effective orifice used in the velocity estimate. */
const DISCHARGE_COEFFICIENT = 0.8;

/**
 * What is narrowing the vessel.
 *
 * These are separate diseases with separate mechanisms, and the model keeps them
 * apart rather than calling all of them "blockage": a plaque thickens the intima from
 * inside the wall, an external mass displaces the whole wall from outside, and an
 * occlusion is a lumen that has closed. They narrow the same artery for entirely
 * different reasons, and the geometry that draws them is driven by this value.
 */
export type VesselPathology =
  | 'none'
  | 'atherosclerotic_plaque'
  | 'external_compression'
  | 'occlusion';

export interface StenosisState {
  /** Diameter reduction, 0..1. At 1 the vessel is occluded. */
  diameterReduction: number;
  source: 'manual' | 'inferred';
  confidence?: number;
  /** Mechanism. Defaults to atherosclerosis, the commonest cause of stenosis. */
  pathology?: VesselPathology;
}

/**
 * Extra resistance contributed by a lesion, expressed in the same units as the
 * downstream bed resistance it is normalised against.
 */
export function stenosisResistanceFactor(diameterReduction: number): number {
  const s = Math.min(0.95, Math.max(0, diameterReduction));
  if (s <= 0) return 0;
  // (1 - s)^-4 - 1 is zero at no stenosis and grows as the fourth power of the
  // diameter ratio, mirroring Poiseuille.
  return STENOSIS_RESISTANCE_COEFFICIENT * (Math.pow(1 - s, -4) - 1);
}

/** Remaining lumen area as a fraction of the healthy cross-section. */
export function residualAreaFraction(diameterReduction: number): number {
  const s = Math.min(1, Math.max(0, diameterReduction));
  return Math.pow(1 - s, 2);
}

/**
 * Peak systolic velocity through a lesion, cm/s.
 *
 * `flowMlMin` is the flow the solver actually computed, so a severe lesion
 * correctly shows a high velocity *and* a reduced flow rather than an
 * unphysiological spike.
 */
export function peakSystolicVelocity(
  flowMlMin: number,
  normalDiameterMm: number,
  diameterReduction: number,
): number {
  if (diameterReduction <= 0) return 0;

  const radiusCm = normalDiameterMm / 20;
  const normalAreaCm2 = Math.PI * radiusCm * radiusCm;
  const effectiveAreaCm2 = normalAreaCm2 * residualAreaFraction(diameterReduction) * DISCHARGE_COEFFICIENT;
  if (effectiveAreaCm2 <= 0) return 0;

  // mL/min -> cm³/s is divide by 60; velocity = Q / A.
  return flowMlMin / 60 / effectiveAreaCm2;
}

/** Velocity ratio against the same vessel before the lesion — the Doppler ratio. */
export function velocityRatio(peakVelocity: number, preStenoticVelocity: number): number | null {
  if (preStenoticVelocity <= 0.5) return null;
  return peakVelocity / preStenoticVelocity;
}

/**
 * Reynolds number at a lesion. Above ~2000 the flow is turbulent, which is why
 * bruits are audible and why the quadratic pressure term takes over.
 */
export function reynoldsNumber(velocityCmS: number, diameterMm: number): number {
  const velocity = velocityCmS / 100;
  const diameter = diameterMm / 1000;
  const kinematicViscosity = 0.0035 / BLOOD_DENSITY_KG_M3;
  return (velocity * diameter) / kinematicViscosity;
}

export interface StenosisReading {
  diameterReduction: number;
  band: StenosisBandId;
  bandLabel: string;
  source: 'manual' | 'inferred';
  confidence?: number;
  residualAreaFraction: number;
  /** Fraction of the pre-lesion flow lost downstream of the lesion, 0..1. */
  flowDeficitFraction: number;
  peakSystolicVelocityCmS: number | null;
  velocityRatio: number | null;
  reynolds: number | null;
  turbulent: boolean;
}

export function describeStenosis(
  state: StenosisState | undefined,
  computedFlowMlMin: number,
  normalFlowMlMin: number,
  normalDiameterMm: number,
  preStenoticVelocityCmS: number,
): StenosisReading | null {
  if (!state || state.diameterReduction <= 0) return null;

  const band = stenosisBand(state.diameterReduction);
  const bandLabel = STENOSIS_BANDS.find((entry) => entry.id === band)?.label ?? band;
  const peak =
    state.diameterReduction > 0
      ? peakSystolicVelocity(computedFlowMlMin, normalDiameterMm, state.diameterReduction)
      : null;
  const reynolds = peak !== null ? reynoldsNumber(peak, normalDiameterMm) : null;

  return {
    diameterReduction: state.diameterReduction,
    band,
    bandLabel,
    source: state.source,
    confidence: state.confidence,
    residualAreaFraction: residualAreaFraction(state.diameterReduction),
    flowDeficitFraction: flowDeficit(computedFlowMlMin, normalFlowMlMin),
    peakSystolicVelocityCmS: peak,
    velocityRatio: peak !== null ? velocityRatio(peak, preStenoticVelocityCmS) : null,
    reynolds,
    turbulent: reynolds !== null && reynolds > 2000,
  };
}

/** Flow deficit against the same vessel with no lesion, as a fraction. */
export function flowDeficit(computedFlowMlMin: number, normalFlowMlMin: number): number {
  if (normalFlowMlMin <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - computedFlowMlMin / normalFlowMlMin));
}
