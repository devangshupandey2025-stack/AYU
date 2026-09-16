-- Call acknowledgement and escalation.
--
-- Until now a high-severity alert placed a one-shot call and hung up. Nothing
-- recorded whether a human heard it, so nothing could escalate on the basis of
-- silence — which `docs/notifications.md` lists as a known gap. These columns are
-- what make the call a closed loop.
--
-- Design notes
-- ------------
-- * `voice_key` holds the R2 key of the generated audio. It is stored rather than
--   re-synthesised because the TwiML webhook runs while Twilio is waiting, and a
--   failed fetch is a dropped call. Synthesis happens once, at dispatch.
-- * `call_attempts` is a counter rather than a signed value in the URL. The call
--   token is signed, so putting a mutable counter inside it would mean re-signing
--   on every repeat; the database is the honest place for "how many times have we
--   asked".
-- * `acknowledged_at` is the field that matters clinically: it is the only record
--   that a person, not a system, took responsibility for an alert.
-- * Trial Twilio accounts are limited to 10 TwiML hops per call, so the repeat
--   prompt is capped rather than looped.

ALTER TABLE alerts ADD COLUMN acknowledged_at INTEGER;
ALTER TABLE alerts ADD COLUMN acknowledged_by TEXT;
ALTER TABLE alerts ADD COLUMN call_sid TEXT;
ALTER TABLE alerts ADD COLUMN call_status TEXT;
ALTER TABLE alerts ADD COLUMN voice_key TEXT;
ALTER TABLE alerts ADD COLUMN call_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alerts ADD COLUMN escalated_at INTEGER;

-- The escalation pass scans open high-severity alerts for ones nobody
-- acknowledged. Without this it is a full scan of the table on every cron tick.
CREATE INDEX IF NOT EXISTS idx_alerts_unacknowledged
  ON alerts (resolved, severity, acknowledged_at, escalated_at, ts);
