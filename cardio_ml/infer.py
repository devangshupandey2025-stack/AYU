"""Runtime inference path for the single-lead device.

Two things live here that the server needs and that are easy to get wrong:

1. The 10-second window has to be reassembled from ten separate 1 Hz MQTT
   messages, each carrying 250 samples. A dropped message silently splices two
   non-adjacent seconds together, which looks like a rhythm disturbance to any
   model. WindowAssembler tracks seq numbers and refuses to emit a window that
   spans a gap.
2. Normalisation must match training exactly. Training used per-record median /
   IQR on a 0.5-40 Hz band-limited 250 Hz signal - any other scaling puts the
   input off-distribution and the outputs are meaningless."""

from collections import deque
from pathlib import Path

import numpy as np
from scipy import signal

from . import config as C
from . import features


class ECGPreprocessor:
    def __init__(self, fs=C.TARGET_FS, highpass=C.HIGHPASS_HZ, lowpass=C.LOWPASS_HZ):
        self.fs = fs
        nyq = fs / 2.0
        self.b, self.a = signal.butter(
            C.FILTER_ORDER, [highpass / nyq, lowpass / nyq], btype="bandpass"
        )

    def bandpass(self, x):
        x = np.asarray(x, dtype=np.float64).ravel()
        if x.size < 3 * max(len(self.a), len(self.b)):
            return x.astype(np.float32)
        return signal.filtfilt(self.b, self.a, x).astype(np.float32)

    def normalize(self, x):
        x = np.asarray(x, dtype=np.float32)
        med = np.median(x)
        iqr = np.percentile(x, 75) - np.percentile(x, 25)
        if iqr < 1e-6:
            iqr = max(float(np.std(x)), 1e-6)
        return (x - med) / iqr

    def __call__(self, x):
        return self.normalize(self.bandpass(x))


class WindowAssembler:
    """Accumulate 1 Hz / 250-sample batches into a 10 s window.

    Emits only when `samples_per_window` contiguous samples are available and no
    seq gap was seen. `expect_seq` is the next seq value the device should send;
    a mismatch means a message was dropped, so the buffer is reset rather than
    spliced."""

    def __init__(self, samples_per_window=C.TARGET_SAMPLES, batch=C.TARGET_FS):
        self.samples_per_window = samples_per_window
        self.batch = batch
        self.buf = deque()
        self.n = 0
        self.expect_seq = None
        self.gaps = 0

    def push(self, samples, seq=None):
        if seq is not None:
            if self.expect_seq is not None and seq != self.expect_seq:
                self.gaps += 1
                self.buf.clear()
                self.n = 0
            self.expect_seq = seq + 1
        arr = np.asarray(samples, dtype=np.float32).ravel()
        self.buf.append(arr)
        self.n += arr.size
        while self.n > self.samples_per_window and self.buf:
            removed = self.buf.popleft()
            self.n -= removed.size
        if self.n == self.samples_per_window:
            return np.concatenate(list(self.buf))
        return None

    def reset(self):
        self.buf.clear()
        self.n = 0
        self.expect_seq = None


class GBMPredictor:
    """One LightGBM booster per target, using the engineered feature vector."""

    def __init__(self, boosters, feature_names, lead=C.DEFAULT_LEAD):
        self.boosters = boosters
        self.feature_names = list(feature_names)
        self.lead = lead
        self.prep = ECGPreprocessor()
        missing = [n for n in self.feature_names if n not in features.FEATURE_ORDER]
        if missing:
            raise ValueError(f"manifest references unknown features: {missing}")
        self._sel = [features.FEATURE_ORDER.index(n) for n in self.feature_names]

    @classmethod
    def from_manifest(cls, manifest, model_dir, lead=None):
        import lightgbm as lgb

        files = manifest.get("gbm", {}).get("files") or {}
        boosters = {
            t: lgb.Booster(model_file=str(Path(model_dir) / rel))
            for t, rel in files.items()
        }
        return cls(boosters, manifest["feature_names"], lead=lead or manifest["lead"])

    @property
    def targets(self):
        return list(self.boosters)

    def predict(self, window, row=None):
        x = self.prep(window)
        row = row or {"age": -1, "gender": -1, "time_interval": -1}
        f = features.extract(x, C.TARGET_FS, row)[self._sel]
        return {
            t: float(b.predict(f.reshape(1, -1))[0]) for t, b in self.boosters.items()
        }


