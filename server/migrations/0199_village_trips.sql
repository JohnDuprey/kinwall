-- Shared trips in the village (server/src/village-trips.ts, docs/using/village.md). A shared trip is a
-- village_events row of kind 'trip' (event_id: the trip here), so answers, comments, signatures,
-- passing on and removals work as they do for events. Add-only: existing rows keep kind 'event'.
ALTER TABLE village_events ADD COLUMN kind TEXT NOT NULL DEFAULT 'event';
-- Ours only: the share sheet's switches, "Where we're staying" and "Our travel times".
ALTER TABLE village_events ADD COLUMN share_stays INTEGER NOT NULL DEFAULT 0;
ALTER TABLE village_events ADD COLUMN share_legs INTEGER NOT NULL DEFAULT 0;

-- Parts of a shared trip that came from another family (its stops, stay and travel; any family's
-- day plan entries), and our own day plan entries on it (family ''), by the id their family gave them.
-- local_id is the trip_stops, trip_stay_groups, trip_legs or trip_items row here.
CREATE TABLE village_trip_parts (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,       -- 'stop' | 'stay' | 'leg' | 'entry'
  family TEXT NOT NULL,     -- the family's address; '' = ours
  share_id TEXT NOT NULL,
  local_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  signed TEXT,              -- an entry as its family signed it (ours: as we last sent it)
  PRIMARY KEY (trip_id, kind, family, share_id)
);
CREATE INDEX idx_village_trip_parts_local ON village_trip_parts(local_id);
