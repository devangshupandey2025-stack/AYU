import os
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import wfdb

from scipy.signal import welch


warnings.filterwarnings("ignore")


# ============================================================
# CONFIGURATION
# ============================================================

BASE_DIR = Path(
    r"C:\Users\DEVANGSHU\Desktop\AYU\29925314"
)

PROCESSED_DIR = BASE_DIR / "processed_omi"

TRAIN_DIR = PROCESSED_DIR / "train"
TEST_DIR = PROCESSED_DIR / "test"

TRAIN_META = PROCESSED_DIR / "train_metadata.csv"
TEST_META = PROCESSED_DIR / "test_metadata.csv"

OUTPUT_DIR = BASE_DIR / "output"

VIS_DIR = OUTPUT_DIR / "visualizations"
STAT_DIR = OUTPUT_DIR / "statistics"
ECG_DIR = OUTPUT_DIR / "sample_ecg"

VIS_DIR.mkdir(parents=True, exist_ok=True)
STAT_DIR.mkdir(parents=True, exist_ok=True)
ECG_DIR.mkdir(parents=True, exist_ok=True)


FS = 500

LEADS = [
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
# HELPER FUNCTIONS
# ============================================================

def save_figure(filename):
    path = VIS_DIR / filename

    plt.savefig(
        path,
        dpi=200,
        bbox_inches="tight"
    )

    plt.close()

    print(f"[SAVED] {path}")


def load_ecg(record_name, split="train"):

    record_name = Path(
        str(record_name)
    ).stem

    if split == "train":
        path = TRAIN_DIR / f"{record_name}.npy"
    else:
        path = TEST_DIR / f"{record_name}.npy"

    if not path.exists():
        return None

    return np.load(path)


def clean_metadata(df):

    if "quality_flag" in df.columns:

        df = df[
            df["quality_flag"].isin(
                ["OK", "WARNING"]
            )
        ].copy()

    return df


# ============================================================
# LOAD DATA
# ============================================================

print("=" * 70)
print("OMI ECG EXPLORATORY DATA ANALYSIS")
print("=" * 70)

print("\nLoading metadata...")

train_df = pd.read_csv(TRAIN_META)
test_df = pd.read_csv(TEST_META)

train_df["split"] = "Train"
test_df["split"] = "Test"

df = pd.concat(
    [train_df, test_df],
    ignore_index=True
)

print(f"Train records : {len(train_df)}")
print(f"Test records  : {len(test_df)}")
print(f"Total records : {len(df)}")


# ============================================================
# 1. DATASET SUMMARY
# ============================================================

summary = []

summary.append(
    "OMI ECG DATASET EDA SUMMARY"
)

summary.append(
    "=" * 60
)

summary.append(
    f"Total ECGs: {len(df)}"
)

summary.append(
    f"Training ECGs: {len(train_df)}"
)

summary.append(
    f"Testing ECGs: {len(test_df)}"
)

summary.append(
    f"Number of columns: {len(df.columns)}"
)

summary.append("")

summary.append(
    f"Sampling frequency: {FS} Hz"
)

summary.append(
    "ECG duration: 10 seconds"
)

summary.append(
    "Samples per ECG: 5000"
)

summary.append(
    "Number of leads: 12"
)

summary.append(
    "Signal shape: (5000, 12)"
)

summary.append("")

summary.append(
    "Columns:"
)

for column in df.columns:
    summary.append(
        f" - {column}"
    )

summary_path = STAT_DIR / "dataset_summary.txt"

with open(
    summary_path,
    "w",
    encoding="utf-8"
) as f:

    f.write(
        "\n".join(summary)
    )

print(
    f"[SAVED] {summary_path}"
)


# ============================================================
# 2. MISSING VALUES
# ============================================================

print("\nChecking missing values...")

missing = df.isnull().sum()

missing_df = pd.DataFrame({
    "column": missing.index,
    "missing_count": missing.values,
    "missing_percentage": (
        missing.values / len(df) * 100
    )
})

missing_df.to_csv(
    STAT_DIR / "missing_values.csv",
    index=False
)

print(
    missing_df[
        missing_df["missing_count"] > 0
    ]
)


# ============================================================
# 3. OMI DISTRIBUTION
# ============================================================

print("\nAnalyzing OMI distribution...")

omi_counts = df["OMI"].value_counts()

plt.figure(figsize=(8, 6))

bars = plt.bar(
    ["Non-OMI", "OMI"],
    [
        omi_counts.get(0, 0),
        omi_counts.get(1, 0)
    ]
)

plt.title(
    "OMI vs Non-OMI Distribution"
)

plt.ylabel(
    "Number of ECGs"
)

for bar in bars:

    height = bar.get_height()

    plt.text(
        bar.get_x() + bar.get_width() / 2,
        height,
        f"{int(height):,}",
        ha="center",
        va="bottom"
    )

plt.grid(
    axis="y",
    alpha=0.3
)

save_figure(
    "01_omi_distribution.png"
)


# Save counts

omi_table = pd.DataFrame({
    "class": [
        "Non-OMI",
        "OMI"
    ],
    "count": [
        omi_counts.get(0, 0),
        omi_counts.get(1, 0)
    ]
})

omi_table[
    "percentage"
] = (
    omi_table["count"] /
    len(df) *
    100
)

omi_table.to_csv(
    STAT_DIR / "label_counts.csv",
    index=False
)


# ============================================================
# 4. TRAIN / TEST SPLIT
# ============================================================

split_counts = df["split"].value_counts()

plt.figure(figsize=(7, 6))

plt.bar(
    split_counts.index,
    split_counts.values
)

plt.title(
    "Dataset Split"
)

plt.ylabel(
    "Number of ECGs"
)

plt.grid(
    axis="y",
    alpha=0.3
)

save_figure(
    "02_dataset_split.png"
)


# ============================================================
# 5. AGE DISTRIBUTION
# ============================================================

print("\nAnalyzing age...")

df["age"] = pd.to_numeric(
    df["age"],
    errors="coerce"
)

plt.figure(figsize=(10, 6))

plt.hist(
    df["age"].dropna(),
    bins=30
)

plt.xlabel(
    "Age"
)

plt.ylabel(
    "Number of Patients"
)

plt.title(
    "Age Distribution"
)

plt.grid(
    alpha=0.3
)

save_figure(
    "03_age_distribution.png"
)


# Age statistics

age_stats = df["age"].describe()

age_stats.to_csv(
    STAT_DIR / "age_statistics.csv"
)


# ============================================================
# 6. GENDER DISTRIBUTION
# ============================================================

print("\nAnalyzing gender...")

gender_counts = df["gender"].value_counts()

plt.figure(figsize=(7, 6))

plt.bar(
    gender_counts.index.astype(str),
    gender_counts.values
)

plt.xlabel(
    "Gender Code"
)

plt.ylabel(
    "Number of ECGs"
)

plt.title(
    "Gender Distribution"
)

plt.grid(
    axis="y",
    alpha=0.3
)

save_figure(
    "04_gender_distribution.png"
)


# ============================================================
# 7. OMI BY AGE
# ============================================================

print("\nAnalyzing OMI by age...")

omi_age = df[
    df["OMI"] == 1
]["age"].dropna()

non_omi_age = df[
    df["OMI"] == 0
]["age"].dropna()

plt.figure(figsize=(10, 6))

plt.hist(
    non_omi_age,
    bins=30,
    alpha=0.6,
    label="Non-OMI"
)

plt.hist(
    omi_age,
    bins=30,
    alpha=0.6,
    label="OMI"
)

plt.xlabel(
    "Age"
)

plt.ylabel(
    "Number of ECGs"
)

plt.title(
    "Age Distribution: OMI vs Non-OMI"
)

plt.legend()

plt.grid(
    alpha=0.3
)

save_figure(
    "05_omi_by_age.png"
)


# ============================================================
# 8. OMI BY GENDER
# ============================================================

print("\nAnalyzing OMI by gender...")

gender_omi = pd.crosstab(
    df["gender"],
    df["OMI"]
)

gender_omi.plot(
    kind="bar",
    figsize=(9, 6)
)

plt.xlabel(
    "Gender Code"
)

plt.ylabel(
    "Number of ECGs"
)

plt.title(
    "OMI Distribution by Gender"
)

plt.legend(
    ["Non-OMI", "OMI"]
)

plt.grid(
    axis="y",
    alpha=0.3
)

plt.tight_layout()

save_figure(
    "06_omi_by_gender.png"
)


# ============================================================
# 9. CORONARY LOCATION ANALYSIS
# ============================================================

print("\nAnalyzing coronary locations...")

coronary_columns = [
    "LM",
    "PLAD",
    "MLAD",
    "DLAD",
    "DB",
    "PLCX",
    "MLCX",
    "DLCX",
    "OM",
    "PRCA",
    "MRCA",
    "DRCA"
]

available_coronary = [
    c for c in coronary_columns
    if c in df.columns
]

coronary_counts = {}

for column in available_coronary:

    coronary_counts[column] = (
        pd.to_numeric(
            df[column],
            errors="coerce"
        ).fillna(0).sum()
    )


coronary_table = pd.DataFrame({
    "location": coronary_counts.keys(),
    "count": coronary_counts.values()
})

coronary_table = coronary_table.sort_values(
    "count",
    ascending=False
)

coronary_table.to_csv(
    STAT_DIR / "coronary_location_counts.csv",
    index=False
)


plt.figure(figsize=(12, 7))

plt.bar(
    coronary_table["location"],
    coronary_table["count"]
)

plt.xlabel(
    "Coronary Location"
)

plt.ylabel(
    "Number of Records"
)

plt.title(
    "Coronary Occlusion / Lesion Location Distribution"
)

plt.xticks(
    rotation=45
)

plt.grid(
    axis="y",
    alpha=0.3
)

save_figure(
    "07_coronary_location_distribution.png"
)


# ============================================================
# 10. LABEL CORRELATION
# ============================================================

print("\nGenerating label correlation matrix...")

label_columns = [
    "AMI",
    "OMI",
    "CTO",
    "PCI",
    "NSTEMI",
    "STEMI",
    "UA",
    "LM",
    "PLAD",
    "MLAD",
    "DLAD",
    "DB",
    "PLCX",
    "MLCX",
    "DLCX",
    "OM",
    "PRCA",
    "MRCA",
    "DRCA",
    "VF_VT",
    "Paced",
    "Prior_PCI"
]

available_labels = [
    c for c in label_columns
    if c in df.columns
]

correlation = df[
    available_labels
].apply(
    pd.to_numeric,
    errors="coerce"
).corr()

plt.figure(
    figsize=(14, 12)
)

plt.imshow(
    correlation,
    aspect="auto"
)

plt.colorbar(
    label="Correlation"
)

plt.xticks(
    range(len(correlation.columns)),
    correlation.columns,
    rotation=90
)

plt.yticks(
    range(len(correlation.columns)),
    correlation.columns
)

plt.title(
    "Clinical Label Correlation Matrix"
)

plt.tight_layout()

save_figure(
    "08_label_correlation.png"
)


# ============================================================
# 11. FIND SAMPLE OMI / NON-OMI RECORDS
# ============================================================

valid_df = clean_metadata(df)

omi_records = valid_df[
    valid_df["OMI"] == 1
]

non_omi_records = valid_df[
    valid_df["OMI"] == 0
]

print(
    f"\nValid OMI records: {len(omi_records)}"
)

print(
    f"Valid non-OMI records: {len(non_omi_records)}"
)


# Pick first available examples

omi_record = None
non_omi_record = None

if len(omi_records) > 0:
    omi_record = Path(
        omi_records.iloc[0][
            "ecg_row_record"
        ]
    ).stem

if len(non_omi_records) > 0:
    non_omi_record = Path(
        non_omi_records.iloc[0][
            "ecg_row_record"
        ]
    ).stem


# ============================================================
# 12. 12-LEAD ECG VISUALIZATION
# ============================================================

def plot_12_lead(record_name):

    ecg = load_ecg(
        record_name,
        split="train"
    )

    if ecg is None:

        ecg = load_ecg(
            record_name,
            split="test"
        )

    if ecg is None:

        print(
            f"[WARNING] ECG not found: {record_name}"
        )

        return

    time = np.arange(
        ecg.shape[0]
    ) / FS

    fig, axes = plt.subplots(
        12,
        1,
        figsize=(15, 20),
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
            labelpad=25
        )

        ax.grid(
            True,
            alpha=0.3
        )

    axes[-1].set_xlabel(
        "Time (seconds)"
    )

    fig.suptitle(
        f"Processed 12-Lead ECG - {record_name}",
        fontsize=16
    )

    plt.tight_layout()

    path = ECG_DIR / (
        f"{record_name}_12lead.png"
    )

    plt.savefig(
        path,
        dpi=200,
        bbox_inches="tight"
    )

    plt.close()

    print(
        f"[SAVED] {path}"
    )


if omi_record:

    plot_12_lead(
        omi_record
    )


if non_omi_record:

    plot_12_lead(
        non_omi_record
    )


# ============================================================
# 13. OMI VS NON-OMI ECG
# ============================================================

def plot_omi_comparison():

    if not omi_record or not non_omi_record:
        return

    omi_ecg = load_ecg(
        omi_record,
        "train"
    )

    if omi_ecg is None:
        omi_ecg = load_ecg(
            omi_record,
            "test"
        )

    non_ecg = load_ecg(
        non_omi_record,
        "train"
    )

    if non_ecg is None:
        non_ecg = load_ecg(
            non_omi_record,
            "test"
        )

    if omi_ecg is None or non_ecg is None:
        return

    time = np.arange(
        5000
    ) / FS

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
        non_ecg[:, lead],
        linewidth=0.8
    )

    axes[0].set_title(
        f"Non-OMI - Record {non_omi_record}"
    )

    axes[0].set_ylabel(
        "mV"
    )

    axes[0].grid(
        True,
        alpha=0.3
    )

    axes[1].plot(
        time,
        omi_ecg[:, lead],
        linewidth=0.8
    )

    axes[1].set_title(
        f"OMI - Record {omi_record}"
    )

    axes[1].set_ylabel(
        "mV"
    )

    axes[1].set_xlabel(
        "Time (seconds)"
    )

    axes[1].grid(
        True,
        alpha=0.3
    )

    fig.suptitle(
        "Processed ECG: OMI vs Non-OMI",
        fontsize=16
    )

    plt.tight_layout()

    path = ECG_DIR / "omi_vs_non_omi.png"

    plt.savefig(
        path,
        dpi=200,
        bbox_inches="tight"
    )

    plt.close()

    print(
        f"[SAVED] {path}"
    )


