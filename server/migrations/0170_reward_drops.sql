-- Reward drops (routes/rewards.ts): a reward that comes into the shop at a set time (drops_at, an
-- ISO instant; NULL = already in). Before then kids see a "coming" teaser and can save for it; at
-- the time, the kids it's for hear about it once (drop_notified, cleared only when a drop is
-- scheduled for later, so existing and imported rewards never announce themselves).
ALTER TABLE rewards ADD COLUMN drops_at TEXT;
ALTER TABLE rewards ADD COLUMN drop_notified INTEGER NOT NULL DEFAULT 1;
