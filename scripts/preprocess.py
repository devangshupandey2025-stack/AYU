from pathlib import Path

import wfdb
import numpy as np
import matplotlib.pyplot as plt
from scipy.signal import butter, filtfilt


# ============================================================
# CONFIGURATION
# ============================================================

DATASET = Path(
    r"C:\Users\DEVANGSHU\Desktop\Folders\BlockChain_Project"
    r"\mit-bih-arrhythmia-database-1.0.0"
    r"\mit-bih-arrhythmia-database-1.0.0"
)

RECORD = "100"

LOWCUT = 0.5
HIGHCUT = 40.0
FILTER_ORDER = 4

WINDOW_SECONDS = 10


# ============================================================
# LOAD ECG
# ============================================================

record_path = DATASET / RECORD

record = wfdb.rdrecord(str(record_path))

fs = record.fs
signal = record.p_signal[:, 0].astype(np.float64)

print("=" * 50)
print("ECG INFORMATION")
print("=" * 50)
print(f"Sampling frequency : {fs} Hz")
print(f"Total samples      : {len(signal)}")
print(f"Number of leads    : {record.n_sig}")
print(f"Lead names         : {record.sig_name}")


# ============================================================
# BANDPASS FILTER
# ============================================================

def bandpass_filter(signal, lowcut, highcut, fs, order=4):

    nyquist = 0.5 * fs

    low = lowcut / nyquist
    high = highcut / nyquist

    b, a = butter(
        order,
        [low, high],
        btype="band"
    )

    filtered = filtfilt(b, a, signal)

    return filtered


filtered_signal = bandpass_filter(
    signal,
    LOWCUT,
    HIGHCUT,
    fs,
    FILTER_ORDER
)


# ============================================================
# NORMALIZATION
# ============================================================

mean = np.mean(filtered_signal)
std = np.std(filtered_signal)

normalized_signal = (filtered_signal - mean) / (std + 1e-8)


# ============================================================
# TAKE FIRST 10 SECONDS
# ============================================================

num_samples = int(WINDOW_SECONDS * fs)

raw_window = signal[:num_samples]
processed_window = normalized_signal[:num_samples]

time = np.arange(num_samples) / fs


# ============================================================
# SAVE PROCESSED ECG
# ============================================================

output_dir = Path("data/processed")
output_dir.mkdir(parents=True, exist_ok=True)

output_file = output_dir / "record_100_10sec.npy"

np.save(output_file, processed_window)

print()
print("=" * 50)
print("PREPROCESSING")
print("=" * 50)
print(f"Filter             : {LOWCUT}-{HIGHCUT} Hz")
print(f"Window              : {WINDOW_SECONDS} seconds")
print(f"Window samples      : {num_samples}")
print(f"Output shape        : {processed_window.shape}")
print(f"Saved to            : {output_file}")


# ============================================================
# PLOT RAW ECG
# ============================================================

plt.figure(figsize=(15, 5))

plt.plot(time, raw_window)

plt.title("Raw ECG — Record 100")
plt.xlabel("Time (seconds)")
plt.ylabel("Amplitude (mV)")
plt.grid()

plt.tight_layout()
plt.show()


# ============================================================
# PLOT PROCESSED ECG
# ============================================================

plt.figure(figsize=(15, 5))

plt.plot(time, processed_window)

plt.title("Processed ECG — Record 100")
plt.xlabel("Time (seconds)")
plt.ylabel("Normalized Amplitude")
plt.grid()

plt.tight_layout()
plt.show()