-- CardioSentinel core schema.
--
-- Single source of truth for the schema: there is deliberately no separate
-- schema.sql, because two copies of the same DDL always drift.
--
-- Design notes
-- ------------
-- * `patients` holds no direct identifiers. Real deployment needs a separate
--   identity store joined by an opaque id; keeping a name or DOB here would make
--   this database PHI-bearing and change its compliance posture entirely.
-- * Measurements are typed nullable columns, not a metric_name/metric_value pair.
--   An EAV table looks flexible but wrecks query plans and type safety, and adding
--   a measurement is a migration either way. NULL means "the hardware did not
--   report this" and must never be silently replaced with a default.
-- * `sessions` is the spine: every reading hangs off one, so a patient's history is
--   a time series of replayable sessions.
-- * `device_connections` is separate from `devices` because a device is an asset
--   while a connection is an interval — one device serves several patients over time.
-- * Foreign keys are declared for documentation. D1 does not enforce them by
--   default, so referential integrity is the application's responsibility.

-- ---------------------------------------------------------------- subjects

CREATE TABLE IF NOT EXISTS patients (
  id            TEXT PRIMARY KEY,              -- opaque, not a direct identifier
  display_code  TEXT NOT NULL UNIQUE,          -- e.g. 'SUBJ-0001'
  label         TEXT,
  birth_year    INTEGER,                       -- coarse on purpose; full DOB is PHI
  sex           TEXT CHECK (sex IN ('male', 'female', 'other', 'unknown')),
  height_cm     REAL,
  weight_kg     REAL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id    TEXT PRIMARY KEY,
  kind         TEXT NOT NULL DEFAULT 'esp32',  -- esp32 | ble | serial | manual
  profile      TEXT NOT NULL DEFAULT 'default',-- hardware adapter profile name
  firmware     TEXT,
  label        TEXT,
  created_at   INTEGER NOT NULL,
  last_seen_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS device_connections (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id       TEXT NOT NULL,               -- references devices
  patient_id      TEXT NOT NULL,               -- references patients
  connected_at    INTEGER NOT NULL,
  disconnected_at INTEGER,
  UNIQUE (device_id, connected_at)
);

CREATE INDEX IF NOT EXISTS idx_conn_device ON device_connections (device_id, connected_at);
CREATE INDEX IF NOT EXISTS idx_conn_patient ON device_connections (patient_id, connected_at);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,                    -- references patients
  device_id  TEXT,
  -- 'live' = driven by hardware. 'simulation' = driven by the model. The two are
  -- never blended within a session.
  mode       TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'simulation')),
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,
  note       TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_patient ON sessions (patient_id, started_at);

-- ------------------------------------------------------- measurements

-- Normalised sensor frame. Column set follows the hardware abstraction layer;
-- a NULL means the device did not report that measurement.
CREATE TABLE IF NOT EXISTS sensor_readings (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id          TEXT,
  device_id           TEXT NOT NULL,
  patient_id          TEXT NOT NULL,
  ts                  INTEGER NOT NULL,
  heart_rate_bpm      REAL,
  spo2_percent        REAL,
  systolic_mmhg       REAL,
  diastolic_mmhg      REAL,
  temperature_c       REAL,
  respiratory_rate_bpm REAL,
  perfusion_index     REAL,
  ppg_amplitude       REAL,
  pulse_transit_ms    REAL,
  blood_flow_ml_min   REAL,
  probe_site          TEXT,
  ecg_sqi             REAL,
  ppg_sqi             REAL,
  -- Provenance of this row. 'device' is measured, 'manual' is operator-entered,
  -- 'simulation' is model-generated. Never conflate them.
  source              TEXT NOT NULL DEFAULT 'device'
                      CHECK (source IN ('device', 'manual', 'simulation'))
);

CREATE INDEX IF NOT EXISTS idx_readings_device_ts ON sensor_readings (device_id, ts);
CREATE INDEX IF NOT EXISTS idx_readings_session ON sensor_readings (session_id, ts);
CREATE INDEX IF NOT EXISTS idx_readings_patient_ts ON sensor_readings (patient_id, ts);

-- One row per detected R-peak. High volume, short retention.
CREATE TABLE IF NOT EXISTS heartbeats (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  device_id  TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  rr_ms      REAL NOT NULL,
  heart_rate_bpm REAL NOT NULL,
  sqi        REAL,
  rr_valid   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_heartbeats_device_ts ON heartbeats (device_id, ts);

CREATE TABLE IF NOT EXISTS ecg_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  device_id  TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  sample_rate_hz INTEGER,
  samples    TEXT NOT NULL                   -- JSON array; never queried in SQL
);

CREATE INDEX IF NOT EXISTS idx_ecg_device_ts ON ecg_batches (device_id, ts);

-- ------------------------------------------------------- derived state

CREATE TABLE IF NOT EXISTS baselines (
  device_id      TEXT PRIMARY KEY,
  patient_id     TEXT NOT NULL,
  hr_mean        REAL NOT NULL,
  hr_std         REAL NOT NULL,
  spo2_mean      REAL,
  spo2_std       REAL,
  ppg_mean       REAL,
  perfusion_mean REAL,
  transit_mean   REAL,
  sample_count   INTEGER NOT NULL,
  window_ms      INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id  TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  kind       TEXT NOT NULL,
  severity   TEXT NOT NULL,
  message    TEXT NOT NULL,
  value      REAL,
  baseline   REAL,
  z_score    REAL,
  ts         INTEGER NOT NULL,
  resolved   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_alerts_device_open ON alerts (device_id, resolved);
CREATE INDEX IF NOT EXISTS idx_alerts_patient ON alerts (patient_id, ts);

-- Vessel obstruction state.
--
-- `source` is load-bearing: a clinician's manual entry and a signal-derived
-- suspicion are different claims about the world and must never be conflated.
-- Manual always wins for the same vessel.
CREATE TABLE IF NOT EXISTS blockages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id       TEXT NOT NULL,
  vessel_id        TEXT NOT NULL,             -- id from the versioned anatomy graph
  blockage_percent REAL NOT NULL CHECK (blockage_percent >= 0 AND blockage_percent <= 100),
  segment_fraction REAL,                      -- position along the vessel, 0..1
  severity         TEXT,                      -- derived band: mild|moderate|severe
  onset_ts         INTEGER,
  source           TEXT NOT NULL CHECK (source IN ('manual', 'inferred')),
  confidence       REAL,
  note             TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  resolved_at      INTEGER,
  UNIQUE (patient_id, vessel_id)
);

CREATE INDEX IF NOT EXISTS idx_blockages_patient ON blockages (patient_id);

CREATE TABLE IF NOT EXISTS perfusion_observations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id  TEXT NOT NULL,
  session_id  TEXT,
  territory   TEXT NOT NULL,
  deficit     REAL NOT NULL,
  confidence  REAL,
  rationale   TEXT,
  ts          INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_perfusion_patient ON perfusion_observations (patient_id, ts);
