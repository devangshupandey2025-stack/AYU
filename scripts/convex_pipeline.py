import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import infer
from cardio_ml.convex_client import ConvexClient, ConvexError

MODEL_DIR = C.ROOT / "models"


def section(t):
    print(f"\n{'=' * 78}\n{t}\n{'=' * 78}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", default=str(C.CACHE_DIR / "convex_seed.json"))
    ap.add_argument("--emit", action="store_true",
                    help="ingest the model score as an anomaly (triggers the AI chain)")
    ap.add_argument("--readback-only", action="store_true",
                    help="skip the write, just show the chain from a previous run")
    args = ap.parse_args()

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    man = json.loads(Path(args.seed).read_text(encoding="utf-8"))
    c = ConvexClient(man["url"])
    det = infer.Detector(MODEL_DIR)

    section("PHASE 1 - read back what the device writes")
    print("These are the tables the ESP32 feeds: ecgData, heartRate, heartbeats.")
    for case in man["cases"]:
        dev = case["deviceId"]
        print(f"\n[{case['name']}] {dev}")

        live = c.query("monitor:getLiveState", {"deviceId": dev})
        if live:
            print(f"  liveDeviceState  online={live['online']} "
                  f"hr={live.get('heartRate')} spo2={live.get('spo2')} "
                  f"perfusion={live.get('perfusion')} ecgSqi={live.get('ecgSqi')} "
                  f"signalState={live.get('signalState')}")

        vit = c.query("monitor:getRecentVitals", {"deviceId": dev, "limit": 100})
        if vit:
            bpm = [v["bpm"] for v in vit if v.get("hrValid") is not False]
            sp = [v["spo2"] for v in vit if v.get("spo2") is not None]
            line = (f"  heartRate        {len(vit)} rows, "
                    f"hr mean={np.mean(bpm):.1f} range=[{min(bpm):.0f},{max(bpm):.0f}]")
            if sp:
                line += f", spo2 mean={np.mean(sp):.1f}"
            print(line)

        beats = c.query("monitor:getRecentHeartbeats", {"deviceId": dev, "limit": 500})
        if beats:
            rr = [b["rrMs"] for b in beats]
            print(f"  heartbeats       {len(beats)} rows, rr mean={np.mean(rr):.0f}ms "
                  f"valid={sum(1 for b in beats if b['rrValid'])}/{len(beats)} "
                  f"sqi mean={np.mean([b['sqi'] for b in beats]):.2f}")

        base = c.query("monitor:getBaseline", {"deviceId": dev})
        if base:
            print(f"  baselines        hrMean={base['heartRateMean']:.1f} "
                  f"±{base['heartRateStd']:.1f} n={base['sampleCount']} "
                  f"window={base['windowMs'] / 1000:.0f}s")

        ecg = c.query("ecg:getRecentEcg", {"sessionId": case["sessionId"], "limit": 30})
        n = sum(len(r["samples"]) for r in ecg)
        print(f"  ecgData          {len(ecg)} batches, {n} samples "
              f"({n / C.TARGET_FS:.1f}s)")

    section("PHASE 2 - model scores the ECG that came back from Convex")
    print("Multi-label, so the question is where the true labels rank, not whether")
    print("a correlated comorbidity also fires (PCI/UA co-occur with STEMI by design).")
    scored = []
    for case in man["cases"]:
        rows = c.query("ecg:getRecentEcg",
                       {"sessionId": case["sessionId"], "limit": 30})
        counts = np.concatenate([np.asarray(r["samples"]) for r in rows])
        out = det.predict(counts.astype(np.float32))
        truth = [k for k, v in case["ground_truth"].items() if v == 1]
        scores = out["cnn"]
        order = sorted(C.TARGETS, key=lambda k: -scores[k])
        ranks = {k: order.index(k) + 1 for k in C.TARGETS}
        others = [scores[k] for k in C.TARGETS if k not in truth]
        top_other = max(others) if others else 0.0

        if not truth:
            verdict = "CLEAN" if top_other < 0.5 else "FALSE POSITIVE"
        elif all(ranks[k] <= 3 for k in truth):
            verdict = "HIT"
        elif all(scores[k] > 0.5 for k in truth):
            verdict = "PARTIAL"
        else:
            verdict = "MISS"

        print(f"\n  [{case['name']}] {case['record']}")
        print(f"    cnn ranked: " + "  ".join(
            f"{i+1}.{k}={scores[k]:.3f}" for i, k in enumerate(order[:5])))
        print(f"    truth     : " + ", ".join(
            f"{k} (rank {ranks[k]}, {scores[k]:.3f})" for k in truth) or "none")
        print(f"    max non-truth score = {top_other:.3f}  -> {verdict}")
        if truth and not all(scores[k] > 0.5 for k in truth):
            gb = out["gbm"]
            print(f"    gbm held  : " + "  ".join(
                f"{k}={gb[k]:.3f}" for k in truth))
        scored.append((case, out, truth, verdict))

    if not args.emit and not args.readback_only:
        print("\n(run with --emit to push these scores into `anomalies`)")
        return

    section("PHASE 3 - write the model score into `anomalies`")
    if args.readback_only:
        case = next(c for c in man["cases"]
                    if any(v == 1 for v in c["ground_truth"].values()))
        print("  skipped (--readback-only): showing the chain left by the previous run")
        res = None
    else:
        print("ingestAnomaly schedules ai.validateAnomaly, which is the only writer of")
        print("`aiAssessments` and can raise an alert. One anomaly, positive case only.")
        hits = [s for s in scored if s[3] == "HIT"]
        positive = hits[0] if hits else [s for s in scored if s[2]][0]
        case, out, truth, verdict = positive
        score = float(out["cnn"]["OMI"])
        res = c.mutation("anomalies:ingestAnomaly", {
            "deviceId": case["deviceId"],
            "patientId": case["patientId"],
            "sessionId": case["sessionId"],
            "type": "ecg_anomaly",
            "source": "ml_detector",
            "model": "cardio_ml_resnet1d",
            "modelVersion": "0.1.0",
            "score": max(0.0, min(1.0, score)),
            "confidence": max(0.0, min(1.0, score)),
            "durationMs": 10_000,
            "ecgScore": max(0.0, min(1.0, score)),
            "signalQuality": max(0.0, min(1.0, float(case["sqi"]))),
        })
        print(f"  anomalyId={res['anomalyId']} clusterId={res['clusterId']}")
        print(f"  ai validation scheduled in {res['delayMs']} ms")

    section("PHASE 4 - read the decision chain back")
    if not args.readback_only:
        print("waiting for the AI validation to land...")
        time.sleep(25)

    anoms = c.query("anomalies:listAnomaliesForDevice",
                    {"deviceId": case["deviceId"], "limit": 5})
    for a in anoms[:3]:
        print(f"  anomaly      type={a['type']} status={a['status']} "
              f"score={a['score']:.3f} ecgScore={a.get('ecgScore')} "
              f"model={a['model']} v{a['modelVersion']}")
        if a.get("assessmentId"):
            print(f"               assessmentId={a['assessmentId']}")

    try:
        assess = c.query("assessments:listForDevice",
                         {"deviceId": case["deviceId"], "limit": 5})
    except ConvexError as e:
        assess = []
        print(f"  aiAssessments query failed: {e}")
    for s in assess[:3]:
        print(f"  aiAssessment decision={s['decision']} severity={s['severity']} "
              f"confidence={s['confidence']:.2f} aiUnavailable={s.get('aiUnavailable')}")
        print(f"               model={s['modelName']} v{s['modelVersion']}")
        print(f"               summary={s['summary'][:110]}")
        if s.get("evidence"):
            for ev in s["evidence"][:3]:
                print(f"               evidence: {ev[:100]}")

    alerts = c.query("monitor:listAlertsForDevice",
                     {"deviceId": case["deviceId"], "limit": 5})
    for a in alerts[:3]:
        print(f"  alert        kind={a['kind']} severity={a['severity']} "
              f"status={a.get('status')} aiConfidence={a.get('aiConfidence')}")
        print(f"               message={a['message'][:110]}")
        print(f"               value={a['value']:.2f} baseline={a['baseline']:.2f} "
              f"z={a['zScore']:.2f}")

    section("PHASE 5 - ward overview")
    ward = c.query("monitor:getWardOverview")
    print(f"  summary: {ward['summary']}")
    for p in ward["patients"]:
        if p["deviceId"].startswith("test_ml_"):
            print(f"  {p['deviceId']:<18} connectivity={p['connectivity']:<14} "
                  f"aiStatus={p['aiStatus']:<10} priority={p['priority']:<8} "
                  f"alerts={p['activeAlerts']}")


if __name__ == "__main__":
    main()
