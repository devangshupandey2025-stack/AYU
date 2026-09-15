import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cardio_ml import config as C

R = C.REPORT_DIR


def load(name):
    p = R / name
    if not p.exists():
        return None
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def fmt(v, w=8, p=3):
    try:
        return f"{v:>{w}.{p}f}"
    except (TypeError, ValueError):
        return f"{'-':>{w}}"


def main():
    gbm = load("gbm_II_all.json")
    cnn = load("cnn_resnet_II.json")
    sweep = load("lead_sweep.json")
    terr1 = load("territory_1lead.json")
    terr12 = load("territory_12lead.json")

    out = []
    out.append("# Single-lead ECG modelling - findings\n")
    out.append(
        "All numbers are out-of-fold on the train split, patient-grouped "
        "(StratifiedGroupKFold, 5 folds), on the deployed signal chain: "
        "250 Hz, 0.5-40 Hz band-pass, per-record median/IQR normalisation, "
        "single lead. Primary metric is AUPRC because prevalence is low; "
        "accuracy is not reported anywhere because it is uninformative here.\n"
    )

    if gbm and cnn:
        out.append("## 1. Single lead (II): gradient boosting vs 1D ResNet\n")
        out.append(
            "`leaky` includes demographic + `Time_Interval` features; `no_time` drops "
            "the presentation-timing feature the device will not have; `CNN` uses the "
            "raw waveform with no demographic input at all.\n"
        )
        out.append(
            "| target | pos | base | GBM leaky | GBM no_time | CNN | CNN AUROC | CNN sens@spec90 |"
        )
        out.append("|---|---|---|---|---|---|---|---|")
        order = ["OMI", "AMI", "STEMI", "NSTEMI", "CTO", "VF_VT", "Paced", "UA", "PCI", "Prior_PCI"]
        for t in order:
            g = gbm["results"].get(f"{t}:full")
            gn = gbm["results"].get(f"{t}:no_time")
            c = cnn["results"].get(t)
            if not g or not c:
                continue
            out.append(
                f"| {t} | {g['pos']} | {fmt(g['baseline_auprc'],6)} | "
                f"{fmt(g['auprc'],6)} | {fmt(gn['auprc'],6) if gn else '-':>6} | "
                f"**{fmt(c['auprc'],6)}** | {fmt(c['auroc'],6)} | {fmt(c['sens_at_spec90'],6)} |"
            )
        out.append("")

    if terr1 or terr12:
        out.append("## 2. Can location be predicted?\n")
        out.append(
            "3-class culprit territory (LAD / LCX / RCA) on the 884 single-territory "
            "acute-occlusion records. Majority-class baseline is the number that matters: "
            "a model that always answers 'RCA' scores it for free.\n"
        )
        out.append("| input | n | balanced accuracy | majority baseline | LAD AUROC | LCX AUROC | RCA AUROC |")
        out.append("|---|---|---|---|---|---|---|")
        for name, t in (("single lead (II)", terr1), ("all 12 leads", terr12)):
            if not t:
                continue
            a = t["auroc_per_class"]
            out.append(
                f"| {name} | {t['n']} | **{fmt(t['balanced_accuracy'],6)}** | "
                f"{fmt(t['majority_baseline'],6)} | {fmt(a['LAD'],6)} | "
                f"{fmt(a['LCX'],6)} | {fmt(a['RCA'],6)} |"
            )
        out.append("")
        if terr1:
            out.append("Confusion matrix, single lead (rows = true LAD/LCX/RCA):\n")
            out.append("```")
            for row in terr1["confusion"]:
                out.append("  " + "  ".join(f"{v:>4}" for v in row))
            out.append("```")
            out.append("")

    if sweep:
        out.append("## 3. Which lead should be wired?\n")
        targets = []
        for lead in C.LEAD_NAMES:
            if lead in sweep:
                for t in sweep[lead]:
                    if t not in targets:
                        targets.append(t)
        out.append("AUPRC by lead (no `Time_Interval` feature):\n")
        out.append("| lead | " + " | ".join(targets) + " |")
        out.append("|---" * (len(targets) + 1) + "|")
        for lead in C.LEAD_NAMES:
            if lead not in sweep:
                continue
            cells = []
            for t in targets:
                r = sweep[lead].get(t)
                cells.append(fmt(r["auprc"], 6) if r else f"{'-':>6}")
            out.append(f"| **{lead}** | " + " | ".join(cells) + " |")
        out.append("")
        for t in targets:
            cands = sorted(
                ((sweep[l][t]["auprc"], l) for l in sweep if t in sweep[l]), reverse=True
            )
            if cands:
                out.append(
                    f"- **{t}**: best " + ", ".join(f"{l} ({v:.3f})" for v, l in cands[:3])
                    + f" | worst {cands[-1][1]} ({cands[-1][0]:.3f})"
                )
        out.append("")

    out.append("## 4. What this does not establish\n")
    out.append(
        "- Everything here is trained and evaluated on the public dataset. Nothing has "
        "been validated against your device's own recordings; domain shift is unmeasured.\n"
        "- The 1,929 test records are unlabelled, so no result here has been tested on "
        "a held-out set that was untouched during development. The numbers are "
        "cross-validation estimates, not a final test score.\n"
        "- Sensitivities are quoted at 90% specificity. A triage product would need a "
        "different operating point chosen against clinical cost, not against a metric.\n"
    )

    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    path = C.REPORT_DIR / "FINDINGS.md"
    path.write_text("\n".join(out), encoding="utf-8")
    print(f"wrote {path}")
    print("\n".join(out[:40]))


if __name__ == "__main__":
    main()