plot_omi_comparison()


# ============================================================
# 14. RAW VS FILTERED
# ============================================================

def plot_raw_vs_filtered(record_name):

    raw_path = BASE_DIR / \
        "ECG_row_data" / \
        "row_data" / \
        record_name

    if not Path(
        str(raw_path) + ".dat"
    ).exists():

        print(
            f"[WARNING] Raw ECG not found: {record_name}"
        )

        return

    raw = wfdb.rdrecord(
        str(raw_path)
    ).p_signal

    filtered = load_ecg(
        record_name,
        "train"
    )

    if filtered is None:
        filtered = load_ecg(
            record_name,
            "test"
        )

    if filtered is None:
        return

    time = np.arange(
        raw.shape[0]
    ) / FS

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
        raw[:, lead],
        linewidth=0.8
    )

    axes[0].set_title(
        "Raw ECG - Lead II"
    )

    axes[0].set_ylabel(
        "mV"
    )

    axes[0].grid(
        True,
        alpha=0.3
    )

    axes[1].plot(
        time,
        filtered[:, lead],
        linewidth=0.8
    )

    axes[1].set_title(
        "Filtered ECG - Lead II"
    )

    axes[1].set_ylabel(
        "mV"
    )

    axes[1].set_xlabel(
        "Time (seconds)"
    )

    axes[1].grid(
        True,
        alpha=0.3
    )

    fig.suptitle(
        f"Raw vs Filtered ECG - {record_name}",
        fontsize=16
    )

    plt.tight_layout()

    path = ECG_DIR / (
        f"{record_name}_raw_vs_filtered.png"
    )

    plt.savefig(
        path,
        dpi=200,
        bbox_inches="tight"
    )

    plt.close()

    print(
        f"[SAVED] {path}"
    )


