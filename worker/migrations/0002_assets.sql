-- Anatomy asset registry and audit log.
--
-- Anatomical reference data lives in R2, not D1, because it is large, versioned
-- and bulk-read: it benefits from CDN caching and must be usable by the client
-- without a database round-trip. D1 keeps only the registry and the licence
-- metadata, so provenance is queryable and auditable.

CREATE TABLE IF NOT EXISTS anatomy_versions (
  id           TEXT PRIMARY KEY,          -- e.g. 'authored-2026.09'
  -- 'authored' = centrelines and geometry produced in-house from published
  -- references. 'derived' = processed from an external dataset. The distinction
  -- matters for provenance claims and must not be blurred.
  kind         TEXT NOT NULL CHECK (kind IN ('authored', 'derived')),
  licence      TEXT NOT NULL,
  source       TEXT,
  attribution  TEXT,
  manifest_key TEXT,                      -- R2 object key of the version manifest
  checksum     TEXT,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS anatomy_assets (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  anatomy_version_id TEXT,                -- references anatomy_versions
  object_key        TEXT NOT NULL UNIQUE, -- R2 key
  kind              TEXT NOT NULL CHECK (kind IN ('model', 'texture', 'dataset', 'config')),
  label             TEXT NOT NULL,
  -- Anatomical layer this asset belongs to, for the layer toggles.
  layer             TEXT CHECK (layer IN ('skin', 'muscle', 'skeleton', 'organs', 'arteries', 'veins', 'microvasculature')),
  region            TEXT,
  content_type      TEXT,
  bytes             INTEGER,
  checksum          TEXT,
  licence           TEXT,
  source            TEXT,
  attribution       TEXT,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_version ON anatomy_assets (anatomy_version_id);
CREATE INDEX IF NOT EXISTS idx_assets_layer ON anatomy_assets (layer);

-- Security-relevant events. Denied requests are recorded as well as allowed ones,
-- because a run of denials is the signal worth seeing.
CREATE TABLE IF NOT EXISTS audit_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL,
  actor   TEXT,                           -- 'device:esp32_001' | 'user:<id>' | 'system'
  action  TEXT NOT NULL,
  subject TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied')),
  detail  TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log (ts);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log (actor, ts);
