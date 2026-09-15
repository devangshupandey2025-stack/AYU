# Single-lead ECG blockage / rhythm detection

Trains and exports detection models for the CardioSentinel device, using the
`processed_omi` dataset restricted to the signal chain the hardware actually
produces: **one lead, 250 Hz, 0.5-40 Hz band-pass, per-record normalisation**.

## Layout

```
cardio_ml/            library
  config.py           paths, lead order, label + territory maps, signal spec
  data.py             metadata join, 500->250 Hz decimation, band-pass, cache
  features.py         R-peak detection and clinical features (ST, QRS, T, HRV)
  models.py           ResNet1D and InceptionTime1D
  gbm.py              LightGBM training + one-vs-rest multiclass helper
  splits.py           patient-grouped stratified folds
  metrics.py          AUPRC/AUROC, sens@sens, bootstrap CIs
  infer.py            runtime: preprocessor, MQTT window assembler, Detector
scripts/              entry points (see below)
models/               exported artifacts + manifest.json
reports/              metrics JSON, FINDINGS.md, training logs
cache/                signal and feature caches (regenerable)
```

## Pipeline

```
python scripts/build_cache.py          # 19,188 windows -> cache/signals.npy (~5 min)
python scripts/featurize.py --leads II # engineered features (~3 min/lead)
python scripts/train_gbm.py --lead II --ablation
python scripts/train_cnn.py --lead II --arch resnet
python scripts/sweep_leads.py          # lead x target matrix
python scripts/train_territory.py      # 3-class culprit territory
python scripts/export_models.py        # writes models/ + manifest.json
python scripts/verify_models.py        # round-trip + assembler tests
python scripts/make_report.py          # reports/FINDINGS.md
```

## Using the exported model

```python
from cardio_ml.infer import Detector

det = Detector("models")                 # reads models/manifest.json
scores = det.predict(window_2500_samples)  # {"gbm": {...}, "cnn": {...}}

# or feed raw 1 Hz MQTT batches and let it stitch 10 s windows with gap detection:
scores = det.push(samples_250, seq=msg["seq"], row={"age": 64, "gender": 1})
```

Both heads are returned separately rather than blended: the CNN is stronger on
every clinical target, and a disagreement between them is worth seeing.

## 3D region marking

`Detector.predict_region()` produces the payload the heart model consumes.
`scripts/demo_region.py` writes real examples to `reports/region_payloads.json`.

**Twelve leads in — region out.** Highlight `region.mesh_labels`, colour with
`region.color`, scale the highlight's opacity by `region.confidence`:

```python
det = Detector("models")
payload = det.predict_region({          # lead name -> 10 s window
    "I": w1, "II": w2, ..., "V6": w12
}, row={"age": 64, "gender": 1})
```

```json
{
  "mode": "multilead",
  "risk": 0.981,
  "region": {
    "primary": "LAD",
    "display": "Anterior / septal",
    "confidence": 0.884,
    "margin": 0.819,
    "mesh_labels": ["lad_territory", "anterior_wall", "septum", "apex"],
    "color": "#e5484d",
    "arteries": ["LAD", "Diagonal branches"],
    "alternatives": [{"territory": "LCX", "confidence": 0.065, "...": "..."}]
  }
}
```

**One lead in — no region key at all.** `mode` is `single_lead`, `region` is
`null`, and the viewer shades the whole mesh by `risk`. This is not a region
that has been hidden; there is no region, and the viewer expresses that by
shading rather than by pointing at anatomy.

Mesh label vocabulary (mapped to territory in `cardio_ml/regions.py`):
`lad_territory`, `anterior_wall`, `septum`, `apex`, `lcx_territory`,
`lateral_wall`, `posterolateral_wall`, `rca_territory`, `inferior_wall`,
`posterior_wall`, `left_main`, `global`.

