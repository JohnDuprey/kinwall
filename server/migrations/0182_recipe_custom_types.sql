-- A household's own recipe types ("Breakfast", "Soup"). Add-only: existing recipes keep their type.
-- A recipe with a custom type is stored as a side (course = 'side'), so it never counts as a main dish.
CREATE TABLE IF NOT EXISTS recipe_types (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE
);

ALTER TABLE recipes ADD COLUMN type_id TEXT REFERENCES recipe_types(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_recipes_type ON recipes(type_id) WHERE type_id IS NOT NULL;
