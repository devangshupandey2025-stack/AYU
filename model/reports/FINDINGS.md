# Single-lead ECG modelling - findings

All numbers are out-of-fold on the train split, patient-grouped (StratifiedGroupKFold, 5 folds), on the deployed signal chain: 250 Hz, 0.5-40 Hz band-pass, per-record median/IQR normalisation, single lead. Primary metric is AUPRC because prevalence is low; accuracy is not reported anywhere because it is uninformative here.

## 1. Single lead (II): gradient boosting vs 1D ResNet

`leaky` includes demographic + `Time_Interval` features; `no_time` drops the presentation-timing feature the device will not have; `CNN` uses the raw waveform with no demographic input at all.

| target | pos | base | GBM leaky | GBM no_time | CNN | CNN AUROC | CNN sens@spec90 |
|---|---|---|---|---|---|---|---|
| OMI | 1102 |  0.064 |  0.192 |  0.161 | ** 0.283** |  0.815 |  0.515 |
| AMI | 2567 |  0.149 |  0.412 |  0.364 | ** 0.491** |  0.792 |  0.495 |
| STEMI | 1377 |  0.080 |  0.320 |  0.299 | ** 0.460** |  0.840 |  0.601 |
| NSTEMI | 1188 |  0.069 |  0.137 |  0.115 | ** 0.180** |  0.708 |  0.320 |
| CTO | 931 |  0.054 |  0.071 |  0.070 | ** 0.098** |  0.624 |  0.241 |
| VF_VT | 833 |  0.048 |  0.103 |  0.097 | ** 0.153** |  0.738 |  0.378 |
| Paced | 330 |  0.019 |  0.065 |  0.055 | ** 0.176** |  0.783 |  0.530 |
| UA | 5970 |  0.346 |  0.479 |  0.468 | ** 0.436** |  0.625 |  0.175 |
| PCI | 4378 |  0.254 |  0.352 |  0.344 | ** 0.375** |  0.632 |  0.234 |
| Prior_PCI | 1275 |  0.074 |  0.106 |  0.104 | ** 0.118** |  0.619 |  0.210 |

## 2. Can location be predicted?

3-class culprit territory (LAD / LCX / RCA) on the 884 single-territory acute-occlusion records. Majority-class baseline is the number that matters: a model that always answers 'RCA' scores it for free.

| input | n | balanced accuracy | majority baseline | LAD AUROC | LCX AUROC | RCA AUROC |
|---|---|---|---|---|---|---|
| single lead (II) | 884 | ** 0.457** |  0.394 |  0.681 |  0.580 |  0.694 |
| all 12 leads | 884 | ** 0.660** |  0.394 |  0.894 |  0.770 |  0.847 |

Confusion matrix, single lead (rows = true LAD/LCX/RCA):

```
   208    20   107
    97    19    85
   102    18   228
```

## 3. Which lead should be wired?

AUPRC by lead (no `Time_Interval` feature):

| lead | OMI | AMI | STEMI | VF_VT | Paced |
|---|---|---|---|---|---|
| **I** |  0.140 |  0.354 |  0.186 |  0.098 |  0.066 |
| **II** |  0.161 |  0.364 |  0.299 |  0.097 |  0.055 |
| **III** |  0.151 |  0.323 |  0.221 |  0.085 |  0.077 |
| **aVR** |  0.117 |  0.336 |  0.227 |  0.104 |  0.062 |
| **aVL** |  0.161 |  0.360 |  0.206 |  0.091 |  0.076 |
| **aVF** |  0.159 |  0.343 |  0.277 |  0.089 |  0.054 |
| **V1** |  0.099 |  0.247 |  0.156 |  0.090 |  0.090 |
| **V2** |  0.135 |  0.383 |  0.330 |  0.107 |  0.066 |
| **V3** |  0.171 |  0.408 |  0.331 |  0.119 |  0.073 |
| **V4** |  0.159 |  0.445 |  0.295 |  0.116 |  0.071 |
| **V5** |  0.168 |  0.410 |  0.298 |  0.111 |  0.058 |
| **V6** |  0.144 |  0.387 |  0.258 |  0.112 |  0.068 |

- **OMI**: best V3 (0.171), V5 (0.168), aVL (0.161) | worst V1 (0.099)
- **AMI**: best V4 (0.445), V5 (0.410), V3 (0.408) | worst V1 (0.247)
- **STEMI**: best V3 (0.331), V2 (0.330), II (0.299) | worst V1 (0.156)
- **VF_VT**: best V3 (0.119), V4 (0.116), V6 (0.112) | worst III (0.085)
- **Paced**: best V1 (0.090), III (0.077), aVL (0.076) | worst aVF (0.054)

## 4. What this does not establish

- Everything here is trained and evaluated on the public dataset. Nothing has been validated against your device's own recordings; domain shift is unmeasured.
- The 1,929 test records are unlabelled, so no result here has been tested on a held-out set that was untouched during development. The numbers are cross-validation estimates, not a final test score.
- Sensitivities are quoted at 90% specificity. A triage product would need a different operating point chosen against clinical cost, not against a metric.
