-- Together goal and personal best (routes/together.ts): new families start cooperative, with the
-- together goal and personal best on and the ranked leaderboard off (routes/settings.ts DEFAULTS).
-- A family from before keeps what it had: its leaderboard stays as it was (on unless turned off),
-- and the two new switches are stored off. A brand-new database has no members yet, so it gets the
-- new defaults. Only adds rows that aren't there; never changes a stored setting.
INSERT OR IGNORE INTO settings (key, value) SELECT 'leaderboardEnabled', 'true' WHERE EXISTS (SELECT 1 FROM members);
INSERT OR IGNORE INTO settings (key, value) SELECT 'personalBest', 'false' WHERE EXISTS (SELECT 1 FROM members);
INSERT OR IGNORE INTO settings (key, value) SELECT 'togetherGoal', '{"on":false,"chores":30,"reward":null}' WHERE EXISTS (SELECT 1 FROM members);
