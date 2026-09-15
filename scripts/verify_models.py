import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, infer

MODEL_DIR = C.ROOT / "models"


def main():
    print("=" * 70)
    print("ROUND-TRIP VERIFICATION")
    print("=" * 70)

    det = infer.Detector(MODEL_DIR)
    man = det.manifest
    print(f"manifest lead={man['lead']} targets={len(man['targets'])} "
          f"features={len(man['feature_names'])}")
    print(f"signal: {man['signal']['fs_hz']}Hz "
          f"{man['signal']['window_samples']} samples "
          f"= {man['signal']['window_seconds']}s")
    print(f"gbm targets loaded: {len(det.gbm.targets)}")
    print(f"cnn loaded: {det.cnn is not None}")
    assert "log_time_interval" not in man["feature_names"], "time leak in exported features"

    sig, idx = data.load_cache()
    train_rows = [i for i, r in enumerate(idx) if r["split"] == "train"]

    pos = next(i for i in train_rows if int(idx[i]["OMI"]) == 1)
    neg = next(i for i in train_rows if int(idx[i]["OMI"]) == 0)
    li = C.LEAD_NAMES.index(man["lead"])

    print()
    print("-- direct-window predictions --")
    for label, i in (("OMI+ record", pos), ("OMI- record", neg)):
        w = np.asarray(sig[i, :, li], dtype=np.float32)
        r = idx[i]
        out = det.predict(w, row=r)
        head = "cnn" if "cnn" in out else "gbm"
        top = sorted(out[head].items(), key=lambda kv: -kv[1])[:4]
        print(f"  {label} ({r['file_name']}): " +
              "  ".join(f"{k}={v:.3f}" for k, v in top))

    print()
    print("-- MQTT batch simulation (10 x 250-sample messages) --")
    w = np.asarray(sig[pos, :, li], dtype=np.float32)
    det.assembler.reset()
    emitted, windows = 0, 0
    for seq in range(10):
        batch = w[seq * 250:(seq + 1) * 250]
        res = det.push(batch, seq=seq, row=idx[pos])
        windows += 1
        if res is not None:
            emitted += 1
    print(f"  pushed {windows} batches of 250 -> windows emitted: {emitted}")
    assert emitted == 1, f"expected exactly 1 window from 10 batches, got {emitted}"

    det.assembler.reset()
    got = None
    for seq in [0, 1, 2, 5, 6, 7, 8, 9, 10, 11]:
        got = det.push(w[seq * 250:(seq + 1) * 250] if seq < 10 else w[:250],
                       seq=seq, row=idx[pos])
    print(f"  with a dropped message (seq jump 2->5): window emitted = {got is not None} "
          f"(must be False)")
    assert got is None, "assembler spliced across a gap"
    print(f"  gaps detected: {det.assembler.gaps}")
    assert det.assembler.gaps >= 1

    print()
    print("-- output sanity across 50 records --")
    bad = 0
    for i in train_rows[:50]:
        r = det.predict(np.asarray(sig[i, :, li], dtype=np.float32), row=idx[i])
        for head, vals in r.items():
            for k, v in vals.items():
                if not np.isfinite(v) or not (0.0 <= v <= 1.0):
                    print(f"    BAD {idx[i]['file_name']} {head}/{k}={v}")
                    bad += 1
    print(f"  out-of-range or non-finite values: {bad}")
    assert bad == 0

    print()
    print("-- determinism --")
    a = det.predict(np.asarray(sig[pos, :, li], dtype=np.float32), row=idx[pos])
    b = det.predict(np.asarray(sig[pos, :, li], dtype=np.float32), row=idx[pos])
    same = all(abs(a[h][k] - b[h][k]) < 1e-6 for h in a for k in a[h])
    print(f"  repeated inference identical: {same}")
    assert same

    print()
    print("ALL CHECKS PASSED")


if __name__ == "__main__":
    main()
