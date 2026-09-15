"""Minimal Convex HTTP API client.

The backend talks to the `.convex.cloud` domain for API calls and `.convex.site`
for the secret-protected ingest routes. Seeding and reading back for validation
only needs the API domain, and only public functions, so no deploy key or
INGEST_SECRET is involved.
"""

import json
import urllib.error
import urllib.request
from pathlib import Path

from . import config as C


def _read_env():
    env = {}
    path = C.ROOT / ".env"
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.split("#")[0].strip()
    return env


def resolve_cloud_url(env=None):
    env = env if env is not None else _read_env()
    site = env.get("VITE_CONVEX_SITE_URL") or env.get("CONVEX_SITE_URL")
    if site:
        return site.replace(".convex.site", ".convex.cloud").rstrip("/")
    dep = env.get("CONVEX_DEPLOYMENT", "")
    if ":" in dep:
        return f"https://{dep.split(':', 1)[1]}.convex.cloud"
    raise RuntimeError("cannot determine Convex cloud URL from .env")


class ConvexError(RuntimeError):
    pass


class ConvexClient:
    def __init__(self, url=None, timeout=30):
        self.url = (url or resolve_cloud_url()).rstrip("/")
        self.timeout = timeout

    def _call(self, kind, path, args):
        body = json.dumps({"path": path, "args": args or {}, "format": "json"}).encode()
        req = urllib.request.Request(
            f"{self.url}/api/{kind}",
            data=body,
            headers={"content-type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                payload = json.loads(resp.read().decode())
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")[:400]
            raise ConvexError(f"{kind} {path} -> HTTP {exc.code}: {detail}") from None
        except urllib.error.URLError as exc:
            raise ConvexError(f"{kind} {path} -> {exc.reason}") from None
        if payload.get("status") != "success":
            raise ConvexError(
                f"{kind} {path} failed: {payload.get('errorMessage') or payload}"
            )
        return payload.get("value")

    def query(self, path, args=None):
        return self._call("query", path, args)

    def mutation(self, path, args=None):
        return self._call("mutation", path, args)
