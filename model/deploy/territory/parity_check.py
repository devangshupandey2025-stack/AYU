"""Prove the running territory service matches cardio_ml bit-for-bit, and that it
still refuses single-lead input.

Usage (service already running on :8002):
    python parity_check.py

The 422-on-single-lead assertion is here rather than in the service's own tests
because it is the property that matters most in the field: if a future change
makes the service accept one lead, the region highlight silently becomes
invented anatomy, and nothing about the response would look wrong.
"""

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

MODEL_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(MODEL_ROOT / "deploy"))

import _common  # noqa: E402


def _post(url: str, payload: dict) -> tuple[int, dict]:
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode(),
        headers={"content-type": "application/json"}, method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode() or "{}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8002")
    ap.add_argument("--tol", type=float, default=1e-5)
    args = ap.parse_args()

    man = _common.load_manifest()
    n = int(man["signal"]["window_samples"])
    leads = list(man["territory"]["leads"])

    # Distinct deterministic content per lead: a model that ignored lead identity
    # would still pass with identical windows, so make them differ.
    windows = {
        lead: np.random.default_rng(1000 + i).normal(0, 1, n).astype(np.float32)
        for i, lead in enumerate(leads)
    }

    print(f"territory parity: {len(leads)} leads -> {args.url}")
    rc = _common.run_parity("territory", args.url, None, leads=windows, tol=args.tol)

    # The refusal must survive.
    status, body = _post(
        f"{args.url.rstrip('/')}/predict/region",
        {"leads": {"II": [float(v) for v in windows["II"]]}},
    )
    refused = status == 422
    print(f"single-lead refusal: HTTP {status} "
          f"({'ok' if refused else 'FAILED - single lead was accepted'})")
    if refused:
        print(f"  {str(body.get('detail'))[:120]}")

    return 0 if (rc == 0 and refused) else 1


if __name__ == "__main__":
    raise SystemExit(main())
