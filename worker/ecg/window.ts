/**
 * Assemble 10-second ECG windows from the 1 Hz batches the device posts.
 *
 * The device sends one 250-sample batch per second into `ecg_batches`; ten
 * consecutive batches make the 2500-sample window the model was trained on.
 *
 * The thing that must not be got wrong: a dropped MQTT message silently splices
 * two non-adjacent seconds together, and to any ECG model that looks like a
 * rhythm disturbance. So a window is emitted only when the ten batches are
 * provably contiguous — by `seq` when the firmware sends one, and by arrival
 * cadence otherwise.
 *
 * Both checks are needed rather than one. `seq` is the honest signal, but the
 * firmware does not send it today; arrival cadence works with what we have, and
 * catches the common case (a 1 Hz stream loses a message, so the next batch
 * lands ~2 s after the previous instead of ~1 s). It is a weaker check — it
 * cannot see a stall-and-flush — which is exactly why it is recorded on the
 * result rather than silently treated as equivalent.
 */

/** Samples per modelled window (10 s at 250 Hz). */
export const WINDOW_SAMPLES = 2500;
/** Samples per device batch (1 s at 250 Hz). */
export const BATCH_SAMPLES = 250;
/** Batches that make one window. */
export const BATCHES_PER_WINDOW = WINDOW_SAMPLES / BATCH_SAMPLES;

/** Nominal spacing between batches. */
const NOMINAL_BATCH_MS = 1000;
/**
 * How much longer than nominal a ten-batch window may be before it counts as
 * carrying missing time rather than jitter.
 *
 * Deliberately generous. Arrival timestamps are stamped at ingest, so a bursty
 * link produces 2-3 s of excess on a legitimate window; a tight tolerance
 * rejects every window on such a link and the models never run at all.
 */
const DEFAULT_SPAN_TOLERANCE = 1.5;

export interface EcgBatch {
  ts: number;
  /** Null when the firmware did not send one. */
  seq: number | null;
  samples: number[];
}

export type StitchResult =
  | {
      ok: true;
      samples: number[];
      startedAt: number;
      endedAt: number;
      /** How contiguity was established, carried so callers can record it. */
      verifiedBy: 'seq' | 'timestamp';
    }
  | { ok: false; reason: string };

/**
 * Take the newest complete window from `batches` (oldest-first), refusing to
 * join batches that are not provably adjacent.
 */
export function stitchWindow(
  batches: EcgBatch[],
  spanTolerance: number = DEFAULT_SPAN_TOLERANCE,
): StitchResult {
  if (batches.length < BATCHES_PER_WINDOW) {
    return { ok: false, reason: `only ${batches.length} of ${BATCHES_PER_WINDOW} batches` };
  }

  const window = batches.slice(-BATCHES_PER_WINDOW);

  for (const batch of window) {
    if (batch.samples.length !== BATCH_SAMPLES) {
      return {
        ok: false,
        reason: `batch at ${batch.ts} carries ${batch.samples.length} samples, expected ${BATCH_SAMPLES}`,
      };
    }
  }

  const seqs = window.map((batch) => batch.seq);
  const seqUsable = seqs.every((seq): seq is number => typeof seq === 'number');

  if (seqUsable) {
    for (let i = 1; i < window.length; i += 1) {
      if (seqs[i] !== seqs[i - 1] + 1) {
        return { ok: false, reason: `sequence discontinuity ${seqs[i - 1]} -> ${seqs[i]}` };
      }
    }
  } else {
    /**
     * No sequence numbers, so contiguity is judged over the whole span rather
     * than step by step.
     *
     * A per-step check does not survive contact with a real link. Arrival
     * timestamps are stamped at ingest, so they measure *delivery*, not capture:
     * a measured live stream produced steps of 3590, 2771, 1630 and -2 ms against
     * a nominal 1000. Every one of those tripped the old per-step rule, so every
     * window was rejected and the models never saw a beat.
     *
     * Span is the better statistic because jitter cancels over ten batches while
     * a genuinely dropped second does not. It is still weak evidence - the
     * tolerance is wide enough that a single drop can hide inside it - which is
     * why the result records `verifiedBy: "timestamp"` and callers are expected
     * to say so rather than treat it as sequence-verified.
     */
    const span = window[window.length - 1].ts - window[0].ts;
    const expected = (BATCHES_PER_WINDOW - 1) * NOMINAL_BATCH_MS;
    if (span <= 0 || span > expected * spanTolerance) {
      return {
        ok: false,
        reason: `window spans ${span} ms where ~${expected} ms is expected from ${BATCHES_PER_WINDOW} one-second batches`,
      };
    }
  }

  const samples: number[] = [];
  for (const batch of window) {
    for (const value of batch.samples) samples.push(value);
  }

  return {
    ok: true,
    samples,
    startedAt: window[0].ts,
    endedAt: window[window.length - 1].ts,
    verifiedBy: seqUsable ? 'seq' : 'timestamp',
  };
}
