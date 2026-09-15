import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data

if __name__ == "__main__":
    force = "--force" in sys.argv
    sig, idx = data.build_cache(force=force)
    from collections import Counter

    print(f"cached arrays: {sig.shape} dtype={sig.dtype}")
    print("split counts:", dict(Counter(r["split"] for r in idx)))
    print("quality flags:", dict(Counter(r["quality_flag"] for r in idx)))
    for t in C.TARGETS:
        pos = sum(int(r[t]) for r in idx if r["split"] == "train")
        print(f"  train {t:<10} pos={pos}")
    print("occlusion-target rows (train):",
          sum(int(r["has_occlusion"]) for r in idx if r["split"] == "train"))
    print("territory counts (train, any occlusion):",
          dict(Counter(r["territories"] for r in idx if r["split"] == "train" and r["territories"])))
