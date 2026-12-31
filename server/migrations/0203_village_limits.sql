-- Hard storage limits apply inside the write transaction on both D1 and SQLite.
-- Operators cannot lower replay protection: tombstones never expire or get evicted.
CREATE TABLE village_limits (name TEXT PRIMARY KEY, maximum INTEGER NOT NULL CHECK(maximum > 0));
INSERT INTO village_limits VALUES
 ('events_group',10000),('events_origin',20000),('events_total',50000),
 ('comments_group',20000),('comments_origin',40000),('comments_total',100000),
 ('seen_group',100000),('seen_origin',200000),('seen_total',500000),
 ('groups',200),('links',200),('notifications',5000),
 ('outbox_link',5000),('outbox_group',10000),('outbox_total',50000),
 ('outbox_bytes_link',8388608),('outbox_bytes_group',16777216),('outbox_bytes_total',67108864);
ALTER TABLE village_seen ADD COLUMN group_id TEXT;
ALTER TABLE village_seen ADD COLUMN family TEXT;
CREATE INDEX idx_village_seen_group ON village_seen(group_id);
CREATE INDEX idx_village_seen_origin ON village_seen(family);
CREATE INDEX idx_village_events_owner ON village_events(owner);
CREATE INDEX idx_village_comments_family ON village_comments(family);
ALTER TABLE village_outbox ADD COLUMN delivery_key TEXT;
ALTER TABLE village_outbox ADD COLUMN group_id TEXT;
ALTER TABLE village_outbox ADD COLUMN version TEXT;
CREATE UNIQUE INDEX idx_village_outbox_object ON village_outbox(link_id, delivery_key);
CREATE INDEX idx_village_outbox_group ON village_outbox(group_id);
CREATE TRIGGER village_events_limit BEFORE INSERT ON village_events
 WHEN (SELECT count(*) FROM village_events) >= (SELECT maximum FROM village_limits WHERE name='events_total')
 OR (SELECT count(*) FROM village_events WHERE group_id=NEW.group_id) >= (SELECT maximum FROM village_limits WHERE name='events_group')
 OR (SELECT count(*) FROM village_events WHERE owner IS NEW.owner) >= (SELECT maximum FROM village_limits WHERE name='events_origin')
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_comments_limit BEFORE INSERT ON village_comments
 WHEN NOT EXISTS(SELECT 1 FROM village_comments WHERE event_id=NEW.event_id AND family=NEW.family AND share_id=NEW.share_id) AND (
 (SELECT count(*) FROM village_comments) >= (SELECT maximum FROM village_limits WHERE name='comments_total')
 OR (SELECT count(*) FROM village_comments WHERE family=NEW.family) >= (SELECT maximum FROM village_limits WHERE name='comments_origin')
 OR (SELECT count(*) FROM village_comments WHERE event_id IN (SELECT id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id))) >= (SELECT maximum FROM village_limits WHERE name='comments_group'))
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_seen_limit BEFORE INSERT ON village_seen
 WHEN NOT EXISTS(SELECT 1 FROM village_seen WHERE key=NEW.key) AND (
 (SELECT count(*) FROM village_seen) >= (SELECT maximum FROM village_limits WHERE name='seen_total')
 OR (SELECT count(*) FROM village_seen WHERE group_id=NEW.group_id) >= (SELECT maximum FROM village_limits WHERE name='seen_group')
 OR (SELECT count(*) FROM village_seen WHERE family=NEW.family) >= (SELECT maximum FROM village_limits WHERE name='seen_origin'))
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_groups_limit BEFORE INSERT ON village_groups
 WHEN (SELECT count(*) FROM village_groups) >= (SELECT maximum FROM village_limits WHERE name='groups')
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_links_limit BEFORE INSERT ON village_links
 WHEN (SELECT count(*) FROM village_links) >= (SELECT maximum FROM village_limits WHERE name='links')
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_notifications_limit AFTER INSERT ON notifications WHEN NEW.kind='village' BEGIN
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind='village' ORDER BY at DESC, id DESC LIMIT -1 OFFSET (SELECT maximum FROM village_limits WHERE name='notifications'));
END;
-- Row and byte windows evict oldest payloads; control notices have priority. Every scope is bounded.
CREATE TRIGGER village_outbox_limit AFTER INSERT ON village_outbox BEGIN
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox WHERE link_id=NEW.link_id) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_link') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox WHERE group_id IS NEW.group_id) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_group') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_group'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_total') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_total'));
END;

