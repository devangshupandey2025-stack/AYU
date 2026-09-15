import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import convex_fixtures as FX
from cardio_ml import data, features
from cardio_ml.convex_client import ConvexClient


def seed_case(c, sig, case, i, row, verbose=True):
    window = FX.window_for(sig, i)
    counts = FX.to_adc_counts(window)
    ts0 = int(time.time() * 1000) - 60_000

    session_id = c.mutation("ecg:startSession")
    if verbose:
        print(f"  session={session_id}")

    c.mutation("monitor:ingestStatus", {
        "deviceId": case["deviceId"], "patientId": case["patientId"],
        "online": True, "sessionId": session_id,
    })

    for k, chunk in enumerate(FX.batches(counts)):
        c.mutation("ecg:insertEcgBatch", {
            "sessionId": session_id,
            "timestamp": ts0 + k * 1000,
            "samples": chunk,
        })
    if verbose:
        print(f"  ecgData: {FX.BATCHES} batches x {FX.BATCH} samples")

    peaks = features.detect_r_peaks(window.astype(np.float64), C.TARGET_FS)
    rr = np.diff(peaks) * 1000.0 / C.TARGET_FS if peaks.size > 1 else np.array([800.0])
    hr = float(60000.0 / np.median(rr)) if rr.size and np.median(rr) > 0 else 75.0
    sqi = float(np.clip(0.5 + 0.4 * (np.abs(window[peaks]).mean() if peaks.size else 0.5), 0, 1))

    beats = 0
    for k in range(1, len(peaks)):
        beat_ts = ts0 + int(peaks[k] / C.TARGET_FS * 1000)
        c.mutation("monitor:ingestHeartbeat", {
            "deviceId": case["deviceId"], "patientId": case["patientId"],
            "sessionId": session_id, "timestamp": beat_ts, "seq": k,
            "rrMs": float(rr[k - 1]), "heartRate": float(60000.0 / rr[k - 1]),
            "sqi": sqi, "rrValid": True,
        })
        beats += 1
    if verbose:
        print(f"  heartbeats: {beats} (hr={hr:.1f} sqi={sqi:.2f})")

    for k in range(10):
        c.mutation("monitor:ingestVitals", {
            "deviceId": case["deviceId"], "patientId": case["patientId"],
            "sessionId": session_id, "timestamp": ts0 + k * 1000,
            "bpm": round(hr + float(np.random.normal(0, 1.5)), 2),
            "spo2": round(float(np.clip(97 + np.random.normal(0, 0.7), 88, 100)), 1),
            "pulseRate": round(hr, 1),
            "perfusion": round(float(np.random.uniform(0.6, 1.4)), 3),
            "ecgSqi": round(sqi, 3), "ppgSqi": round(float(np.random.uniform(0.7, 0.95)), 3),
        })
    if verbose:
        print("  heartRate: 10 rows (1 Hz vitals)")

    hr_series = [60000.0 / v for v in rr if v > 0]
    c.mutation("monitor:upsertBaseline", {
        "deviceId": case["deviceId"],
        "heartRateMean": float(np.mean(hr_series)) if hr_series else hr,
        "heartRateStd": float(np.std(hr_series)) if hr_series else 0.0,
        "spo2Mean": 97.0, "spo2Std": 0.7, "sampleCount": len(hr_series) or 1,
        "windowMs": 120_000,
    })
    if verbose:
        print("  baselines: 1 row")

    return {
        "name": case["name"],
        "deviceId": case["deviceId"],
        "patientId": case["patientId"],
        "sessionId": session_id,
        "record": row["file_name"],
        "patient_source": row["patient_id"],
        "ts0": ts0,
        "heart_rate": hr,
        "sqi": sqi,
        "n_beats": beats,
        "ground_truth": {t: int(row[t]) for t in C.TARGETS},
        "territories": row["territories"],
        "window_sha": FX.digest(counts),
        "counts_min": int(counts.min()),
        "counts_max": int(counts.max()),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(C.CACHE_DIR / "convex_seed.json"))
    args = ap.parse_args()

    c = ConvexClient()
    print(f"convex: {c.url}")

    sig, idx = data.load_cache()
    picked = FX.pick_records(idx)

    manifest = {"url": c.url, "lead": FX.LEAD, "batches": FX.BATCHES,
                "batch_size": FX.BATCH, "cases": []}

    print("\nseeding test devices (all ids prefixed test_ml_):")
    for case in FX.TEST_CASES:
        i, row = picked[case["name"]]
        print(f"\n[{case['name']}] device={case['deviceId']} record={row['file_name']} "
              f"patient={row['patient_id']}")
        manifest["cases"].append(seed_case(c, sig, case, i, row))

    Path(args.out).write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nwrote {args.out}")

    devices = c.query("monitor:listDevices")
    test_devices = [d for d in devices if d["deviceId"].startswith("test_ml_")]
    print(f"\nliveDeviceState rows now: {len(devices)} total, {len(test_devices)} test")
    for d in test_devices:
        print(f"  {d['deviceId']:<18} online={d['online']} hr={d.get('heartRate')} "
              f"spo2={d.get('spo2')} signalState={d.get('signalState')} "
              f"beatSeq={d.get('beatSeq')}")


if __name__ == "__main__":
    main()