Measured, out-of-fold, on 884 single-territory occlusion records:
balanced accuracy **0.659** against a 0.394 majority baseline; recall LAD
0.800 / LCX 0.413 / RCA 0.764; AUROC 0.894 / 0.759 / 0.841. At the 0.55
confidence gate it covers 94.1% of cases at 71.4% accuracy.

**The failure you must design around:** LCX is the weak class, and it fails
*confidently*. In the demo, a true LCX case was called RCA at 0.868 confidence —
higher than a correct LAD call in the same run. A confidence threshold does not
catch this, and a lateral occlusion rendered as inferior is a different artery
and a different intervention. Treat a high-confidence region as a hint, never as
a finding, and never on a single lead.

## Convex integration check

`convex_client.py` talks to the deployment's HTTP API (public functions only,
no deploy key). `.env` supplies the deployment; the `.convex.cloud` URL is
derived from it.

```
python scripts/probe_convex.py                 # confirm API access
python scripts/convex_seed.py                  # populate all tables from real records
python scripts/convex_check.py                 # read ECG back, reassemble, score
python scripts/convex_pipeline.py              # verify vitals/beats read-back
python scripts/convex_pipeline.py --emit       # write model score into `anomalies`
python scripts/convex_pipeline.py --readback-only
```

Seeding uses three clearly namespaced test devices (`test_ml_omi`,
`test_ml_normal`, `test_ml_paced`) drawn from real labelled records, so the
model's output can be checked against known ground truth:

| case | record | result |
|---|---|---|
| `test_ml_omi` | 00597.npy | **HIT** — STEMI 0.975, AMI 0.965, OMI 0.961, all ranked top-3 |
| `test_ml_normal` | 04904.npy | **FALSE POSITIVE** — max non-truth 0.563 (UA) |
| `test_ml_paced` | 05763.npy | **MISS** — CNN ranks Paced 7th (0.350); the GBM catches it (0.588) |

Verified end to end:

- `ecgData` round-trips **byte-exact** through Convex (SHA-256 match on the
  reassembled 2500-sample window).
- Feeding the ten `ecgData` batches through `Detector.push()` emits exactly one
  window on the tenth, matching the batch path — the production streaming shape.
- ADC counts survive the round trip: predictions from 2048-centred integer
  counts differ from the mV original by at most 0.088 across all labels. That is
  the per-record normalisation doing its job, and it means an uncalibrated front
  end does not break the model.
- The model's score flows into `anomalies.ecgScore`, the AI cites it as evidence
  ("ECG anomaly score 0.96 with good signal quality"), and it escalated to a
  HIGH-severity alert.

`vitalsAggregates` and `aiAssessments` have no public write path — they are
populated by `retention.aggregateVitals` (cron) and `ai.validateAnomaly`
(scheduled by `ingestAnomaly`) respectively. Cleanup is likewise internal-only;
remove test rows via the Convex dashboard or `npx convex run`.

## Two things that will bite you

- **Do not use the vessel columns as features.** Vessel value `1` marks the acute
  culprit occlusion and agrees with the `OMI` label at 98.8% precision; value `2`
  marks chronic total occlusion. Feeding them in is label leakage.
- **`Time_Interval` is excluded from every exported model.** It is a
  presentation-timing artifact worth ~0.03 AUPRC and the device has no equivalent,
  so models that use it do not transfer.

## Results

See `reports/FINDINGS.md`. Headline, single lead II, no demographic input:

| target | AUPRC | AUROC | sens @ 90% spec |
|---|---|---|---|
| STEMI | 0.460 | 0.840 | 0.601 |
| AMI | 0.491 | 0.792 | 0.495 |
| OMI | 0.283 | 0.815 | 0.515 |
| Paced | 0.176 | 0.783 | 0.530 |
| CTO | 0.098 | 0.624 | 0.241 |

Territory localisation is **not** achievable from one lead (balanced accuracy
0.457 vs a 0.394 majority baseline). It becomes real with 12 measured leads
(0.660). That gap is the information content of the leads you are not recording.
