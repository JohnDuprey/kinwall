-- One display receipt per member. No backfill or changes to birthdays, points or other history.
CREATE TABLE IF NOT EXISTS birthday_welcomes (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  date TEXT NOT NULL
);

-- Optional message, initially empty for every member. Existing birthdays remain unchanged.
ALTER TABLE members ADD COLUMN birthday_message TEXT;
