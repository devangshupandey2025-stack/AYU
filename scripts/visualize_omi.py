import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from pathlib import Path
from scipy.signal import welch
import wfdb


# ============================================================
# PATHS
# ============================================================

BASE_DIR = Path(r"C:\Users\DEVANGSHU\Desktop\AYU\29925314")

RAW_DIR = BASE_DIR / "ECG_row_data" / "row_data"
PROCESSED_DIR = BASE_DIR / "processed_omi"

TRAIN_META = PROCESSED_DIR / "train_metadata.csv"

FIG_DIR = BASE_DIR / "visualizations"
FIG_DIR.mkdir(exist_ok=True)


LEADS = [
    "I", "II", "III", "aVR", "aVL", "aVF",
    "V1", "V2", "V3", "V4", "V5", "V6"
]

FS = 500


# ============================================================
# LOAD DATA
# ============================================================

df = pd.read_csv(TRAIN_META)

print("Dataset loaded")
print("Total records:", len(df))

print("\nOMI distribution:")
print(df["OMI"].value_counts())


# ============================================================
# FUNCTION: LOAD PROCESSED ECG
# ============================================================

def load_processed(record_name):

    record_name = Path(record_name).stem

    path = PROCESSED_DIR / "train" / f"{record_name}.npy"

    if not path.exists():
        raise FileNotFoundError(path)

    return np.load(path)


# ============================================================
# 1. PLOT 12-LEAD ECG
# ============================================================

def plot_12_lead(record_name):

    ecg = load_processed(record_name)

    time = np.arange(ecg.shape[0]) / FS

    fig, axes = plt.subplots(
        12,
        1,
        figsize=(15, 18),
        sharex=True
    )

    for i, ax in enumerate(axes):

        ax.plot(
            time,
            ecg[:, i],
            linewidth=0.8
        )

        ax.set_ylabel(
            LEADS[i],
            rotation=0,
            labelpad=20
        )

        ax.grid(
            True,
            alpha=0.3
        )

    axes[-1].set_xlabel("Time (seconds)")

    fig.suptitle(
        f"12-Lead ECG - Record {record_name}",
        fontsize=16
    )

    plt.tight_layout()

    output = FIG_DIR / f"{record_name}_12lead.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Saved:", output)


# ============================================================
# 2. RAW VS FILTERED
# ============================================================

def plot_raw_vs_filtered(record_name):

    record_name = Path(record_name).stem

    raw_path = RAW_DIR / record_name

    raw = wfdb.rdrecord(str(raw_path)).p_signal

    filtered = load_processed(record_name)

    time = np.arange(raw.shape[0]) / FS

    # Show Lead II
    lead = 1

    fig, axes = plt.subplots(
        2,
        1,
        figsize=(15, 8),
        sharex=True
    )

    axes[0].plot(
        time,
        raw[:, lead],
        linewidth=0.8
    )

    axes[0].set_title(
        "Raw ECG - Lead II"
    )

    axes[0].set_ylabel("mV")
    axes[0].grid(True, alpha=0.3)

    axes[1].plot(
        time,
        filtered[:, lead],
        linewidth=0.8
    )

    axes[1].set_title(
        "Filtered ECG - Lead II"
    )

    axes[1].set_xlabel("Time (seconds)")
    axes[1].set_ylabel("mV")

    axes[1].grid(True, alpha=0.3)

    fig.suptitle(
        f"Raw vs Filtered ECG - Record {record_name}",
        fontsize=15
    )

    plt.tight_layout()

    output = FIG_DIR / f"{record_name}_raw_vs_filtered.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Saved:", output)


# ============================================================
# 3. OMI VS NON-OMI
# ============================================================

def get_record_by_omi(value):

    rows = df[
        (df["OMI"] == value) &
        (df["quality_flag"] != "BAD")
    ]

    if len(rows) == 0:
        raise ValueError(
            f"No records found for OMI={value}"
        )

    return rows.iloc[0]


def plot_omi_comparison():

    non_omi = get_record_by_omi(0)
    omi = get_record_by_omi(1)

    non_omi_name = Path(
        non_omi["ecg_row_record"]
    ).stem

    omi_name = Path(
        omi["ecg_row_record"]
    ).stem

    ecg_non = load_processed(non_omi_name)
    ecg_omi = load_processed(omi_name)

    time = np.arange(5000) / FS

    # Lead II
    lead = 1

    fig, axes = plt.subplots(
        2,
        1,
        figsize=(15, 8),
        sharex=True
    )

    axes[0].plot(
        time,
        ecg_non[:, lead],
        linewidth=0.8
    )

    axes[0].set_title(
        f"Non-OMI ECG | Record {non_omi_name}"
    )

    axes[0].set_ylabel("mV")
    axes[0].grid(True, alpha=0.3)

    axes[1].plot(
        time,
        ecg_omi[:, lead],
        linewidth=0.8
    )

    axes[1].set_title(
        f"OMI ECG | Record {omi_name}"
    )

    axes[1].set_xlabel("Time (seconds)")
    axes[1].set_ylabel("mV")
    axes[1].grid(True, alpha=0.3)

    fig.suptitle(
        "OMI vs Non-OMI ECG Comparison",
        fontsize=16
    )

    plt.tight_layout()

    output = FIG_DIR / "omi_vs_non_omi.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Non-OMI:", non_omi_name)
    print("OMI:", omi_name)
    print("Saved:", output)


