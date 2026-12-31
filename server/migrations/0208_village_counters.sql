-- Village limits without whole-table work .
--  * village_counts keeps one row per scope (a total, a group, a family, a link), raised and lowered
--    by triggers in the same transaction as the write, so a rollback undoes both. A limit check is a
--    primary-key read. Cascade deletes can't see their parent row, so a parent's BEFORE DELETE trigger
--    lowers its children's group (and owner) counts, and a child's own delete trigger lowers those only
--    while its parent is still there. INSERT OR REPLACE skips delete triggers, so the code upserts.
--  * The outbox keeps each message's type, object and author in indexed columns; cancels are index
--    deletes. Eviction runs only when a counter is over its limit (LIMIT 0 otherwise, so no scan), and
--    only inside the link or group that went over: one busy group never pushes out another.
--    Content goes first, oldest first; removal notices go only when nothing else is left.
--  * Replay markers are charged to the link a message arrived through (village_seen.link_id), with a
--    per-link and per-link-family allowance. A marker that replaces a stored object (stored = 1) is
--    never refused, so taking something back always lands; it is bounded by the object limits.
--    Removing or blocking a link stops counting its markers toward the total, without deleting any:
--    replay stays fenced, and the room comes back.
CREATE TABLE village_counts (scope TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT INTO village_limits VALUES ('seen_link', 200000), ('seen_link_origin', 50000),
 ('notifications_group', 1000), ('notifications_origin', 2000);
DELETE FROM village_limits WHERE name IN ('seen_group', 'seen_origin');

ALTER TABLE village_seen ADD COLUMN link_id TEXT;
ALTER TABLE village_seen ADD COLUMN stored INTEGER NOT NULL DEFAULT 0;

ALTER TABLE village_outbox ADD COLUMN mtype TEXT;
ALTER TABLE village_outbox ADD COLUMN object_id TEXT;
ALTER TABLE village_outbox ADD COLUMN object_family TEXT; -- the object's author; '' ours; NULL unknown (matches any)
UPDATE village_outbox SET mtype = json_extract(message, '$.type'),
 group_id = coalesce(group_id, json_extract(message, '$.groupId'), json_extract(message, '$.group.id')),
 object_id = coalesce(json_extract(message, '$.event.id'), json_extract(message, '$.trip.id'), json_extract(message, '$.eventId'), json_extract(message, '$.tripId'));
CREATE INDEX idx_village_outbox_object_id ON village_outbox(group_id, object_id);
CREATE INDEX idx_village_outbox_link_group ON village_outbox(link_id, group_id, created_at);
CREATE INDEX idx_village_outbox_group_time ON village_outbox(group_id, created_at);
CREATE INDEX idx_village_outbox_link_due ON village_outbox(link_id, next_at);
CREATE INDEX idx_village_outbox_link_time ON village_outbox(link_id, created_at);
CREATE INDEX idx_notifications_village_at ON notifications(at) WHERE kind = 'village';
-- Leaving a group clears its category from events and overrides: by index, not by reading every event.
CREATE INDEX idx_events_category ON events(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX idx_event_category_overrides_category ON event_category_overrides(category_id);
CREATE INDEX idx_event_series_category_overrides_category ON event_series_category_overrides(category_id);

DROP TRIGGER village_events_limit;
DROP TRIGGER village_trip_origin_limit;
DROP TRIGGER village_comments_limit;
DROP TRIGGER village_seen_limit;
DROP TRIGGER village_rsvps_scope_limit;
DROP TRIGGER village_cancelled_scope_limit;
DROP TRIGGER village_trip_parts_scope_limit;
DROP TRIGGER village_key_limit;
DROP TRIGGER village_outbox_limit;
DROP TRIGGER village_outbox_update_limit;
DROP TRIGGER village_member_cancel;
DROP TRIGGER village_share_cancel;
DROP TRIGGER village_switch_cancel;
DROP TRIGGER village_wire_share_cancel;
DROP TRIGGER village_notifications_limit;
DROP TRIGGER village_notes_scope;

-- Shared events and trips.
CREATE TRIGGER village_events_limit BEFORE INSERT ON village_events WHEN
 coalesce((SELECT n FROM village_counts WHERE scope = 'ev_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'events_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'ev_group:' || NEW.group_id), 0) >= (SELECT maximum FROM village_limits WHERE name = 'events_group')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'ev_origin:' || coalesce(NEW.owner, '')), 0) >= (SELECT maximum FROM village_limits WHERE name = 'events_origin')
 OR (NEW.kind = 'trip' AND coalesce((SELECT n FROM village_counts WHERE scope = 'ev_trips:' || NEW.group_id || ':' || coalesce(NEW.owner, '')), 0) >= 50)
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_events_count AFTER INSERT ON village_events BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('ev_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ev_group:' || NEW.group_id, 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ev_origin:' || coalesce(NEW.owner, ''), 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'ev_trips:' || NEW.group_id || ':' || coalesce(NEW.owner, ''), 1 WHERE NEW.kind = 'trip' ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_events_children BEFORE DELETE ON village_events BEGIN
 UPDATE village_counts SET n = n - ((SELECT count(*) FROM village_comments WHERE event_id = OLD.id)) WHERE scope = 'cm_group:' || OLD.group_id;
 UPDATE village_counts SET n = n - ((SELECT count(*) FROM village_rsvps WHERE event_id = OLD.id)) WHERE scope = 'rs_group:' || OLD.group_id;
 UPDATE village_counts SET n = n - (SELECT count(*) FROM village_cancelled WHERE event_id = OLD.event_id)
  WHERE OLD.kind = 'event' AND scope IN ('ca_group:' || OLD.group_id, 'ca_origin:' || coalesce(OLD.owner, ''));
 UPDATE village_counts SET n = n - (SELECT count(*) FROM village_trip_parts WHERE trip_id = OLD.event_id)
  WHERE OLD.kind = 'trip' AND scope = 'tp_group:' || OLD.group_id;
END;
CREATE TRIGGER village_events_uncount AFTER DELETE ON village_events BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ev_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ev_group:' || OLD.group_id;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ev_origin:' || coalesce(OLD.owner, '');
 UPDATE village_counts SET n = n - 1 WHERE OLD.kind = 'trip' AND scope = 'ev_trips:' || OLD.group_id || ':' || coalesce(OLD.owner, '');
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('ev_group:' || OLD.group_id, 'ev_origin:' || coalesce(OLD.owner, ''), 'ev_trips:' || OLD.group_id || ':' || coalesce(OLD.owner, ''),
  'cm_group:' || OLD.group_id, 'rs_group:' || OLD.group_id, 'ca_group:' || OLD.group_id, 'tp_group:' || OLD.group_id);
 -- Unsent content about it goes too (removal notices stay). Index: (group_id, object_id).
 DELETE FROM village_outbox WHERE group_id = OLD.group_id AND object_id = coalesce(OLD.wire_id, OLD.share_id)
  AND (object_family IS NULL OR object_family = coalesce(OLD.owner, '')) AND mtype NOT LIKE '%.removed';
END;
CREATE TRIGGER village_switch_cancel AFTER UPDATE OF share_stays, share_legs ON village_events BEGIN
 DELETE FROM village_outbox WHERE group_id = NEW.group_id AND object_id = NEW.share_id AND mtype = 'trip';
END;
-- Comments, answers, called-off dates and trip parts. A cascade from the parent finds no parent here
-- (group/owner NULL), and the parent's village_events_children trigger has already lowered those.
CREATE TRIGGER village_comments_limit BEFORE INSERT ON village_comments WHEN NOT EXISTS (SELECT 1 FROM village_comments WHERE event_id = NEW.event_id AND family = NEW.family AND share_id = NEW.share_id) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'cm_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'comments_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'cm_origin:' || NEW.family), 0) >= (SELECT maximum FROM village_limits WHERE name = 'comments_origin')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'cm_group:' || (SELECT group_id FROM village_events WHERE id = NEW.event_id)), 0) >= (SELECT maximum FROM village_limits WHERE name = 'comments_group'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_comments_count AFTER INSERT ON village_comments BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('cm_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'cm_origin:' || NEW.family, 1 WHERE NEW.family IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'cm_group:' || (SELECT group_id FROM village_events WHERE id = NEW.event_id), 1 WHERE (SELECT group_id FROM village_events WHERE id = NEW.event_id) IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_comments_uncount AFTER DELETE ON village_comments BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'cm_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'cm_origin:' || OLD.family;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'cm_group:' || (SELECT group_id FROM village_events WHERE id = OLD.event_id);
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('cm_origin:' || OLD.family, 'cm_group:' || (SELECT group_id FROM village_events WHERE id = OLD.event_id));
END;
CREATE TRIGGER village_rsvps_limit BEFORE INSERT ON village_rsvps WHEN NOT EXISTS (SELECT 1 FROM village_rsvps WHERE event_id = NEW.event_id AND occurrence = NEW.occurrence AND family = NEW.family) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'rs_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'rs_origin:' || NEW.family), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_origin')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'rs_group:' || (SELECT group_id FROM village_events WHERE id = NEW.event_id)), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_group'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_rsvps_count AFTER INSERT ON village_rsvps BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('rs_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'rs_origin:' || NEW.family, 1 WHERE NEW.family IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'rs_group:' || (SELECT group_id FROM village_events WHERE id = NEW.event_id), 1 WHERE (SELECT group_id FROM village_events WHERE id = NEW.event_id) IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_rsvps_uncount AFTER DELETE ON village_rsvps BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'rs_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'rs_origin:' || OLD.family;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'rs_group:' || (SELECT group_id FROM village_events WHERE id = OLD.event_id);
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('rs_origin:' || OLD.family, 'rs_group:' || (SELECT group_id FROM village_events WHERE id = OLD.event_id));
END;
CREATE TRIGGER village_cancelled_limit BEFORE INSERT ON village_cancelled WHEN NOT EXISTS (SELECT 1 FROM village_cancelled WHERE event_id = NEW.event_id AND occurrence = NEW.occurrence) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'ca_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'ca_origin:' || (SELECT coalesce(owner, '') FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1)), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_origin')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'ca_group:' || (SELECT group_id FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1)), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_group'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_cancelled_count AFTER INSERT ON village_cancelled BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('ca_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'ca_origin:' || (SELECT coalesce(owner, '') FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1), 1 WHERE (SELECT coalesce(owner, '') FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1) IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'ca_group:' || (SELECT group_id FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1), 1 WHERE (SELECT group_id FROM village_events WHERE event_id = NEW.event_id AND kind = 'event' LIMIT 1) IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_cancelled_uncount AFTER DELETE ON village_cancelled BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ca_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ca_origin:' || (SELECT coalesce(owner, '') FROM village_events WHERE event_id = OLD.event_id AND kind = 'event' LIMIT 1);
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ca_group:' || (SELECT group_id FROM village_events WHERE event_id = OLD.event_id AND kind = 'event' LIMIT 1);
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('ca_origin:' || (SELECT coalesce(owner, '') FROM village_events WHERE event_id = OLD.event_id AND kind = 'event' LIMIT 1), 'ca_group:' || (SELECT group_id FROM village_events WHERE event_id = OLD.event_id AND kind = 'event' LIMIT 1));
END;
CREATE TRIGGER village_trip_parts_limit BEFORE INSERT ON village_trip_parts WHEN NOT EXISTS (SELECT 1 FROM village_trip_parts WHERE trip_id = NEW.trip_id AND kind = NEW.kind AND family = NEW.family AND share_id = NEW.share_id) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'tp_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'tp_origin:' || NEW.family), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_origin')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'tp_group:' || (SELECT group_id FROM village_events WHERE event_id = NEW.trip_id AND kind = 'trip' LIMIT 1)), 0) >= (SELECT maximum FROM village_limits WHERE name = 'parts_group'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_trip_parts_count AFTER INSERT ON village_trip_parts BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('tp_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'tp_origin:' || NEW.family, 1 WHERE NEW.family IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'tp_group:' || (SELECT group_id FROM village_events WHERE event_id = NEW.trip_id AND kind = 'trip' LIMIT 1), 1 WHERE (SELECT group_id FROM village_events WHERE event_id = NEW.trip_id AND kind = 'trip' LIMIT 1) IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_trip_parts_uncount AFTER DELETE ON village_trip_parts BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'tp_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'tp_origin:' || OLD.family;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'tp_group:' || (SELECT group_id FROM village_events WHERE event_id = OLD.trip_id AND kind = 'trip' LIMIT 1);
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('tp_origin:' || OLD.family, 'tp_group:' || (SELECT group_id FROM village_events WHERE event_id = OLD.trip_id AND kind = 'trip' LIMIT 1));
END;
-- Replay markers: charged to the link they arrived through. Local and older markers (no link) count
-- toward the total for good; a removed or blocked link's markers stop counting but are kept.
CREATE TRIGGER village_seen_limit BEFORE INSERT ON village_seen WHEN NEW.link_id IS NOT NULL AND NEW.stored = 0
 AND NOT EXISTS (SELECT 1 FROM village_seen WHERE key = NEW.key) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'sn_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link:' || NEW.link_id), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_link')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link_origin:' || NEW.link_id || ':' || coalesce(NEW.family, '')), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_link_origin'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_seen_count AFTER INSERT ON village_seen WHEN NEW.link_id IS NULL OR EXISTS (SELECT 1 FROM village_links WHERE id = NEW.link_id AND status = 'linked') BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('sn_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'sn_link:' || NEW.link_id, 1 WHERE NEW.link_id IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'sn_link_origin:' || NEW.link_id || ':' || coalesce(NEW.family, ''), 1 WHERE NEW.link_id IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER village_seen_uncount AFTER DELETE ON village_seen WHEN OLD.link_id IS NULL OR EXISTS (SELECT 1 FROM village_links WHERE id = OLD.link_id AND status = 'linked') BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'sn_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'sn_link:' || OLD.link_id;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'sn_link_origin:' || OLD.link_id || ':' || coalesce(OLD.family, '');
