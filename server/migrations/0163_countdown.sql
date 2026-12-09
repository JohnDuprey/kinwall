-- Holiday countdown (routes/countdown.ts): one calendar for the whole family, the same gift for
-- every kid each day. Its title and first day are settings rows (countdownTitle, countdownStart);
-- day n falls on countdownStart + n - 1. A day gives points or a gift (a title and an optional
-- picture address the server fetches, so a kid never sees it before opening the day).
CREATE TABLE countdown_days (
  day INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('points','gift')),
  points INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  image_url TEXT
);

-- One per kid per opened day, keyed by the day's date so next year's countdown starts fresh. Points
-- go in the ledger (point_entries, reason 'countdown', id countdown:{member}:{date}).
CREATE TABLE countdown_opens (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  day INTEGER NOT NULL,
  opened_at TEXT NOT NULL,
  PRIMARY KEY (member_id, date)
);
