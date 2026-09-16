"""Single-lead CNN service (ONNX) - the strongest head.

Scores one 10 s / 2500-sample window of lead II and returns a probability per
target. Deliberately does not blend with the GBM service: the CNN is stronger on
nine of ten targets, but on a paced record the CNN ranked Paced 7th (0.350) while
the GBM caught it (0.588). Keeping both and surfacing the disagreement is worth
more than an average that hides it.

Run from this directory:
    python -m uvicorn app.main:app --port 8000
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

MODEL_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(MODEL_ROOT))
sys.path.insert(0, str(MODEL_ROOT / "deploy"))

import _common  # noqa: E402

SERVICE = "cnn"
VERSION = "0.1.0"

MANIFEST = _common.load_manifest()
SIGNAL = MANIFEST["signal"]
LEAD = MANIFEST["lead"]
N_SAMPLES = int(SIGNAL["window_samples"])
FS_HZ = int(SIGNAL["fs_hz"])
TARGETS = list(MANIFEST["cnn"]["targets"])

_ONNX = Path(_common.MODELS_DIR) / "onnx" / "resnet1d_II.onnx"
if not _ONNX.exists():
    raise RuntimeError(
        f"{_ONNX} is missing - run `python scripts/export_onnx.py` from model/ first"
    )

import onnxruntime as ort  # noqa: E402

from cardio_ml.infer import ECGPreprocessor  # noqa: E402

# Preprocessing is imported from the library, not reimplemented. Same object that
# produced the training windows.
PREP = ECGPreprocessor()
SESSION = ort.InferenceSession(str(_ONNX), providers=["CPUExecutionProvider"])
_IN = SESSION.get_inputs()[0].name
_OUT = SESSION.get_outputs()[0].name

app = FastAPI(title="CardioSentinel CNN (single-lead, ONNX)", version=VERSION)


class PredictRequest(BaseModel):
    samples: list[float] = Field(..., description=f"{N_SAMPLES} samples (mV or raw ADC counts)")
    sessionId: str | None = None
    deviceId: str | None = None
    ecgSqi: float | None = None


@app.get("/health")
def health() -> dict:
    return _common.health({
        "service": SERVICE,
        "version": VERSION,
        "lead": LEAD,
        "fs_hz": FS_HZ,
        "window_samples": N_SAMPLES,
        "models": {
            "cnn": {
                "loaded": True,
                "file": _ONNX.name,
                "arch": MANIFEST["cnn"]["arch"],
                "runtime": "onnxruntime",
                "targets": TARGETS,
            }
        },
    })


@app.get("/manifest")
def manifest() -> dict:
    """Targets and the measured operating points that travel with the weights."""
    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "resnet1d",
        "modelVersion": MANIFEST["version"],
        "lead": LEAD,
        "signal": SIGNAL,
        "targets": TARGETS,
        "shipped_targets": list(_common.SHIPPED_TARGETS),
        "operating_points": _common.operating_points(MANIFEST),
        "preprocessing": {
            "bandpass_hz": SIGNAL["bandpass_hz"],
            "filter_order": SIGNAL["filter_order"],
            "normalization": SIGNAL["normalization"],
            "definition": "cardio_ml.infer.ECGPreprocessor",
        },
        "notes": MANIFEST.get("notes", []),
    }


@app.post("/predict")
def predict(req: PredictRequest, authorization: str | None = Header(default=None)) -> dict:
    if not _common.authorized(authorization):
        raise HTTPException(status_code=401, detail="unauthorized")

    x = np.asarray(req.samples, dtype=np.float32).ravel()
    if x.size != N_SAMPLES:
        raise HTTPException(
            status_code=422,
            detail=f"expected {N_SAMPLES} samples for a "
                   f"{SIGNAL['window_seconds']}s window at {FS_HZ} Hz, got {x.size}",
        )
    if not np.isfinite(x).all():
        raise HTTPException(status_code=422, detail="samples contain NaN or Inf")

    t0 = time.perf_counter()
    prepared = PREP(x).reshape(1, 1, -1).astype(np.float32)
    logits = SESSION.run([_OUT], {_IN: prepared})[0][0]
    probabilities = 1.0 / (1.0 + np.exp(-logits))

    scores = {t: float(p) for t, p in zip(TARGETS, probabilities)}
    head = _common.headline(scores)

    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "resnet1d",
        "modelVersion": MANIFEST["version"],
        "lead": LEAD,
        "fs_hz": FS_HZ,
        "window_samples": N_SAMPLES,
        "scores": scores,
        "headline": _common.top_k(scores, k=5, restrict=set(_common.SHIPPED_TARGETS)),
        "label": head["label"],
        "risk": head["risk"],
        "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
