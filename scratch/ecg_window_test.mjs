/**
 * Unit tests for the ECG window assembler.
 *
 * The property under test is the entire reason the assembler exists: a window
 * must never be emitted from batches that are not provably adjacent. A splice
 * across a dropped message looks exactly like a rhythm disturbance to the model,
 * and the resulting alert is indistinguishable from a real one.
 *
 * Run: node --experimental-strip-types scratch/ecg_window_test.mjs
 */

import {
  BATCHES_PER_WINDOW,
  BATCH_SAMPLES,
  WINDOW_SAMPLES,
  stitchWindow,
} from '../worker/ecg/window.ts';

let failures = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const batch = (i, { seq, ts, n = BATCH_SAMPLES } = {}) => ({
  ts: ts ?? 1_000_000 + i * 1000,
  seq: seq === undefined ? i : seq,
  samples: Array.from({ length: n }, (_, k) => (i * BATCH_SAMPLES + k) % 100),
});

const contiguous = () => Array.from({ length: BATCHES_PER_WINDOW }, (_, i) => batch(i));

// 1 — the happy path, with sequence numbers proving contiguity.
{
  const r = stitchWindow(contiguous());
  check('ten contiguous batches emit a window', r.ok === true, r.ok ? '' : r.reason);
  check('window is 2500 samples', r.ok && r.samples.length === WINDOW_SAMPLES);
  check('verifiedBy is seq', r.ok && r.verifiedBy === 'seq', r.ok ? r.verifiedBy : '');
}

// 2 — a dropped message must be refused, not spliced together.
{
  const withGap = contiguous().map((b, i) => (i >= 5 ? { ...b, seq: b.seq + 1 } : b));
  const r = stitchWindow(withGap);
  check('a sequence discontinuity is refused', r.ok === false, r.ok ? 'window was emitted' : r.reason);
}

// 3 — fallback when the firmware sends no sequence number.
{
  const noSeq = contiguous().map((b) => ({ ...b, seq: null }));
  const r = stitchWindow(noSeq);
  check('no-seq contiguous batches emit a window', r.ok === true, r.ok ? '' : r.reason);
  check('verifiedBy is timestamp', r.ok && r.verifiedBy === 'timestamp', r.ok ? r.verifiedBy : '');
}

// 4 — without sequence numbers, jitter is tolerated but a gross span is not.
//     The arrival timestamp is stamped at ingest, so it measures delivery, not
//     capture: a real link produced 3590/2771/1630/-2 ms steps on a good window.
//     A per-step rule rejected all of those, so the rule is now about total span.
{
  const jittery = contiguous().map((b, i) => ({
    ...b,
    seq: null,
    // ~11.5 s across nine steps, which is what the live stream actually looked
    // like: bursty, and still contiguous.
    ts: 1_000_000 + [0, 1630, 1628, 2440, 3288, 4192, 5160, 8750, 11521, 11523][i],
  }));
  const r = stitchWindow(jittery);
  check('a bursty but plausible window is accepted', r.ok === true, r.ok ? '' : r.reason);
  check('verifiedBy is timestamp', r.ok && r.verifiedBy === 'timestamp', r.ok ? r.verifiedBy : '');
}

// 5 — a window spanning far more time than ten one-second batches is refused:
//     that is missing time, not jitter.
{
  const gappy = contiguous().map((b, i) => ({
    ...b,
    seq: null,
    ts: 1_000_000 + (i >= 5 ? i + 8 : i) * 1000, // eight missing batches
  }));
  const r = stitchWindow(gappy);
  check('a grossly long window is refused', r.ok === false, r.ok ? 'window was emitted' : r.reason);
}

// 5 — an incomplete buffer is not a window.
{
  const r = stitchWindow(contiguous().slice(0, BATCHES_PER_WINDOW - 1));
  check('nine batches do not emit', r.ok === false, r.ok ? 'window was emitted' : r.reason);
}

// 6 — a short batch is refused rather than silently shortening the window.
{
  const short = contiguous();
  short[4] = batch(4, { n: 200 });
  const r = stitchWindow(short);
  check('a short batch is refused', r.ok === false, r.ok ? 'window was emitted' : r.reason);
}

// 7 — the samples come out oldest batch first, in order.
{
  const r = stitchWindow(contiguous());
  check(
    'samples are concatenated in order',
    r.ok && r.samples[0] === 0 && r.samples[BATCH_SAMPLES] === (BATCH_SAMPLES % 100),
    r.ok ? `${r.samples[0]}, ${r.samples[BATCH_SAMPLES]}` : '',
  );
}

console.log(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
