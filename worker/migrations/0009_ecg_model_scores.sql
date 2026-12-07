-- Latest local-only anomaly-model score for each device.
-- These are model outputs, not alerts, and are enabled only in demo mode.

CREATE TABLE IF NOT EXISTS ecg_model_scores (
  device_id         TEXT PRIMARY KEY,
  patient_id        TEXT NOT NULL,
  scored_at         INTEGER NOT NULL,
  signal_quality    REAL,
  window_started_at INTEGER NOT NULL,
  window_ended_at   INTEGER NOT NULL,
  verified_by       TEXT NOT NULL CHECK (verified_by IN ('seq', 'timestamp')),
  heads             TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ecg_model_scores_scored
  ON ecg_model_scores (scored_at DESC);
