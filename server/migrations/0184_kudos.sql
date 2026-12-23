-- Kudos (routes/newscast.ts POST /api/newscast/kudos): a thank-you from one person to another, an
-- announcement with a preset phrase (kudo) and who it's for. points: bonus points a grown-up's
-- device added with it (also in point_entries); null without. Older apps show the post's text.
ALTER TABLE newscast_posts ADD COLUMN to_member_id TEXT REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE newscast_posts ADD COLUMN kudo TEXT;
ALTER TABLE newscast_posts ADD COLUMN points INTEGER;
