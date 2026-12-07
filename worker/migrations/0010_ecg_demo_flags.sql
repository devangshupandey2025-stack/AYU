-- Persistent, local-only high-score flags for the experimental demo model.
-- These never enter the notification pipeline.

CREATE TABLE IF NOT EXISTS ecg_demo_flags (
  device_id      TEXT PRIMARY KEY,
  patient_id     TEXT NOT NULL,
  raised_at      INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  risk           REAL NOT NULL CHECK (risk > 0.98 AND risk <= 1),
  signal_quality REAL,
  heads          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ecg_demo_flags_last_seen
  ON ecg_demo_flags (last_seen_at DESC);