if non_omi_record:

    plot_raw_vs_filtered(
        non_omi_record
    )


# ============================================================
# 15. FREQUENCY SPECTRUM
# ============================================================

def plot_frequency_spectrum(record_name):

    raw_path = BASE_DIR / \
        "ECG_row_data" / \
        "row_data" / \
        record_name

    raw = wfdb.rdrecord(
        str(raw_path)
    ).p_signal[:, 1]

    filtered = load_ecg(
        record_name,
        "train"
    )

    if filtered is None:
        filtered = load_ecg(
            record_name,
            "test"
        )

    if filtered is None:
        return

    filtered = filtered[:, 1]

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

    plt.figure(
        figsize=(12, 6)
    )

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

    plt.xlabel(
        "Frequency (Hz)"
    )

    plt.ylabel(
        "Power Spectral Density"
    )

    plt.title(
        f"Frequency Spectrum - {record_name}"
    )

    plt.legend()

    plt.grid(
        True,
        alpha=0.3
    )

    plt.tight_layout()

    path = ECG_DIR / (
        f"{record_name}_frequency_spectrum.png"
    )

    plt.savefig(
        path,
        dpi=200,
        bbox_inches="tight"
    )

    plt.close()

    print(
        f"[SAVED] {path}"
    )


if non_omi_record:

    plot_frequency_spectrum(
        non_omi_record
    )


