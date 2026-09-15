import argparse
import json
import sys
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, features, gbm, metrics, splits

warnings.filterwarnings("ignore")

PARAMS = gbm.PARAMS
DEMO_COLS = gbm.DEMO_COLS
TIME_COL = gbm.TIME_COL

VARIANTS = {
    "full": [],
    "no_time": [TIME_COL],
    "no_demographics": DEMO_COLS,
    "ecg_only": DEMO_COLS,
    "demographics_only": None,
}


def variant_columns(name, all_cols):
    drop = VARIANTS[name]
    if drop is None:
        return [all_cols.index(c) for c in DEMO_COLS]
    return [i for i, c in enumerate(all_cols) if c not in drop]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lead", default=C.DEFAULT_LEAD)
    ap.add_argument("--targets", nargs="+", default=C.TARGETS)
    ap.add_argument("--variants", nargs="+", default=["full", "no_time", "ecg_only", "demographics_only"])
    ap.add_argument("--tag", default=None)
    args = ap.parse_args()

    _, idx = data.load_cache()
    F = np.load(C.CACHE_DIR / f"features_{args.lead}.npy")
    if F.shape[0] != len(idx):
        raise SystemExit("feature cache row mismatch")

    keep = np.array([i for i, r in enumerate(idx) if r["split"] == "train"])
    F = F[keep]
    rows = [idx[i] for i in keep]
    folds = splits.patient_folds(rows)

    print(f"lead={args.lead}  records={len(rows)}  features={F.shape[1]}")
    print(f"{'target':<10}{'variant':<20}{'AUPRC':>8}{'AUROC':>8}{'sens@90':>9}{'base':>8}")
    print("-" * 63)

    results = {}
    oof_store = {}
    for t in args.targets:
        y = np.array([int(r[t]) for r in rows], dtype=float)
        pos = int(y.sum())
        if pos < 20:
            print(f"{t:<10}(skipped: {pos} positives)")
            continue
        spw = (len(y) - pos) / max(pos, 1)
        for v in args.variants:
            cols = variant_columns(v, features.FEATURE_ORDER)
            oof = gbm.oof_predict(F, y, folds, cols=cols, scale_pos_weight=spw)
            r = metrics.evaluate_binary(y, oof, name=f"{t}:{v}", n_boot=200)
            results[f"{t}:{v}"] = r
            oof_store[f"{t}:{v}"] = oof
            print(f"{t:<10}{v:<20}{r['auprc']:>8.3f}{r['auroc']:>8.3f}"
                  f"{r['sens_at_spec90']:>9.3f}{r['baseline_auprc']:>8.3f}", flush=True)

    tag = args.tag or f"gbm_{args.lead}"
    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    with open(C.REPORT_DIR / f"{tag}.json", "w", encoding="utf-8") as fh:
        json.dump({"lead": args.lead, "results": results}, fh, indent=2)
    np.savez(C.CACHE_DIR / f"oof_{tag}.npz", **oof_store)

    yp = np.array([int(r[C.PRIMARY_TARGET]) for r in rows], dtype=float)
    spw = (len(yp) - yp.sum()) / max(yp.sum(), 1)
    m = lgb.LGBMClassifier(**PARAMS, scale_pos_weight=spw)
    m.fit(F, yp)
    imp = sorted(zip(features.FEATURE_ORDER, m.feature_importances_), key=lambda kv: -kv[1])
    print(f"\ntop features for {C.PRIMARY_TARGET}:")
    for name, val in imp[:12]:
        print(f"  {name:<20} {val}")
    print(f"\nwrote reports/{tag}.json")


if __name__ == "__main__":
    main()
