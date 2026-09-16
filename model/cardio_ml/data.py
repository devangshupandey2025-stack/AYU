import csv
import shutil

import numpy as np
from scipy import signal

from . import config as C


def _read_meta(split):
    path = C.DATA_ROOT / f"{split}_metadata.csv"
    with open(path, newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def load_index():
    """Metadata rows joined to files that exist on disk.

    767 metadata rows reference records that were never written (dropped for
    amplitude / NaN failures, or an empty processed_file) - joining on the file
    itself is the only safe way to pair signals with labels."""
    rows = []
    for split in ("train", "test"):
        raw = _read_meta(split)
        disk = {p.name for p in (C.DATA_ROOT / split).glob("*.npy")}
        for r in raw:
            pf = (r.get("processed_file") or "").strip()
            if not pf:
                continue
            name = pf.replace("\\", "/").split("/")[-1]
            if name not in disk:
                continue
            rec = {
                "split": split,
                "processed_file": f"{split}/{name}",
                "file_name": name,
                "patient_id": r["Patient_id"].strip(),
                "age": int(r["age"]) if r["age"].strip().lstrip("-").isdigit() else -1,
                "gender": int(r["gender"]) if r["gender"].strip() in ("0", "1") else -1,
                "time_interval": float(r["Time_Interval"]) if r["Time_Interval"].strip() else -1.0,
                "quality_flag": r["quality_flag"].strip(),
            }
            for t in C.TARGETS:
                rec[t] = 1 if (r.get(t) or "").strip() == "1" else 0
            for v in C.VESSEL_COLUMNS:
                rec[v] = r[v].strip() if r.get(v) is not None else "0"
            rec["has_occlusion"] = (
                1 if any(rec[v] == C.OCCLUSION_VALUE for v in C.VESSEL_COLUMNS) else 0
            )
            terr = {C.TERRITORY_OF[v] for v in C.VESSEL_COLUMNS if rec[v] == C.OCCLUSION_VALUE}
            rec["territories"] = ",".join(sorted(terr))
            rec["n_territories"] = len(terr)
            rows.append(rec)
    return rows


def _bandpass(x, fs):
    nyq = fs / 2.0
    b, a = signal.butter(
        C.FILTER_ORDER,
        [C.HIGHPASS_HZ / nyq, C.LOWPASS_HZ / nyq],
        btype="bandpass",
    )
    return signal.filtfilt(b, a, x, axis=0).astype(np.float32)


def process_record(path):
    """Native (5000, 12) float32 -> device-domain (2500, 12) float32.

    Decimated to 250 Hz to match the ESP32 stream, then band-limited to the
    device's 0.5-40 Hz chain so training and deployment see the same signal."""
    x = np.load(path).astype(np.float32)
    x = signal.resample_poly(x, C.TARGET_FS, C.SOURCE_FS, axis=0)
    return _bandpass(x, C.TARGET_FS)


def build_cache(force=False, verbose=True):
    C.CACHE_DIR.mkdir(parents=True, exist_ok=True)
    sig_path = C.CACHE_DIR / "signals.npy"
    idx_path = C.CACHE_DIR / "index.csv"

    if sig_path.exists() and idx_path.exists() and not force:
        if verbose:
            print(f"cache already present: {sig_path}")
        return load_cache()

    rows = load_index()
    if verbose:
        print(f"indexed records: {len(rows)}")

    n = len(rows)
    tmp = C.CACHE_DIR / "signals.tmp.npy"
    arr = np.lib.format.open_memmap(
        tmp, mode="w+", dtype=np.float16, shape=(n, C.TARGET_SAMPLES, len(C.LEAD_NAMES))
    )

    qc = []
    for i, r in enumerate(rows):
        src = C.DATA_ROOT / r["processed_file"]
        try:
            sig = process_record(src)
        except Exception as exc:
            if verbose:
                print(f"  FAILED {r['processed_file']}: {exc}")
            arr[i] = 0
            qc.append({"std": 0.0, "dead_leads": 12, "max_abs": 0.0})
            continue
        arr[i] = sig.astype(np.float16)
        sd = sig.std(axis=0)
        qc.append({
            "std": float(sd.mean()),
            "dead_leads": int((sd < 1e-6).sum()),
            "max_abs": float(np.abs(sig).max()),
        })
        if verbose and (i + 1) % 2000 == 0:
            print(f"  processed {i+1}/{n}")

    arr.flush()
    del arr
    shutil.move(str(tmp), str(sig_path))

    fields = [
        "split", "processed_file", "file_name", "patient_id", "age", "gender",
        "time_interval", "quality_flag", "has_occlusion", "territories",
        "n_territories", "std", "dead_leads", "max_abs",
    ] + C.TARGETS + C.VESSEL_COLUMNS

    with open(idx_path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for r, q in zip(rows, qc):
            out = {k: r.get(k, "") for k in fields}
            out.update(q)
            w.writerow(out)

    if verbose:
        print(f"wrote {sig_path} ({sig_path.stat().st_size / 1e9:.2f} GB)")
    return load_cache()


def load_cache():
    sig = np.load(C.CACHE_DIR / "signals.npy", mmap_mode="r")
    with open(C.CACHE_DIR / "index.csv", newline="", encoding="utf-8") as fh:
        idx = list(csv.DictReader(fh))
    return sig, idx


def load_lead(lead, rows=None, split="train", dtype=np.float32):
    """Return (X, index_rows) for one lead.

    Normalisation is per-record robust scaling (median / IQR), which makes the
    model invariant to absolute gain - this is what sidesteps an uncalibrated
    front end."""
    sig, idx = load_cache()
    li = C.LEAD_NAMES.index(lead)
    sel = []
    for i, r in enumerate(idx):
        if split is not None and r["split"] != split:
            continue
        if rows is not None and i not in rows:
            continue
        sel.append(i)
    X = np.asarray(sig[sel, :, li], dtype=dtype)
    med = np.median(X, axis=1, keepdims=True)
    iqr = np.percentile(X, 75, axis=1, keepdims=True) - np.percentile(X, 25, axis=1, keepdims=True)
    iqr[iqr < 1e-6] = 1.0
    X = (X - med) / iqr
    return X, [idx[i] for i in sel]


def label_matrix(rows, targets=None):
    targets = targets or C.TARGETS
    return np.array([[int(r[t]) for t in targets] for r in rows], dtype=np.float32)


def group_ids(rows):
    return np.array([r["patient_id"] for r in rows])
