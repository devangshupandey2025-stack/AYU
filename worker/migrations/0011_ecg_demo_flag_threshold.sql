-- Lower the local demo flag threshold while preserving any existing flags.
CREATE TABLE ecg_demo_flags_new (
  device_id      TEXT PRIMARY KEY,
  patient_id     TEXT NOT NULL,
  raised_at      INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  risk           REAL NOT NULL CHECK (risk > 0.75 AND risk <= 1),
  signal_quality REAL,
  heads          TEXT NOT NULL
);

INSERT INTO ecg_demo_flags_new (
  device_id, patient_id, raised_at, last_seen_at, risk, signal_quality, heads
)
SELECT device_id, patient_id, raised_at, last_seen_at, risk, signal_quality, heads
FROM ecg_demo_flags;

DROP TABLE ecg_demo_flags;
ALTER TABLE ecg_demo_flags_new RENAME TO ecg_demo_flags;

CREATE INDEX idx_ecg_demo_flags_last_seen
  ON ecg_demo_flags (last_seen_at DESC);
