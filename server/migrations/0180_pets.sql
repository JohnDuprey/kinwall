-- Pets share family identity, never human roles. Existing members remain people.
ALTER TABLE members ADD COLUMN kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'pet'));
ALTER TABLE members ADD COLUMN pet_type TEXT;
ALTER TABLE members ADD COLUMN caregiver_ids TEXT NOT NULL DEFAULT '[]';
-- Subjects and assignees are separate. A shared task has one completion, however many pets it covers.
ALTER TABLE chores ADD COLUMN pet_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE upkeep_jobs ADD COLUMN pet_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE upkeep_log ADD COLUMN pet_ids TEXT NOT NULL DEFAULT '[]';
CREATE INDEX idx_members_kind ON members(kind);
CREATE TABLE pet_starters (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  template_key TEXT NOT NULL,
  chore_id TEXT REFERENCES chores(id) ON DELETE SET NULL,
  PRIMARY KEY(member_id, template_key)
);
