-- The name each family gave itself in the village, as it signed it (village.ts takeName): the newest wins,
-- so an old one sent again can't come back, and a group's maker passes it on to families that joined later.
CREATE TABLE village_names (
  url TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  at TEXT NOT NULL,
  signed TEXT NOT NULL
);
