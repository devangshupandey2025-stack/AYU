import numpy as np

from . import config as C


def detect_r_peaks(x, fs):
    """Pan-Tompkins style detector over a single lead.

    Mirrors the on-device chain (derivative -> square -> moving-window
    integration -> adaptive threshold with refractory) so that offline
    features are derived the same way the firmware derives them."""
    from scipy import signal as sg

    nyq = fs / 2.0
    b, a = sg.butter(2, [5.0 / nyq, 20.0 / nyq], btype="bandpass")
    y = sg.filtfilt(b, a, x)

    d = np.ediff1d(y, to_begin=0.0)
    s = d ** 2
    win = max(1, int(0.150 * fs))
    integ = np.convolve(s, np.ones(win) / win, mode="same")

    if integ.max() <= 0:
        return np.array([], dtype=int)

    thr = 0.25 * np.percentile(integ, 99)
    refractory = int(0.200 * fs)
    peaks, last = [], -refractory
    above = integ > thr
    i = 0
    n = len(integ)
    while i < n:
        if above[i]:
            j = i
            while j < n and above[j]:
                j += 1
            seg = integ[i:j]
            k = i + int(np.argmax(seg))
            if k - last >= refractory:
                peaks.append(k)
                last = k
            i = j
        else:
            i += 1

    if not peaks:
        return np.array([], dtype=int)

    peaks = np.array(peaks, dtype=int)
    search = int(0.05 * fs)
    refined = []
    for p in peaks:
        lo, hi = max(0, p - search), min(len(x), p + search + 1)
        if hi > lo:
            refined.append(lo + int(np.argmax(np.abs(x[lo:hi]))))
    return np.array(sorted(set(refined)), dtype=int)


def _qrs_bounds(x, r, fs):
    """Approximate QRS onset/offset by walking out from R until the local
    slope drops below a fraction of the peak slope."""
    d = np.abs(np.gradient(x))
    lo = max(0, r - int(0.12 * fs))
    hi = min(len(x), r + int(0.16 * fs))
    local = d[lo:hi]
    if local.size == 0 or local.max() <= 0:
        return r - int(0.04 * fs), r + int(0.04 * fs)
    thr = 0.15 * local.max()
    onset, off = lo, hi - 1
    k = r
    while k > lo and d[k] > thr:
        k -= 1
    onset = k
    k = r
    while k < hi - 1 and d[k] > thr:
        k += 1
    off = k
    return onset, off


def _baseline(x, onset, fs):
    lo = max(0, onset - int(0.08 * fs))
    hi = max(lo + 1, onset - int(0.01 * fs))
    seg = x[lo:hi]
    if seg.size == 0:
        return 0.0
    return float(np.median(seg))


def beat_features(x, r_peaks, fs):
    """Per-beat morphology: R amplitude, QRS width, J-point and ST levels at
    40/60/80 ms, ST slope, T-wave amplitude and polarity, Q depth."""
    out = []
    kept = []
    for r in r_peaks:
        if r - int(0.25 * fs) < 0 or r + int(0.45 * fs) >= len(x):
            continue
        kept.append(int(r))
        onset, off = _qrs_bounds(x, r, fs)
        base = _baseline(x, onset, fs)
        rel = x - base

        q_lo = max(0, onset - int(0.05 * fs))
        q_seg = rel[q_lo:max(q_lo + 1, onset)]
        q_depth = float(-np.min(q_seg)) if q_seg.size else 0.0

        r_amp = float(rel[r])
        s_lo, s_hi = off, min(len(x), off + int(0.06 * fs))
        s_seg = rel[s_lo:s_hi]
        s_depth = float(-np.min(s_seg)) if s_seg.size else 0.0

        j = off
        rec = {
            "r_amp": r_amp,
            "q_depth": q_depth,
            "s_depth": s_depth,
            "rs_ratio": r_amp / (s_depth + 1e-6),
            "qrs_ms": (off - onset) * 1000.0 / fs,
            "rr_ms": np.nan,
        }
        for ms in (40, 60, 80):
            idx = min(len(x) - 1, j + int(ms / 1000.0 * fs))
            rec[f"st_{ms}"] = float(rel[idx])
        idx80 = min(len(x) - 1, j + int(0.08 * fs))
        rec["st_slope"] = float((rel[idx80] - rel[j]) / 0.08)

        t_lo = min(len(x) - 1, j + int(0.10 * fs))
        t_hi = min(len(x), j + int(0.40 * fs))
        if t_hi > t_lo:
            t_seg = rel[t_lo:t_hi]
            k = int(np.argmax(np.abs(t_seg)))
            rec["t_amp"] = float(t_seg[k])
            rec["t_polarity"] = 1.0 if t_seg[k] >= 0 else -1.0
            rec["t_time_ms"] = (t_lo + k - j) * 1000.0 / fs
        else:
            rec["t_amp"] = 0.0
            rec["t_polarity"] = 0.0
            rec["t_time_ms"] = 0.0
        out.append(rec)

    for i in range(1, len(out)):
        out[i]["rr_ms"] = float(kept[i] - kept[i - 1]) * 1000.0 / fs
    return out


