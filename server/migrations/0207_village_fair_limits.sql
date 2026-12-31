-- One family's share of a scope stays well below the scope itself, so a single hostile family can't
-- fill a group (or the whole village) and lock out everyone else. Group limits are four times a
-- family's, totals ten or more times. Replay markers still never expire (0203).
UPDATE village_limits SET maximum = 10000 WHERE name = 'events_origin';
UPDATE village_limits SET maximum = 40000 WHERE name = 'events_group';
UPDATE village_limits SET maximum = 100000 WHERE name = 'events_total';
UPDATE village_limits SET maximum = 20000 WHERE name = 'comments_origin';
UPDATE village_limits SET maximum = 80000 WHERE name = 'comments_group';
UPDATE village_limits SET maximum = 200000 WHERE name = 'comments_total';
UPDATE village_limits SET maximum = 50000 WHERE name = 'seen_origin';
UPDATE village_limits SET maximum = 200000 WHERE name = 'seen_group';
UPDATE village_limits SET maximum = 1000000 WHERE name = 'seen_total';
INSERT INTO village_limits VALUES ('parts_origin', 25000), ('parts_group', 100000), ('parts_total', 250000);

DROP TRIGGER village_rsvps_scope_limit;
CREATE TRIGGER village_rsvps_scope_limit BEFORE INSERT ON village_rsvps WHEN NOT EXISTS(SELECT 1 FROM village_rsvps WHERE event_id=NEW.event_id AND occurrence=NEW.occurrence AND family=NEW.family) AND (
 (SELECT count(*) FROM village_rsvps) >= (SELECT maximum FROM village_limits WHERE name='parts_total')
 OR (SELECT count(*) FROM village_rsvps WHERE event_id IN (SELECT id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id))) >= (SELECT maximum FROM village_limits WHERE name='parts_group')
 OR (SELECT count(*) FROM village_rsvps WHERE family=NEW.family) >= (SELECT maximum FROM village_limits WHERE name='parts_origin'))
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;

DROP TRIGGER village_cancelled_scope_limit;
CREATE TRIGGER village_cancelled_scope_limit BEFORE INSERT ON village_cancelled WHEN NOT EXISTS(SELECT 1 FROM village_cancelled WHERE event_id=NEW.event_id AND occurrence=NEW.occurrence) AND (
 (SELECT count(*) FROM village_cancelled) >= (SELECT maximum FROM village_limits WHERE name='parts_total')
 OR (SELECT count(*) FROM village_cancelled WHERE event_id IN (SELECT event_id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.event_id AND kind='event'))) >= (SELECT maximum FROM village_limits WHERE name='parts_group')
 OR (SELECT count(*) FROM village_cancelled WHERE event_id IN (SELECT event_id FROM village_events WHERE coalesce(owner,'')=(SELECT coalesce(owner,'') FROM village_events WHERE event_id=NEW.event_id AND kind='event'))) >= (SELECT maximum FROM village_limits WHERE name='parts_origin'))
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;

DROP TRIGGER village_trip_parts_scope_limit;
CREATE TRIGGER village_trip_parts_scope_limit BEFORE INSERT ON village_trip_parts WHEN NOT EXISTS(SELECT 1 FROM village_trip_parts WHERE trip_id=NEW.trip_id AND kind=NEW.kind AND family=NEW.family AND share_id=NEW.share_id) AND (
 (SELECT count(*) FROM village_trip_parts) >= (SELECT maximum FROM village_limits WHERE name='parts_total')
 OR (SELECT count(*) FROM village_trip_parts WHERE trip_id IN (SELECT event_id FROM village_events WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip'))) >= (SELECT maximum FROM village_limits WHERE name='parts_group')
 OR (SELECT count(*) FROM village_trip_parts WHERE family=NEW.family) >= (SELECT maximum FROM village_limits WHERE name='parts_origin'))
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
