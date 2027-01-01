CREATE TABLE meal_pantry (
  meal_id TEXT NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES list_items(id) ON DELETE CASCADE,
  review_id TEXT,
  PRIMARY KEY (meal_id, item_id)
);
CREATE UNIQUE INDEX idx_meal_pantry_claim ON meal_pantry(item_id) WHERE review_id IS NULL;
CREATE INDEX idx_meal_pantry_item ON meal_pantry(item_id);
CREATE INDEX idx_meal_pantry_review ON meal_pantry(review_id) WHERE review_id IS NOT NULL;

ALTER TABLE list_items ADD COLUMN pantry_action_id TEXT;

CREATE TRIGGER meal_pantry_meal_changed AFTER UPDATE OF status, recipe_id, meal_kind, title ON meals
WHEN OLD.status IS NOT NEW.status OR OLD.recipe_id IS NOT NEW.recipe_id OR OLD.meal_kind IS NOT NEW.meal_kind
  OR (NEW.meal_kind = 'freeform' AND OLD.title IS NOT NEW.title)
BEGIN
  DELETE FROM meal_pantry WHERE meal_id = NEW.id
    AND (NEW.status <> 'prepared' OR OLD.status <> 'planned' OR review_id IS NULL
      OR OLD.recipe_id IS NOT NEW.recipe_id OR OLD.meal_kind IS NOT NEW.meal_kind
      OR (NEW.meal_kind = 'freeform' AND OLD.title IS NOT NEW.title));
END;

CREATE TRIGGER meal_pantry_item_changed AFTER UPDATE OF list_id, done ON list_items
WHEN NEW.done = 1 OR NEW.list_id IS NOT OLD.list_id
BEGIN
  DELETE FROM meal_pantry WHERE item_id = NEW.id;
END;

CREATE TRIGGER meal_pantry_list_changed AFTER UPDATE OF archived, kind, purpose, starts_on ON lists
WHEN NEW.archived = 1 OR NEW.kind <> 'todo' OR NEW.purpose IS NOT 'pantry' OR NEW.starts_on IS NOT NULL
BEGIN
  DELETE FROM meal_pantry WHERE item_id IN (SELECT id FROM list_items WHERE list_id = NEW.id);
END;

-- A later plan wins over a review that was left open on another screen.
CREATE TRIGGER meal_pantry_claimed AFTER INSERT ON meal_pantry WHEN NEW.review_id IS NULL
BEGIN
  DELETE FROM meal_pantry WHERE item_id = NEW.item_id AND review_id IS NOT NULL;
END;

CREATE TRIGGER pantry_undo_item_changed AFTER UPDATE OF list_id, done, title, quantity, due_date ON list_items
WHEN NEW.pantry_action_id IS OLD.pantry_action_id AND OLD.pantry_action_id IS NOT NULL
  AND (NEW.list_id IS NOT OLD.list_id OR NEW.done IS NOT OLD.done OR NEW.title IS NOT OLD.title
    OR NEW.quantity IS NOT OLD.quantity OR NEW.due_date IS NOT OLD.due_date)
BEGIN
  UPDATE list_items SET pantry_action_id = NULL WHERE id = NEW.id;
END;

CREATE TRIGGER pantry_review_features_changed AFTER UPDATE OF value ON settings
WHEN NEW.key = 'features' AND CASE WHEN json_valid(NEW.value) THEN NEW.value ->> 'lists' = 0 OR NEW.value ->> 'meals' = 0 END
BEGIN
  DELETE FROM meal_pantry WHERE review_id IS NOT NULL;
END;

-- A stale pantry action fails this check before writing food, steps or the grocery list.
-- Successful batches remove the guard before commit.
CREATE TABLE pantry_action_guard (matched INTEGER NOT NULL);

-- List detail exposes the planned date, so invalidate clients that use itemsRev.
CREATE TRIGGER meal_pantry_list_rev_insert AFTER INSERT ON meal_pantry WHEN NEW.review_id IS NULL
BEGIN
  UPDATE lists SET items_rev = items_rev + 1 WHERE id = (SELECT list_id FROM list_items WHERE id = NEW.item_id);
END;
CREATE TRIGGER meal_pantry_list_rev_delete AFTER DELETE ON meal_pantry WHEN OLD.review_id IS NULL
BEGIN
  UPDATE lists SET items_rev = items_rev + 1 WHERE id = (SELECT list_id FROM list_items WHERE id = OLD.item_id);
END;
CREATE TRIGGER meal_pantry_list_rev_review AFTER UPDATE OF review_id ON meal_pantry
WHEN OLD.review_id IS NULL AND NEW.review_id IS NOT NULL
BEGIN
  UPDATE lists SET items_rev = items_rev + 1 WHERE id = (SELECT list_id FROM list_items WHERE id = NEW.item_id);
END;
CREATE TRIGGER meal_pantry_list_rev_date AFTER UPDATE OF date ON meals WHEN OLD.date IS NOT NEW.date
BEGIN
  UPDATE lists SET items_rev = items_rev + 1 WHERE id IN (
    SELECT li.list_id FROM meal_pantry mp JOIN list_items li ON li.id = mp.item_id
    WHERE mp.meal_id = NEW.id AND mp.review_id IS NULL
  );
END;

CREATE TRIGGER pantry_review_features_inserted AFTER INSERT ON settings
WHEN NEW.key = 'features' AND CASE WHEN json_valid(NEW.value) THEN NEW.value ->> 'lists' = 0 OR NEW.value ->> 'meals' = 0 END
BEGIN
  DELETE FROM meal_pantry WHERE review_id IS NOT NULL;
END;
