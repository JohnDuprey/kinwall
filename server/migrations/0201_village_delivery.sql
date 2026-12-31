-- Cleanup notices survive unlinking, with only a sealed endpoint/token and retry metadata.
CREATE TABLE village_revocations (
 id TEXT PRIMARY KEY, secret TEXT NOT NULL, next_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_village_outbox_due ON village_outbox(next_at, link_id);
-- Cancel unsent content in the same transaction that revokes membership or sharing.
CREATE TRIGGER village_member_cancel AFTER DELETE ON village_group_links BEGIN
 DELETE FROM village_outbox WHERE link_id = OLD.link_id AND json_extract(message, '$.groupId') = OLD.group_id
 AND json_extract(message, '$.type') NOT LIKE '%.removed';
 DELETE FROM village_outbox WHERE link_id = OLD.link_id AND json_extract(message, '$.group.id') = OLD.group_id;
END;
CREATE TRIGGER village_share_cancel AFTER DELETE ON village_events BEGIN
 DELETE FROM village_outbox WHERE json_extract(message, '$.groupId') = OLD.group_id
 AND (json_extract(message, '$.event.id') = OLD.share_id OR json_extract(message, '$.trip.id') = OLD.share_id
 OR json_extract(message, '$.eventId') = OLD.share_id OR json_extract(message, '$.tripId') = OLD.share_id)
 AND json_extract(message, '$.type') NOT LIKE '%.removed';
END;
CREATE TRIGGER village_switch_cancel AFTER UPDATE OF share_stays, share_legs ON village_events BEGIN
 DELETE FROM village_outbox WHERE json_extract(message, '$.type') = 'trip'
 AND json_extract(message, '$.groupId') = NEW.group_id AND json_extract(message, '$.trip.id') = NEW.share_id;
END;