def spectral_features(x, fs):
    from scipy import signal as sg

    f, pxx = sg.welch(x, fs=fs, nperseg=min(256, len(x)))
    total = float(np.trapezoid(pxx, f)) + 1e-12
    feats = {}
    for lo, hi, name in ((0.5, 3, "p_vlf"), (3, 8, "p_lf"), (8, 20, "p_hf"), (20, 40, "p_hf2")):
        m = (f >= lo) & (f < hi)
        feats[name] = float(np.trapezoid(pxx[m], f[m]) / total) if m.any() else 0.0
    feats["spectral_entropy"] = float(
        -np.sum((pxx / (pxx.sum() + 1e-12)) * np.log(pxx / (pxx.sum() + 1e-12) + 1e-12))
    )
    return feats


FEATURE_ORDER = [
    "hr_mean", "hr_std", "rr_mean", "rr_std", "rmssd", "pnn50", "rr_min", "rr_max",
    "n_beats", "peak_amp_cv",
    "r_amp_med", "r_amp_iqr", "q_depth_med", "s_depth_med", "rs_ratio_med",
    "qrs_ms_med", "qrs_ms_iqr",
    "st_40_med", "st_60_med", "st_80_med", "st_40_iqr", "st_60_iqr", "st_slope_med",
    "t_amp_med", "t_polarity_med", "t_time_ms_med",
    "seg_std", "seg_max_abs", "dead_lead",
    "p_vlf", "p_lf", "p_hf", "p_hf2", "spectral_entropy",
    "age", "gender", "log_time_interval",
]


def _agg(vals, key):
    v = [b[key] for b in vals if b.get(key) is not None and np.isfinite(b[key])]
    return float(np.median(v)) if v else 0.0


def _agg_iqr(vals, key):
    v = [b[key] for b in vals if b.get(key) is not None and np.isfinite(b[key])]
    if len(v) < 2:
        return 0.0
    return float(np.percentile(v, 75) - np.percentile(v, 25))


def extract(x, fs, row):
    """Single-lead record -> fixed-length clinical feature vector."""
    x = np.asarray(x, dtype=np.float64)
    f = {k: 0.0 for k in FEATURE_ORDER}
    f["age"] = float(row.get("age", -1))
    f["gender"] = float(row.get("gender", -1))
    ti = float(row.get("time_interval", -1) or -1)
    f["log_time_interval"] = float(np.log1p(ti)) if ti > 0 else 0.0
    f["seg_std"] = float(x.std())
    f["seg_max_abs"] = float(np.abs(x).max())
    f["dead_lead"] = 1.0 if x.std() < 1e-6 else 0.0
    if f["dead_lead"]:
        return np.array([f[k] for k in FEATURE_ORDER], dtype=np.float32)

    peaks = detect_r_peaks(x, fs)
    f["n_beats"] = float(len(peaks))
    if len(peaks) < 3:
        f.update(spectral_features(x, fs))
        return np.array([f[k] for k in FEATURE_ORDER], dtype=np.float32)

    beats = beat_features(x, peaks, fs)
    rr = np.diff(peaks) * 1000.0 / fs
    if rr.size:
        f["hr_mean"] = float(60000.0 / np.median(rr)) if np.median(rr) > 0 else 0.0
        inst_hr = 60000.0 / rr
        f["hr_std"] = float(inst_hr.std())
        f["rr_mean"] = float(rr.mean())
        f["rr_std"] = float(rr.std())
        f["rr_min"] = float(rr.min())
        f["rr_max"] = float(rr.max())
        if rr.size > 1:
            f["rmssd"] = float(np.sqrt(np.mean(np.diff(rr) ** 2)))
            f["pnn50"] = float(np.mean(np.abs(np.diff(rr)) > 50))
    if peaks.size >= 2:
        amps = np.abs(x[peaks])
        f["peak_amp_cv"] = float(amps.std() / (amps.mean() + 1e-9))

    if beats:
        f["r_amp_med"] = _agg(beats, "r_amp")
        f["r_amp_iqr"] = _agg_iqr(beats, "r_amp")
        f["q_depth_med"] = _agg(beats, "q_depth")
        f["s_depth_med"] = _agg(beats, "s_depth")
        f["rs_ratio_med"] = _agg(beats, "rs_ratio")
        f["qrs_ms_med"] = _agg(beats, "qrs_ms")
        f["qrs_ms_iqr"] = _agg_iqr(beats, "qrs_ms")
        for ms in (40, 60, 80):
            f[f"st_{ms}_med"] = _agg(beats, f"st_{ms}")
        f["st_40_iqr"] = _agg_iqr(beats, "st_40")
        f["st_60_iqr"] = _agg_iqr(beats, "st_60")
        f["st_slope_med"] = _agg(beats, "st_slope")
        f["t_amp_med"] = _agg(beats, "t_amp")
        f["t_polarity_med"] = _agg(beats, "t_polarity")
        f["t_time_ms_med"] = _agg(beats, "t_time_ms")

    f.update(spectral_features(x, fs))
    return np.array([f[k] for k in FEATURE_ORDER], dtype=np.float32)


def build_features(X, rows, verbose=True):
    fs = C.TARGET_FS
    out = np.zeros((len(rows), len(FEATURE_ORDER)), dtype=np.float32)
    for i, (x, r) in enumerate(zip(X, rows)):
        out[i] = extract(x, fs, r)
        if verbose and (i + 1) % 2000 == 0:
            print(f"  features {i+1}/{len(rows)}")
    return out
