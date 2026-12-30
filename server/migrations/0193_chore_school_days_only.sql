-- An ordinary chore that's only required on school days (docs/using/chores.md): on a day with no
-- school for its kid it still shows, marked optional. Additive; existing chores stay required.
ALTER TABLE chores ADD COLUMN school_days_only INTEGER NOT NULL DEFAULT 0;
