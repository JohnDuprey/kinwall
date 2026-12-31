-- Preserve the existing group/share unique index and every row. wire_id is the author's id;
-- a collision gets a fresh local share_id. Child messages also name their subject's author.
ALTER TABLE village_events ADD COLUMN wire_id TEXT;
CREATE UNIQUE INDEX idx_village_events_author_id ON village_events(group_id, owner, wire_id);

CREATE INDEX idx_village_events_wire ON village_events(group_id, coalesce(wire_id, share_id), owner);

CREATE TRIGGER village_wire_share_cancel AFTER DELETE ON village_events
 WHEN OLD.wire_id IS NOT NULL AND OLD.wire_id <> OLD.share_id BEGIN
 DELETE FROM village_outbox WHERE json_extract(message,'$.groupId')=OLD.group_id
 AND json_extract(message,'$.type') NOT LIKE '%.removed' AND (
 ((json_extract(message,'$.event.id')=OLD.wire_id OR json_extract(message,'$.trip.id')=OLD.wire_id) AND json_extract(message,'$.family.url')=OLD.owner)
 OR ((json_extract(message,'$.eventId')=OLD.wire_id OR json_extract(message,'$.tripId')=OLD.wire_id)
 AND coalesce(json_extract(message,'$.eventFamily'),json_extract(message,'$.tripFamily'),OLD.owner)=OLD.owner));
END;
