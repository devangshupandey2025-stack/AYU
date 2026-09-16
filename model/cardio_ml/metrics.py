import numpy as np
from sklearn.metrics import (
    average_precision_score,
    balanced_accuracy_score,
    confusion_matrix,
    roc_auc_score,
)


def sensitivity_at_specificity(y, p, target_spec=0.90):
    y = np.asarray(y).ravel()
    p = np.asarray(p).ravel()
    neg = p[y == 0]
    pos = p[y == 1]
    if neg.size == 0 or pos.size == 0:
        return float("nan"), float("nan")
    thr = np.quantile(neg, target_spec)
    sens = float((pos >= thr).mean())
    spec = float((neg < thr).mean())
    return sens, spec


def pr_curve_points(y, p, n=200):
    y = np.asarray(y).ravel()
    p = np.asarray(p).ravel()
    thrs = np.quantile(p, np.linspace(0, 1, n))
    out = []
    for t in np.unique(thrs):
        pred = p >= t
        tp = int(((pred == 1) & (y == 1)).sum())
        fp = int(((pred == 1) & (y == 0)).sum())
        fn = int(((pred == 0) & (y == 1)).sum())
        prec = tp / (tp + fp) if (tp + fp) else 1.0
        rec = tp / (tp + fn) if (tp + fn) else 0.0
        out.append((float(rec), float(prec), float(t)))
    return out


def bootstrap_ci(y, p, metric_fn, n_boot=500, seed=0, alpha=0.05):
    y = np.asarray(y).ravel()
    p = np.asarray(p).ravel()
    rng = np.random.default_rng(seed)
    n = len(y)
    vals = []
    for _ in range(n_boot):
        idx = rng.integers(0, n, n)
        if y[idx].sum() == 0 or y[idx].sum() == len(idx):
            continue
        vals.append(metric_fn(y[idx], p[idx]))
    if not vals:
        return float("nan"), float("nan")
    vals = np.array(vals)
    return float(np.quantile(vals, alpha / 2)), float(np.quantile(vals, 1 - alpha / 2))


def evaluate_binary(y, p, name="", n_boot=500):
    y = np.asarray(y).ravel()
    p = np.asarray(p).ravel()
    res = {"name": name, "n": int(len(y)), "pos": int(y.sum()), "prevalence": float(y.mean())}
    res["auprc"] = float(average_precision_score(y, p))
    res["auroc"] = float(roc_auc_score(y, p))
    res["baseline_auprc"] = float(y.mean())
    sens, spec = sensitivity_at_specificity(y, p, 0.90)
    res["sens_at_spec90"] = sens
    res["spec_at_spec90"] = spec
    lo, hi = bootstrap_ci(y, p, lambda a, b: average_precision_score(a, b), n_boot=n_boot)
    res["auprc_ci95"] = (lo, hi)
    return res


def territory_report(y_true, y_pred, names):
    res = {
        "balanced_accuracy": float(balanced_accuracy_score(y_true, y_pred)),
        "confusion": confusion_matrix(y_true, y_pred, labels=list(range(len(names)))).tolist(),
        "labels": names,
    }
    res["majority_baseline"] = float(np.bincount(y_true, minlength=len(names)).max() / len(y_true))
    return res


def format_binary(res):
    lo, hi = res.get("auprc_ci95", (float("nan"), float("nan")))
    return (
        f"{res['name']:<24} n={res['n']:<6} pos={res['pos']:<5} "
        f"AUPRC={res['auprc']:.3f} [{lo:.3f},{hi:.3f}] "
        f"AUROC={res['auroc']:.3f} sens@spec90={res['sens_at_spec90']:.3f} "
        f"base={res['baseline_auprc']:.3f}"
    )
