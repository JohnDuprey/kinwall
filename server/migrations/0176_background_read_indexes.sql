-- Bound hot alarm and routine reads without changing family records or deleting history.
CREATE INDEX IF NOT EXISTS idx_chore_completions_completed ON chore_completions(completed_at);
CREATE INDEX IF NOT EXISTS idx_list_items_checked_expiry ON list_items(list_id, coalesce(done_at, updated_at)) WHERE done = 1;
CREATE INDEX IF NOT EXISTS idx_upkeep_sent_at ON upkeep_sent(sent_at);
CREATE INDEX IF NOT EXISTS idx_away_people_end ON away_people(end_date, start_date);
CREATE INDEX IF NOT EXISTS idx_away_rules_end ON away_rules(end_date, start_date);

-- A conservative, database-local duty revision replaces aggregating every saved period.
-- Triggers cover ordinary saves, imports, direct edits and cascading deletes atomically.
-- Derived metadata only: never export/import this table or reset it with family history.
CREATE TABLE IF NOT EXISTS away_source (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL);
INSERT OR IGNORE INTO away_source VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS away_periods_source_insert AFTER INSERT ON away_periods BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_periods_source_update AFTER UPDATE ON away_periods BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_periods_source_delete AFTER DELETE ON away_periods BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_people_source_insert AFTER INSERT ON away_people BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_people_source_update AFTER UPDATE ON away_people BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_people_source_delete AFTER DELETE ON away_people BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_rules_source_insert AFTER INSERT ON away_rules BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_rules_source_update AFTER UPDATE ON away_rules BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
CREATE TRIGGER IF NOT EXISTS away_rules_source_delete AFTER DELETE ON away_rules BEGIN UPDATE away_source SET version = version + 1 WHERE id = 1; END;