CREATE TRIGGER village_outbox_update_limit AFTER UPDATE ON village_outbox BEGIN
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox WHERE link_id=NEW.link_id) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_link') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox WHERE group_id IS NEW.group_id) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_group') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_group'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
 SELECT id, row_number() OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS n,
 sum(length(CAST(message AS BLOB))) OVER (ORDER BY json_extract(message,'$.type') LIKE '%.removed' DESC, created_at DESC, id DESC) AS bytes
 FROM village_outbox) WHERE n > (SELECT maximum FROM village_limits WHERE name='outbox_total') OR bytes > (SELECT maximum FROM village_limits WHERE name='outbox_bytes_total'));
END;

ALTER TABLE notifications ADD COLUMN village_group TEXT;
ALTER TABLE notifications ADD COLUMN village_origin TEXT;
CREATE INDEX idx_notifications_village_group ON notifications(village_group, at);
CREATE INDEX idx_notifications_village_origin ON notifications(village_origin, at);
CREATE TRIGGER village_notes_scope AFTER INSERT ON notifications WHEN NEW.kind='village' BEGIN
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind='village' AND village_group IS NEW.village_group ORDER BY at DESC, id DESC LIMIT -1 OFFSET 1000);
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind='village' AND village_origin IS NEW.village_origin ORDER BY at DESC, id DESC LIMIT -1 OFFSET 2000);
END;
CREATE TRIGGER village_revocation_limit AFTER INSERT ON village_revocations BEGIN
 DELETE FROM village_revocations WHERE id IN (SELECT id FROM village_revocations ORDER BY expires_at DESC LIMIT -1 OFFSET 200);
END;
CREATE TRIGGER village_code_limit AFTER INSERT ON village_codes BEGIN
 DELETE FROM village_codes WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');
 DELETE FROM village_codes WHERE link_id IS NULL AND id IN (SELECT id FROM village_codes WHERE link_id IS NULL ORDER BY created_at DESC LIMIT -1 OFFSET 200);
END;

CREATE TRIGGER village_rsvps_scope_limit BEFORE INSERT ON village_rsvps WHEN NOT EXISTS(SELECT 1 FROM village_rsvps WHERE event_id=NEW.event_id AND occurrence=NEW.occurrence AND family=NEW.family) AND ((SELECT count(*) FROM village_rsvps) >= 200000 OR (SELECT count(*) FROM village_rsvps WHERE event_id IN (SELECT id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id))) >= 50000 OR (SELECT count(*) FROM village_rsvps WHERE family=NEW.family) >= 100000) BEGIN SELECT RAISE(ABORT,'village capacity'); END;

CREATE TRIGGER village_cancelled_scope_limit BEFORE INSERT ON village_cancelled WHEN NOT EXISTS(SELECT 1 FROM village_cancelled WHERE event_id=NEW.event_id AND occurrence=NEW.occurrence) AND ((SELECT count(*) FROM village_cancelled) >= 200000 OR (SELECT count(*) FROM village_cancelled WHERE event_id IN (SELECT event_id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.event_id AND kind='event'))) >= 50000 OR (SELECT count(*) FROM village_cancelled WHERE event_id IN (SELECT event_id FROM village_events WHERE coalesce(owner,'')=(SELECT coalesce(owner,'') FROM village_events WHERE event_id=NEW.event_id AND kind='event'))) >= 100000) BEGIN SELECT RAISE(ABORT,'village capacity'); END;

CREATE TRIGGER village_trip_parts_scope_limit BEFORE INSERT ON village_trip_parts WHEN NOT EXISTS(SELECT 1 FROM village_trip_parts WHERE trip_id=NEW.trip_id AND kind=NEW.kind AND family=NEW.family AND share_id=NEW.share_id) AND ((SELECT count(*) FROM village_trip_parts) >= 200000 OR (SELECT count(*) FROM village_trip_parts WHERE trip_id IN (SELECT event_id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip'))) >= 50000 OR (SELECT count(*) FROM village_trip_parts WHERE family=NEW.family) >= 100000) BEGIN SELECT RAISE(ABORT,'village capacity'); END;
