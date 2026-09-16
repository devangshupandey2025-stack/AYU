-- Per-head detail for ECG detections.
--
-- `anomalies` in Convex stores one score per concept and has no field for a
-- per-head breakdown, and that schema cannot be changed from this repository
-- (the deployment's source is not here, and pushing a partial tree would delete
-- deployed functions). So the detail lives where the Worker can own it entirely.
--
-- One row per detection episode, keyed by the Convex `clusterId`, which the
-- ingest mutation returns. That makes the join exact rather than a guess based on
-- timestamps, and it survives the Convex row being folded into its cluster
-- (ingestAnomaly patches the existing row for detections inside 30 s).
--
-- `heads` is JSON: an array of every head that answered, with its own model,
-- label, risk and score map. Stored as text because it is never queried by
-- field — it is read whole, next to the Convex row it belongs to.

CREATE TABLE IF NOT EXISTS ecg_detections (
  cluster_id TEXT PRIMARY KEY,
  device_id  TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  heads      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ecg_detections_created ON ecg_detections (created_at);
