import argparse
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, features


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--leads", nargs="+", default=[C.DEFAULT_LEAD])
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    for lead in args.leads:
        if lead not in C.LEAD_NAMES:
            raise SystemExit(f"unknown lead {lead}")

    sig, idx = data.load_cache()
    n = len(idx) if not args.limit else min(args.limit, len(idx))
    li = [C.LEAD_NAMES.index(l) for l in args.leads]

    for lead in args.leads:
        path = C.CACHE_DIR / f"features_{lead}.npy"
        if path.exists() and not args.force:
            print(f"{lead}: already cached ({path.name})")

    out = {}
    for lead, k in zip(args.leads, li):
        path = C.CACHE_DIR / f"features_{lead}.npy"
        if not (path.exists() and not args.force):
            out[lead] = np.zeros((n, len(features.FEATURE_ORDER)), dtype=np.float32)

    if not out:
        return

    t0 = time.time()
    for i in range(n):
        rec = np.asarray(sig[i], dtype=np.float32)
        row = idx[i]
        for lead, k in zip(args.leads, li):
            if lead not in out:
                continue
            arr = rec[:, k]
            med = np.median(arr)
            iqr = np.percentile(arr, 75) - np.percentile(arr, 25)
            arr = (arr - med) / (iqr if iqr > 1e-6 else 1.0)
            out[lead][i] = features.extract(arr, C.TARGET_FS, row)
        if (i + 1) % 500 == 0:
            el = time.time() - t0
            print(f"  {i+1}/{n}  {el:.0f}s  ({el/(i+1)*1000:.1f} ms/record)", flush=True)

    for lead, arr in out.items():
        path = C.CACHE_DIR / f"features_{lead}.npy"
        np.save(path, arr)
        print(f"wrote {path.name} {arr.shape} in {time.time()-t0:.0f}s")
        finite = np.isfinite(arr).all()
        print(f"  all-finite={finite}  nonzero-cols={int((np.abs(arr).sum(0) > 0).sum())}/{arr.shape[1]}")


if __name__ == "__main__":
    main()
