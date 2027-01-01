-- Navigation only. Retain the destination if a place is removed so its trip can still open.
CREATE TABLE trip_stay_links (
  code TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('stay', 'place')),
  local_id TEXT NOT NULL,
  share TEXT NOT NULL DEFAULT '',
  group_id TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT '',
  UNIQUE (trip_id, kind, local_id, share, target)
);
