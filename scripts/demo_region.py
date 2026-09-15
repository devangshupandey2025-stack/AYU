"""Region payload demo for the 3D viewer.

Produces the exact JSON the viewer consumes, from real records, on both input
paths:

  multilead   - twelve leads in, region out. This is the real capability and it
                is what the viewer should be built against.
  single_lead - the device as it exists today. No region key; the viewer shades
                the whole mesh by risk instead.

The multilead payload is what a demo should show, because it is a genuine model
output on genuine data - it demonstrates what the product does the moment the
front end carries twelve channels. Nothing here invents anatomy for a channel
count that cannot support it.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C
from cardio_ml import data, infer, regions, territory as T

MODEL_DIR = C.ROOT / "models"


def pick_one_per_territory(idx):
    out = {}
    for i, r in enumerate(idx):
        if r["split"] != "train":
            continue
        if int(r["has_occlusion"]) != 1 or int(r["n_territories"]) != 1:
            continue
        t = r["territories"]
        if t in T.CLASSES and t not in out:
            out[t] = (i, r)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(C.REPORT_DIR / "region_payloads.json"))
    args = ap.parse_args()

    det = infer.Detector(MODEL_DIR)
    print(f"territory model loaded: {det.territory is not None}")
    if det.territory:
        cv = det.manifest["territory"]["cv"]
        print(f"  trained on {cv['n']} records, balanced accuracy "
              f"{cv['balanced_accuracy']:.3f} (majority {cv['majority_baseline']:.3f})")
        print(f"  per-class recall: "
              f"{ {k: round(v, 3) for k, v in cv['recall'].items()} }")
        print(f"  at >= {det.territory.min_confidence} confidence: covers "
              f"{cv['coverage_at_min_conf'] * 100:.1f}%, accuracy "
              f"{cv['accuracy_at_min_conf']:.3f}")

    sig, idx = data.load_cache()
    picks = pick_one_per_territory(idx)

    print("\nmesh labels the viewer can highlight:")
    for label, terr in sorted(regions.all_mesh_labels().items()):
        print(f"  {label:<22} -> {terr}")

    payloads = []
    print("\n" + "=" * 78)
    print("MULTILEAD (twelve channels -> region)")
    print("=" * 78)
    for terr, (i, row) in sorted(picks.items()):
        windows = {l: np.asarray(sig[i, :, C.LEAD_NAMES.index(l)], dtype=np.float32)
                   for l in C.LEAD_NAMES}
        p = det.predict_region(windows, row=row)
        p["record"] = row["file_name"]
        p["source_territory"] = terr
        payloads.append(p)

        r = p["region"]
        print(f"\n  record {row['file_name']}  true territory = {terr}")
        print(f"    risk (max of STEMI/OMI/AMI) = {p['risk']:.3f}")
        print(f"    predicted  = {r['primary']}  ({r['display']})")
        print(f"    confidence = {r['confidence']:.3f}   margin over next = {r['margin']:.3f}")
        print(f"    probabilities = " + "  ".join(
            f"{k}={v:.3f}" for k, v in sorted(r["probabilities"].items(), key=lambda kv: -kv[1])))
        print(f"    -> highlight mesh: {r['mesh_labels']}")
        print(f"    -> colour {r['color']}  arteries: {', '.join(r['arteries'])}")
        print(f"    correct: {r['primary'] == terr}")
        if r.get("low_confidence"):
            print(f"    low confidence (< {det.territory.min_confidence})")

    print("\n" + "=" * 78)
    print("SINGLE LEAD (the device as built -> whole-heart risk, no region)")
    print("=" * 78)
    for terr, (i, row) in sorted(picks.items()):
        single = np.asarray(sig[i, :, C.LEAD_NAMES.index(C.DEFAULT_LEAD)],
                            dtype=np.float32)
        p = det.predict_region(single, row=row)
        p["record"] = row["file_name"]
        p["source_territory"] = terr
        payloads.append(p)
        print(f"  {row['file_name']:<14} mode={p['mode']:<12} "
              f"risk={p['risk']:.3f}  region_key_present={p['region'] is not None}")

    out = Path(args.out)
    out.write_text(json.dumps(payloads, indent=2), encoding="utf-8")
    print(f"\nwrote {out}")

    print("\nexample multilead payload the viewer receives:")
    ex = next(p for p in payloads if p["mode"] == "multilead")
    print(json.dumps(ex, indent=2)[:1200])


if __name__ == "__main__":
    main()
