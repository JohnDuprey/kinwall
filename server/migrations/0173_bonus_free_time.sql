-- Bonus Free time (routine-mode.ts, routes/routine-mode.ts). A grant is a window of Free time on the
-- household day, [starts_at, ends_at) in UTC, from a parent ("+30 min") or a used Free time reward
-- (redemption_id, once each). Times are placed when written, so reading only merges windows.
-- rewards.free_minutes / reward_redemptions.free_minutes: NULL = an ordinary reward; a number makes
-- it a Free time reward, and an approved, not-given redemption is minutes saved for later.
-- New columns only; no existing row changes.
CREATE TABLE IF NOT EXISTS routine_bonus_grants (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 240),
  source TEXT NOT NULL CHECK (source IN ('parent', 'reward')),
  redemption_id TEXT UNIQUE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  revoked_at TEXT,
  granted_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS routine_bonus_member_date ON routine_bonus_grants(member_id, date);
ALTER TABLE rewards ADD COLUMN free_minutes INTEGER;
ALTER TABLE reward_redemptions ADD COLUMN free_minutes INTEGER;
ALTER TABLE routine_mode ADD COLUMN bonus_latest TEXT;
ALTER TABLE routine_mode ADD COLUMN bonus_before_chores INTEGER NOT NULL DEFAULT 0;
ALTER TABLE routine_mode ADD COLUMN bonus_daily_cap INTEGER DEFAULT 60;
-- Saved Free time (approved, not used yet): read on every routine poll, so only those rows.
CREATE INDEX IF NOT EXISTS idx_reward_redemptions_banked ON reward_redemptions(member_id, requested_at) WHERE status = 'approved' AND free_minutes IS NOT NULL;
