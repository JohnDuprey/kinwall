-- A bounded cursor per queued peer/group. Old group cursors are removed once their queue empties.
CREATE TABLE village_delivery_turns (
 link_id TEXT NOT NULL REFERENCES village_links(id) ON DELETE CASCADE,
 group_id TEXT NOT NULL, at TEXT NOT NULL,
 PRIMARY KEY(link_id, group_id)
);
