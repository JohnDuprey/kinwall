-- Which device claimed a birthday welcome, and whether it was dismissed, so that device can show it
-- again (a lost response, a reload) until it is dismissed. Rows from 0165 have no device and count
-- as dismissed, so no greeting already claimed is shown again. Birthdays, messages and points are untouched.
ALTER TABLE birthday_welcomes ADD COLUMN key_id TEXT;
ALTER TABLE birthday_welcomes ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 1;
