export const SAMPLE_RATE = 250;

/** ~10 seconds of samples kept in the rolling display window. */
export const MAX_WINDOW_SAMPLES = SAMPLE_RATE * 10;

/** Gaussian bump used to shape each P/QRS/T component of the waveform. */
function gaussian(x: number, mu: number, sigma: number): number {
  const d = x - mu;
  return Math.exp(-(d * d) / (2 * sigma * sigma));
}

/**
 * One cardiac cycle as a function of phase in [0, 1).
 * P wave -> Q -> R -> S (QRS complex) -> T wave.
 */
export function ecgWaveform(phase: number): number {
  const p = 0.12 * gaussian(phase, 0.16, 0.024);
  const q = -0.09 * gaussian(phase, 0.28, 0.008);
  const r = 1.0 * gaussian(phase, 0.31, 0.011);
  const s = -0.22 * gaussian(phase, 0.345, 0.012);
  const t = 0.3 * gaussian(phase, 0.46, 0.036);
  return p + q + r + s + t;
}

export function clampBpm(bpm: number): number {
  return Math.min(90, Math.max(60, bpm));
}

export interface EcgGenerator {
  reset: () => void;
  next: (count: number, bpm: number) => number[];
}

/**
 * Stateful generator that advances a continuous cardiac phase and emits
 * `count` samples at SAMPLE_RATE for the given heart rate, with baseline
 * wander and a little noise so the trace doesn't look synthetic.
 */
export function createEcgGenerator(): EcgGenerator {
  let phase = 0;
  let wanderPhase = 0;

  return {
    reset() {
      phase = 0;
      wanderPhase = 0;
    },
    next(count: number, bpm: number): number[] {
      const out = new Array<number>(count);
      const advance = bpm / 60 / SAMPLE_RATE;
      const step = 1 / SAMPLE_RATE;
      for (let i = 0; i < count; i++) {
        phase = (phase + advance) % 1;
        wanderPhase += step;
        const baseline = 0.02 * Math.sin(2 * Math.PI * 0.25 * wanderPhase);
        const noise = (Math.random() - 0.5) * 0.02;
        out[i] = Math.round((ecgWaveform(phase) + baseline + noise) * 10000) / 10000;
      }
      return out;
    },
  };
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}