# ============================================================
# 4. AMPLITUDE DISTRIBUTION
# ============================================================

def plot_amplitude_distribution():

    # Take a subset so visualization remains fast
    valid = df[
        df["quality_flag"] != "BAD"
    ].head(500)

    values = []

    for _, row in valid.iterrows():

        name = Path(
            row["ecg_row_record"]
        ).stem

        try:

            ecg = load_processed(name)

            values.extend(
                ecg.flatten()
            )

        except:
            pass

    values = np.array(values)

    # Limit extreme values for visualization
    values = values[
        (values > np.percentile(values, 1)) &
        (values < np.percentile(values, 99))
    ]

    plt.figure(figsize=(12, 6))

    plt.hist(
        values,
        bins=100
    )

    plt.xlabel("Amplitude (mV)")
    plt.ylabel("Frequency")

    plt.title(
        "ECG Amplitude Distribution"
    )

    plt.grid(
        True,
        alpha=0.3
    )

    plt.tight_layout()

    output = FIG_DIR / "amplitude_distribution.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Saved:", output)


# ============================================================
# 5. OMI LABEL DISTRIBUTION
# ============================================================

def plot_label_distribution():

    counts = df["OMI"].value_counts()

    labels = [
        "Non-OMI",
        "OMI"
    ]

    values = [
        counts.get(0, 0),
        counts.get(1, 0)
    ]

    plt.figure(figsize=(8, 6))

    bars = plt.bar(
        labels,
        values
    )

    plt.ylabel("Number of ECGs")
    plt.title("OMI vs Non-OMI Distribution")

    for bar, value in zip(bars, values):

        plt.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height(),
            str(value),
            ha="center",
            va="bottom"
        )

    plt.grid(
        axis="y",
        alpha=0.3
    )

    plt.tight_layout()

    output = FIG_DIR / "omi_distribution.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Saved:", output)


# ============================================================
# 6. FREQUENCY SPECTRUM
# ============================================================

def plot_frequency_spectrum(record_name):

    record_name = Path(record_name).stem

    raw_path = RAW_DIR / record_name

    raw = wfdb.rdrecord(
        str(raw_path)
    ).p_signal[:, 1]

    filtered = load_processed(
        record_name
    )[:, 1]

    f_raw, p_raw = welch(
        raw,
        fs=FS,
        nperseg=2048
    )

    f_filtered, p_filtered = welch(
        filtered,
        fs=FS,
        nperseg=2048
    )

    plt.figure(figsize=(12, 6))

    plt.semilogy(
        f_raw,
        p_raw,
        label="Raw"
    )

    plt.semilogy(
        f_filtered,
        p_filtered,
        label="Filtered"
    )

    plt.xlim(
        0,
        100
    )

    plt.xlabel("Frequency (Hz)")
    plt.ylabel("Power Spectral Density")

    plt.title(
        f"Frequency Spectrum - Record {record_name}"
    )

    plt.legend()

    plt.grid(
        True,
        alpha=0.3
    )

    plt.tight_layout()

    output = FIG_DIR / f"{record_name}_frequency_spectrum.png"

    plt.savefig(
        output,
        dpi=200,
        bbox_inches="tight"
    )

    plt.show()

    print("Saved:", output)


# ============================================================
# RUN VISUALIZATIONS
# ============================================================

if __name__ == "__main__":

    # --------------------------------------------------------
    # Pick one record that exists
    # --------------------------------------------------------

    sample_record = Path(
        df.iloc[0]["ecg_row_record"]
    ).stem

    print()
    print("=" * 60)
    print("VISUALIZING RECORD:", sample_record)
    print("=" * 60)

    # 12-lead ECG
    plot_12_lead(sample_record)

    # Raw vs filtered
    plot_raw_vs_filtered(sample_record)

    # Frequency spectrum
    plot_frequency_spectrum(sample_record)

    # OMI vs non-OMI
    plot_omi_comparison()

    # Amplitude distribution
    plot_amplitude_distribution()

    # Label distribution
    plot_label_distribution()

    print()
    print("=" * 60)
    print("ALL VISUALIZATIONS COMPLETE")
    print("=" * 60)

    print()
    print("Figures saved in:")
    print(FIG_DIR)