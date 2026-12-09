-- Holiday shop (routes/rewards.ts): a reward kids see only while the holiday countdown is on, in
-- its own section. Off for every reward that exists.
ALTER TABLE rewards ADD COLUMN holiday INTEGER NOT NULL DEFAULT 0;