# ============================================================
# 16. ECG AMPLITUDE DISTRIBUTION
# ============================================================

print(
    "\nAnalyzing ECG amplitude..."
)

sample_df = valid_df.head(
    min(500, len(valid_df))
)

all_values = []

for _, row in sample_df.iterrows():

    record_name = Path(
        row["ecg_row_record"]
    ).stem

    ecg = load_ecg(
        record_name,
        "train"
    )

    if ecg is None:

        ecg = load_ecg(
            record_name,
            "test"
        )

    if ecg is not None:

        all_values.append(
            ecg.flatten()
        )


if all_values:

    values = np.concatenate(
        all_values
    )

    # Remove extreme outliers only for visualization
    lower = np.percentile(
        values,
        1
    )

    upper = np.percentile(
        values,
        99
    )

    values = values[
        (values >= lower) &
        (values <= upper)
    ]

    plt.figure(
        figsize=(12, 6)
    )

    plt.hist(
        values,
        bins=100
    )

    plt.xlabel(
        "ECG Amplitude (mV)"
    )

    plt.ylabel(
        "Frequency"
    )

    plt.title(
        "ECG Amplitude Distribution"
    )

    plt.grid(
        alpha=0.3
    )

    save_figure(
        "12_amplitude_distribution.png"
    )


