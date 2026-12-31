-- The village (docs/using/village.md, server/src/village.ts): families linked to each other, and
-- groups of them that share events. Every family is its own server (self-hosted, or one hosted
-- family), and servers talk to each other directly. A link holds a token each way, each issued by
-- the family it opens, after a code exchange both parents took part in. A group lives on the server
-- of the family that made it (its hub), which passes each share, answer and comment on to the
-- group's other families.

-- Families we're linked with. status: 'confirm' (they used our invite; a parent here confirms),
-- 'waiting' (we used theirs; their parent confirms), 'linked', 'blocked' (refused from now on).
CREATE TABLE village_links (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,  -- their address (an origin)
  name TEXT NOT NULL,        -- their family name, as they sent it
  status TEXT NOT NULL,
  their_token TEXT,          -- the token they issued us, encrypted with the family key
  reply_code TEXT,           -- 'confirm' only: their one-time invite back, encrypted, used when our parent confirms
  created_at TEXT NOT NULL
);

-- Codes we made, by hash only, single use: a parent's invite (no link, 24 hours) or our invite back
-- for a link we started (7 days).
CREATE TABLE village_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  link_id TEXT REFERENCES village_links(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Tokens we issued to linked families' servers, by hash only. scope 'village:deliver' opens
-- POST /api/village/inbox and nothing else; deleting the row revokes it.
CREATE TABLE village_tokens (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  link_id TEXT NOT NULL REFERENCES village_links(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Groups we're in. hub: the village_links row of the family that made it; NULL = we made it.
-- category_id gives its events their look and filter here; calendar_id holds the other families'
-- events (read-only). Both are ours: leaving keeps the category.
CREATE TABLE village_groups (
  id TEXT PRIMARY KEY,       -- the same on every family's server
  hub TEXT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  emoji TEXT,
  families TEXT NOT NULL DEFAULT '[]', -- [{url, name}]: who's in it, for showing
  category_id TEXT,
  calendar_id TEXT,
  created_at TEXT NOT NULL
);

-- On the hub only: the linked families each group's news goes to.
CREATE TABLE village_group_links (
  group_id TEXT NOT NULL REFERENCES village_groups(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES village_links(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, link_id)
);

-- Events shared with a group. owner: the sharing family's address; NULL = ours, and event_id is
-- our own event. Otherwise event_id is the copy in the group's calendar.
CREATE TABLE village_events (
  id TEXT PRIMARY KEY,       -- the same everywhere
  group_id TEXT NOT NULL REFERENCES village_groups(id) ON DELETE CASCADE,
  owner TEXT,
  event_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_village_events_event ON village_events(event_id);

-- One answer per family (never per person), per occurrence of a repeating event.
CREATE TABLE village_rsvps (
  event_id TEXT NOT NULL REFERENCES village_events(id) ON DELETE CASCADE,
  occurrence TEXT NOT NULL DEFAULT '', -- a repeating event's occurrence start; '' for a one-time event
  family TEXT NOT NULL,      -- address; '' = ours
  name TEXT NOT NULL,
  answer TEXT NOT NULL,      -- 'yes' | 'maybe' | 'no'
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_id, occurrence, family)
);

-- Occurrences of a shared repeating event its family cancelled, for everyone in the group: our own
-- event's, or our copy's (events.id), by the occurrence's start. Shown as cancelled, never reminded.
CREATE TABLE village_cancelled (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  occurrence TEXT NOT NULL,
  PRIMARY KEY (event_id, occurrence)
);

CREATE TABLE village_comments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES village_events(id) ON DELETE CASCADE,
  family TEXT NOT NULL,      -- address; '' = ours
  family_name TEXT NOT NULL,
  author TEXT,               -- the grown-up's first name, when known
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_village_comments_event ON village_comments(event_id, created_at);

-- Messages waiting for a family whose server didn't answer; retried on the background tick.
CREATE TABLE village_outbox (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES village_links(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- A repeating event another family shared repeats in their time zone (village.ts), so a weekly 5 PM
-- stays 5 PM there across daylight saving changes that fall on other dates here. NULL: the family's own.
ALTER TABLE events ADD COLUMN tz TEXT;
