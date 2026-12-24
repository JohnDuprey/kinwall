-- Occasions (docs/using/lists.md "Set aside for an occasion"): a pantry list with a rough date range,
-- holding food bought for a holiday, a party or a trip. Columns are only added; no rows change.
-- YYYY-MM-DD in the household's calendar; both NULL on every other list.
ALTER TABLE lists ADD COLUMN starts_on TEXT;
ALTER TABLE lists ADD COLUMN ends_on TEXT;
-- The latest ends_on the last-day reminder went out for (notify.ts runOccasionReminders): claimed in one
-- UPDATE, so a restart can't send it twice, and a later ends_on (the range made longer) gets one more.
ALTER TABLE lists ADD COLUMN reminded_on TEXT;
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
