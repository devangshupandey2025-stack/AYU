import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, features, gbm, metrics, splits

warnings.filterwarnings("ignore")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--targets", nargs="+", default=["OMI", "AMI", "STEMI", "VF_VT", "Paced"])
    ap.add_argument("--drop-time", action="store_true", default=True)
    ap.add_argument("--tag", default="lead_sweep")
    args = ap.parse_args()

    _, idx = data.load_cache()
    rows = [r for r in idx if r["split"] == "train"]
    keep = [i for i, r in enumerate(idx) if r["split"] == "train"]
    folds = splits.patient_folds(rows)
    cols = [i for i, c in enumerate(features.FEATURE_ORDER) if c != gbm.TIME_COL]

    table = {}
    for lead in C.LEAD_NAMES:
        path = C.CACHE_DIR / f"features_{lead}.npy"
        if not path.exists():
            print(f"{lead}: features missing, skip")
            continue
        F = np.load(path)[keep]
        table[lead] = {}
        for t in args.targets:
            y = np.array([int(r[t]) for r in rows], dtype=float)
            if y.sum() < 20:
                continue
            spw = (len(y) - y.sum()) / max(y.sum(), 1)
            oof = gbm.oof_predict(F, y, folds, cols=cols, scale_pos_weight=spw)
            r = metrics.evaluate_binary(y, oof, name=f"{lead}:{t}", n_boot=100)
            table[lead][t] = r
            print(f"  {lead:<5}{t:<8} AUPRC={r['auprc']:.3f} AUROC={r['auroc']:.3f} "
                  f"sens@90={r['sens_at_spec90']:.3f}", flush=True)

    print("\n=== AUPRC by lead ===")
    hdr = "lead " + "".join(f"{t:>10}" for t in args.targets)
    print(hdr)
    for lead in C.LEAD_NAMES:
        if lead not in table:
            continue
        cells = []
        for t in args.targets:
            r = table[lead].get(t)
            cells.append(f"{r['auprc']:>10.3f}" if r else f"{'-':>10}")
        print(f"{lead:<5}" + "".join(cells))

    print("\n=== AUROC by lead ===")
    print(hdr)
    for lead in C.LEAD_NAMES:
        if lead not in table:
            continue
        cells = []
        for t in args.targets:
            r = table[lead].get(t)
            cells.append(f"{r['auroc']:>10.3f}" if r else f"{'-':>10}")
        print(f"{lead:<5}" + "".join(cells))

    print("\n=== best lead per target ===")
    for t in args.targets:
        cands = [(table[l][t]["auprc"], l) for l in table if t in table[l]]
        if cands:
            cands.sort(reverse=True)
            print(f"{t:<8} " + "  ".join(f"{l}={v:.3f}" for v, l in cands[:4]))

    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    with open(C.REPORT_DIR / f"{args.tag}.json", "w", encoding="utf-8") as fh:
        json.dump(table, fh, indent=2)
    print(f"\nwrote reports/{args.tag}.json")


if __name__ == "__main__":
    main()
