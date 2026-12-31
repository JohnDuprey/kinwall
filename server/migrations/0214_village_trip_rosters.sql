-- A copy of a trip shared before invitations had no list of who's on it (0211 left audience NULL, read
-- as everyone in the group), so a family added to the group later got its messages and could post on it.
-- Each such copy now gets the families in its group today, all counted from the start, as 0211 already
-- counts them on the family that shared it. A family added after this gets nothing. audience_at stays
-- '' so the sharing family's next list of who's on it replaces this one.
UPDATE village_events SET
  audience = (SELECT json_group_array(json_object('url', json_extract(f.value, '$.url'), 'since', NULL))
    FROM village_groups g, json_each(g.families) f
    WHERE g.id = village_events.group_id AND json_extract(f.value, '$.url') IS NOT NULL),
  audience_at = ''
WHERE kind = 'trip' AND owner IS NOT NULL AND audience IS NULL;