END;
CREATE TRIGGER village_seen_release_block AFTER UPDATE OF status ON village_links WHEN NEW.status <> 'linked' AND OLD.status = 'linked' BEGIN
 UPDATE village_counts SET n = n - coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link:' || OLD.id), 0) WHERE scope = 'sn_total';
 DELETE FROM village_counts WHERE scope = 'sn_link:' || OLD.id OR (scope >= 'sn_link_origin:' || OLD.id || ':' AND scope < 'sn_link_origin:' || OLD.id || char(59));
END;
CREATE TRIGGER village_seen_release_delete AFTER DELETE ON village_links WHEN OLD.status = 'linked' BEGIN
 UPDATE village_counts SET n = n - coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link:' || OLD.id), 0) WHERE scope = 'sn_total';
 DELETE FROM village_counts WHERE scope = 'sn_link:' || OLD.id OR (scope >= 'sn_link_origin:' || OLD.id || ':' AND scope < 'sn_link_origin:' || OLD.id || char(59));
END;
CREATE TRIGGER village_key_limit BEFORE INSERT ON village_keys WHEN NOT EXISTS (SELECT 1 FROM village_keys WHERE url = NEW.url)
 AND coalesce((SELECT n FROM village_counts WHERE scope = 'keys'), 0) >= 50000 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
