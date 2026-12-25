-- Readable recipe links and family-only sharing (docs/using/meals.md "Sharing a recipe"). Columns and
-- a table are only added; no row changes. Links made before this stay public (`public` defaults to 1)
-- and their random token keeps working; new links start family-only (routes/recipe-share.ts).
ALTER TABLE recipe_shares ADD COLUMN public INTEGER NOT NULL DEFAULT 1;
-- 1: the link is the recipe's name (`slug`); 0: the hard-to-guess token, and the name stops opening it for outsiders.
ALTER TABLE recipe_shares ADD COLUMN readable INTEGER NOT NULL DEFAULT 1;
-- The name the link uses now; NULL until one is given (links made before this get one when the share sheet opens).
ALTER TABLE recipe_shares ADD COLUMN slug TEXT;
-- Every name a recipe's link was ever given, kept for good (no foreign key, so stopping or deleting
-- keeps it), so a name once sent never opens a different recipe. Not in the export, like the token.
CREATE TABLE recipe_share_slugs (
  slug TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX recipe_share_slugs_recipe ON recipe_share_slugs(recipe_id);
-- A family-only link's preview code (?p=): with it, a texted link shows the recipe's name and photo,
-- nothing else. NULL until the share sheet opens; "New link" replaces it.
ALTER TABLE recipe_shares ADD COLUMN preview TEXT;
