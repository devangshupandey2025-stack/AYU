"""Twelve-lead culprit-territory service (LightGBM).

This head answers a different question from the two detection services: not "is
something wrong" but "which artery". It needs all twelve leads and it refuses to
guess.

If any lead the model was trained on is missing, it returns 422. That is by
design and must not be "fixed" by interpolating: reconstructing twelve leads from
one is a deterministic function of that one lead, so it cannot add information
about which artery is occluded. The region it produced would be invented from
population averages - and it fails worst on exactly the patients who matter.

The failure this exists to avoid, measured: on a single lead, LCX is 9% correct
and the model is *confidently* wrong. A true LCX case came back RCA at 0.868
confidence - higher than a correct LAD call in the same run. A confidence
threshold does not catch that. So there is no single-lead mode in this service.

Run from this directory:
    python -m uvicorn app.main:app --port 8002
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

SERVICE = "territory"
VERSION = "0.1.0"

MANIFEST = _common.load_manifest()
SIGNAL = MANIFEST["signal"]
N_SAMPLES = int(SIGNAL["window_samples"])
FS_HZ = int(SIGNAL["fs_hz"])

from cardio_ml import regions  # noqa: E402
from cardio_ml.infer import TerritoryPredictor  # noqa: E402

TERRITORY = TerritoryPredictor.from_manifest(MANIFEST, _common.MODELS_DIR)
if TERRITORY is None:
    raise RuntimeError("manifest carries no territory head")
REQUIRED_LEADS = list(TERRITORY.leads)
CLASSES = list(TERRITORY.classes)
MIN_CONFIDENCE = float(TERRITORY.min_confidence)

app = FastAPI(title="CardioSentinel territory (12-lead)", version=VERSION)


class Demographics(BaseModel):
    age: float | None = None
    gender: float | None = None
    timeInterval: float | None = None


class RegionRequest(BaseModel):
    leads: dict[str, list[float]] = Field(
        ..., description=f"lead name -> {N_SAMPLES} samples; all {len(REQUIRED_LEADS)} leads required"
    )
    row: Demographics | None = None
    detection: dict[str, float] | None = Field(
        default=None, description="optional detection scores (STEMI/OMI/AMI) used for `risk`"
    )


def _row(demo: Demographics | None) -> dict:
    demo = demo or Demographics()
    return {
        "age": -1.0 if demo.age is None else float(demo.age),
        "gender": -1.0 if demo.gender is None else float(demo.gender),
        "time_interval": -1.0 if demo.timeInterval is None else float(demo.timeInterval),
    }


@app.get("/health")
def health() -> dict:
    return _common.health({
        "service": SERVICE,
        "version": VERSION,
        "fs_hz": FS_HZ,
        "window_samples": N_SAMPLES,
        "models": {
            "territory": {
                "loaded": True,
                "runtime": "lightgbm",
                "classes": CLASSES,
                "required_leads": REQUIRED_LEADS,
                "min_confidence": MIN_CONFIDENCE,
                "single_lead_supported": False,
            }
        },
    })


@app.get("/manifest")
def manifest() -> dict:
    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "territory",
        "modelVersion": MANIFEST["version"],
        "classes": CLASSES,
        "required_leads": REQUIRED_LEADS,
        "min_confidence": MIN_CONFIDENCE,
        "single_lead_supported": False,
        "signal": SIGNAL,
        "cv": MANIFEST["territory"].get("cv"),
        "notes": MANIFEST.get("notes", []),
    }


@app.post("/predict/region")
def predict_region(req: RegionRequest, authorization: str | None = Header(default=None)) -> dict:
    if not _common.authorized(authorization):
        raise HTTPException(status_code=401, detail="unauthorized")

    supplied = [lead for lead in req.leads if req.leads[lead]]
    missing = [lead for lead in REQUIRED_LEADS if lead not in supplied]

    if missing:
        if len(supplied) <= 1:
            raise HTTPException(
                status_code=422,
                detail=(
                    "single-lead data cannot localise a culprit territory: all "
                    f"{len(REQUIRED_LEADS)} leads are required ({', '.join(REQUIRED_LEADS)}). "
                    "Twelve leads cannot be reconstructed from one - the result would be "
                    "invented anatomy, not a measurement."
                ),
            )
        raise HTTPException(
            status_code=422,
            detail=f"missing leads {missing}; this model requires all "
                   f"{len(REQUIRED_LEADS)} leads",
        )

    for lead, values in req.leads.items():
        if len(values) != N_SAMPLES:
            raise HTTPException(
                status_code=422,
                detail=f"lead {lead}: expected {N_SAMPLES} samples, got {len(values)}",
            )

    windows = {lead: np.asarray(v, dtype=np.float32) for lead, v in req.leads.items()}

    t0 = time.perf_counter()
    probabilities = TERRITORY.predict(windows, row=_row(req.row))
    if probabilities is None:
        raise HTTPException(status_code=422, detail="territory head rejected the payload")

    payload = regions.region_payload(probabilities, req.detection or {}, mode="multilead")
    region = payload["region"]
    if region is not None and region["confidence"] < MIN_CONFIDENCE:
        region["low_confidence"] = True

    return {
        "service": SERVICE,
        "version": VERSION,
        "model": "territory",
        "modelVersion": MANIFEST["version"],
        "mode": payload["mode"],
        "probabilities": probabilities,
        "region": region,
        "risk": payload["risk"],
        "min_confidence": MIN_CONFIDENCE,
        "leads_used": REQUIRED_LEADS,
        "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
