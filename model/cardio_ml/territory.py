"""Culprit-territory model.

Trained only on records with a single acute occlusion territory, because the
multi-territory records have no single right answer. This is the head that feeds
the 3D region highlight, and it needs all twelve leads - the anatomy is only
distinguishable because different territories appear in different leads.
"""

import numpy as np

from . import config as C
from . import features

CLASSES = ["LAD", "LCX", "RCA"]


def build_subset(idx):
    rows, cache_idx, y = [], [], []
    for i, r in enumerate(idx):
        if r["split"] != "train":
            continue
        if int(r["has_occlusion"]) != 1 or int(r["n_territories"]) != 1:
            continue
        if r["territories"] not in CLASSES:
            continue
        rows.append(r)
        cache_idx.append(i)
        y.append(CLASSES.index(r["territories"]))
    return rows, np.array(cache_idx, dtype=int), np.array(y, dtype=int)


def feature_names(leads=None):
    leads = leads or C.LEAD_NAMES
    return [f"{lead}:{name}" for lead in leads for name in features.FEATURE_ORDER]


def feature_matrix(cache_idx, leads=None):
    leads = leads or C.LEAD_NAMES
    blocks = []
    for lead in leads:
        path = C.CACHE_DIR / f"features_{lead}.npy"
        if not path.exists():
            raise FileNotFoundError(
                f"missing feature cache for lead {lead}; run scripts/featurize.py"
            )
        blocks.append(np.load(path)[cache_idx])
    return np.concatenate(blocks, axis=1), leads


def feature_vector_from_windows(windows, row=None, fs=None):
    """Runtime path: one window per lead -> the concatenated feature vector.

    `windows` maps lead name -> samples. Leads absent from the mapping are not
    guessed; the returned vector follows `feature_names(leads)` for the leads
    actually supplied, which is why the manifest stores the lead order."""
    fs = fs or C.TARGET_FS
    leads = [l for l in C.LEAD_NAMES if l in windows]
    row = row or {"age": -1, "gender": -1, "time_interval": -1}
    parts = [
        features.extract(np.asarray(windows[l], dtype=np.float64), fs, row)
        for l in leads
    ]
    return np.concatenate(parts).reshape(1, -1), leads


def train(X, y, params=None, seed=None):
    import lightgbm as lgb

    p = {
        "objective": "multiclass",
        "num_class": len(CLASSES),
        "n_estimators": 1500,
        "learning_rate": 0.03,
        "num_leaves": 15,
        "min_child_samples": 20,
        "subsample": 0.8,
        "subsample_freq": 1,
        "colsample_bytree": 0.8,
        "reg_lambda": 1.0,
        "random_state": seed if seed is not None else C.SEED,
        "n_jobs": -1,
        "verbose": -1,
    }
    if params:
        p.update(params)
    m = lgb.LGBMClassifier(**p)
    m.fit(X, y)
    return m
