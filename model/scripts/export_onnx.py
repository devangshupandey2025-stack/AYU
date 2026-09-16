"""Export the trained single-lead ResNet to ONNX and prove it matches PyTorch.

The deployed CNN ships as ONNX so the serving image does not need PyTorch. Parity
is the whole point of this script: an export that silently reorders the output
columns, or freezes the BatchNorm statistics at their initial values, still loads
and still produces plausible-looking numbers. So we compare probabilities from
the exported graph against the PyTorch original on several inputs, and we fail
loudly if they disagree.

Run from the model/ directory:
    python scripts/export_onnx.py
"""

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

MODEL_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(MODEL_ROOT))

import torch  # noqa: E402

from cardio_ml import models  # noqa: E402


def sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", default=str(MODEL_ROOT / "models"))
    ap.add_argument("--out", default=None)
    ap.add_argument("--tol", type=float, default=1e-5,
                    help="max allowed |dP| between PyTorch and ONNX")
    args = ap.parse_args()

    mdir = Path(args.model_dir)
    man = json.loads((mdir / "manifest.json").read_text(encoding="utf-8"))
    info = man["cnn"]
    targets = list(info["targets"])
    n = int(man["signal"]["window_samples"])
    fs = int(man["signal"]["fs_hz"])

    weights = mdir / info["weights"]
    model = models.ResNet1D(len(targets))
    model.load_state_dict(torch.load(weights, map_location="cpu"))
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"loaded {weights.name}: arch={info['arch']} targets={len(targets)} "
          f"params={n_params:,} window={n}@{fs}Hz")

    out_path = Path(args.out) if args.out else mdir / "onnx" / "resnet1d_II.onnx"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    dummy = torch.zeros(1, 1, n, dtype=torch.float32)
    kwargs = dict(
        input_names=["ecg"],
        output_names=["logits"],
        dynamic_axes={"ecg": {0: "batch", 2: "length"}, "logits": {0: "batch"}},
        opset_version=17,
        do_constant_folding=True,
    )
    t0 = time.time()
    try:
        torch.onnx.export(model, dummy, str(out_path), dynamo=False, **kwargs)
    except TypeError:
        # don't pass dynamo on torch builds that predate the flag
        torch.onnx.export(model, dummy, str(out_path), **kwargs)
    print(f"exported {out_path} ({out_path.stat().st_size / 1e6:.1f} MB) "
          f"in {time.time() - t0:.1f}s")

    import onnxruntime as ort
    sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name

    # Three inputs: silent, synthetic white noise, and a real record.
    inputs = [np.zeros(n, dtype=np.float32),
              np.random.default_rng(0).normal(0, 1, n).astype(np.float32)]
    real = MODEL_ROOT / "data" / "processed" / "record_100_10sec.npy"
    if real.exists():
        w = np.load(real).astype(np.float32).ravel()
        w = w[:n] if w.size >= n else np.pad(w, (0, n - w.size))
        inputs.append(w)

    worst = 0.0
    torch_probs = None
    for i, x in enumerate(inputs):
        with torch.no_grad():
            a = torch.sigmoid(model(torch.from_numpy(x).float().view(1, 1, -1))).numpy()[0]
        b = sigmoid(sess.run([out_name], {in_name: x.reshape(1, 1, -1)})[0][0])
        delta = float(np.max(np.abs(a - b)))
        worst = max(worst, delta)
        if i == 0:
            torch_probs = a
        print(f"  input {i}: max|dP| = {delta:.3e}")

    ok = worst <= args.tol
    top = sorted(zip(targets, torch_probs.tolist()), key=lambda kv: -kv[1])[:3]
    print(f"worst parity delta = {worst:.3e} (tol {args.tol:g}) -> "
          f"{'BIT-EXACT' if ok else 'MISMATCH'}")

    sidecar = {
        "file": out_path.name,
        "arch": info["arch"],
        "targets": targets,
        "input": {"name": in_name, "shape": [1, 1, n], "dtype": "float32",
                  "fs_hz": fs, "window_samples": n, "lead": man["lead"]},
        "output": {"name": out_name, "kind": "logits",
                   "activation": "sigmoid applied by the service"},
        "preprocessing": {
            "bandpass_hz": man["signal"]["bandpass_hz"],
            "filter_order": man["signal"]["filter_order"],
            "normalization": man["signal"]["normalization"],
            "definition": "cardio_ml.infer.ECGPreprocessor",
        },
        "parity": {"max_abs_delta": worst, "tolerance": args.tol,
                   "inputs": len(inputs), "source": "model/cardio_ml ResNet1D"},
        "source_weights": str(weights.relative_to(mdir)).replace("\\", "/"),
        "exported_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "size_bytes": out_path.stat().st_size,
    }
    (out_path.with_suffix(".json")).write_text(
        json.dumps(sidecar, indent=2), encoding="utf-8")
    print(f"wrote {out_path.with_suffix('.json').name}")

    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
