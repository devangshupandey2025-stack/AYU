"""Prove the running CNN service matches cardio_ml bit-for-bit.

Usage (service already running on :8000):
    python parity_check.py
    python parity_check.py --url http://127.0.0.1:8000 --window ../../data/processed/record_100_10sec.npy

An ONNX export that reorders the output columns, or freezes BatchNorm at its
initial statistics, still loads and still returns plausible numbers. The only way
to know is to compare against the PyTorch original on the same input.
"""

import argparse
import sys
from pathlib import Path

import numpy as np

MODEL_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(MODEL_ROOT / "deploy"))

import _common  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--window", default=None,
                    help="a .npy window; defaults to a deterministic random one")
    ap.add_argument("--tol", type=float, default=1e-5)
    args = ap.parse_args()

    n = int(_common.load_manifest()["signal"]["window_samples"])
    if args.window:
        w = np.load(args.window).astype(np.float32).ravel()
        w = w[:n] if w.size >= n else np.pad(w, (0, n - w.size))
        src = args.window
    else:
        w = np.random.default_rng(0).normal(0, 1, n).astype(np.float32)
        src = "random(seed=0)"

    print(f"cnn parity: {src} -> {args.url}")
    return _common.run_parity("cnn", args.url, w, tol=args.tol)


if __name__ == "__main__":
    raise SystemExit(main())
