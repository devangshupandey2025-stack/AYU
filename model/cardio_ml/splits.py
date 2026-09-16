import numpy as np
from sklearn.model_selection import StratifiedGroupKFold

from . import config as C


def patient_folds(rows, y=None, n_splits=None, seed=None):
    """Patient-grouped, label-stratified folds.

    855 train patients contribute more than one record, so folds are grouped by
    patient - otherwise the same heart appears in train and validation and the
    scores are meaningless."""
    n_splits = n_splits or C.N_FOLDS
    seed = seed if seed is not None else C.SEED
    groups = np.array([r["patient_id"] for r in rows])
    if y is None:
        y = np.array([int(r[C.PRIMARY_TARGET]) for r in rows])
    y = np.asarray(y).ravel()
    sgkf = StratifiedGroupKFold(n_splits=n_splits, shuffle=True, random_state=seed)
    folds = np.full(len(rows), -1, dtype=int)
    for k, (_, va) in enumerate(sgkf.split(np.zeros(len(y)), y, groups)):
        folds[va] = k
    return folds


def fold_iter(folds, n_splits=None):
    n_splits = n_splits or int(folds.max()) + 1
    for k in range(n_splits):
        yield k, np.where(folds != k)[0], np.where(folds == k)[0]
