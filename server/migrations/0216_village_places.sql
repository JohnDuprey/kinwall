-- Picking a place to stay together on a shared trip (server/src/village-places.ts, docs/using/village.md).
-- Add-only. Suggestions, each family's rating of one and each family's headcount are village_trip_parts
-- rows (kind 'place', 'rating', 'heads'), so leaving, taking off, blocking and the limits cover them
-- like a day plan entry; signed holds what's shown (ours: as we last sent it).
--
-- What the sharing family decided for every family: how a price is split ('family' or 'person'), the
-- place chosen ('<family address, empty for ours>|<place id>') and whether ratings are closed.
ALTER TABLE village_events ADD COLUMN place_split TEXT NOT NULL DEFAULT 'family';
ALTER TABLE village_events ADD COLUMN place_chosen TEXT;
ALTER TABLE village_events ADD COLUMN places_closed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE village_events ADD COLUMN places_at TEXT;

-- Each person's stars for a suggestion (place_id: its village_trip_parts.local_id). Kept here only:
-- other families get this family's average and how many rated.
CREATE TABLE trip_place_stars (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  stars INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (trip_id, place_id, member_id)
);
CREATE INDEX idx_trip_place_stars_member ON trip_place_stars(member_id);

-- A suggestion's picture, fetched from its site once and kept for every device here, so the site doesn't
-- hear about each look. data is empty when it couldn't be had (asked again after a day). One small row
-- each (village-places.ts caps the size and how many); it goes with its suggestion, whatever removes it.
CREATE TABLE village_place_images (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL,
  data BLOB NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (trip_id, place_id)
);
CREATE INDEX idx_village_place_images_at ON village_place_images(at);
CREATE TRIGGER village_place_image_gone AFTER DELETE ON village_trip_parts WHEN OLD.kind = 'place'
BEGIN
 DELETE FROM village_place_images WHERE trip_id = OLD.trip_id AND place_id = OLD.local_id;
END;
