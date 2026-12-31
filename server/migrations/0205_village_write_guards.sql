-- The mutation itself checks current membership, so a late key lookup cannot restore a removed
-- family's content. RAISE rolls back the entire batch, including a preceding event/header write.
CREATE TRIGGER village_remote_group_insert BEFORE INSERT ON village_groups WHEN NEW.hub IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM village_links WHERE id=NEW.hub AND status='linked')
 BEGIN SELECT RAISE(ABORT,'village membership changed'); END;
CREATE TRIGGER village_remote_group_update BEFORE UPDATE ON village_groups WHEN NEW.hub IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM village_links WHERE id=NEW.hub AND status='linked')
 BEGIN SELECT RAISE(ABORT,'village membership changed'); END;
CREATE TRIGGER village_key_limit BEFORE INSERT ON village_keys
 WHEN NOT EXISTS(SELECT 1 FROM village_keys WHERE url=NEW.url) AND (SELECT count(*) FROM village_keys)>=50000
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;

CREATE TRIGGER village_events_member_insert BEFORE INSERT ON village_events WHEN NEW.owner IS NOT NULL AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.owner AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=NEW.group_id AND (choice IS NULL OR family=NEW.owner)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=NEW.group_id AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.owner AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.owner)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_events_member_update BEFORE UPDATE ON village_events WHEN NEW.owner IS NOT NULL AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.owner AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=NEW.group_id AND (choice IS NULL OR family=NEW.owner)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=NEW.group_id AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.owner AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.owner)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_comments_member_insert BEFORE INSERT ON village_comments WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_comments_member_update BEFORE UPDATE ON village_comments WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_rsvps_member_insert BEFORE INSERT ON village_rsvps WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_rsvps_member_update BEFORE UPDATE ON village_rsvps WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE id=NEW.event_id) AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_trip_parts_member_insert BEFORE INSERT ON village_trip_parts WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip') AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip') AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_trip_parts_member_update BEFORE UPDATE ON village_trip_parts WHEN NEW.family<>'' AND (
 EXISTS(SELECT 1 FROM village_links WHERE url=NEW.family AND status='blocked') OR
 EXISTS(SELECT 1 FROM village_group_blocks WHERE group_id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip') AND (choice IS NULL OR family=NEW.family)) OR
 NOT EXISTS(SELECT 1 FROM village_groups g WHERE g.id=(SELECT group_id FROM village_events WHERE event_id=NEW.trip_id AND kind='trip') AND (
   g.hub IS NULL AND EXISTS(SELECT 1 FROM village_group_links gl JOIN village_links l ON l.id=gl.link_id WHERE gl.group_id=g.id AND l.url=NEW.family AND l.status='linked') OR
   g.hub IS NOT NULL AND EXISTS(SELECT 1 FROM village_links l WHERE l.id=g.hub AND l.status='linked') AND EXISTS(SELECT 1 FROM json_each(g.families) f WHERE json_extract(f.value,'$.url')=NEW.family)
 ))) BEGIN SELECT RAISE(ABORT,'village membership changed'); END;

CREATE TRIGGER village_hub_group_limit BEFORE INSERT ON village_groups WHEN NEW.hub IS NOT NULL
 AND (SELECT count(*) FROM village_groups WHERE hub=NEW.hub)>=20
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
CREATE TRIGGER village_trip_origin_limit BEFORE INSERT ON village_events WHEN NEW.kind='trip'
 AND (SELECT count(*) FROM village_events WHERE kind='trip' AND group_id=NEW.group_id AND owner IS NEW.owner)>=50
 BEGIN SELECT RAISE(ABORT,'village capacity'); END;
