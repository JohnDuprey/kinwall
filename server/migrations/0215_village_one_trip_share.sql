-- One share of each of our trips: two requests sharing a trip at the same moment made two shares and
-- sent two invitations. Shares made twice before this stay as they were (nothing is deleted); all but
-- the first are marked as extra and left out of the index. Only the first is the one the app uses.
ALTER TABLE village_events ADD COLUMN extra_share INTEGER;
UPDATE village_events SET extra_share = 1
WHERE kind = 'trip' AND owner IS NULL
  AND rowid > (SELECT min(v.rowid) FROM village_events v WHERE v.kind = 'trip' AND v.owner IS NULL AND v.event_id = village_events.event_id);
CREATE UNIQUE INDEX idx_village_events_one_trip_share ON village_events(event_id) WHERE kind = 'trip' AND owner IS NULL AND extra_share IS NULL;
