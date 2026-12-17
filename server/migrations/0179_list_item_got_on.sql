-- Optional date food was bought or received. Existing items remain undated.
ALTER TABLE list_items ADD COLUMN got_on TEXT;
