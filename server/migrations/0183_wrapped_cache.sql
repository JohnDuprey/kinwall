-- Kinwall Wrapped (routes/wrapped.ts): a year's numbers, worked out once and kept, so a wall that
-- loops the year in review doesn't read every table again on each pass. Add-only: nothing else
-- changes. scope is 'family' or a member's id; data is the whole year's numbers before they're
-- narrowed to who's looking (that happens on every read).
CREATE TABLE IF NOT EXISTS wrapped_cache (
  year INTEGER NOT NULL,
  scope TEXT NOT NULL,
  data TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (year, scope)
);
