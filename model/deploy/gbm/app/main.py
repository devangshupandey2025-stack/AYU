"""Single-lead gradient-boosting service (LightGBM).

Ten one-vs-rest boosters over engineered features - ST levels at 40/60/80 ms, QRS
width, HRV, spectral band powers - rather than the raw waveform. Weaker than the
CNN on nine of ten targets, and kept precisely because it is not the same model:
on a paced record the CNN ranked Paced 7th at 0.350 while the GBM caught it at
0.588.

The two services are meant to be read side by side. They are never averaged: a
disagreement here is a signal, and blending would delete it.

Run from this directory:
    python -m uvicorn app.main:app --port 8001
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

SERVICE = "gbm"
VERSION = "0.1.0"

MANIFEST = _common.load_manifest()
SIGNAL = MANIFEST["signal"]
LEAD = MANIFEST["lead"]
N_SAMPLES = int(SIGNAL["window_samples"])
FS_HZ = int(SIGNAL["fs_hz"])

from cardio_ml.infer import GBMPredictor  # noqa: E402

GBM = GBMPredictor.from_manifest(MANIFEST, _common.MODELS_DIR)
TARGETS = list(GBM.targets)

app = FastAPI(title="CardioSentinel GBM (single-lead)", version=VERSION)


class Demographics(BaseModel):
    """Optional. The CNN is trained with no demographic input at all, and the
    GBM's exported feature set carries age/gender; absent values are sentinel
    -1, which is what the model saw during training for missing demographics."""

    age: float | None = None
    gender: float | None = None
    timeInterval: float | None = None


class PredictRequest(BaseModel):
    samples: list[float] = Field(..., description=f"{N_SAMPLES} samples (mV or raw ADC counts)")
    row: Demographics | None = None
    sessionId: str | None = None
    deviceId: str | None = None
    ecgSqi: float | None = None


def _row(demo: Demographics | None) -> dict:
    demo = demo or Demographics()
    return {
        "age": -1.0 if demo.age is None else float(demo.age),
        "gender": -1.0 if demo.gender is None else float(demo.gender),
        # Excluded from the exported feature set, so this is inert. Accepted so
        # a caller cannot be misled into thinking it changes the score.
        "time_interval": -1.0 if demo.timeInterval is None else float(demo.timeInterval),
    }


@app.get("/health")
def health() -> dict:
    return _common.health({
        "service": SERVICE,
        "version": VERSION,
        "lead": LEAD,
        "fs_hz": FS_HZ,
        "window_samples": N_SAMPLES,
        "models": {
            "gbm": {
                "loaded": True,
                "boosters": len(TARGETS),
                "runtime": "lightgbm",
                "targets": TARGETS,
            }
        },
    })


@app.get("/manifest")
def manifest() -> dict:
    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "lightgbm",
        "modelVersion": MANIFEST["version"],
        "lead": LEAD,
        "signal": SIGNAL,
        "targets": TARGETS,
        "shipped_targets": list(_common.SHIPPED_TARGETS),
        "operating_points": _common.operating_points(MANIFEST, source="gbm_no_time"),
        "feature_names": MANIFEST["feature_names"],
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
    scores = GBM.predict(x, row=_row(req.row))
    head = _common.headline(scores)

    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "lightgbm",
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
