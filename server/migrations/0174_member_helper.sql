-- Someone who helps the family (a nanny, a sitter, a housekeeper) but isn't part of it: left out of
-- "everyone" and of grown-ups-only things, and stored as a grown-up so kid features skip them.
-- looks_after: the kids they look after (JSON member ids), whose things show on their own devices.
-- Existing members stay family: nothing changes until a parent marks someone as a helper.
ALTER TABLE members ADD COLUMN helper INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN looks_after TEXT NOT NULL DEFAULT '[]';
