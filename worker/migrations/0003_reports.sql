-- Generated clinical reports.
--
-- A report is a frozen snapshot, not a live query. The payload column holds the
-- exact numbers the document was built from, so a report downloaded today still
-- reads the same next year even after the underlying readings have been pruned
-- by retention. Everything else on this page can be recomputed; this cannot.
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cardiac' CHECK (kind IN ('cardiac', 'perfusion', 'summary')),
  title TEXT NOT NULL,
  generated_at INTEGER NOT NULL,
  period_start INTEGER NOT NULL,
  period_end INTEGER NOT NULL,
  -- Frozen JSON snapshot: never re-derived on read.
  payload TEXT NOT NULL,
  -- R2 key for the 3D vessel capture, when one was attached.
  image_key TEXT,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_reports_patient ON reports (patient_id, generated_at DESC);

-- Durable record of what was actually sent.
--
-- notifications.ts dedupes through an in-memory Map, which is per-isolate: the
-- moment Cloudflare runs more than one isolate for this Worker, each keeps its
-- own cooldown and the same alert can be delivered several times. This table is
-- the cross-isolate truth, and doubles as the audit trail for a channel that can
-- place a phone call.
CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms', 'call')),
  outcome TEXT NOT NULL,
  provider_id TEXT,
  ts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notification_dedupe ON notification_log (patient_id, kind, ts DESC);
CREATE INDEX IF NOT EXISTS idx_notification_recent ON notification_log (ts DESC);
