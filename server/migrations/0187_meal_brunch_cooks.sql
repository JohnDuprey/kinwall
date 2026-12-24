-- Brunch and several cooks (docs/using/meals.md). Columns are only added; no rows change.
-- meals.slot keeps its original CHECK (rebuilding meals would cascade into meal_orders), so a slot it
-- doesn't allow is kept here and slot holds the nearest one it does: brunch is stored as breakfast.
-- Readers use COALESCE(meal_slot, slot).
ALTER TABLE meals ADD COLUMN meal_slot TEXT;
-- Who's cooking (member ids, JSON array, in order). NULL on older rows: assignee_member_id alone says
-- it. assignee_member_id stays the first cook so older apps and exports keep working.
ALTER TABLE meals ADD COLUMN cook_ids TEXT;
