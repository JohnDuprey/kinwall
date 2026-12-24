-- Occasions (docs/using/lists.md "Set aside for an occasion"): a pantry list with a rough date range,
-- holding food bought for a holiday, a party or a trip. Columns are only added; no rows change.
-- YYYY-MM-DD in the household's calendar; both NULL on every other list.
ALTER TABLE lists ADD COLUMN starts_on TEXT;
ALTER TABLE lists ADD COLUMN ends_on TEXT;
-- One durable claim for each last day: date edits and restarts never repeat a date, while every
-- new last day can send once. Internal delivery state, not family data to export.
CREATE TABLE occasion_reminders (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  ends_on TEXT NOT NULL,
  PRIMARY KEY (list_id, ends_on)
);
-- On an item set aside for an occasion: the pantry list it came from, where leftovers go back.
-- NULL everywhere else. No FK: that list may be deleted first (leftovers then go to the first pantry list).
ALTER TABLE list_items ADD COLUMN from_list_id TEXT;
-- First taste, so partly used food stays distinguishable from untouched food. No backfill.
ALTER TABLE list_items ADD COLUMN had_at TEXT;
CREATE TRIGGER occasion_food_had AFTER UPDATE OF done ON list_items
WHEN OLD.done = 0 AND NEW.done = 1 AND EXISTS (
  SELECT 1 FROM lists WHERE id = NEW.list_id AND purpose = 'pantry' AND starts_on IS NOT NULL AND ends_on IS NOT NULL
)
BEGIN
  UPDATE list_items SET had_at = COALESCE(had_at, NEW.done_at) WHERE id = NEW.id;
END;
