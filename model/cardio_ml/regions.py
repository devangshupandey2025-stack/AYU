"""Region map: territory -> coronary artery -> anatomy -> 3D mesh labels.

The model predicts a *territory* (which of the three main coronary distributions
is occluded). A 3D heart model needs something concrete to highlight, so this
module is the translation layer between the two.

Lead assignments are the standard clinical ones - they describe which surface
leads typically show a given territory, and are recorded here because they are
also the reason a single lead cannot distinguish the territories: each entry
draws on a different set of leads, and one channel only sits in one row.
"""

from . import config as C

TERRITORY_INFO = {
    "LAD": {
        "display": "Anterior / septal",
        "arteries": ["LAD", "Diagonal branches"],
        "segments": ["PLAD", "MLAD", "DLAD", "DB"],
        "anatomy": ["anterior wall", "interventricular septum", "apex"],
        "leads": ["V1", "V2", "V3", "V4"],
        "mesh_labels": ["lad_territory", "anterior_wall", "septum", "apex"],
        "color": "#e5484d",
    },
    "LCX": {
        "display": "Lateral",
        "arteries": ["LCX", "Obtuse marginal branches"],
        "segments": ["PLCX", "MLCX", "DLCX", "OM"],
        "anatomy": ["lateral wall", "posterolateral wall"],
        "leads": ["I", "aVL", "V5", "V6"],
        "mesh_labels": ["lcx_territory", "lateral_wall", "posterolateral_wall"],
        "color": "#0090ff",
    },
    "RCA": {
        "display": "Inferior",
        "arteries": ["RCA", "Posterior descending artery"],
        "segments": ["PRCA", "MRCA", "DRCA"],
        "anatomy": ["inferior wall", "posterior wall", "right ventricle"],
        "leads": ["II", "III", "aVF"],
        "mesh_labels": ["rca_territory", "inferior_wall", "posterior_wall"],
        "color": "#30a46c",
    },
    "LM": {
        "display": "Left main",
        "arteries": ["Left main stem"],
        "segments": ["LM"],
        "anatomy": ["global", "anterior + lateral + inferior"],
        "leads": ["aVR", "I", "V1", "V2", "V3", "V4", "V5", "V6"],
        "mesh_labels": ["left_main", "global"],
        "color": "#8e4ec6",
    },
}

DETECTION_LABELS = list(C.TARGETS)

RISK_LABELS = ["STEMI", "OMI", "AMI"]


def region_payload(probabilities, detection=None, mode="multilead"):
    """Build the object the 3D viewer consumes.

    In `multilead` mode the payload carries a region: the viewer highlights the
    matching mesh labels and colours them by confidence.

    In `single_lead` mode there is no region key at all. The viewer colours the
    whole mesh by `risk` instead. That is not a limitation being hidden - it is
    the truthful picture, and the viewer expresses it by shading rather than by
    pointing at anatomy."""
    payload = {
        "mode": mode,
        "detection": {k: float(v) for k, v in (detection or {}).items()},
        "risk": float(max((detection or {}).get(k, 0.0) for k in RISK_LABELS)),
    }

    if mode == "single_lead" or not probabilities:
        payload["region"] = None
        return payload

    probs = {t: float(probabilities.get(t, 0.0)) for t in ("LAD", "LCX", "RCA")}
    total = sum(probs.values())
    ranked = sorted(probs.items(), key=lambda kv: -kv[1])
    primary, top = ranked[0]
    info = TERRITORY_INFO[primary]

    payload["region"] = {
        "primary": primary,
        "display": info["display"],
        "confidence": float(top / total) if total > 0 else 0.0,
        "margin": float((top - ranked[1][1]) / total) if total > 0 else 0.0,
        "probabilities": probs,
        "arteries": info["arteries"],
        "anatomy": info["anatomy"],
        "leads": info["leads"],
        "mesh_labels": info["mesh_labels"],
        "color": info["color"],
        "alternatives": [
            {
                "territory": t,
                "confidence": float(v / total) if total > 0 else 0.0,
                "display": TERRITORY_INFO[t]["display"],
                "mesh_labels": TERRITORY_INFO[t]["mesh_labels"],
                "color": TERRITORY_INFO[t]["color"],
            }
            for t, v in ranked[1:]
        ],
    }
    return payload


def all_mesh_labels():
    out = {}
    for terr, info in TERRITORY_INFO.items():
        for label in info["mesh_labels"]:
            out[label] = terr
    return out
