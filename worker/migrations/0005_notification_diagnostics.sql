-- Notification diagnostics.
--
-- `notification_log` recorded whether a channel sent, but not *why* it did not. A
-- failed SMS was therefore indistinguishable from an unconfigured one, and both were
-- indistinguishable from a throttled one — so the single most common cause of a dead
-- alert channel (no sender number on the Twilio account) left no trace anywhere a
-- person would look. It lived only in the Worker's console output.
--
-- Storing the provider's own error code and message makes the failure diagnosable
-- after the fact, from the same table the UI already reads.
ALTER TABLE notification_log ADD COLUMN error_code TEXT;
ALTER TABLE notification_log ADD COLUMN error_message TEXT;

-- The diagnostics view filters to recent failures and reads newest-first.
CREATE INDEX IF NOT EXISTS idx_notification_failures
  ON notification_log (outcome, ts DESC);
