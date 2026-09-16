/**
 * Physiology core.
 *
 * Framework-free on purpose: the same solver runs in the browser (so the body
 * view updates instantly as you drag a stenosis) and inside the Cloudflare
 * Worker (so `/api/patients/:id/flow` is authoritative). One implementation, no
 * drift between client and server.
 *
 * Nothing in this directory may import React, three.js or any DOM API.
 */

export {
  RESTING_CARDIAC_OUTPUT_ML_MIN,
  RESTING_HEART_RATE_BPM,
  RESTING_STROKE_VOLUME_ML,
  HEART_RATE_BOUNDS_BPM,
  STROKE_VOLUME_BOUNDS_ML,
  MEAN_ARTERIAL_PRESSURE_MMHG,
  CENTRAL_VENOUS_PRESSURE_MMHG,
  BLOOD_VISCOSITY_PA_S,
  BLOOD_DENSITY_KG_M3,
  PULSE_WAVE_VELOCITY_BY_AGE,
  ABNORMAL_PWV_MS,
  PEAK_SYSTOLIC_VELOCITY_CM_S,
  STENOSIS_BANDS,
  stenosisBand,
  pulseWaveVelocityForAge,
  bodySurfaceAreaM2,
  type StenosisBandId,
} from './reference';

export {
  BODY,
  ORGANS,
  ORGAN_BY_ID,
  organPerfusion,
  TOTAL_TISSUE_MASS_G,
  TOTAL_FLOW_SHARE,
  type OrganDef,
  type OrganShape,
  type Vec3,
} from './organs';

export { VESSELS, VESSEL_COUNT, type VesselDef, type VesselKind } from './vessels';

export { BEDS, TOTAL_BED_SHARE, type BedDef } from './beds';

export {
  stenosisResistanceFactor,
  residualAreaFraction,
  peakSystolicVelocity,
  velocityRatio,
  reynoldsNumber,
  describeStenosis,
  flowDeficit,
  type StenosisState,
  type StenosisReading,
  type VesselPathology,
} from './stenosis';

export {
  getVascularNetwork,
  solveHaemodynamics,
  polylineLength,
  pathToRoot,
  type Point3,
  type ResolvedVessel,
  type VascularNetwork,
  type HaemodynamicInput,
  type HaemodynamicResult,
  type VesselResult,
  type OrganResult,
} from './network';

export {
  inferPerfusion,
  expectedVelocityBand,
  type PerfusionSignals,
  type PerfusionBaseline,
  type TerritoryFinding,
  type ProbeSite,
} from './inference';
