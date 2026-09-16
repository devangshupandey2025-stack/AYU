"""Checks for the running anomaly service.

There is no reference implementation to compare against bit-for-bit: the model
shipped as ONNX from a training framework that is not in this repository. So this
checks the three properties that are actually verifiable here, and says so rather
than implying a parity that was never measured.

  1. determinism - the same input scores the same twice
  2. discrimination - a strip with a burst scores above the same strip without one
  3. refusal - a payload shorter than one window is rejected, not padded

Usage (service already running on :8003):
    python parity_check.py
"""

import argparse
import json
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

MODEL_ROOT = Path(__file__).resolve().parents[2]


def post(url: str, payload: dict) -> tuple[int, dict]:
    request = urllib.request.Request(
        f"{url.rstrip('/')}/predict",
        data=json.dumps(payload).encode(),
        headers={"content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode() or "{}")


def score(url: str, samples) -> dict:
    status, body = post(url, {"samples": [float(v) for v in samples]})
    if status != 200:
        raise SystemExit(f"predict failed: HTTP {status} {body}")
    return body


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8003")
    args = ap.parse_args()

    manifest = json.loads(
        urllib.request.urlopen(f"{args.url.rstrip('/')}/manifest", timeout=20).read()
    )
    fs = int(manifest["lead"] and 250)
    n = 2500
    t = np.arange(n) / fs

    clean = 0.8 * np.sin(2 * np.pi * 1.2 * t) + 0.05 * np.sin(2 * np.pi * 50 * t)
    bursty = clean.copy()
    bursty[1200:1500] += 3.0 * np.sin(2 * np.pi * 18 * np.arange(300) / fs)

    failures = 0

    def check(name: str, ok: bool, detail: str = "") -> None:
        nonlocal failures
        if not ok:
            failures += 1
        print(f"{'PASS' if ok else 'FAIL'}  {name}{f'  ({detail})' if detail else ''}")

    first = score(args.url, clean)
    second = score(args.url, clean)
    check(
        "same input scores identically",
        first["risk"] == second["risk"],
        f"{first['risk']:.6f} vs {second['risk']:.6f}",
    )

    loud = score(args.url, bursty)
    check(
        "a burst scores above the same strip without one",
        loud["risk"] > first["risk"],
        f"clean {first['risk']:.4f} -> burst {loud['risk']:.4f}",
    )

    print(f"      threshold {manifest['threshold']:.4f}; "
          f"clean flagged={first['flagged']}, burst flagged={loud['flagged']}")

    short = clean[:1000]
    status, _ = post(args.url, {"samples": [float(v) for v in short]})
    check("a sub-window payload is refused", status == 422, f"HTTP {status}")

    real = MODEL_ROOT / "data" / "processed" / "record_100_10sec.npy"
    if real.exists():
        window = np.load(real).astype(float).ravel()[:n]
        result = score(args.url, window)
        print(
            f"      real record_100: max={result['risk']:.4f} "
            f"flagged={result['flagged']} windows={result['windowCount']} "
            f"worst at {result['worstWindow']['startSecond']}s"
        )

    print(f"\n{'all checks passed' if failures == 0 else f'{failures} check(s) FAILED'}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
