import os
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import wfdb

from scipy.signal import butter, sosfiltfilt
from tqdm import tqdm


# ============================================================
# CONFIGURATION
# ============================================================

BASE_DIR = Path(r"C:\Users\DEVANGSHU\Desktop\AYU\29925314")

CSV_DIR = BASE_DIR / "CSV" / "CSV"
ECG_DIR = BASE_DIR / "ECG_row_data" / "row_data"

OUTPUT_DIR = BASE_DIR / "processed_omi"

TRAIN_CSV = CSV_DIR / "train.csv"
TEST_CSV = CSV_DIR / "test.csv"

TRAIN_OUTPUT = OUTPUT_DIR / "train"
TEST_OUTPUT = OUTPUT_DIR / "test"

TRAIN_METADATA = OUTPUT_DIR / "train_metadata.csv"
TEST_METADATA = OUTPUT_DIR / "test_metadata.csv"


# ECG configuration
EXPECTED_FS = 500
EXPECTED_SAMPLES = 5000
EXPECTED_LEADS = 12

LOWCUT = 0.05
HIGHCUT = 40.0
FILTER_ORDER = 4


LEAD_NAMES = [
    "I",
    "II",
    "III",
    "aVR",
    "aVL",
    "aVF",
    "V1",
    "V2",
    "V3",
    "V4",
    "V5",
    "V6",
]


# ============================================================
# CREATE OUTPUT DIRECTORIES
# ============================================================

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
TRAIN_OUTPUT.mkdir(parents=True, exist_ok=True)
TEST_OUTPUT.mkdir(parents=True, exist_ok=True)


# ============================================================
# BANDPASS FILTER
# ============================================================

def bandpass_filter(signal, fs=500):
    """
    Apply zero-phase Butterworth bandpass filter.

    Input:
        signal: shape (samples, leads)

    Output:
        filtered signal: shape (samples, leads)
    """

    nyquist = fs / 2.0

    low = LOWCUT / nyquist
    high = HIGHCUT / nyquist

    sos = butter(
        FILTER_ORDER,
        [low, high],
        btype="bandpass",
        output="sos"
    )

    filtered = sosfiltfilt(
        sos,
        signal,
        axis=0
    )

    return filtered


# ============================================================
# PROCESS ONE ECG
# ============================================================

def process_ecg(record_path, output_path):
    """
    Read, validate, filter and save one ECG.

    Returns:
        quality_flag
        quality_reason
    """

    try:

        # ----------------------------------------------------
        # Read WFDB ECG
        # ----------------------------------------------------

        record = wfdb.rdrecord(str(record_path))

        signal = record.p_signal

        if signal is None:
            return "BAD", "No signal found"

        # ----------------------------------------------------
        # Validate sampling frequency
        # ----------------------------------------------------

        if record.fs != EXPECTED_FS:
            return "BAD", f"Unexpected sampling rate: {record.fs}"

        # ----------------------------------------------------
        # Validate dimensions
        # ----------------------------------------------------

        if signal.shape[0] != EXPECTED_SAMPLES:
            return "BAD", (
                f"Unexpected samples: {signal.shape[0]}"
            )

        if signal.shape[1] != EXPECTED_LEADS:
            return "BAD", (
                f"Unexpected leads: {signal.shape[1]}"
            )

        # ----------------------------------------------------
        # Check for NaN / Inf
        # ----------------------------------------------------

        if not np.all(np.isfinite(signal)):
            return "BAD", "NaN or Inf detected"

        # ----------------------------------------------------
        # Check lead names
        # ----------------------------------------------------

        if record.sig_name != LEAD_NAMES:
            return "WARNING", (
                f"Lead names differ: {record.sig_name}"
            )

        # ----------------------------------------------------
        # Check signal amplitude
        # ----------------------------------------------------

        if np.max(np.abs(signal)) > 10:
            return "WARNING", (
                "Very large ECG amplitude detected"
            )

        # ----------------------------------------------------
        # Apply bandpass filter
        # ----------------------------------------------------

        filtered = bandpass_filter(
            signal,
            fs=record.fs
        )

        # ----------------------------------------------------
        # Check filtered signal
        # ----------------------------------------------------

        if not np.all(np.isfinite(filtered)):
            return "BAD", "Invalid values after filtering"

        # ----------------------------------------------------
        # Save as float32
        # ----------------------------------------------------

        filtered = filtered.astype(np.float32)

        np.save(
            output_path,
            filtered
        )

        return "OK", "Processed successfully"

    except Exception as e:

        return "BAD", str(e)


# ============================================================
# PROCESS DATASET
# ============================================================

