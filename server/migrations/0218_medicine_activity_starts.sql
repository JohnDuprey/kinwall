-- A push-to-start can be accepted before iOS returns the activity's update token.
-- Reserve one slot per person and device during that gap. The person and activity
-- are opaque fingerprints. The expiry is based on the push time, not the dose time.
CREATE TABLE medicine_activity_starts (
  device TEXT NOT NULL,
  person TEXT NOT NULL,
  activity TEXT NOT NULL,
  claim TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (device, person),
  UNIQUE (device, activity)
);
CREATE INDEX idx_medicine_activity_starts_expiry ON medicine_activity_starts(expires_at);
