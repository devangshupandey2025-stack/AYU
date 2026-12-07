/**
 * Cardiac timing shared by the twin's myocardium, arteries and HUD.
 *
 * A phase is the fraction of one cardiac cycle in [0, 1) with 0 at the R-peak
 * (end-diastole, onset of ventricular systole). That origin matches the ECG
 * generator in `src/lib/ecg.ts`, so the HUD trace, the contracting chambers and
 * the arterial pulse wave can never drift apart.
 */

export interface CardiacClockState {
  /** Fraction of the current cycle elapsed. */
  phase: number;
  /** Milliseconds since the most recent R-peak. */
  msIntoBeat: number;
  /** Current interval between consecutive beats. */
  rrMs: number;
  /** Instantaneous heart rate derived from `rrMs`. */
  bpm: number;
  /** Monotonic beat counter, used to detect discrete beats. */
  beatIndex: number;
  /** True while the timing came from a real device R-peak. */
  measured: boolean;
}

export const MS_PER_MINUTE = 60000;
export const MIN_PLAUSIBLE_RR_MS = 250;
export const MAX_PLAUSIBLE_RR_MS = 2000;
export const MIN_PLAUSIBLE_BPM = MS_PER_MINUTE / MAX_PLAUSIBLE_RR_MS;
export const MAX_PLAUSIBLE_BPM = MS_PER_MINUTE / MIN_PLAUSIBLE_RR_MS;

export function wrapPhase(value: number): number {
  return ((value % 1) + 1) % 1;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function bpmToRrMs(bpm: number): number {
  return MS_PER_MINUTE / Math.max(1, bpm);
}

export function rrMsToBpm(rrMs: number): number {
  return MS_PER_MINUTE / Math.max(1, rrMs);
}

/**
 * Use the reported rate when plausible, otherwise derive it from a plausible RR.
 * Invalid values are discarded rather than displayed as measured physiology.
 */
export function normalizeCardiacRate(
  bpm: number | null | undefined,
  rrMs: number | null | undefined,
): { bpm: number | null; rrMs: number | null } {
  const bpmUsable =
    typeof bpm === 'number' &&
    Number.isFinite(bpm) &&
    bpm >= MIN_PLAUSIBLE_BPM &&
    bpm <= MAX_PLAUSIBLE_BPM;
  const rrUsable =
    typeof rrMs === 'number' &&
    Number.isFinite(rrMs) &&
    rrMs >= MIN_PLAUSIBLE_RR_MS &&
    rrMs <= MAX_PLAUSIBLE_RR_MS;

  return {
    bpm: bpmUsable ? bpm : rrUsable ? rrMsToBpm(rrMs) : null,
    rrMs: rrUsable ? rrMs : bpmUsable ? bpmToRrMs(bpm) : null,
  };
}

/** Shift `phase` back by `delayMs` of a cycle, staying in [0, 1). */
export function phaseDelayed(phase: number, delayMs: number, rrMs: number): number {
  return wrapPhase(phase - delayMs / Math.max(1, rrMs));
}

/**
 * Arterial pressure surrogate for one cycle: sharp systolic upstroke, rounded
 * peak, dicrotic notch and a decaying diastolic runoff.
 *
 * `ARTERIAL_PULSE_GLSL` is the exact GLSL twin of this function — the vessel
 * shaders and the CPU-side readouts must agree or the HUD will disagree with
 * what is on screen.
 */
export function arterialPulse(phase: number): number {
  const p = wrapPhase(phase);
  const onset = smoothstep(0, 0.09, p);
  const systole = Math.exp(-Math.pow((p - 0.16) / 0.16, 2));
  const notch = 0.35 * Math.exp(-Math.pow((p - 0.38) / 0.07, 2));
  return clamp(onset * (systole + notch), 0, 1);
}

export const ARTERIAL_PULSE_GLSL = /* glsl */ `
float arterialPulse(float localPhase) {
  float onset = smoothstep(0.0, 0.09, localPhase);
  float systole = exp(-pow((localPhase - 0.16) / 0.16, 2.0));
  float notch = 0.35 * exp(-pow((localPhase - 0.38) / 0.07, 2.0));
  return clamp(onset * (systole + notch), 0.0, 1.0);
}
`;

/** Ventricular contraction envelope — matches the curve `HeartModel` already uses. */
export function systolicContraction(phase: number): number {
  return Math.pow(Math.max(0, Math.sin(wrapPhase(phase) * Math.PI)), 5);
}

/** Forward flow velocity surrogate: systolic ejection with brief early-diastolic reversal. */
export function flowVelocity(phase: number): number {
  const p = wrapPhase(phase);
  const ejection = Math.exp(-Math.pow((p - 0.16) / 0.13, 2));
  const reversal = -0.3 * Math.exp(-Math.pow((p - 0.38) / 0.055, 2));
  return ejection + reversal;
}

/** Short-term variability (successive-difference RMS) over recent RR intervals. */
export function interBeatVariability(rrHistory: readonly number[]): number | null {
  if (rrHistory.length < 4) return null;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < rrHistory.length; i++) {
    const diff = rrHistory[i] - rrHistory[i - 1];
    sum += diff * diff;
    count += 1;
  }
  return Math.sqrt(sum / count);
}
