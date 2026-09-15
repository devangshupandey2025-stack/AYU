import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml.convex_client import ConvexClient


def main():
    man = json.loads((C.CACHE_DIR / "convex_seed.json").read_text(encoding="utf-8"))
    c = ConvexClient(man["url"])
    print(f"convex: {man['url']}")
    print(f"test cases seeded: {[x['name'] for x in man['cases']]}\n")

    hdr = (f"{'device':<18}{'ecgData':>9}{'heartRate':>11}{'beats':>7}"
           f"{'baselines':>11}{'anomalies':>11}{'alerts':>8}")
    print(hdr)
    print("-" * len(hdr))
    for x in man["cases"]:
        dev = x["deviceId"]
        e = c.query("ecg:getRecentEcg", {"sessionId": x["sessionId"], "limit": 30})
        v = c.query("monitor:getRecentVitals", {"deviceId": dev, "limit": 100})
        h = c.query("monitor:getRecentHeartbeats", {"deviceId": dev, "limit": 500})
        b = c.query("monitor:getBaseline", {"deviceId": dev})
        a = c.query("anomalies:listAnomaliesForDevice", {"deviceId": dev, "limit": 20})
        al = c.query("monitor:listAlertsForDevice", {"deviceId": dev, "limit": 20})
        print(f"{dev:<18}{len(e):>9}{len(v):>11}{len(h):>7}"
              f"{(1 if b else 0):>11}{len(a):>11}{len(al):>8}")

    print("\npipeline read-through (the chain the model feeds):")
    for x in man["cases"]:
        a = c.query("anomalies:listAnomaliesForDevice",
                    {"deviceId": x["deviceId"], "limit": 5})
        if not a:
            continue
        for row in a[:2]:
            print(f"  anomalies     {x['deviceId']:<18} status={row['status']:<10} "
                  f"ecgScore={row.get('ecgScore')}")
        try:
            s = c.query("assessments:listForDevice",
                        {"deviceId": x["deviceId"], "limit": 5})
            for row in s[:2]:
                print(f"  aiAssessments {x['deviceId']:<18} decision={row['decision']:<10} "
                      f"severity={row['severity']:<8} aiUnavailable={row.get('aiUnavailable')}")
        except Exception as exc:
            print(f"  aiAssessments {x['deviceId']}: {exc}")

    print("\nward overview (test devices):")
    ward = c.query("monitor:getWardOverview")
    for p in ward["patients"]:
        if p["deviceId"].startswith("test_ml_"):
            print(f"  {p['deviceId']:<18} aiStatus={p['aiStatus']:<10} "
                  f"priority={p['priority']:<8} activeAlerts={p['activeAlerts']}")


if __name__ == "__main__":
    main()
