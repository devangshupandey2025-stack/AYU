import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import convex_fixtures as FX
from cardio_ml import data, infer
from cardio_ml.convex_client import ConvexClient

MODEL_DIR = C.ROOT / "models"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", default=str(C.CACHE_DIR / "convex_seed.json"))
    args = ap.parse_args()

    man = json.loads(Path(args.seed).read_text(encoding="utf-8"))
    c = ConvexClient(man["url"])
    det = infer.Detector(MODEL_DIR)
    sig, idx = data.load_cache()

    print("=" * 78)
    print("END-TO-END CHECK: Convex -> window reassembly -> model")
    print("=" * 78)
    print(f"convex={man['url']}  lead={man['lead']}  "
          f"batches={man['batches']}x{man['batch_size']}")

    rows_out = []
    for case in man["cases"]:
        print(f"\n{'-' * 78}")
        print(f"[{case['name']}] {case['deviceId']}  record={case['record']}  "
              f"session={case['sessionId']}")

        rows = c.query("ecg:getRecentEcg",
                       {"sessionId": case["sessionId"], "limit": 30})
        print(f"  ecgData rows read back: {len(rows)}")
        counts = np.concatenate([np.asarray(r["samples"], dtype=np.int64) for r in rows])
        print(f"  reassembled window: {counts.shape[0]} samples "
              f"({counts.shape[0] / C.TARGET_FS:.1f}s at {C.TARGET_FS}Hz)")

        digest = FX.digest(counts)
        exact = digest == case["window_sha"]
        print(f"  round-trip integrity: {'EXACT' if exact else 'MISMATCH'} "
              f"({digest} vs {case['window_sha']})")
        assert counts.shape[0] == C.TARGET_SAMPLES, "window length wrong"

        src_i = next(i for i, r in enumerate(idx) if r["file_name"] == case["record"])
        mv_window = FX.window_for(sig, src_i)

        print(f"  ADC counts in Convex: min={counts.min()} max={counts.max()} "
              f"mean={counts.mean():.1f} (device mid-rail {FX.ADC_MID})")
        print(f"  source mV window:     min={mv_window.min():.3f} max={mv_window.max():.3f}")

        from_counts = det.predict(counts.astype(np.float32))
        from_mv = det.predict(mv_window)

        print("\n  model output from Convex ADC counts:")
        for head in ("cnn", "gbm"):
            if head not in from_counts:
                continue
            top = sorted(from_counts[head].items(), key=lambda kv: -kv[1])[:5]
            print(f"    {head:<4} " + "  ".join(f"{k}={v:.3f}" for k, v in top))

        print("\n  gain-invariance (ADC counts vs mV, same record):")
        max_delta = 0.0
        for head in from_counts:
            for k in from_counts[head]:
                d = abs(from_counts[head][k] - from_mv[head][k])
                max_delta = max(max_delta, d)
        print(f"    max |delta| across all heads/labels = {max_delta:.4f}")

        truth = {k: v for k, v in case["ground_truth"].items() if v == 1}
        print(f"\n  ground truth positives: {truth or 'none (all-negative)'}")
        if case["territories"]:
            print(f"  angiographic territory: {case['territories']}")
        for k in truth:
            print(f"    model {k:<10} cnn={from_counts['cnn'][k]:.3f} "
                  f"gbm={from_counts['gbm'][k]:.3f}")

        print("\n  production streaming path (push 250-sample batches with seq):")
        det.assembler.reset()
        emitted = None
        for k, r in enumerate(rows):
            emitted = det.push(np.asarray(r["samples"], dtype=np.float32),
                               seq=k, row={"age": -1, "gender": -1, "time_interval": -1})
        if emitted is None:
            print("    NO WINDOW EMITTED - streaming path broken")
        else:
            agree = abs(emitted["cnn"]["OMI"] - from_counts["cnn"]["OMI"]) < 1e-5
            print(f"    window emitted on batch {len(rows)}: "
                  f"{'yes' if emitted else 'no'}, matches batch path: {agree}")
            assert agree, "streaming and batch paths disagree"

        rows_out.append({
            "name": case["name"], "record": case["record"],
            "exact_roundtrip": exact, "max_delta_vs_mv": max_delta,
            "cnn": from_counts["cnn"], "truth": case["ground_truth"],
        })

    print(f"\n{'=' * 78}")
    print("SUMMARY")
    print("=" * 78)
    print(f"{'case':<12}{'record':<14}{'exact':<8}{'max|d|':<9}"
          f"{'cnn OMI':>9}{'cnn STEMI':>11}{'cnn Paced':>11}")
    for r in rows_out:
        print(f"{r['name']:<12}{r['record']:<14}{str(r['exact_roundtrip']):<8}"
              f"{r['max_delta_vs_mv']:<9.5f}{r['cnn']['OMI']:>9.3f}"
              f"{r['cnn']['STEMI']:>11.3f}{r['cnn']['Paced']:>11.3f}")

    print("\ntruth:")
    for r in rows_out:
        pos = [k for k, v in r["truth"].items() if v == 1]
        print(f"  {r['name']:<12} {pos or 'all-negative'}")

    out_path = C.REPORT_DIR / "convex_check.json"
    out_path.write_text(json.dumps(rows_out, indent=2), encoding="utf-8")
    print(f"\nwrote {out_path}")


if __name__ == "__main__":
    main()
