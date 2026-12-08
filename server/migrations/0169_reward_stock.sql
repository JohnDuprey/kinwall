-- Reward stock (routes/rewards.ts): how many are left for the whole family; NULL = no limit (every
-- reward that exists). Getting one takes one (a request waiting for an OK holds it); "not this time"
-- or taking a request back puts it back.
ALTER TABLE rewards ADD COLUMN stock INTEGER;
