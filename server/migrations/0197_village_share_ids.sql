-- The village (server/src/village.ts): ids other families send are scoped to where they belong, so
-- one family can't claim another group's event or comment id on a member's server first. share_id is
-- the id the sharing family gave it (the same on every server); id stays our own row's. A shared
-- event's share_id is unique in its group; a comment's, among one family's comments on one event.
-- Add-only: every existing row keeps its id, and takes it as its share_id.
ALTER TABLE village_events ADD COLUMN share_id TEXT;
UPDATE village_events SET share_id = id;
CREATE UNIQUE INDEX idx_village_events_share ON village_events(group_id, share_id);

ALTER TABLE village_comments ADD COLUMN share_id TEXT;
UPDATE village_comments SET share_id = id;
CREATE UNIQUE INDEX idx_village_comments_share ON village_comments(event_id, family, share_id);
