-- Each rate-limit window keeps its own end, so a week-long limit isn't cleared after a day. Rows from
-- before this get the one-day end they had.
ALTER TABLE rate_limits ADD COLUMN expires_at TEXT;
UPDATE rate_limits SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', window_start, '+1 day');
CREATE INDEX IF NOT EXISTS rate_limits_expires ON rate_limits (expires_at);
