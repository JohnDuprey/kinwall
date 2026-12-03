-- Holiday countdown gates (routes/countdown.ts): a kid asking to open today's present, and a
-- grown-up's OK, once per kid per household day. The gate settings themselves are settings rows
-- (countdownNeedsOk, countdownAfterChores, countdownOpensAt).
CREATE TABLE countdown_asks (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  asked_at TEXT,
  approved_at TEXT,
  PRIMARY KEY (member_id, date)
);
