import argparse
import json
import sys
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
from sklearn.metrics import confusion_matrix, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, features, gbm, metrics, splits

warnings.filterwarnings("ignore")

CLASSES = ["LAD", "LCX", "RCA"]


def build_subset(idx, keep_indices):
    """Single-territory acute-occlusion records: the only clean 3-class target."""
    rows, row_of_index = [], []
    for i in keep_indices:
        r = idx[i]
        if r["split"] != "train":
            continue
        if int(r["has_occlusion"]) != 1 or int(r["n_territories"]) != 1:
            continue
        terr = r["territories"]
        if terr not in CLASSES:
            continue
        rows.append(r)
        row_of_index.append(i)
    return rows, row_of_index


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--leads", nargs="+", default=C.LEAD_NAMES)
    ap.add_argument("--tag", default="territory")
    args = ap.parse_args()

    _, idx = data.load_cache()
    train_idx = [i for i, r in enumerate(idx) if r["split"] == "train"]
    rows, ci = build_subset(idx, train_idx)
    y = np.array([CLASSES.index(r["territories"]) for r in rows])

    print(f"territory subset: n={len(rows)}")
    for c, name in enumerate(CLASSES):
        print(f"  {name}: {int((y == c).sum())}")
    print(f"majority-class baseline: {np.bincount(y, minlength=3).max() / len(y):.3f}")

    blocks = []
    used = []
    for lead in args.leads:
        p = C.CACHE_DIR / f"features_{lead}.npy"
        if not p.exists():
            continue
        F = np.load(p)[ci]
        blocks.append(F)
        used.append(lead)
    if not blocks:
        raise SystemExit("no feature caches for requested leads")
    X = np.concatenate(blocks, axis=1)
    print(f"leads used: {used}  X={X.shape}")

    groups = np.array([r["patient_id"] for r in rows])
    from sklearn.model_selection import StratifiedGroupKFold

    sgkf = StratifiedGroupKFold(n_splits=C.N_FOLDS, shuffle=True, random_state=C.SEED)
    folds = np.full(len(rows), -1, dtype=int)
    for k, (_, va) in enumerate(sgkf.split(np.zeros(len(y)), y, groups)):
        folds[va] = k

    proba = np.zeros((len(rows), 3))
    for k in range(C.N_FOLDS):
        tr, va = np.where(folds != k)[0], np.where(folds == k)[0]
        if len(np.unique(y[tr])) < 3:
            continue
        m = lgb.LGBMClassifier(
            objective="multiclass", num_class=3, n_estimators=1500,
            learning_rate=0.03, num_leaves=15, min_child_samples=20,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
            reg_lambda=1.0, random_state=C.SEED, n_jobs=-1, verbose=-1,
        )
        m.fit(X[tr], y[tr], eval_set=[(X[va], y[va])],
              eval_metric="multi_logloss",
              callbacks=[lgb.early_stopping(80, verbose=False)])
        proba[va] = m.predict_proba(X[va])

    pred = proba.argmax(axis=1)
    cm = confusion_matrix(y, pred, labels=[0, 1, 2])
    bacc = float(np.mean([cm[i, i] / max(cm[i].sum(), 1) for i in range(3)]))
    majority = float(np.bincount(y, minlength=3).max() / len(y))

    print(f"\nbalanced accuracy: {bacc:.3f}   (majority-class baseline {majority:.3f})")
    print("confusion matrix (rows=true LAD/LCX/RCA, cols=pred):")
    print(cm)
    print("\nper-class one-vs-rest AUROC:")
    aurocs = {}
    for c, name in enumerate(CLASSES):
        auc = float(roc_auc_score((y == c).astype(int), proba[:, c]))
        aurocs[name] = auc
        print(f"  {name:<5} {auc:.3f}")

    from scipy.stats import binomtest

    p = binomtest(int(np.trace(cm)), len(y), majority, alternative="greater").pvalue
    print(f"\nvs majority baseline: p={p:.2e}")

    result = {
        "n": len(rows),
        "leads": used,
        "balanced_accuracy": bacc,
        "majority_baseline": majority,
        "auroc_per_class": aurocs,
        "confusion": cm.tolist(),
        "classes": CLASSES,
        "p_vs_baseline": float(p),
    }
    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    name = args.tag + ("_12lead" if len(used) == 12 else f"_{len(used)}lead")
    with open(C.REPORT_DIR / f"{name}.json", "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2)
    np.savez(C.CACHE_DIR / f"territory_proba_{name}.npz", proba=proba, y=y)
    print(f"\nwrote reports/{name}.json")


if __name__ == "__main__":
    main()
