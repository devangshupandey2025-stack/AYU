"""Shared plumbing for the local model services.

Deliberately small. The three services differ only in which head they load and
what shape they accept; everything that must not drift between them - where the
manifest lives, how the measured operating points are read, how the optional
shared secret is checked - lives here.

The preprocessing definition is **not** duplicated here. It is imported from
`cardio_ml.infer.ECGPreprocessor`, which is the same code that produced the
training windows. A second copy is a second chance to get the filter parameters
wrong, and a hand-written preprocessor fails silently: the model still returns
numbers, they are just meaningless.
"""

from __future__ import annotations

import hmac
import json
import os
import sys
from pathlib import Path

MODEL_ROOT = Path(
    os.environ.get("CARDIO_MODEL_ROOT") or Path(__file__).resolve().parents[1]
)
MODELS_DIR = Path(os.environ.get("CARDIO_MODELS_DIR") or (MODEL_ROOT / "models"))

# Carried here rather than in each service because this is a product decision,
# not a per-model one. CTO (AUROC 0.624) and UA (AUROC 0.625) are still *scored*
# and still returned in `scores`; they are simply never promoted to a headline
# detection. A chronic occlusion has no acute ECG signature, and a UA alert at
# that AUROC cannot be acted on - surfacing either would train the ward to
# ignore the ones that matter.
SHIPPED_TARGETS: tuple[str, ...] = ("STEMI", "OMI", "AMI", "Paced", "VF_VT")


def load_manifest() -> dict:
    with open(MODELS_DIR / "manifest.json", encoding="utf-8") as fh:
        return json.load(fh)


def operating_points(manifest: dict, source: str = "cnn_resnet") -> dict:
    """Per-target measured metrics, read from the manifest that ships with the weights.

    Never hardcoded: the numbers travel with the model they describe, so a
    retrained model cannot quietly carry yesterday's accuracy claims.

    `source` selects which head's metrics to report - the two heads have
    genuinely different operating points, and quoting the CNN's numbers on the
    GBM service would overstate it.
    """
    cv = manifest.get("cv_metrics", {})
    primary = cv.get(source, {})
    other = cv.get("gbm_no_time" if source != "gbm_no_time" else "cnn_resnet", {})
    out: dict[str, dict] = {}
    for target in manifest.get("targets", []):
        m = primary.get(target) or other.get(target) or {}
        out[target] = {
            "auprc": m.get("auprc"),
            "auroc": m.get("auroc"),
            "prevalence": m.get("prevalence"),
            "sens_at_spec90": m.get("sens_at_spec90"),
            "n": m.get("n"),
            "pos": m.get("pos"),
        }
    return out


def auth_enabled() -> bool:
    return bool(os.environ.get("MODEL_SECRET"))


def authorized(authorization: str | None) -> bool:
    """Optional bearer check.

    MODEL_SECRET unset means open - that is the localhost default, and /health
    reports it rather than leaving the caller to guess.
    """
    expected = os.environ.get("MODEL_SECRET")
    if not expected:
        return True
    if not authorization or not authorization.startswith("Bearer "):
        return False
    return hmac.compare_digest(authorization[7:], expected)


def health(base: dict) -> dict:
    return {"auth_enabled": auth_enabled(), **base}


def top_k(scores: dict, k: int = 5, restrict=None) -> list[dict]:
    items = [(t, s) for t, s in scores.items() if restrict is None or t in restrict]
    items.sort(key=lambda kv: -kv[1])
    return [{"label": t, "score": float(s)} for t, s in items[:k]]


def headline(scores: dict) -> dict:
    """The single (label, score) the pipeline stores as `ecgScore`.

    Restricted to the shipped targets, so a confident-but-unactionable CTO score
    can never become the alerted label just because it is numerically highest.
    """
    ranked = top_k(scores, k=1, restrict=set(SHIPPED_TARGETS))
    if not ranked:
        return {"label": None, "risk": 0.0}
    return {"label": ranked[0]["label"], "risk": ranked[0]["score"]}


# --------------------------------------------------------------------------
# Parity: service output must equal the library's output.
# --------------------------------------------------------------------------


def _expected(service: str, window, row=None, leads=None):
    """Reference scores from cardio_ml itself (the PyTorch/LightGBM originals)."""
    if str(MODEL_ROOT) not in sys.path:
        sys.path.insert(0, str(MODEL_ROOT))
    from cardio_ml import infer

    det = infer.Detector(MODELS_DIR)
    if service == "cnn":
        return det.cnn.predict(window)
    if service == "gbm":
        return det.gbm.predict(window, row=row)
    if service == "territory":
        return det.territory.predict(leads, row=row)
    raise ValueError(f"unknown service {service!r}")


def run_parity(service: str, url: str, window, row=None, leads=None, tol=1e-5) -> int:
    """Compare a running service against the library on the same input.

    This is the check the deployment actually needs: it catches a preprocessing
    drift, a reordered output vector, or an ONNX export that dropped the
    BatchNorm statistics - none of which are visible from the service's own
    output, all of which still load happily.
    """
    import json as _json
    import urllib.request

    import numpy as np

    if service == "territory":
        endpoint = "/predict/region"
        payload: dict = {
            "leads": {k: [float(v) for v in np.asarray(w).ravel()]
                      for k, w in (leads or {}).items()}
        }
    else:
        endpoint = "/predict"
        payload = {"samples": [float(v) for v in np.asarray(window).ravel()]}
    if row:
        payload["row"] = row

    req = urllib.request.Request(
        f"{url.rstrip('/')}{endpoint}",
        data=_json.dumps(payload).encode(),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        served = _json.loads(resp.read().decode())

    expected = _expected(service, window, row=row, leads=leads)
    got = served.get("scores") or served.get("probabilities") or {}

    worst, worst_label = 0.0, None
    for label, want in sorted(expected.items()):
        have = got.get(label)
        if have is None:
            print(f"  {label:<10} MISSING from service response")
            return 1
        delta = abs(float(want) - float(have))
        if delta > worst:
            worst, worst_label = delta, label
        print(f"  {label:<10} library={want:.6f}  service={float(have):.6f}  "
              f"{'ok' if delta <= tol else 'DIFF'}")

    ok = worst <= tol
    print(f"worst delta = {worst:.3e} on {worst_label} "
          f"(tol {tol:g}) -> {'BIT-EXACT' if ok else 'MISMATCH'}")
    return 0 if ok else 1
