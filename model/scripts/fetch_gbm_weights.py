"""Fetch the single-lead GBM artifacts used by the local service.

The model files stay out of git; model/ is configured to ignore large artifacts.
Each download is pinned to a Git commit and checked against its Git blob SHA-1.
"""

from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path

MODEL_ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = MODEL_ROOT / "models"
REPOSITORY = "ivanho-git/gbm-cardio"
COMMIT = "6f266f715ca237102508375680ccff8f5916604c"

ARTIFACTS = {
    "models/manifest.json": "bb68d657521672153c2feff4aff0d4b930339965",
    "models/gbm/AMI.txt": "cb9cb5afe1357b3aeee06f4a2b5f87682c6200a4",
    "models/gbm/CTO.txt": "76d708be8f7c5b3f7fb3f37b6f177c647782f931",
    "models/gbm/NSTEMI.txt": "77cd0756e0e848aa9c3dc45932e1c2960512c4e8",
    "models/gbm/OMI.txt": "b4aa33fd6979903c9d5f1b02321f6b50a111332b",
    "models/gbm/PCI.txt": "d1a377fe46430a91c839c3cbc6736b67822c58e1",
    "models/gbm/Paced.txt": "feb2416d8cf609673fb1212466a9f3ecd42730a5",
    "models/gbm/Prior_PCI.txt": "64b05171388b14b7ed1444c7efba0729ac531f88",
    "models/gbm/STEMI.txt": "8f542c671f49316ddef65e5035234dccd9c8ff5e",
    "models/gbm/UA.txt": "bd01555f1ad4ad310f0477c3581a824edc9c71b3",
    "models/gbm/VF_VT.txt": "62cdff165e1b91e8f448dc0d0381a6fa9e8f0372",
}


def fetch_verified(path: str, expected_sha: str) -> bytes:
    url = f"https://raw.githubusercontent.com/{REPOSITORY}/{COMMIT}/{path}"
    request = urllib.request.Request(url, headers={"User-Agent": "AYU-model-setup"})
    with urllib.request.urlopen(request, timeout=90) as response:
        content = response.read()

    git_blob = b"blob " + str(len(content)).encode("ascii") + b"\0" + content
    actual_sha = hashlib.sha1(git_blob).hexdigest()
    if actual_sha != expected_sha:
        raise ValueError(f"Git blob verification failed for {path}: {actual_sha}")
    return content


def main() -> None:
    downloaded: dict[str, bytes] = {}
    for path, expected_sha in ARTIFACTS.items():
        downloaded[path] = fetch_verified(path, expected_sha)
        print(f"Verified {path}")

    upstream = json.loads(downloaded["models/manifest.json"])
    manifest = {
        key: upstream[key]
        for key in (
            "version",
            "created_utc",
            "dataset",
            "lead",
            "targets",
            "signal",
            "feature_names",
            "gbm",
            "cv_metrics",
            "notes",
        )
        if key in upstream
    }
    manifest["cv_metrics"] = {
        "gbm_no_time": upstream.get("cv_metrics", {}).get("gbm_no_time", {})
    }
    downloaded["models/manifest.json"] = (
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    ).encode("utf-8")

    for path, content in downloaded.items():
        relative = Path(path.removeprefix("models/"))
        destination = MODELS_DIR / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(destination.suffix + ".tmp")
        temporary.write_bytes(content)
        temporary.replace(destination)

    print(f"Installed the single-lead GBM artifacts under {MODELS_DIR}")
    print("No territory/localization weights are included in this model release.")


if __name__ == "__main__":
    main()
