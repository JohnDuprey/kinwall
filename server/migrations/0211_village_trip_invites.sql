-- Trip invitations (server/src/village-trips.ts, docs/using/village.md). Add-only, no backfill deletes.
--
-- On the family that shared a trip: who it invited, and each one's answer. state: 'invited',
-- 'accepted', 'declined', 'left'. invited_at: the invitation (a new one on each invite again); NULL for
-- trips shared before invitations, which count as accepted for every family in the group then.
CREATE TABLE village_trip_audience (
  share TEXT NOT NULL REFERENCES village_events(id) ON DELETE CASCADE,
  family TEXT NOT NULL,
  state TEXT NOT NULL,
  invited_at TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (share, family)
);
INSERT OR IGNORE INTO village_trip_audience (share, family, state, invited_at, at)
  SELECT ve.id, json_extract(f.value, '$.url'), 'accepted', NULL, ve.updated_at
  FROM village_events ve JOIN village_groups g ON g.id = ve.group_id, json_each(g.families) f
  WHERE ve.kind = 'trip' AND ve.owner IS NULL AND json_extract(f.value, '$.url') IS NOT NULL;

-- On a copy of another family's trip: the invitation it accepted (NULL: shared before invitations),
-- and the families on it as the sharing family last said (JSON [{url, since}], NULL: everyone in the
-- group, as before invitations). On our own shared trips, audience is what we last sent.
ALTER TABLE village_events ADD COLUMN invited_at TEXT;
ALTER TABLE village_events ADD COLUMN audience TEXT;
ALTER TABLE village_events ADD COLUMN audience_at TEXT;

-- Invitations waiting for a parent here: only the trip's name, dates and place, and who invited us.
CREATE TABLE village_trip_invites (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES village_groups(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  invited_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  preview TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_village_trip_invites_trip ON village_trip_invites(group_id, owner, trip_id);
INSERT INTO village_limits VALUES ('trip_invites_total', 2000), ('trip_invites_origin', 50);
CREATE TRIGGER village_trip_invites_limit BEFORE INSERT ON village_trip_invites WHEN
 coalesce((SELECT n FROM village_counts WHERE scope = 'ti_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'trip_invites_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'ti_origin:' || NEW.group_id || ':' || NEW.owner), 0) >= (SELECT maximum FROM village_limits WHERE name = 'trip_invites_origin')
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_trip_invites_count AFTER INSERT ON village_trip_invites BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('ti_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) VALUES ('ti_origin:' || NEW.group_id || ':' || NEW.owner, 1) ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_trip_invites_uncount AFTER DELETE ON village_trip_invites BEGIN
 UPDATE village_counts SET n = n - 1 WHERE scope IN ('ti_total', 'ti_origin:' || OLD.group_id || ':' || OLD.owner);
 DELETE FROM village_counts WHERE n <= 0 AND scope = 'ti_origin:' || OLD.group_id || ':' || OLD.owner;
END;
CREATE TRIGGER village_trip_invites_scope_fixed BEFORE UPDATE OF group_id, owner ON village_trip_invites WHEN OLD.group_id IS NOT NEW.group_id OR OLD.owner IS NOT NEW.owner BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
