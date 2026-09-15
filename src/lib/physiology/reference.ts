/**
 * Population reference values for the circulatory model.
 *
 * Every constant here is a published population figure rather than a tuned
 * magic number, so the simulator's output can be sanity-checked against
 * physiology. Sources are noted per group.
 *
 * This is a teaching / visualisation model. It is not a validated haemodynamic
 * solver and it is not a diagnostic device.
 */

/** Resting cardiac output for a healthy adult, mL/min. */
export const RESTING_CARDIAC_OUTPUT_ML_MIN = 5000;

/** Resting heart rate used when no live measurement is available, bpm. */
export const RESTING_HEART_RATE_BPM = 70;

/**
 * Resting stroke volume, mL. CO = HR x SV, so 5000 / 70 ≈ 71 mL.
 */
export const RESTING_STROKE_VOLUME_ML = 71;

/** Plausible bounds so a bad sensor reading cannot drive the model absurdly. */
export const HEART_RATE_BOUNDS_BPM = { min: 30, max: 220 } as const;
export const STROKE_VOLUME_BOUNDS_ML = { min: 30, max: 130 } as const;

/**
 * Mean arterial pressure and the venous return pressure the solver terminates
 * into. Central venous pressure is close enough to zero that the arterial tree
 * carries almost the whole gradient.
 */
export const MEAN_ARTERIAL_PRESSURE_MMHG = 93;
export const CENTRAL_VENOUS_PRESSURE_MMHG = 4;

/** Whole-blood dynamic viscosity, Pa·s (≈ 3.5 cP at 37 °C, haematocrit ~45 %). */
export const BLOOD_VISCOSITY_PA_S = 0.0035;

/** Blood density, kg/m³ — used for the Reynolds/shear estimates. */
export const BLOOD_DENSITY_KG_M3 = 1060;

/**
 * Aortic pulse wave velocity rises with age and stiffening. Carotid-femoral PWV
 * is ~6-8 m/s in young adults; >10 m/s is conventionally treated as abnormal.
 * The model scales PWV with age and lets the measured pulse transit time
 * override it when the hardware supplies one.
 */
export const PULSE_WAVE_VELOCITY_BY_AGE: ReadonlyArray<{ maxAge: number; pwvMS: number }> = [
  { maxAge: 30, pwvMS: 6.2 },
  { maxAge: 40, pwvMS: 7.0 },
  { maxAge: 50, pwvMS: 8.1 },
  { maxAge: 60, pwvMS: 9.4 },
  { maxAge: 70, pwvMS: 10.8 },
  { maxAge: 200, pwvMS: 12.2 },
];

export const ABNORMAL_PWV_MS = 10;

/**
 * Peak systolic velocity ranges measured with Doppler, cm/s. These bound the
 * velocity the solver reports so the numbers stay in a physiological range.
 * Ascending aorta 150-175; distal aorta and iliac 100-150; proximal carotid,
 * brachial and superficial femoral 80-110; intracranial 60-100.
 */
export const PEAK_SYSTOLIC_VELOCITY_CM_S = {
  ascendingAorta: { min: 150, max: 175 },
  distalAorta: { min: 100, max: 150 },
  iliac: { min: 100, max: 150 },
  carotid: { min: 80, max: 110 },
  brachial: { min: 80, max: 110 },
  superficialFemoral: { min: 80, max: 110 },
  intracranial: { min: 60, max: 100 },
} as const;

/**
 * Stenosis grading bands by diameter reduction. Below ~50 % a lesion is
 * haemodynamically silent at rest because the distal bed autoregulates; 50-69 %
 * is moderate; >=70 % is severe and flow-limiting.
 *
 * The resistance consequence follows Poiseuille (R ∝ 1/d⁴): halving the
 * diameter multiplies the segment's resistance 16-fold. In severe stenoses a
 * quadratic turbulence term dominates the pressure-flow relation, so the model
 * carries both a linear and a quadratic term in `stenosis.ts`.
 */
export const STENOSIS_BANDS = [
  { id: 'mild', label: 'Mild', minReduction: 0, maxReduction: 0.5 },
  { id: 'moderate', label: 'Moderate', minReduction: 0.5, maxReduction: 0.7 },
  { id: 'severe', label: 'Severe', minReduction: 0.7, maxReduction: 1 },
] as const;

export type StenosisBandId = (typeof STENOSIS_BANDS)[number]['id'];

export function stenosisBand(diameterReduction: number): StenosisBandId {
  if (diameterReduction >= 0.7) return 'severe';
  if (diameterReduction >= 0.5) return 'moderate';
  return 'mild';
}

/** Look up the age-appropriate aortic pulse wave velocity. */
export function pulseWaveVelocityForAge(ageYears: number): number {
  for (const band of PULSE_WAVE_VELOCITY_BY_AGE) {
    if (ageYears <= band.maxAge) return band.pwvMS;
  }
  return PULSE_WAVE_VELOCITY_BY_AGE[PULSE_WAVE_VELOCITY_BY_AGE.length - 1].pwvMS;
}

/**
 * Rough body-surface-area scaling for cardiac output, Du Bois formula.
 * Used only to size the model for a body smaller or larger than the reference.
 */
export function bodySurfaceAreaM2(heightCm: number, weightKg: number): number {
  return 0.007184 * Math.pow(heightCm, 0.725) * Math.pow(weightKg, 0.425);
}
