import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml.convex_client import ConvexClient, ConvexError, _read_env, resolve_cloud_url


def main():
    env = _read_env()
    print("env keys found:", sorted(env))
    url = resolve_cloud_url(env)
    print("cloud url:", url)

    c = ConvexClient(url)

    print("\n-- query probe: monitor:listDevices --")
    try:
        devices = c.query("monitor:listDevices")
        print(f"  OK, {len(devices)} liveDeviceState rows")
        for d in devices[:5]:
            print(f"    {d.get('deviceId')} patient={d.get('patientId')} "
                  f"online={d.get('online')} hr={d.get('heartRate')}")
    except ConvexError as e:
        print(f"  FAILED: {e}")

    print("\n-- mutation probe: ecg:startSession --")
    try:
        sid = c.mutation("ecg:startSession")
        print(f"  OK, sessionId = {sid}")
    except ConvexError as e:
        print(f"  FAILED: {e}")
        return 1

    print("\n-- query probe: ecg:getRecentEcg on that session --")
    try:
        rows = c.query("ecg:getRecentEcg", {"sessionId": sid, "limit": 5})
        print(f"  OK, {len(rows)} rows (new session, expect 0)")
    except ConvexError as e:
        print(f"  FAILED: {e}")
        return 1

    print("\nPROBE PASSED - HTTP API accepts public queries and mutations")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
