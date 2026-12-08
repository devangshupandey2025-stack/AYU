# CardioSentinel model services

Three local FastAPI services wrapping the exported single-lead ECG models, plus the
library and artifacts they load.

## Layout

```
cardio_ml/                    training + inference library (the source of truth)
models/
  manifest.json               lead, signal spec, feature names, measured CV metrics
  cnn/resnet1d_II.pt          trained ResNet state dict (PyTorch) - the training artifact
  onnx/resnet1d_II.onnx(+json) ONNX export the CNN service actually serves
  gbm/*.txt                   ten LightGBM boosters over engineered features
  territory/territory.txt     twelve-lead culprit-territory classifier
deploy/
  _common.py                  shared plumbing: manifest, operating points, auth, parity
  cnn/                        :8000  single-lead ResNet, served from ONNX
  gbm/                        :8001  single-lead LightGBM
  territory/                  :8002  twelve-lead territory; refuses single lead
scripts/export_onnx.py        .pt -> ONNX, gated on a PyTorch-vs-ONNX parity check
data/processed/               one real 10 s window, for smoke tests and parity
reports/                      measured results; FINDINGS.md is the summary
```

## Running

```bash
pip install fastapi uvicorn onnxruntime lightgbm scipy numpy
cd deploy/cnn       && python -m uvicorn app.main:app --port 8000
cd deploy/gbm       && python -m uvicorn app.main:app --port 8001
cd deploy/territory && python -m uvicorn app.main:app --port 8002
```

Each service exposes `GET /health`, `GET /manifest`, and a predict route
(`POST /predict`, or `POST /predict/region` for territory).

- `/health` reports `auth_enabled`. Unset `MODEL_SECRET` means open, which is the
  localhost default; set it and the predict routes require `Authorization: Bearer`.
- `/manifest` reports the **measured** operating points, read from
  `models/manifest.json` so the numbers travel with the weights they describe.

Point the Worker at them through `.dev.vars`:

```
ECG_MODEL_URL=http://127.0.0.1:8000
GBM_MODEL_URL=http://127.0.0.1:8001
REGION_MODEL_URL=http://127.0.0.1:8002
```

With `ECG_MODEL_URL` unset the analysis pass simply does not score ECG. That is a
supported state, not a failure.

The single-lead GBM artifacts are fetched separately because large model files are
ignored by git. From the repository root, run:

```bash
python model/scripts/fetch_gbm_weights.py
```

The downloader pins `ivanho-git/gbm-cardio` to commit
`6f266f715ca237102508375680ccff8f5916604c` and verifies each Git blob hash. That
release contains single-lead detection weights only; it does not include the
twelve-lead territory weights.

### The CNN does not need PyTorch

It serves `models/onnx/resnet1d_II.onnx` through `onnxruntime`. Exporting does need
PyTorch (`torch==2.13` is installed here; the training pin was 2.11):

```bash
python scripts/export_onnx.py   # writes models/onnx/ and fails loudly on parity drift
```

## Parity

`python parity_check.py` in each service directory compares the **running service**
against `cardio_ml` on the same input. It is not a formality: an ONNX export that
drops the BatchNorm statistics, or a changed feature order, still loads and still
returns plausible-looking numbers. Measured worst deltas:

| service | worst \|Δp\| | |
|---|---|---|
| cnn | 2.7e-07 | bit-exact within float32 |
| gbm | 0.0 | identical |
| territory | 0.0 | identical, and still 422s on one lead |

## Preprocessing must not drift

The services import `cardio_ml.infer.ECGPreprocessor` rather than carrying a copy of
it. That is deliberate. A vendored copy is a second place for the filter parameters
(band-pass 0.5–40 Hz, 3rd-order Butterworth at 250 Hz, then per-record median/IQR) to
be wrong, and a wrong preprocessor fails **silently**: the model still returns
numbers, they are just meaningless.

## What to surface, and what not to

Ship `STEMI`, `OMI`, `AMI`, `Paced`, `VF_VT`. `CTO` (AUROC 0.624) and `UA` (0.625) are
scored and returned, but never promoted to a headline detection — a chronic occlusion
has no acute ECG signature, and a UA alert at that AUROC cannot be acted on.
`deploy/_common.py:SHIPPED_TARGETS` is the one place that decision lives.

**Never show a region produced from a single lead.** The territory service returns 422
unless all twelve leads are present, and that is by design, not a gap to fill.
Reconstructing twelve leads from one is a deterministic function of that one lead, so
it cannot add information about which artery is occluded — the region would be invented
from population averages. On one lead, LCX is 9% correct and the model is
*confidently* wrong (a true LCX case came back RCA at 0.868 confidence).

## Not validated on this device

Everything in `reports/FINDINGS.md` is out-of-fold performance on the public dataset.
**Nothing has been measured against this device's own recordings.** The seeded beat
detector has already under-detected a low-amplitude record — 38 bpm where ~70 was
expected — which is the same failure class as the `33652 ms` and `203.999 ms` intervals
already seen in the live pipeline. Expect the beat/quality path to need work before the
model gets clean input.
