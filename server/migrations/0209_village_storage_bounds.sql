-- Village storage limits that hold in every case and counters whose scope
-- can't move.
--  * The outbox total: making room stays inside the new message's own group or link. When that
--    scope has nothing older to give, the new message itself is dropped if it still doesn't fit, rows
--    or bytes, also after it grows by coalescing. The action that queued it still completes, the way an
--    evicted message is lost to an offline family. A removal notice is never dropped this way.
--  * Replay markers: seen_total and the per-link limits count markers of linked families, so removing a
--    family gives its room back. seen_rows is the ceiling on every marker kept, whatever its link
--    (including markers from before 0208, which have none). At it, new markers from other families
--    are refused, and receive() refuses new shares too, so no new stored objects (whose removal
--    markers are never refused) can appear. Taking back something stored here always lands.
--  * The columns a counter is keyed by can't be changed: an update that tries is refused.
INSERT INTO village_limits VALUES ('seen_rows', 2000000);
CREATE TRIGGER village_seen_rows AFTER INSERT ON village_seen BEGIN INSERT INTO village_counts (scope, n) VALUES ('sn_rows', 1) ON CONFLICT(scope) DO UPDATE SET n = n + excluded.n; END;
CREATE TRIGGER village_seen_unrows AFTER DELETE ON village_seen BEGIN UPDATE village_counts SET n = n - (1) WHERE scope = 'sn_rows'; END;
INSERT INTO village_counts (scope, n) SELECT 'sn_rows', count(*) FROM village_seen;
DROP TRIGGER village_seen_limit;
CREATE TRIGGER village_seen_limit BEFORE INSERT ON village_seen WHEN NEW.link_id IS NOT NULL AND NEW.stored = 0
 AND NOT EXISTS (SELECT 1 FROM village_seen WHERE key = NEW.key) AND (
 coalesce((SELECT n FROM village_counts WHERE scope = 'sn_rows'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_rows')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'sn_total'), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_total')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link:' || NEW.link_id), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_link')
 OR coalesce((SELECT n FROM village_counts WHERE scope = 'sn_link_origin:' || NEW.link_id || ':' || coalesce(NEW.family, '')), 0) >= (SELECT maximum FROM village_limits WHERE name = 'seen_link_origin'))
 BEGIN SELECT RAISE(ABORT, 'village capacity'); END;
DROP TRIGGER village_outbox_limit;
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
 -- Still over after making room in its own scope: the new message goes, never a removal notice.
 DELETE FROM village_outbox WHERE id = NEW.id AND mtype NOT LIKE '%.removed' AND (coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total')
  OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link')
  OR (NEW.group_id IS NOT NULL AND (coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'))));
END;
DROP TRIGGER village_outbox_update_limit;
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
 -- Still over after making room in its own scope: the new message goes, never a removal notice.
 DELETE FROM village_outbox WHERE id = NEW.id AND mtype NOT LIKE '%.removed' AND (coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_total') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_total_bytes'), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_total')
  OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_link') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_link_bytes:' || NEW.link_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_link')
  OR (NEW.group_id IS NOT NULL AND (coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_group') OR coalesce((SELECT n FROM village_counts WHERE scope = 'ob_group_bytes:' || NEW.group_id), 0) > (SELECT maximum FROM village_limits WHERE name = 'outbox_bytes_group'))));
END;
CREATE TRIGGER village_events_scope_fixed BEFORE UPDATE OF group_id, owner, kind, event_id ON village_events WHEN OLD.group_id IS NOT NEW.group_id OR OLD.owner IS NOT NEW.owner OR OLD.kind IS NOT NEW.kind OR OLD.event_id IS NOT NEW.event_id BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_comments_scope_fixed BEFORE UPDATE OF event_id, family ON village_comments WHEN OLD.event_id IS NOT NEW.event_id OR OLD.family IS NOT NEW.family BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_rsvps_scope_fixed BEFORE UPDATE OF event_id, family ON village_rsvps WHEN OLD.event_id IS NOT NEW.event_id OR OLD.family IS NOT NEW.family BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_cancelled_scope_fixed BEFORE UPDATE OF event_id ON village_cancelled WHEN OLD.event_id IS NOT NEW.event_id BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_trip_parts_scope_fixed BEFORE UPDATE OF trip_id, family ON village_trip_parts WHEN OLD.trip_id IS NOT NEW.trip_id OR OLD.family IS NOT NEW.family BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_seen_scope_fixed BEFORE UPDATE OF link_id, family ON village_seen WHEN OLD.link_id IS NOT NEW.link_id OR OLD.family IS NOT NEW.family BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER village_outbox_scope_fixed BEFORE UPDATE OF link_id, group_id ON village_outbox WHEN OLD.link_id IS NOT NEW.link_id OR OLD.group_id IS NOT NEW.group_id BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
CREATE TRIGGER notifications_scope_fixed BEFORE UPDATE OF kind, village_group, village_origin ON notifications WHEN OLD.kind IS NOT NEW.kind OR OLD.village_group IS NOT NEW.village_group OR OLD.village_origin IS NOT NEW.village_origin BEGIN SELECT RAISE(ABORT, 'village counted scope'); END;