CREATE TRIGGER village_key_count AFTER INSERT ON village_keys BEGIN INSERT INTO village_counts (scope, n) VALUES ('keys', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n; END;
CREATE TRIGGER village_key_uncount AFTER DELETE ON village_keys BEGIN UPDATE village_counts SET n = n - (1) WHERE scope = 'keys'; END;
-- The outbox: counted per link, per group, per link and group (the flush's queue list) and in total.
CREATE TRIGGER village_outbox_limit AFTER INSERT ON village_outbox BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('ob_link:' || NEW.link_id, 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ob_link_bytes:' || NEW.link_id, length(CAST(NEW.message AS BLOB))) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ob_lg:' || NEW.link_id || ':' || coalesce(NEW.group_id, ''), 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ob_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) VALUES ('ob_total_bytes', length(CAST(NEW.message AS BLOB))) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'ob_group:' || NEW.group_id, 1 WHERE NEW.group_id IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'ob_group_bytes:' || NEW.group_id, length(CAST(NEW.message AS BLOB)) WHERE NEW.group_id IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE link_id = NEW.link_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE link_id = NEW.link_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE group_id = NEW.group_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE group_id = NEW.group_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'));
 -- Over the total: make room in the new message's own group (its link when it has none), never elsewhere.
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NOT NULL AND group_id = NEW.group_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NOT NULL AND group_id = NEW.group_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NULL AND link_id = NEW.link_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NULL AND link_id = NEW.link_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
END;
CREATE TRIGGER village_outbox_uncount AFTER DELETE ON village_outbox BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ob_link:' || OLD.link_id;
 UPDATE village_counts SET n = n - (length(CAST(OLD.message AS BLOB))) WHERE scope = 'ob_link_bytes:' || OLD.link_id;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ob_lg:' || OLD.link_id || ':' || coalesce(OLD.group_id, '');
 UPDATE village_counts SET n = n - (1) WHERE scope = 'ob_total';
 UPDATE village_counts SET n = n - (length(CAST(OLD.message AS BLOB))) WHERE scope = 'ob_total_bytes';
 UPDATE village_counts SET n = n - 1 WHERE scope = 'ob_group:' || OLD.group_id;
 UPDATE village_counts SET n = n - length(CAST(OLD.message AS BLOB)) WHERE scope = 'ob_group_bytes:' || OLD.group_id;
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('ob_link:' || OLD.link_id, 'ob_link_bytes:' || OLD.link_id, 'ob_lg:' || OLD.link_id || ':' || coalesce(OLD.group_id, ''), 'ob_group:' || OLD.group_id, 'ob_group_bytes:' || OLD.group_id);
END;
CREATE TRIGGER village_outbox_update_limit AFTER UPDATE OF message ON village_outbox BEGIN
 UPDATE village_counts SET n = n + length(CAST(NEW.message AS BLOB)) - length(CAST(OLD.message AS BLOB))
  WHERE scope IN ('ob_link_bytes:' || NEW.link_id, 'ob_total_bytes', 'ob_group_bytes:' || NEW.group_id);
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE link_id = NEW.link_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE link_id = NEW.link_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE group_id = NEW.group_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE group_id = NEW.group_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'));
 -- Over the total: make room in the new message's own group (its link when it has none), never elsewhere.
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NOT NULL AND group_id = NEW.group_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NOT NULL AND group_id = NEW.group_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NULL AND link_id = NEW.link_id AND id <> NEW.id AND mtype NOT LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
 DELETE FROM village_outbox WHERE id IN (SELECT id FROM (
  SELECT id, row_number() OVER w AS rn, sum(length(CAST(message AS BLOB))) OVER w - length(CAST(message AS BLOB)) AS before FROM (
   SELECT id, rowid, message, created_at FROM village_outbox WHERE NEW.group_id IS NULL AND link_id = NEW.link_id AND id <> NEW.id AND mtype LIKE '%.removed'
   ORDER BY created_at, rowid LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total') THEN 256 ELSE 0 END)
  WINDOW w AS (ORDER BY created_at, rowid ROWS UNBOUNDED PRECEDING))
  WHERE rn <= coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR before < coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) - (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total'));
END;
-- Taken out of a group: unsent content for that group goes (removal notices stay). Rows from before
-- the group column use the message itself, within that link only.
CREATE TRIGGER village_member_cancel AFTER DELETE ON village_group_links BEGIN
 DELETE FROM village_outbox WHERE link_id = OLD.link_id AND group_id = OLD.group_id AND mtype NOT LIKE '%.removed';
 DELETE FROM village_outbox WHERE link_id = OLD.link_id AND group_id IS NULL
  AND OLD.group_id IN (json_extract(message, '$.groupId'), json_extract(message, '$.group.id')) AND json_extract(message, '$.type') NOT LIKE '%.removed';
END;
-- Village bell notes: counted, and the oldest in the scope that went over goes.
CREATE TRIGGER village_notifications_limit AFTER INSERT ON notifications WHEN NEW.kind = 'village' BEGIN
 INSERT INTO village_counts (scope, n) VALUES ('notes_total', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n;
 INSERT INTO village_counts (scope, n) SELECT 'notes_group:' || NEW.village_group, 1 WHERE NEW.village_group IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 INSERT INTO village_counts (scope, n) SELECT 'notes_origin:' || NEW.village_origin, 1 WHERE NEW.village_origin IS NOT NULL ON CONFLICT(scope) DO UPDATE SET n = n + 1;
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind = 'village' AND village_group = NEW.village_group ORDER BY at
  LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'notes_group:' || NEW.village_group), 0) > (SELECT maximum FROM village_limits WHERE name = 'notifications_group') THEN 1 ELSE 0 END);
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind = 'village' AND village_origin = NEW.village_origin ORDER BY at
  LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'notes_origin:' || NEW.village_origin), 0) > (SELECT maximum FROM village_limits WHERE name = 'notifications_origin') THEN 1 ELSE 0 END);
 DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE kind = 'village' ORDER BY at
  LIMIT CASE WHEN coalesce((SELECT n FROM village_counts WHERE scope = 'notes_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'notifications') THEN 1 ELSE 0 END);
END;
CREATE TRIGGER village_notifications_uncount AFTER DELETE ON notifications WHEN OLD.kind = 'village' BEGIN
 UPDATE village_counts SET n = n - (1) WHERE scope = 'notes_total';
 UPDATE village_counts SET n = n - (1) WHERE scope = 'notes_group:' || OLD.village_group;
 UPDATE village_counts SET n = n - (1) WHERE scope = 'notes_origin:' || OLD.village_origin;
 DELETE FROM village_counts WHERE n <= 0 AND scope IN ('notes_group:' || OLD.village_group, 'notes_origin:' || OLD.village_origin);
END;
-- Counts for the rows already here.
INSERT INTO village_counts (scope, n) SELECT 'ev_total', count(*) FROM village_events;
INSERT INTO village_counts (scope, n) SELECT 'ev_group:' || group_id, count(*) FROM village_events GROUP BY group_id;
INSERT INTO village_counts (scope, n) SELECT 'ev_origin:' || coalesce(owner, ''), count(*) FROM village_events GROUP BY coalesce(owner, '');
INSERT INTO village_counts (scope, n) SELECT 'ev_trips:' || group_id || ':' || coalesce(owner, ''), count(*) FROM village_events WHERE kind = 'trip' GROUP BY group_id, coalesce(owner, '');
INSERT INTO village_counts (scope, n) SELECT 'cm_total', count(*) FROM village_comments;
INSERT INTO village_counts (scope, n) SELECT 'cm_origin:' || family, count(*) FROM village_comments GROUP BY family;
INSERT INTO village_counts (scope, n) SELECT 'cm_group:' || v.group_id, count(*) FROM village_comments c JOIN village_events v ON v.id = c.event_id GROUP BY v.group_id;
INSERT INTO village_counts (scope, n) SELECT 'rs_total', count(*) FROM village_rsvps;
INSERT INTO village_counts (scope, n) SELECT 'rs_origin:' || family, count(*) FROM village_rsvps GROUP BY family;
INSERT INTO village_counts (scope, n) SELECT 'rs_group:' || v.group_id, count(*) FROM village_rsvps r JOIN village_events v ON v.id = r.event_id GROUP BY v.group_id;
INSERT INTO village_counts (scope, n) SELECT 'ca_total', count(*) FROM village_cancelled;
INSERT INTO village_counts (scope, n) SELECT 'ca_group:' || g, count(*) FROM (SELECT (SELECT group_id FROM village_events WHERE event_id = c.event_id AND kind = 'event' LIMIT 1) AS g FROM village_cancelled c) WHERE g IS NOT NULL GROUP BY g;
INSERT INTO village_counts (scope, n) SELECT 'ca_origin:' || o, count(*) FROM (SELECT (SELECT coalesce(owner, '') FROM village_events WHERE event_id = c.event_id AND kind = 'event' LIMIT 1) AS o FROM village_cancelled c) WHERE o IS NOT NULL GROUP BY o;
INSERT INTO village_counts (scope, n) SELECT 'tp_total', count(*) FROM village_trip_parts;
INSERT INTO village_counts (scope, n) SELECT 'tp_origin:' || family, count(*) FROM village_trip_parts GROUP BY family;
INSERT INTO village_counts (scope, n) SELECT 'tp_group:' || g, count(*) FROM (SELECT (SELECT group_id FROM village_events WHERE event_id = p.trip_id AND kind = 'trip' LIMIT 1) AS g FROM village_trip_parts p) WHERE g IS NOT NULL GROUP BY g;
INSERT INTO village_counts (scope, n) SELECT 'sn_total', count(*) FROM village_seen;
INSERT INTO village_counts (scope, n) SELECT 'keys', count(*) FROM village_keys;
INSERT INTO village_counts (scope, n) SELECT 'ob_total', count(*) FROM village_outbox;
INSERT INTO village_counts (scope, n) SELECT 'ob_total_bytes', coalesce(sum(length(CAST(message AS BLOB))), 0) FROM village_outbox;
INSERT INTO village_counts (scope, n) SELECT 'ob_link:' || link_id, count(*) FROM village_outbox GROUP BY link_id;
INSERT INTO village_counts (scope, n) SELECT 'ob_link_bytes:' || link_id, sum(length(CAST(message AS BLOB))) FROM village_outbox GROUP BY link_id;
INSERT INTO village_counts (scope, n) SELECT 'ob_lg:' || link_id || ':' || coalesce(group_id, ''), count(*) FROM village_outbox GROUP BY link_id, coalesce(group_id, '');
INSERT INTO village_counts (scope, n) SELECT 'ob_group:' || group_id, count(*) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id;
INSERT INTO village_counts (scope, n) SELECT 'ob_group_bytes:' || group_id, sum(length(CAST(message AS BLOB))) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id;
INSERT INTO village_counts (scope, n) SELECT 'notes_total', count(*) FROM notifications WHERE kind = 'village';
INSERT INTO village_counts (scope, n) SELECT 'notes_group:' || village_group, count(*) FROM notifications WHERE kind = 'village' AND village_group IS NOT NULL GROUP BY village_group;
INSERT INTO village_counts (scope, n) SELECT 'notes_origin:' || village_origin, count(*) FROM notifications WHERE kind = 'village' AND village_origin IS NOT NULL GROUP BY village_origin;
