"""Shared fixtures for the Convex end-to-end check.

Picks real labelled records from the dataset and shapes them exactly like the
device stream: single lead at 250 Hz, delivered as ten 1 Hz batches of 250
12-bit ADC counts biased around mid-rail, which is what the ESP32 sends.
"""

import hashlib

import numpy as np

from . import config as C

LEAD = C.DEFAULT_LEAD
ADC_MID = 2048
ADC_PEAK_COUNTS = 120
BATCH = 250
BATCHES = 10

TEST_CASES = [
    {
        "name": "omi_stemi",
        "deviceId": "test_ml_omi",
        "patientId": "TEST-ML-OMI",
        "requires": {"OMI": 1, "STEMI": 1},
        "forbids": [],
    },
    {
        "name": "normal",
        "deviceId": "test_ml_normal",
        "patientId": "TEST-ML-NORMAL",
        "requires": {},
        "forbids": ["OMI", "AMI", "STEMI", "NSTEMI", "UA", "CTO", "PCI", "Prior_PCI", "VF_VT"],
    },
    {
        "name": "paced",
        "deviceId": "test_ml_paced",
        "patientId": "TEST-ML-PACED",
        "requires": {"Paced": 1},
        "forbids": [],
    },
]


def to_adc_counts(window, mid=ADC_MID, peak=ADC_PEAK_COUNTS):
    """mV waveform -> integer 12-bit ADC counts, matching the amplitude the
    device actually reports (~240 counts peak-to-peak around 2048)."""
    w = np.asarray(window, dtype=np.float64)
    scale = float(np.percentile(np.abs(w), 99.5))
    if not np.isfinite(scale) or scale <= 0:
        scale = float(np.abs(w).max()) or 1.0
    counts = np.round(mid + w / scale * peak)
    return np.clip(counts, 0, 4095).astype(int)


def pick_records(idx):
    """Map each test case to a concrete record in the cache."""
    picked = {}
    for case in TEST_CASES:
        for i, r in enumerate(idx):
            if r["split"] != "train":
                continue
            if any(int(r[k]) != v for k, v in case["requires"].items()):
                continue
            if any(int(r[k]) != 0 for k in case["forbids"]):
                continue
            picked[case["name"]] = (i, r)
            break
        if case["name"] not in picked:
            raise RuntimeError(f"no record matched test case {case['name']}")
    return picked


def window_for(sig, row_index, lead=LEAD):
    li = C.LEAD_NAMES.index(lead)
    return np.asarray(sig[row_index, :, li], dtype=np.float32)


def digest(window):
    return hashlib.sha256(np.asarray(window, dtype=np.int64).tobytes()).hexdigest()[:16]


def batches(counts, batch=BATCH, n=BATCHES):
    out = []
    for i in range(n):
        chunk = counts[i * batch:(i + 1) * batch]
        if len(chunk) < batch:
            chunk = np.pad(chunk, (0, batch - len(chunk)))
        out.append([int(v) for v in chunk])
    return out
