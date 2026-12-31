-- How far each person (or a device nobody owns) has read a shared event's or trip's messages, kept here
-- only: never sent, so no family learns who read what. One row per reader per shared thing, gone with it.
-- reader: 'm:<member id>' for a device that belongs to someone, else 'k:<key id>'; '*' is the starting
-- point for everyone, so messages already here when this shipped count as read.
CREATE TABLE IF NOT EXISTS village_reads (
  event_id TEXT NOT NULL REFERENCES village_events(id) ON DELETE CASCADE,
  reader TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (event_id, reader)
) WITHOUT ROWID;
INSERT OR IGNORE INTO village_reads (event_id, reader, at)
  SELECT id, '*', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM village_events;