# ============================================================
# 17. QUALITY ANALYSIS
# ============================================================

print(
    "\nAnalyzing preprocessing quality..."
)

if "quality_flag" in df.columns:

    quality_counts = (
        df["quality_flag"]
        .value_counts()
    )

    quality_table = pd.DataFrame({
        "quality_flag":
            quality_counts.index,
        "count":
            quality_counts.values
    })

    quality_table[
        "percentage"
    ] = (
        quality_table["count"] /
        len(df) *
        100
    )

    quality_table.to_csv(
        STAT_DIR / "quality_summary.csv",
        index=False
    )

    plt.figure(
        figsize=(8, 6)
    )

    plt.bar(
        quality_counts.index.astype(str),
        quality_counts.values
    )

    plt.xlabel(
        "Quality Flag"
    )

    plt.ylabel(
        "Number of ECGs"
    )

    plt.title(
        "ECG Preprocessing Quality"
    )

    plt.grid(
        axis="y",
        alpha=0.3
    )

    save_figure(
        "13_quality_distribution.png"
    )


# ============================================================
# FINAL SUMMARY
# ============================================================

print()
print("=" * 70)
print("EDA COMPLETE")
print("=" * 70)

print()
print("Output directory:")
print(
    OUTPUT_DIR
)

print()
print("Visualizations:")
print(
    VIS_DIR
)

print()
print("Statistics:")
print(
    STAT_DIR
)

print()
print("Sample ECG figures:")
print(
    ECG_DIR
)

print()
print("=" * 70)