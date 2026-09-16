-- Optional sequence number on ECG batches.
--
-- The ECG window the model consumes is ten consecutive one-second batches. A
-- dropped message splices two non-adjacent seconds together, and to any ECG
-- model that looks like a rhythm disturbance, so the analysis pass must be able
-- to prove the ten batches are contiguous before it scores them.
--
-- Timestamps are server-stamped at ingest and therefore prove *arrival*
-- contiguity only: a device that buffers through a stall and then flushes sends
-- batches whose timestamps are close together but whose samples are not
-- adjacent. A device-supplied sequence number proves it properly.
--
-- Nullable on purpose: firmware that does not emit a sequence number keeps
-- working, and the analysis pass falls back to arrival cadence for those rows.
-- Adding the column does not make existing rows wrong, it makes them
-- differently-verifiable.

ALTER TABLE ecg_batches ADD COLUMN seq INTEGER;
