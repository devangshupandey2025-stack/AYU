from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_ROOT = ROOT / "processed_omi"
CACHE_DIR = ROOT / "cache"
REPORT_DIR = ROOT / "reports"

TRAIN_DIR = DATA_ROOT / "train"
TEST_DIR = DATA_ROOT / "test"

SOURCE_FS = 500
TARGET_FS = 250
SOURCE_SAMPLES = 5000
TARGET_SAMPLES = SOURCE_SAMPLES * TARGET_FS // SOURCE_FS

HIGHPASS_HZ = 0.5
LOWPASS_HZ = 40.0
FILTER_ORDER = 3

LEAD_NAMES = ["I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6"]
DEFAULT_LEAD = "II"

TARGETS = ["OMI", "AMI", "STEMI", "NSTEMI", "CTO", "VF_VT", "Paced", "UA", "PCI", "Prior_PCI"]
PRIMARY_TARGET = "OMI"

VESSEL_COLUMNS = [
    "LM", "PLAD", "MLAD", "DLAD", "DB",
    "PLCX", "MLCX", "DLCX", "OM",
    "PRCA", "MRCA", "DRCA",
]
TERRITORY_OF = {
    "LM": "LM",
    "PLAD": "LAD", "MLAD": "LAD", "DLAD": "LAD", "DB": "LAD",
    "PLCX": "LCX", "MLCX": "LCX", "DLCX": "LCX", "OM": "LCX",
    "PRCA": "RCA", "MRCA": "RCA", "DRCA": "RCA",
}
TERRITORIES = ["LAD", "LCX", "RCA"]

OCCLUSION_VALUE = "1"
CHRONIC_VALUE = "2"

META_META_COLS = ["Patient_id", "ecg_row_record", "ecg_med_record"]
DEMOGRAPHIC_COLS = ["gender", "age", "Time_Interval"]

N_FOLDS = 5
SEED = 42
