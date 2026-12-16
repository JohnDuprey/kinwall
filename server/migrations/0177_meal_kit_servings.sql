ALTER TABLE meal_kits ADD COLUMN servings INTEGER CHECK (servings IS NULL OR servings BETWEEN 1 AND 100);
