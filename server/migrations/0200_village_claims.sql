-- A transaction assertion shared by SQLite and D1. Every successful batch removes its row.
CREATE TABLE village_guard (id INTEGER PRIMARY KEY CHECK(id = 1), ok INTEGER NOT NULL CHECK(ok = 1));