class CNNPredictor:
    """Trained ResNet1D over the raw single-lead waveform."""

    def __init__(self, model, targets, device="cpu"):
        import torch

        self._torch = torch
        self.model = model.to(device).eval()
        self.targets = list(targets)
        self.device = device
        self.prep = ECGPreprocessor()

    @classmethod
    def from_manifest(cls, manifest, model_dir, device="cpu"):
        import torch

        from . import models

        info = manifest.get("cnn")
        if not info:
            return None
        n_out = len(info["targets"])
        model = (
            models.ResNet1D(n_out)
            if info["arch"] == "resnet"
            else models.InceptionTime1D(n_out)
        )
        state = torch.load(str(Path(model_dir) / info["weights"]), map_location=device)
        model.load_state_dict(state)
        return cls(model, info["targets"], device=device)

    def predict(self, window):
        import torch

        x = self.prep(window)
        t = torch.from_numpy(x).float().view(1, 1, -1).to(self.device)
        with torch.no_grad():
            p = torch.sigmoid(self.model(t)).cpu().numpy()[0]
        return {name: float(v) for name, v in zip(self.targets, p)}


class TerritoryPredictor:
    """Twelve-lead culprit-territory model - the head behind the region highlight.

    Requires every lead the model was trained on. If any are missing it returns
    None rather than interpolating, because the whole point of this head is that
    the territories are distinguishable *only* by comparing leads."""

    def __init__(self, booster, classes, leads, min_confidence=0.55):
        self.booster = booster
        self.classes = list(classes)
        self.leads = list(leads)
        self.min_confidence = float(min_confidence)

    @classmethod
    def from_manifest(cls, manifest, model_dir):
        import lightgbm as lgb

        info = manifest.get("territory")
        if not info:
            return None
        booster = lgb.Booster(model_file=str(Path(model_dir) / info["file"]))
        return cls(booster, info["classes"], info["leads"],
                   info.get("min_confidence", 0.55))

    def predict(self, windows, row=None):
        from . import territory as T

        missing = [l for l in self.leads if l not in windows]
        if missing:
            return None
        vec, used = T.feature_vector_from_windows(windows, row)
        if used != self.leads:
            return None
        proba = self.booster.predict(vec)[0]
        return {c: float(p) for c, p in zip(self.classes, proba)}


class Detector:
    """Single entry point used by the server: raw 10 s window in, scores out.

    Both heads are exposed rather than blended, because the CNN is the stronger
    model on every clinical target and the GBM is kept only as a cross-check.
    Blending them would hide a disagreement that is worth seeing."""

    def __init__(self, model_dir):
        import json

        self.dir = Path(model_dir)
        with open(self.dir / "manifest.json", encoding="utf-8") as fh:
            self.manifest = json.load(fh)
        self.gbm = GBMPredictor.from_manifest(self.manifest, self.dir)
        try:
            self.cnn = CNNPredictor.from_manifest(self.manifest, self.dir)
        except Exception:
            self.cnn = None
        self.territory = TerritoryPredictor.from_manifest(self.manifest, self.dir)
        self.assembler = WindowAssembler(
            self.manifest["signal"]["window_samples"], self.manifest["signal"]["fs_hz"]
        )

    def predict(self, window, row=None):
        out = {"gbm": self.gbm.predict(window, row=row)}
        if self.cnn is not None:
            out["cnn"] = self.cnn.predict(window)
        return out

    def push(self, samples, seq=None, row=None):
        w = self.assembler.push(samples, seq=seq)
        if w is None:
            return None
        return self.predict(w, row=row)

    def predict_region(self, window, row=None):
        """Payload for the 3D viewer.

        Accepts either one lead (the device as built) or a mapping of lead name
        to window (the device with multilead front end). A single lead yields
        mode `single_lead` and no region key at all - the viewer shades the whole
        mesh by risk instead of pointing at anatomy it cannot resolve."""
        if isinstance(window, dict):
            from . import regions

            det_lead = window.get(self.manifest["lead"])
            detection = {}
            if det_lead is not None:
                detection = self.predict(det_lead, row=row).get("cnn", {})
            probs = self.territory.predict(window, row=row) if self.territory else None
            if probs is None:
                return regions.region_payload(None, detection, mode="single_lead")
            payload = regions.region_payload(probs, detection, mode="multilead")
            if payload["region"] and payload["region"]["confidence"] < \
                    self.territory.min_confidence:
                payload["region"]["low_confidence"] = True
            return payload

        detection = self.predict(window, row=row).get("cnn", {})
        from . import regions

        return regions.region_payload(None, detection, mode="single_lead")
