-- School lunch (school-lunch.ts, docs/using/school.md#lunch): each enrolled kid has school lunch,
-- a packed lunch, or is asked the day before. A kid's answer lives in Meals: a packed lunch is the
-- day's lunch meal marked packed_lunch, with the kids having one as its eaters, and they come off
-- the school lunch. The chore to pack them is a one-off chore marked with the lunch's date. Who packs
-- is the kid (packs_own_lunch) or the family's packer (settings row 'school'). Additive only.
ALTER TABLE school_kids ADD COLUMN lunch TEXT NOT NULL DEFAULT 'school' CHECK (lunch IN ('school', 'packed', 'ask'));
ALTER TABLE school_kids ADD COLUMN packs_own_lunch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meals ADD COLUMN packed_lunch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chores ADD COLUMN lunch_date TEXT;
