-- Durable progress survives edits/deletions of a resulting log. Older completions must not
-- resurrect deliberately removed history. Undo deletes the completion and starts fresh.
ALTER TABLE chore_completions ADD COLUMN upkeep_logged INTEGER NOT NULL DEFAULT 1;
ALTER TABLE chore_completions ADD COLUMN school_logged INTEGER NOT NULL DEFAULT 1;
CREATE TRIGGER completion_school_changed AFTER UPDATE OF member_id, status ON chore_completions
WHEN NEW.member_id IS NOT OLD.member_id OR NEW.status IS NOT OLD.status
BEGIN
  UPDATE chore_completions SET school_logged = 0 WHERE id = NEW.id;
END;
-- Old writers and imports omit progress columns. Approval must reopen upkeep logging even
-- for those pending rows, while another approval or a replay keeps finished progress intact.
CREATE TRIGGER completion_upkeep_approved AFTER UPDATE OF status ON chore_completions
WHEN OLD.status = 'pending' AND NEW.status = 'approved'
BEGIN
  UPDATE chore_completions SET upkeep_logged = 0 WHERE id = NEW.id;
END;
