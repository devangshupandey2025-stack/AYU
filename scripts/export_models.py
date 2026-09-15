import argparse
import json
import shutil
import sys
import time
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, features, gbm, splits

MODEL_DIR = C.ROOT / "models"


def build_manifest(lead, targets, feature_names, gbm_files, cnn_info, cv_metrics):
    return {
        "version": "0.1.0",
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "dataset": "processed_omi",
        "lead": lead,
        "targets": list(targets),
        "signal": {
            "fs_hz": C.TARGET_FS,
            "window_samples": C.TARGET_SAMPLES,
            "window_seconds": C.TARGET_SAMPLES / C.TARGET_FS,
            "bandpass_hz": [C.HIGHPASS_HZ, C.LOWPASS_HZ],
            "filter_order": C.FILTER_ORDER,
            "normalization": "per_record_median_iqr",
            "units": "mV (raw amplitude; normalization makes the model gain-invariant)",
        },
        "feature_names": list(feature_names),
        "gbm": {"files": gbm_files},
        "cnn": cnn_info,
        "cv_metrics": cv_metrics,
        "notes": [
            "cv_metrics are patient-grouped 5-fold out-of-fold estimates from the "
            "train split, not training-set scores.",
            "The 1929 test records carry no labels and were never scored.",
            "Time_Interval is a presentation-timing artifact and is excluded from "
            "every model exported here.",
        ],
    }


def load_cv_metrics(lead):
    out = {}
    g = C.REPORT_DIR / "gbm_II_all.json"
    c = C.REPORT_DIR / f"cnn_resnet_{lead}.json"
    if g.exists():
        with open(g, encoding="utf-8") as fh:
            res = json.load(fh)["results"]
        out["gbm_no_time"] = {k.split(":")[0]: v for k, v in res.items() if k.endswith(":no_time")}
    if c.exists():
        with open(c, encoding="utf-8") as fh:
            out["cnn_resnet"] = json.load(fh)["results"]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lead", default=C.DEFAULT_LEAD)
    ap.add_argument("--cnn-epochs", type=int, default=30)
    ap.add_argument("--skip-cnn", action="store_true")
    ap.add_argument("--skip-gbm", action="store_true")
    args = ap.parse_args()

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    (MODEL_DIR / "gbm").mkdir(exist_ok=True)
    (MODEL_DIR / "cnn").mkdir(exist_ok=True)

    _, idx = data.load_cache()
    keep = [i for i, r in enumerate(idx) if r["split"] == "train"]
    rows = [idx[i] for i in keep]
    F = np.load(C.CACHE_DIR / f"features_{args.lead}.npy")[keep]

    cols = [i for i, c in enumerate(features.FEATURE_ORDER) if c != gbm.TIME_COL]
    feature_names = [features.FEATURE_ORDER[i] for i in cols]
    Fd = pd.DataFrame(F[:, cols], columns=feature_names)

    targets = [t for t in C.TARGETS if sum(int(r[t]) for r in rows) >= 20]
    print(f"exporting lead={args.lead} targets={targets} features={len(feature_names)}")

    gbm_files = {}
    if not args.skip_gbm:
        for t in targets:
            y = np.array([int(r[t]) for r in rows], dtype=float)
            spw = (len(y) - y.sum()) / max(y.sum(), 1)
            m = lgb.LGBMClassifier(**{**gbm.PARAMS, "scale_pos_weight": spw})
            m.fit(Fd, y)
            rel = f"gbm/{t}.txt"
            m.booster_.save_model(str(MODEL_DIR / rel))
            gbm_files[t] = rel
            print(f"  saved {rel}  (pos={int(y.sum())})")

    cnn_info = None
    if not args.skip_cnn:
        import torch

        from cardio_ml import models

        X, crows = data.load_lead(args.lead, split="train")
        Y = np.vstack([np.array([int(r[t]) for t in targets], dtype=float) for r in crows])
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        print(f"training final CNN on all {len(X)} train records, {args.cnn_epochs} epochs, {device}")

        from torch.utils.data import DataLoader

        from scripts.train_cnn import ECGDataset

        pw = np.where(Y.sum(0) > 0, (len(Y) - Y.sum(0)) / np.maximum(Y.sum(0), 1), 1.0)
        ds = ECGDataset(X, Y.astype(np.float32), augment=True)
        dl = DataLoader(ds, batch_size=128, shuffle=True, drop_last=True, num_workers=0)
        model = models.ResNet1D(len(targets)).to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.cnn_epochs)
        crit = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(pw, dtype=torch.float32, device=device))
        amp = device.type == "cuda"
        scaler = torch.amp.GradScaler("cuda", enabled=amp)
        t0 = time.time()
        for ep in range(args.cnn_epochs):
            model.train()
            tot, nb = 0.0, 0
            for xb, yb in dl:
                xb, yb = xb.to(device), yb.to(device)
                opt.zero_grad(set_to_none=True)
                with torch.amp.autocast("cuda", enabled=amp):
                    loss = crit(model(xb), yb)
                scaler.scale(loss).backward()
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
                scaler.step(opt)
                scaler.update()
                tot += float(loss.detach())
                nb += 1
            sched.step()
            print(f"  epoch {ep+1:02d}/{args.cnn_epochs} loss={tot/max(nb,1):.4f} "
                  f"({time.time()-t0:.0f}s)", flush=True)

        torch.save(model.state_dict(), MODEL_DIR / "cnn" / f"resnet1d_{args.lead}.pt")
        cnn_info = {
            "arch": "resnet",
            "weights": f"cnn/resnet1d_{args.lead}.pt",
            "targets": list(targets),
            "epochs": args.cnn_epochs,
            "trained_on": "all train records",
        }
        print(f"  saved cnn/resnet1d_{args.lead}.pt")

    manifest = build_manifest(
        args.lead, targets, feature_names, gbm_files, cnn_info, load_cv_metrics(args.lead)
    )
    with open(MODEL_DIR / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
    print(f"saved manifest.json")
    return manifest


if __name__ == "__main__":
    main()