def process_dataset(csv_path, output_dir, split_name):

    print()
    print("=" * 70)
    print(f"PROCESSING {split_name.upper()} DATASET")
    print("=" * 70)

    # --------------------------------------------------------
    # Load CSV
    # --------------------------------------------------------

    df = pd.read_csv(csv_path)

    print(f"CSV records: {len(df)}")

    # --------------------------------------------------------
    # Check required column
    # --------------------------------------------------------

    if "ecg_row_record" not in df.columns:
        raise ValueError(
            "Column 'ecg_row_record' not found in CSV"
        )

    # --------------------------------------------------------
    # New metadata columns
    # --------------------------------------------------------

    df["processed_file"] = ""
    df["quality_flag"] = ""
    df["quality_reason"] = ""

    # --------------------------------------------------------
    # Process each ECG
    # --------------------------------------------------------

    for idx, row in tqdm(
        df.iterrows(),
        total=len(df),
        desc=f"Processing {split_name}"
    ):

        ecg_filename = str(row["ecg_row_record"]).strip()

        # Remove extension if present
        record_name = Path(ecg_filename).stem

        record_path = ECG_DIR / record_name

        output_filename = f"{record_name}.npy"
        output_path = output_dir / output_filename

        # ----------------------------------------------------
        # Check whether ECG exists
        # ----------------------------------------------------

        if not (
            Path(str(record_path) + ".dat").exists()
            and Path(str(record_path) + ".hea").exists()
        ):

            df.at[idx, "quality_flag"] = "BAD"
            df.at[idx, "quality_reason"] = (
                "WFDB .dat/.hea files not found"
            )

            continue

        # ----------------------------------------------------
        # Process
        # ----------------------------------------------------

        flag, reason = process_ecg(
            record_path,
            output_path
        )

        df.at[idx, "quality_flag"] = flag
        df.at[idx, "quality_reason"] = reason

        if flag in ["OK", "WARNING"]:

            df.at[idx, "processed_file"] = (
                f"{split_name}/{output_filename}"
            )

    # --------------------------------------------------------
    # Save metadata
    # --------------------------------------------------------

    metadata_path = (
        TRAIN_METADATA
        if split_name == "train"
        else TEST_METADATA
    )

    df.to_csv(
        metadata_path,
        index=False
    )

    # --------------------------------------------------------
    # Statistics
    # --------------------------------------------------------

    print()
    print("-" * 70)
    print(f"{split_name.upper()} SUMMARY")
    print("-" * 70)

    print(
        df["quality_flag"].value_counts(dropna=False)
    )

    if "OMI" in df.columns:

        print()
        print("OMI distribution:")
        print(
            df["OMI"].value_counts()
        )

    print()
    print(f"Metadata saved to:")
    print(metadata_path)

    print()


# ============================================================
# MAIN
# ============================================================

def main():

    print()
    print("=" * 70)
    print("OMI ECG PREPROCESSING PIPELINE")
    print("=" * 70)

    print()
    print("Configuration:")
    print(f"Sampling rate : {EXPECTED_FS} Hz")
    print(f"Samples       : {EXPECTED_SAMPLES}")
    print(f"Leads         : {EXPECTED_LEADS}")
    print(f"Filter        : {LOWCUT} - {HIGHCUT} Hz")
    print(f"Output        : float32 NumPy")
    print()

    # --------------------------------------------------------
    # Check paths
    # --------------------------------------------------------

    if not CSV_DIR.exists():
        raise FileNotFoundError(
            f"CSV directory not found:\n{CSV_DIR}"
        )

    if not ECG_DIR.exists():
        raise FileNotFoundError(
            f"ECG directory not found:\n{ECG_DIR}"
        )

    if not TRAIN_CSV.exists():
        raise FileNotFoundError(
            f"Train CSV not found:\n{TRAIN_CSV}"
        )

    if not TEST_CSV.exists():
        raise FileNotFoundError(
            f"Test CSV not found:\n{TEST_CSV}"
        )

    # --------------------------------------------------------
    # Process train
    # --------------------------------------------------------

    process_dataset(
        TRAIN_CSV,
        TRAIN_OUTPUT,
        "train"
    )

    # --------------------------------------------------------
    # Process test
    # --------------------------------------------------------

    process_dataset(
        TEST_CSV,
        TEST_OUTPUT,
        "test"
    )

    # --------------------------------------------------------
    # Finished
    # --------------------------------------------------------

    print()
    print("=" * 70)
    print("PREPROCESSING COMPLETE")
    print("=" * 70)

    print()
    print("Output structure:")
    print()
    print(OUTPUT_DIR)
    print("├── train/")
    print("│   ├── XXXXX.npy")
    print("│   └── ...")
    print("├── test/")
    print("│   ├── XXXXX.npy")
    print("│   └── ...")
    print("├── train_metadata.csv")
    print("└── test_metadata.csv")
    print()


if __name__ == "__main__":
    main()