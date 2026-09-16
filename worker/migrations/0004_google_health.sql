-- Google Health API integration.
--
-- A user consents through Google OAuth 2.0 and OccluSense pulls their wearable
-- data server-side. Four concerns, deliberately kept in four tables, plus one
-- constraint change on `sensor_readings`.
--
-- Design notes
-- ------------
-- * `user_identities` is the bridge between the identity provider (Clerk) and an
--   opaque patient subject. It is a separate table so `patients` keeps its
--   promise of holding no direct identifiers: a Clerk user id is a pseudonym
--   that maps to a real person elsewhere, so it belongs in its own row.
-- * `oauth_states` exists because the OAuth callback arrives as a browser
--   redirect from Google and carries no Clerk JWT. The state row is what
--   authenticates that redirect, so it must be single-use and short-lived.
-- * Tokens are stored encrypted (AES-GCM, key held as a Worker secret). A leaked
--   D1 dump must not hand over live access to every connected user's health data.
-- * Wearable data lands in two tiers. Intraday samples join `sensor_readings` as
--   just another `source`, so history, provenance tallies and reports pick them
--   up for free. Daily aggregates get their own table: they are a different
--   shape of fact (one row per civil day, not one row per measurement), and
--   folding them into `sensor_readings` would make a daily resting heart rate
--   indistinguishable from a continuous reading in the baseline maths.
-- * `health_daily_metrics` uses typed nullable columns for the same reason
--   `0001_core.sql` does: a metric_name/metric_value table wrecks query plans and
--   type safety, and adding a measurement is a migration either way. A NULL means
--   the provider did not report that metric for that day and must never be
--   silently replaced with a default.

-- ---------------------------------------------------------------- identity

-- Clerk user -> patient subject. The patient is minted on first connection.
CREATE TABLE IF NOT EXISTS user_identities (
  clerk_user_id TEXT PRIMARY KEY,
  patient_id    TEXT NOT NULL UNIQUE,
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_identities_patient ON user_identities (patient_id);

-- ---------------------------------------------------------------- oauth

-- Short-lived, single-use OAuth handshake state. Rows are marked used rather
-- than deleted so a replayed redirect is distinguishable from an unknown one.
CREATE TABLE IF NOT EXISTS oauth_states (
  state         TEXT PRIMARY KEY,
  clerk_user_id TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  used_at       INTEGER
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_created ON oauth_states (created_at);

-- ---------------------------------------------------------------- connection

-- One provider connection per patient. `disconnected_at` closes the interval
-- rather than deleting the row, matching how `device_connections` treats time.
CREATE TABLE IF NOT EXISTS health_connections (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id        TEXT NOT NULL,             -- references patients
  provider          TEXT NOT NULL DEFAULT 'google_health'
                    CHECK (provider IN ('google_health')),
  health_user_id    TEXT,                      -- Google Health user id (up to 63 chars)
  legacy_user_id    TEXT,                      -- legacy Fitbit id, may be absent
  -- Access and refresh tokens are sealed together as one AES-GCM blob under a
  -- single IV. Two separately-encrypted columns would need two IVs, and pairing
  -- one IV with two ciphertexts is a nonce reuse — which breaks GCM outright.
  token_enc         TEXT NOT NULL,             -- base64 ciphertext of the token set
  token_iv          TEXT NOT NULL,             -- base64, unique per encryption
  scopes            TEXT,
  -- Mirrored out of the sealed blob so the sync query can find expired
  -- connections without decrypting every row.
  expires_at        INTEGER NOT NULL,
  connected_at      INTEGER NOT NULL,
  disconnected_at   INTEGER,
  last_sync_ms      INTEGER,
  last_sync_error   TEXT,
  UNIQUE (patient_id, provider)
);

-- Drives the sync pass: open connections ordered by staleness.
CREATE INDEX IF NOT EXISTS idx_health_connections_sync
  ON health_connections (disconnected_at, last_sync_ms);

-- ---------------------------------------------------------------- daily metrics

-- One row per patient per civil day, upserted on re-sync so a repeat pull is
-- idempotent. Not pruned by retention: it is the long-lived record, and it is
-- what makes a 7/30/90-day report meaningful when intraday readings have aged out.
CREATE TABLE IF NOT EXISTS health_daily_metrics (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id             TEXT NOT NULL,        -- references patients
  provider               TEXT NOT NULL DEFAULT 'google_health',
  metric_date            TEXT NOT NULL,        -- 'YYYY-MM-DD' civil date, not UTC
  heart_rate_resting_bpm REAL,
  heart_rate_avg_bpm     REAL,
  heart_rate_min_bpm     REAL,
  heart_rate_max_bpm     REAL,
  hrv_rmssd_ms           REAL,
  spo2_avg_percent       REAL,
  spo2_min_percent       REAL,
  respiratory_rate_avg   REAL,
  sleep_minutes_asleep   REAL,
  sleep_minutes_deep     REAL,
  sleep_minutes_rem      REAL,
  sleep_minutes_light    REAL,
  sleep_efficiency       REAL,
  steps                  INTEGER,
  active_minutes         INTEGER,
  calories_kcal          REAL,
  vo2_max                REAL,
  -- The exact provider response this row was derived from. Kept so a mapping
  -- change can be replayed over history instead of re-querying Google, and so a
  -- displayed number can always be traced back to what the API actually said.
  raw                    TEXT,
  synced_at              INTEGER NOT NULL,
  UNIQUE (patient_id, provider, metric_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_patient
  ON health_daily_metrics (patient_id, metric_date DESC);

-- ---------------------------------------------------------------- provenance

-- `sensor_readings.source` must gain 'wearable'.
--
-- SQLite cannot alter a CHECK constraint, so the table has to be rebuilt. The
-- column list below is copied verbatim from 0001_core.sql: this is a pure
-- constraint widening, and every existing row and NULL must survive unchanged.
-- The three indexes are dropped along with the old table and recreated after.
CREATE TABLE sensor_readings_new (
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
  -- Provenance of this row. 'device' is measured by the first-party sensor,
  -- 'wearable' is measured by a consumer device and synced from the provider,
  -- 'manual' is operator-entered, 'simulation' is model-generated. Never conflate
  -- them: a synced bucket and a continuous trace are different claims.
  source              TEXT NOT NULL DEFAULT 'device'
                      CHECK (source IN ('device', 'manual', 'simulation', 'wearable'))
);

INSERT INTO sensor_readings_new (
  id, session_id, device_id, patient_id, ts,
  heart_rate_bpm, spo2_percent, systolic_mmhg, diastolic_mmhg,
  temperature_c, respiratory_rate_bpm,
  perfusion_index, ppg_amplitude, pulse_transit_ms, blood_flow_ml_min,
  probe_site, ecg_sqi, ppg_sqi, source
)
SELECT
  id, session_id, device_id, patient_id, ts,
  heart_rate_bpm, spo2_percent, systolic_mmhg, diastolic_mmhg,
  temperature_c, respiratory_rate_bpm,
  perfusion_index, ppg_amplitude, pulse_transit_ms, blood_flow_ml_min,
  probe_site, ecg_sqi, ppg_sqi, source
FROM sensor_readings;

DROP TABLE sensor_readings;

ALTER TABLE sensor_readings_new RENAME TO sensor_readings;

CREATE INDEX IF NOT EXISTS idx_readings_device_ts  ON sensor_readings (device_id, ts);
CREATE INDEX IF NOT EXISTS idx_readings_session    ON sensor_readings (session_id, ts);
CREATE INDEX IF NOT EXISTS idx_readings_patient_ts ON sensor_readings (patient_id, ts);
