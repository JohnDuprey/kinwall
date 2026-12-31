-- Each third-party group needs its own explicit choice; NULL means hidden pending a parent.
CREATE TABLE village_group_blocks (
 group_id TEXT NOT NULL REFERENCES village_groups(id) ON DELETE CASCADE,
 family TEXT NOT NULL, name TEXT NOT NULL, choice TEXT CHECK(choice IN ('stay')),
 PRIMARY KEY(group_id, family)
);
