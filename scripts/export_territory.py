import argparse
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.metrics import confusion_matrix, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, territory as T

MODEL_DIR = C.ROOT / "models"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-conf", type=float, default=0.55,
                    help="suppress the region below this confidence")
    args = ap.parse_args()

    _, idx = data.load_cache()
    rows, ci, y = T.build_subset(idx)
    X, leads = T.feature_matrix(ci)
    names = T.feature_names(leads)

    print(f"territory subset n={len(y)}  leads={len(leads)}  features={X.shape[1]}")
    for c, name in enumerate(T.CLASSES):
        print(f"  {name}: {int((y == c).sum())}")
    majority = float(np.bincount(y, minlength=3).max() / len(y))
    print(f"majority baseline: {majority:.3f}")

    groups = np.array([r["patient_id"] for r in rows])
    sgkf = StratifiedGroupKFold(n_splits=C.N_FOLDS, shuffle=True, random_state=C.SEED)
    folds = np.full(len(y), -1, dtype=int)
    for k, (_, va) in enumerate(sgkf.split(np.zeros(len(y)), y, groups)):
        folds[va] = k

    proba = np.zeros((len(y), 3))
    for k in range(C.N_FOLDS):
        tr, va = np.where(folds != k)[0], np.where(folds == k)[0]
        if len(np.unique(y[tr])) < 3:
            continue
        import lightgbm as lgb
        m = T.train(X[tr], y[tr])
        proba[va] = m.predict_proba(X[va])

    pred = proba.argmax(axis=1)
    cm = confusion_matrix(y, pred, labels=[0, 1, 2])
    bacc = float(np.mean([cm[i, i] / max(cm[i].sum(), 1) for i in range(3)]))
    recall = {T.CLASSES[i]: float(cm[i, i] / max(cm[i].sum(), 1)) for i in range(3)}
    auroc = {T.CLASSES[i]: float(roc_auc_score((y == i).astype(int), proba[:, i]))
             for i in range(3)}

    conf = proba.max(axis=1) / proba.sum(axis=1)
    covered = conf >= args.min_conf
    acc_covered = float((pred[covered] == y[covered]).mean()) if covered.any() else 0.0

    print(f"\nout-of-fold balanced accuracy: {bacc:.3f}  (majority {majority:.3f})")
    print("per-class recall:", {k: round(v, 3) for k, v in recall.items()})
    print("per-class AUROC :", {k: round(v, 3) for k, v in auroc.items()})
    print(f"\nat confidence >= {args.min_conf}: covers {covered.mean() * 100:.1f}% of cases, "
          f"accuracy on covered = {acc_covered:.3f}")

    print("\nconfusion (rows true LAD/LCX/RCA):")
    for r in cm:
        print("  " + "  ".join(f"{v:>5}" for v in r))

    final = T.train(X, y)
    (MODEL_DIR / "territory").mkdir(parents=True, exist_ok=True)
    rel = "territory/territory.txt"
    final.booster_.save_model(str(MODEL_DIR / rel))
    print(f"\nsaved models/{rel}")

    path = MODEL_DIR / "manifest.json"
    man = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    man["territory"] = {
        "file": rel,
        "leads": leads,
        "classes": T.CLASSES,
        "feature_names": names,
        "min_confidence": args.min_conf,
        "cv": {
            "n": int(len(y)),
            "balanced_accuracy": bacc,
            "majority_baseline": majority,
            "recall": recall,
            "auroc": auroc,
            "coverage_at_min_conf": float(covered.mean()),
            "accuracy_at_min_conf": acc_covered,
        },
    }
    path.write_text(json.dumps(man, indent=2), encoding="utf-8")
    print(f"updated models/manifest.json (territory block)")

    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    (C.REPORT_DIR / "territory_export.json").write_text(
        json.dumps(man["territory"], indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
