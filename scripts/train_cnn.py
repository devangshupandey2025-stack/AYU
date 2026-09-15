import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, Dataset

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, metrics, models, splits


class ECGDataset(Dataset):
    def __init__(self, X, Y, augment=False, rng=None):
        self.X = torch.from_numpy(X).unsqueeze(1)
        self.Y = torch.from_numpy(Y)
        self.augment = augment
        self.rng = rng or np.random.default_rng(0)

    def __len__(self):
        return len(self.X)

    def __getitem__(self, i):
        x = self.X[i]
        if self.augment:
            shift = int(self.rng.integers(-50, 50))
            x = torch.roll(x, shift, dims=-1)
            x = x * float(self.rng.uniform(0.9, 1.1))
            x = x + torch.randn_like(x) * 0.02
        return x, self.Y[i]


def mean_auprc(y, p, mask):
    from sklearn.metrics import average_precision_score

    vals = []
    for j in np.where(mask)[0]:
        if y[:, j].sum() > 0:
            vals.append(average_precision_score(y[:, j], p[:, j]))
    return float(np.mean(vals)) if vals else 0.0


def train_fold(Xtr, Ytr, Xva, Yva, arch, pos_weight, args, device):
    rng = np.random.default_rng(C.SEED)
    ds = ECGDataset(Xtr, Ytr, augment=True, rng=rng)
    dl = DataLoader(ds, batch_size=args.batch_size, shuffle=True, drop_last=True,
                    num_workers=0)
    model = arch(len(C.TARGETS)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs)
    crit = nn.BCEWithLogitsLoss(pos_weight=torch.tensor(pos_weight, device=device))
    use_amp = device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    Xva_t = torch.from_numpy(Xva).unsqueeze(1).to(device)
    mask = Ytr.sum(axis=0) >= 20
    best, best_state, bad = -1.0, None, 0

    for ep in range(args.epochs):
        model.train()
        for xb, yb in dl:
            xb, yb = xb.to(device), yb.to(device)
            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=use_amp):
                loss = crit(model(xb), yb)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            scaler.step(opt)
            scaler.update()
        sched.step()

        model.eval()
        with torch.no_grad(), torch.amp.autocast("cuda", enabled=use_amp):
            pv = torch.sigmoid(model(Xva_t)).float().cpu().numpy()
        score = mean_auprc(Yva, pv, mask)
        if score > best:
            best, bad = score, 0
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
        else:
            bad += 1
            if bad >= args.patience:
                break
        if args.verbose:
            print(f"    ep{ep+1:02d} val_mean_auprc={score:.4f} best={best:.4f}", flush=True)

    model.load_state_dict(best_state)
    model.eval()
    with torch.no_grad(), torch.amp.autocast("cuda", enabled=use_amp):
        oof = torch.sigmoid(model(Xva_t)).float().cpu().numpy()
    return oof, best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lead", default=C.DEFAULT_LEAD)
    ap.add_argument("--arch", default="resnet", choices=["resnet", "inception"])
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--patience", type=int, default=8)
    ap.add_argument("--batch-size", type=int, default=128)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--tag", default=None)
    args = ap.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"device={device} arch={args.arch} lead={args.lead}")
    if device.type == "cuda":
        print(f"gpu={torch.cuda.get_device_name(0)}")

    X, rows = data.load_lead(args.lead, split="train")
    Y = data.label_matrix(rows)
    if args.limit:
        X, Y, rows = X[:args.limit], Y[:args.limit], rows[:args.limit]
    print(f"X={X.shape} Y={Y.shape}")
    print("positives:", {t: int(Y[:, i].sum()) for i, t in enumerate(C.TARGETS)})

    folds = splits.patient_folds(rows)
    pos_weight = np.where(Y.sum(0) > 0, (len(Y) - Y.sum(0)) / np.maximum(Y.sum(0), 1), 1.0)

    arch = models.ResNet1D if args.arch == "resnet" else models.InceptionTime1D
    oof = np.zeros_like(Y)
    t0 = time.time()
    for k, tr, va in splits.fold_iter(folds):
        print(f"  fold {k}: train={len(tr)} val={len(va)}", flush=True)
        p, sc = train_fold(X[tr], Y[tr], X[va], Y[va], arch, pos_weight, args, device)
        oof[va] = p
        print(f"    fold {k} best_val_mean_auprc={sc:.4f}  ({time.time()-t0:.0f}s)", flush=True)

    print(f"\n{'target':<10}{'AUPRC':>8}{'AUROC':>8}{'sens@90':>9}{'base':>8}")
    print("-" * 43)
    results = {}
    for i, t in enumerate(C.TARGETS):
        if Y[:, i].sum() < 20:
            continue
        r = metrics.evaluate_binary(Y[:, i], oof[:, i], name=t, n_boot=200)
        results[t] = r
        print(f"{t:<10}{r['auprc']:>8.3f}{r['auroc']:>8.3f}"
              f"{r['sens_at_spec90']:>9.3f}{r['baseline_auprc']:>8.3f}")

    tag = args.tag or f"cnn_{args.arch}_{args.lead}"
    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    with open(C.REPORT_DIR / f"{tag}.json", "w", encoding="utf-8") as fh:
        json.dump({"arch": args.arch, "lead": args.lead, "results": results}, fh, indent=2)
    np.savez(C.CACHE_DIR / f"oof_{tag}.npz", **{t: oof[:, i] for i, t in enumerate(C.TARGETS)})
    print(f"\nwrote reports/{tag}.json")


if __name__ == "__main__":
    main()
