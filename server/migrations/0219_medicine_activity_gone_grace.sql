-- A retired update token may be replaced by a rotation. Keep a slot briefly
-- while waiting for that new token, even if the dose no longer needs a card.
ALTER TABLE medicine_activity_starts ADD COLUMN gone_until INTEGER;
CREATE INDEX idx_medicine_activity_starts_gone ON medicine_activity_starts(gone_until) WHERE gone_until IS NOT NULL;
