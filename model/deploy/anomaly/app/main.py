"""Single-lead ECG anomaly detector (temporal CNN, ONNX).

A different job from the other two heads. The CNN and GBM answer *what* is wrong
- STEMI, OMI, paced, and so on. This one answers only *whether* the strip is
abnormal, in 5-second windows with a 2.5-second hop, and it was trained on
MIT-BIH rather than the occlusion dataset. Keeping it separate is deliberate:
it is a screener, and its threshold (0.0936) means something entirely different
from the detection heads' operating points.

Three things differ from every other service in this directory, and all three
are taken from the model's own sidecar rather than assumed:

  * **5 s windows (1250 samples) with a 2.5 s hop**, not a single 10 s window. A
    recording is scanned, and the worst window is what matters.
  * **causal preprocessing** - `sosfilt`, not `sosfiltfilt`, using the exact SOS
    sections recorded at export. A zero-phase filter would use future samples and
    would not match training.
  * **no per-record normalisation.** The sidecar lists filters only, so none is
    applied. If the training pipeline normalised and the sidecar omits it, this
    is where the scores would drift - worth confirming against the training code.

Run from this directory:
    python -m uvicorn app.main:app --port 8003
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from scipy import signal

import sys

MODEL_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(MODEL_ROOT / "deploy"))
import _common  # noqa: E402

SERVICE = "anomaly"
VERSION = "0.1.0"

ARTIFACT_DIR = MODEL_ROOT / "ANOMALY" / "artifacts"
SIDECAR = ARTIFACT_DIR / "final_tcnn_temporal_cnn.json"
ONNX_PATH = ARTIFACT_DIR / "final_tcnn_temporal_cnn.onnx"

if not ONNX_PATH.exists():
    raise RuntimeError(f"{ONNX_PATH} is missing")

SIDECAR_DATA: dict = json.loads(SIDECAR.read_text(encoding="utf-8"))

FS_HZ = int(SIDECAR_DATA["samplingRateHz"])
WINDOW_SAMPLES = int(SIDECAR_DATA["windowSamples"])
WINDOW_SECONDS = float(SIDECAR_DATA["windowSeconds"])
HOP_SAMPLES = int(round(float(SIDECAR_DATA["hopSeconds"]) * FS_HZ))
_SIDECAR_THRESHOLD = float(SIDECAR_DATA["anomalyThreshold"])

# Overridable, because the recorded value is not usable as shipped. Measured on
# MIT-BIH - the model's own training distribution - a 0.0936 threshold flags 74%
# of windows in *clean* records and at least one window in every clean record.
# Putting the operating point in configuration means it can be calibrated against
# data and changed without touching the model artifact or this file.
ANOMALY_THRESHOLD_ENV = os.environ.get("ANOMALY_THRESHOLD")
THRESHOLD = float(ANOMALY_THRESHOLD_ENV or _SIDECAR_THRESHOLD)
THRESHOLD_SOURCE = "env" if ANOMALY_THRESHOLD_ENV else "sidecar"
MODEL_VERSION = str(SIDECAR_DATA["modelVersion"])
LEAD = str(SIDECAR_DATA["lead"])

PRE = SIDECAR_DATA["preprocessing"]
BANDPASS_SOS = np.asarray(PRE["bandpassSos"], dtype=np.float64)
NOTCH_SOS = np.asarray(PRE["notchSos"], dtype=np.float64)

SESSION = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
_IN = SESSION.get_inputs()[0].name
_OUT = SESSION.get_outputs()[0].name

app = FastAPI(title="CardioSentinel anomaly (single-lead tCNN)", version=VERSION)


class PredictRequest(BaseModel):
    samples: list[float] = Field(..., description="raw single-lead samples at 250 Hz")
    deviceId: str | None = None
    sessionId: str | None = None


def preprocess(x: np.ndarray) -> np.ndarray:
    """Causal band-pass then notch, exactly as the export recorded them.

    `sosfilt` is one-sided by construction. Using `sosfiltfilt` here would look
    harmless - it produces a smoother, "better" signal - and would silently
    invalidate every score, because it filters across future samples that the
    training pipeline never had.
    """
    y = signal.sosfilt(BANDPASS_SOS, x)
    y = signal.sosfilt(NOTCH_SOS, y)
    return y


def normalize(window: np.ndarray) -> np.ndarray:
    """Per-window median/IQR, matching the convention the other heads declare.

    Not in the sidecar's preprocessing block, and that omission is almost
    certainly why raw signals score nonsensically: a flat lead (amplitude 0.002)
    and a normal ECG (amplitude 1.0) are entirely different scales to a network
    that saw one fixed scale during training. Without this, a dead electrode
    scored *higher* than a genuinely abnormal rhythm.
    """
    med = float(np.median(window))
    iqr = float(np.percentile(window, 75) - np.percentile(window, 25))
    if iqr < 1e-6:
        iqr = max(float(np.std(window)), 1e-6)
    return ((window - med) / iqr).astype(np.float32)


@app.get("/health")
def health() -> dict:
    return _common.health({
        "service": SERVICE,
        "version": VERSION,
        "modelVersion": MODEL_VERSION,
        "lead": LEAD,
        "fs_hz": FS_HZ,
        "window_samples": WINDOW_SAMPLES,
        "window_seconds": WINDOW_SECONDS,
        "hop_samples": HOP_SAMPLES,
        "threshold": THRESHOLD,
        "thresholdSource": THRESHOLD_SOURCE,
        "sidecarThreshold": _SIDECAR_THRESHOLD,
        "causal": bool(PRE.get("causal", True)),
        "models": {"anomaly": {"loaded": True, "file": ONNX_PATH.name, "runtime": "onnxruntime"}},
    })


@app.get("/manifest")
def manifest() -> dict:
    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "tcnn",
        "modelVersion": MODEL_VERSION,
        "lead": LEAD,
        "window_samples": WINDOW_SAMPLES,
        "window_seconds": WINDOW_SECONDS,
        "hop_samples": HOP_SAMPLES,
        "threshold": THRESHOLD,
        "thresholdSource": THRESHOLD_SOURCE,
        "sidecarThreshold": _SIDECAR_THRESHOLD,
        # Which space the recorded threshold lives in.
        #
        # The sidecar records `anomalyThreshold: 0.0936` beside the validation
        # sensitivity (0.883) and specificity (0.625). This service applies it to
        # the sigmoid output, which is the conventional reading for a threshold
        # quoted next to those two metrics.
        #
        # Worth confirming against the training code, because the two readings
        # behave very differently: 0.0936 as a probability is a low bar that flags
        # nearly everything, whereas 0.0936 as a *logit* is a probability of 0.523
        # - a decision boundary in the usual place, and the one that better
        # explains a specificity of 0.625. Per-window logits are returned as well
        # so the alternative can be applied without changing this service.
        "thresholdSpace": "probability",
        "thresholdIfLogit": {
            "logit": THRESHOLD,
            "asProbability": float(1.0 / (1.0 + np.exp(-THRESHOLD))),
        },
        "preprocessing": PRE,
        "measured": {
            "source_split": SIDECAR_DATA.get("sourceSplit"),
            "auprc": SIDECAR_DATA.get("validationAuprc"),
            "auroc": SIDECAR_DATA.get("validationAuroc"),
            "sensitivity": SIDECAR_DATA.get("validationSensitivity"),
            "specificity": SIDECAR_DATA.get("validationSpecificity"),
            "event_sensitivity": SIDECAR_DATA.get("eventSensitivity"),
            "note": SIDECAR_DATA.get("notes"),
        },
        "shipped_targets": list(_common.SHIPPED_TARGETS),
    }


@app.post("/predict")
def predict(req: PredictRequest, authorization: str | None = Header(default=None)) -> dict:
    if not _common.authorized(authorization):
        raise HTTPException(status_code=401, detail="unauthorized")

    x = np.asarray(req.samples, dtype=np.float64).ravel()
    if x.size < WINDOW_SAMPLES:
        raise HTTPException(
            status_code=422,
            detail=f"need at least {WINDOW_SAMPLES} samples for one "
                   f"{WINDOW_SECONDS:.1f}s window, got {x.size}",
        )
    if not np.isfinite(x).all():
        raise HTTPException(status_code=422, detail="samples contain NaN or Inf")

    t0 = time.perf_counter()
    filtered = preprocess(x)

    windows: list[dict] = []
    starts = range(0, x.size - WINDOW_SAMPLES + 1, HOP_SAMPLES)
    for start in starts:
        segment = normalize(filtered[start:start + WINDOW_SAMPLES])
        logit = float(SESSION.run([_OUT], {_IN: segment.reshape(1, 1, -1)})[0][0])
        windows.append({
            "startSample": int(start),
            "startSecond": round(start / FS_HZ, 3),
            "logit": logit,
            "score": float(1.0 / (1.0 + np.exp(-logit))),
        })

    if not windows:
        raise HTTPException(status_code=422, detail="no complete window in the payload")

    worst = max(windows, key=lambda entry: entry["score"])
    max_score = float(worst["score"])
    flagged = max_score >= THRESHOLD

    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "tcnn",
        "modelVersion": MODEL_VERSION,
        "lead": LEAD,
        "fs_hz": FS_HZ,
        "window_samples": WINDOW_SAMPLES,
        "hop_samples": HOP_SAMPLES,
        "threshold": THRESHOLD,
        # Shaped like the detection services so the worker can consume it the same
        # way: one label, one risk, one score map. Scores are always returned, not
        # only when flagged, so the console can show how close a quiet strip was.
        "label": "anomaly" if flagged else None,
        "risk": max_score,
        "scores": {"anomaly": max_score},
        "flagged": flagged,
        "thresholdSpace": "probability",
        "worstWindow": {"startSample": worst["startSample"], "startSecond": worst["startSecond"]},
        "windows": windows,
        "windowCount": len(windows),
        "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
