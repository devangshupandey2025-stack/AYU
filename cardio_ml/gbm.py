import lightgbm as lgb
import numpy as np

from . import config as C
from . import splits

DEMO_COLS = ["age", "gender", "log_time_interval"]
TIME_COL = "log_time_interval"

PARAMS = dict(
    objective="binary",
    n_estimators=2000,
    learning_rate=0.03,
    num_leaves=31,
    min_child_samples=40,
    subsample=0.8,
    subsample_freq=1,
    colsample_bytree=0.8,
    reg_lambda=1.0,
    random_state=C.SEED,
    n_jobs=-1,
    verbose=-1,
)


def oof_predict(X, y, folds, cols=None, scale_pos_weight=None, params=None):
    X = X if cols is None else X[:, cols]
    oof = np.zeros(len(y), dtype=float)
    for _, tr, va in splits.fold_iter(folds):
        p = dict(params or PARAMS)
        if scale_pos_weight:
            p["scale_pos_weight"] = scale_pos_weight
        m = lgb.LGBMClassifier(**p)
        m.fit(
            X[tr], y[tr],
            eval_set=[(X[va], y[va])],
            eval_metric="average_precision",
            callbacks=[lgb.early_stopping(100, verbose=False)],
        )
        oof[va] = m.predict_proba(X[va])[:, 1]
    return oof


def multiclass_oof(X, y, folds, n_class, params=None):
    """Independent one-vs-rest sigmoids; the labels are not mutually exclusive
    (roughly 18% of occlusion cases involve more than one territory)."""
    out = np.zeros((len(y), n_class), dtype=float)
    for c in range(n_class):
        yc = (np.asarray(y) == c).astype(float)
        if yc.sum() < 20:
            continue
        spw = (len(yc) - yc.sum()) / max(yc.sum(), 1)
        out[:, c] = oof_predict(X, yc, folds, scale_pos_weight=spw, params=params)
    return out
